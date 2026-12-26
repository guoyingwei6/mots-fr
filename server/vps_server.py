"""Mots French vocabulary backend server (Python 3.12 stdlib + SQLite WAL)."""

from __future__ import annotations

import json
import math
import mimetypes
import os
import queue
import re
import secrets
import sqlite3
import sys
import threading
import time
from collections import OrderedDict, deque
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import parse_qs, unquote, urlparse

try:
    from .fold_french import fold_french
    from .fsrs import (
        STATE_REVIEW,
        STUDY_DAY_OFFSET_SEC,
        MemoryState,
        build_previews,
        enqueue_memory,
        next_study_day_start_sec,
        schedule,
        study_date_key,
        study_day_index,
        study_day_index_to_date_key,
    )
except ImportError:
    from fold_french import fold_french
    from fsrs import (
        STATE_REVIEW,
        STUDY_DAY_OFFSET_SEC,
        MemoryState,
        build_previews,
        enqueue_memory,
        next_study_day_start_sec,
        schedule,
        study_date_key,
        study_day_index,
        study_day_index_to_date_key,
    )

SESSION_COOKIE = "mots_session"
SESSION_TTL_SECONDS = 365 * 86400
RATE_WINDOW_SECONDS = 600
RATE_MAX_FAILURES = 10
PAGE_SIZE = 30
MAX_BODY_BYTES = 65536
VALID_RATINGS = frozenset({"again", "hard", "good", "enqueue", "master", "unmaster"})
VALID_TABS = frozenset({"all", "new", "due", "mastered"})
SESSION_CACHE_MAX = 1024
WORD_LRU_MAX = 512
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")
_DATE_KEY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

MIME_OVERRIDES = {
    ".mp3": "audio/mpeg",
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".webmanifest": "application/manifest+json",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
}

REPO_ROOT = Path(__file__).resolve().parent.parent


class AppConfig:
    def __init__(self) -> None:
        self.db_path = Path(
            os.environ.get("MOTS_DB", str(REPO_ROOT / ".build" / "mots.db"))
        ).resolve()
        self.media_dir = Path(
            os.environ.get("MOTS_MEDIA_DIR", str(REPO_ROOT / ".build" / "media"))
        ).resolve()
        self.static_dir = Path(
            os.environ.get("MOTS_STATIC_DIR", str(REPO_ROOT / "client" / "dist"))
        ).resolve()
        self.host = os.environ.get("MOTS_HOST", "127.0.0.1")
        self.port = int(os.environ.get("MOTS_PORT", "8098"))
        self.dev_mode = os.environ.get("DEV_MODE") == "1"
        passcode = os.environ.get("APP_PASSCODE", "")
        if not passcode:
            raise RuntimeError("APP_PASSCODE environment variable must be set")
        self.passcode_bytes = passcode.encode("utf-8")


class LoginRateLimiter:
    """In-memory sliding-window limiter for failed login attempts per client IP."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._failures: dict[str, deque[float]] = {}

    def _prune(self, ip: str, now: float) -> deque[float]:
        cutoff = now - RATE_WINDOW_SECONDS
        bucket = self._failures.get(ip)
        if bucket is None:
            return deque()
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if not bucket:
            self._failures.pop(ip, None)
        return bucket

    def is_limited(self, ip: str) -> bool:
        now = time.monotonic()
        with self._lock:
            bucket = self._prune(ip, now)
            return len(bucket) >= RATE_MAX_FAILURES

    def record_failure(self, ip: str) -> bool:
        now = time.monotonic()
        with self._lock:
            if len(self._failures) > 4096:
                cutoff = now - RATE_WINDOW_SECONDS
                stale = [k for k, v in self._failures.items() if not v or v[-1] <= cutoff]
                for key in stale:
                    self._failures.pop(key, None)
            bucket = self._failures.get(ip)
            if bucket is None:
                bucket = deque()
                self._failures[ip] = bucket
            cutoff = now - RATE_WINDOW_SECONDS
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            bucket.append(now)
            return len(bucket) > RATE_MAX_FAILURES

    def reset(self, ip: str) -> None:
        with self._lock:
            self._failures.pop(ip, None)


def open_db(db_path: Path, set_wal: bool = False) -> sqlite3.Connection:
    conn = sqlite3.connect(
        str(db_path),
        timeout=5.0,
        isolation_level=None,
        check_same_thread=False,
    )
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    if set_wal:
        conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


class PoolTimeoutError(RuntimeError):
    """Raised when no SQLite connection becomes available before timeout."""


class SQLitePool:
    """Lightweight LIFO connection pool reusing SQLite WAL connections across threads."""

    def __init__(self, db_path: Path, maxsize: int = 8) -> None:
        self._db_path = db_path
        self._pool: queue.LifoQueue[sqlite3.Connection] = queue.LifoQueue(maxsize=maxsize)
        self._sem = threading.BoundedSemaphore(maxsize)

    def acquire(self, timeout: float = 5.0) -> sqlite3.Connection:
        if not self._sem.acquire(timeout=timeout):
            raise PoolTimeoutError("数据库连接池繁忙，请稍后再试")
        try:
            try:
                return self._pool.get_nowait()
            except queue.Empty:
                return open_db(self._db_path, set_wal=False)
        except BaseException:
            self._sem.release()
            raise

    def release(self, conn: sqlite3.Connection) -> None:
        try:
            try:
                if conn.in_transaction:
                    conn.execute("ROLLBACK;")
            except sqlite3.Error:
                try:
                    conn.close()
                except sqlite3.Error:
                    pass
                return
            try:
                self._pool.put_nowait(conn)
            except queue.Full:
                conn.close()
        finally:
            self._sem.release()

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        conn = self.acquire()
        try:
            yield conn
        finally:
            self.release(conn)

    def close_all(self) -> None:
        while True:
            try:
                conn = self._pool.get_nowait()
            except queue.Empty:
                break
            try:
                conn.close()
            except sqlite3.Error:
                pass


def escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def parse_json_field(raw: str) -> list[Any]:
    if not raw:
        return []
    return json.loads(raw)


def parse_session_token(cookie_header: str | None) -> str:
    if not cookie_header:
        return ""
    for part in cookie_header.split(";"):
        if "=" not in part:
            continue
        key, val = part.split("=", 1)
        if key.strip() == SESSION_COOKIE:
            return val.strip()
    return ""


def memory_from_row(row: sqlite3.Row | None) -> MemoryState:
    if row is None or row["m_wordSlug"] is None:
        return MemoryState()
    return MemoryState(
        is_mastered=int(row["m_isMastered"]),
        fsrs_state=int(row["m_fsrsState"]),
        step=int(row["m_step"]),
        due_at=int(row["m_dueAt"]),
        stability=float(row["m_stability"]),
        difficulty=float(row["m_difficulty"]),
        elapsed_days=int(row["m_elapsedDays"]),
        scheduled_days=int(row["m_scheduledDays"]),
        reps=int(row["m_reps"]),
        lapses=int(row["m_lapses"]),
        last_reviewed_at=int(row["m_lastReviewedAt"]),
        version=int(row["m_version"]),
    )


def memory_row_to_state(row: sqlite3.Row | None) -> MemoryState:
    if row is None:
        return MemoryState()
    return MemoryState(
        is_mastered=int(row["isMastered"]),
        fsrs_state=int(row["fsrsState"]),
        step=int(row["step"]),
        due_at=int(row["dueAt"]),
        stability=float(row["stability"]),
        difficulty=float(row["difficulty"]),
        elapsed_days=int(row["elapsedDays"]),
        scheduled_days=int(row["scheduledDays"]),
        reps=int(row["reps"]),
        lapses=int(row["lapses"]),
        last_reviewed_at=int(row["lastReviewedAt"]),
        version=int(row["version"]),
    )


def memory_payload(mem: MemoryState) -> dict[str, Any]:
    return {
        "isMastered": bool(mem.is_mastered),
        "fsrsState": mem.fsrs_state,
        "step": mem.step,
        "dueAt": mem.due_at,
        "stability": mem.stability,
        "difficulty": mem.difficulty,
        "reps": mem.reps,
        "lapses": mem.lapses,
    }


def date_key_to_day_index(date_key: str) -> int | None:
    if not isinstance(date_key, str) or not _DATE_KEY_RE.match(date_key):
        return None
    try:
        dt = datetime.strptime(date_key, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return int(dt.timestamp()) // 86400


def _is_valid_nonneg_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def _is_valid_nonneg_float(value: Any) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    fval = float(value)
    return not math.isnan(fval) and not math.isinf(fval) and fval >= 0.0


def _parse_undo_prev_memory(raw: Any) -> tuple[dict[str, Any] | None, str | None]:
    if raw is None:
        return None, None
    if not isinstance(raw, dict):
        return None, "prevMemory 参数无效"
    is_mastered = raw.get("isMastered")
    fsrs_state = raw.get("fsrsState")
    if is_mastered not in (0, 1) or isinstance(is_mastered, bool):
        return None, "prevMemory.isMastered 参数无效"
    if (
        isinstance(fsrs_state, bool)
        or not isinstance(fsrs_state, int)
        or fsrs_state not in (0, 1, 2, 3)
    ):
        return None, "prevMemory.fsrsState 参数无效"
    int_fields = ("step", "dueAt", "elapsedDays", "scheduledDays", "reps", "lapses", "lastReviewedAt", "version", "updatedAt")
    for field in int_fields:
        if not _is_valid_nonneg_int(raw.get(field)):
            return None, f"prevMemory.{field} 参数无效"
    for field in ("stability", "difficulty"):
        if not _is_valid_nonneg_float(raw.get(field)):
            return None, f"prevMemory.{field} 参数无效"
    return {
        "isMastered": int(is_mastered),
        "fsrsState": int(fsrs_state),
        "step": int(raw["step"]),
        "dueAt": int(raw["dueAt"]),
        "stability": float(raw["stability"]),
        "difficulty": float(raw["difficulty"]),
        "elapsedDays": int(raw["elapsedDays"]),
        "scheduledDays": int(raw["scheduledDays"]),
        "reps": int(raw["reps"]),
        "lapses": int(raw["lapses"]),
        "lastReviewedAt": int(raw["lastReviewedAt"]),
        "version": int(raw["version"]),
        "updatedAt": int(raw["updatedAt"]),
    }, None


def guess_content_type(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in MIME_OVERRIDES:
        return MIME_OVERRIDES[ext]
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


def parse_byte_range(header: str, file_size: int) -> tuple[int, int] | None:
    match = _RANGE_RE.match(header.strip())
    if not match or file_size <= 0:
        return None
    start_s, end_s = match.groups()
    if not start_s and not end_s:
        return None
    if not start_s:
        suffix = int(end_s)
        if suffix <= 0:
            return None
        start = max(0, file_size - suffix)
        return start, file_size - 1
    start = int(start_s)
    if start >= file_size:
        return None
    end = file_size - 1 if not end_s else int(end_s)
    if end < start:
        return None
    return start, min(end, file_size - 1)


def etag_matches(if_none_match: str | None, current_etag: str) -> bool:
    if not if_none_match:
        return False
    target = current_etag.removeprefix("W/")
    for part in if_none_match.split(","):
        token = part.strip()
        if not token:
            continue
        if token == "*":
            return True
        if token.removeprefix("W/") == target:
            return True
    return False


def make_cookie(value: str, max_age: int, dev_mode: bool) -> str:
    parts = [
        f"{SESSION_COOKIE}={value}",
        "Path=/",
        f"Max-Age={max_age}",
        "HttpOnly",
        "SameSite=Lax",
    ]
    if not dev_mode:
        parts.append("Secure")
    return "; ".join(parts)


class MotsHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_cls: type[BaseHTTPRequestHandler],
        config: AppConfig,
    ) -> None:
        self.config = config
        self.limiter = LoginRateLimiter()
        self.db_pool = SQLitePool(config.db_path, maxsize=8)
        self.cache_lock = threading.Lock()
        self.session_lock = threading.Lock()
        self.session_cache: dict[str, int] = {}
        self.word_static_lru: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self.books_catalog: list[dict[str, Any]] = []
        self._init_db_and_catalog()
        super().__init__(server_address, handler_cls)

    def _init_db_and_catalog(self) -> None:
        conn = open_db(self.config.db_path, set_wal=True)
        try:
            conn.execute(
                'CREATE INDEX IF NOT EXISTS "BookWord_word_idx" ON "BookWord" ("wordSlug");'
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS "StudyDaily" (
                  "studyDate" TEXT NOT NULL PRIMARY KEY,
                  "durationSec" INTEGER NOT NULL DEFAULT 0,
                  "updatedAt" INTEGER NOT NULL
                );
                """
            )
            conn.execute(
                'CREATE INDEX IF NOT EXISTS "ReviewLog_slug_time_idx" ON "ReviewLog" ("wordSlug", "reviewedAt");'
            )
            rows = conn.execute(
                """
                SELECT
                  b."slug",
                  b."name",
                  b."groupName",
                  b."summary",
                  b."sortOrder",
                  COUNT(bw."wordSlug") AS "wordsCount"
                FROM "Book" b
                LEFT JOIN "BookWord" bw ON bw."bookSlug" = b."slug"
                GROUP BY b."slug"
                ORDER BY b."sortOrder" ASC, b."slug" ASC
                """
            ).fetchall()
            self.books_catalog = [
                {
                    "slug": row["slug"],
                    "name": row["name"],
                    "groupName": row["groupName"],
                    "summary": row["summary"],
                    "sortOrder": int(row["sortOrder"]),
                    "wordsCount": int(row["wordsCount"] or 0),
                }
                for row in rows
            ]
        finally:
            conn.close()

    def cache_session(self, token: str, expires_at: int) -> None:
        now = int(time.time())
        with self.cache_lock:
            if len(self.session_cache) >= SESSION_CACHE_MAX:
                stale = [k for k, exp in self.session_cache.items() if exp <= now]
                for key in stale:
                    self.session_cache.pop(key, None)
                if len(self.session_cache) >= SESSION_CACHE_MAX:
                    self.session_cache.pop(next(iter(self.session_cache)), None)
            self.session_cache[token] = expires_at

    def evict_session(self, token: str) -> None:
        with self.cache_lock:
            self.session_cache.pop(token, None)

    def check_session_cache(self, token: str) -> bool:
        now = int(time.time())
        with self.cache_lock:
            exp = self.session_cache.get(token)
            if exp is None:
                return False
            if exp <= now:
                self.session_cache.pop(token, None)
                return False
            return True

    def get_cached_word(self, slug: str) -> dict[str, Any] | None:
        with self.cache_lock:
            hit = self.word_static_lru.get(slug)
            if hit is not None:
                self.word_static_lru.move_to_end(slug)
            return hit

    def put_cached_word(self, slug: str, payload: dict[str, Any]) -> None:
        with self.cache_lock:
            self.word_static_lru[slug] = payload
            self.word_static_lru.move_to_end(slug)
            while len(self.word_static_lru) > WORD_LRU_MAX:
                self.word_static_lru.popitem(last=False)

    def server_close(self) -> None:
        self.db_pool.close_all()
        super().server_close()


class MotsRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server: MotsHTTPServer

    def log_message(self, format: str, *args: Any) -> None:
        # Avoid leaking query strings, cookies, or passcodes in logs.
        sys.stderr.write(f"{self.command} {urlparse(self.path).path}\n")

    def _client_ip(self) -> str:
        real_ip = (self.headers.get("X-Real-IP") or "").strip()
        if real_ip:
            return real_ip
        return self.client_address[0]

    def _send_bytes(
        self,
        status: int,
        body: bytes,
        content_type: str,
        extra_headers: dict[str, str] | None = None,
        head_only: bool = False,
    ) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            if extra_headers:
                for key, value in extra_headers.items():
                    self.send_header(key, value)
            self.end_headers()
            if not head_only and body:
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            return

    def _send_json(
        self,
        status: int,
        payload: dict[str, Any],
        extra_headers: dict[str, str] | None = None,
        head_only: bool = False,
    ) -> None:
        headers = {"Cache-Control": "no-store"}
        if extra_headers:
            headers.update(extra_headers)
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(
            status,
            body,
            "application/json; charset=utf-8",
            extra_headers=headers,
            head_only=head_only,
        )

    def _send_empty(
        self,
        status: int,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        headers = {"Cache-Control": "no-store"}
        if extra_headers:
            headers.update(extra_headers)
        try:
            self.send_response(status)
            if status != 204:
                self.send_header("Content-Length", "0")
            for key, value in headers.items():
                self.send_header(key, value)
            self.end_headers()
        except (BrokenPipeError, ConnectionResetError):
            return

    def _read_json_body(self) -> tuple[dict[str, Any] | None, str | None]:
        raw_len = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_len)
        except ValueError:
            return None, "请求长度无效"
        if length < 0 or length > MAX_BODY_BYTES:
            return None, "请求体过大"
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError, RecursionError):
            return None, "请求格式不正确"
        if not isinstance(data, dict):
            return None, "请求格式不正确"
        return data, None

    def _is_authenticated(self) -> bool:
        token = parse_session_token(self.headers.get("Cookie"))
        if not token:
            return False
        now = int(time.time())
        # Lock order invariant: always acquire session_lock BEFORE db_pool.
        with self.server.session_lock:
            if self.server.check_session_cache(token):
                return True
            with self.server.db_pool.connection() as conn:
                row = conn.execute(
                    'SELECT "expiresAt" FROM "Session" WHERE "token" = ?',
                    (token,),
                ).fetchone()
                if row is None:
                    return False
                expires_at = int(row["expiresAt"])
                if expires_at <= now:
                    conn.execute('DELETE FROM "Session" WHERE "token" = ?', (token,))
                    self.server.evict_session(token)
                    return False
                self.server.cache_session(token, expires_at)
                return True

    def do_HEAD(self) -> None:
        self._dispatch_get_or_head(head_only=True)

    def do_GET(self) -> None:
        self._dispatch_get_or_head(head_only=False)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path == "/api/auth/login":
                self._handle_login()
                return
            if path == "/api/auth/logout":
                self._handle_logout()
                return
            if path.startswith("/api/words/") and path.endswith("/review"):
                raw_slug = path[len("/api/words/") : -len("/review")]
                slug = unquote(raw_slug)
                if not slug or "/" in slug:
                    self._send_json(400, {"error": "无效的词条标识"})
                    return
                self._handle_review(slug)
                return
            if path.startswith("/api/words/") and path.endswith("/undo"):
                raw_slug = path[len("/api/words/") : -len("/undo")]
                slug = unquote(raw_slug)
                if not slug or "/" in slug:
                    self._send_json(400, {"error": "无效的词条标识"})
                    return
                self._handle_undo(slug)
                return
            self._send_json(404, {"error": "接口不存在"})
        except PoolTimeoutError:
            self._send_json(503, {"error": "服务繁忙，请稍后再试"})

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        try:
            if parsed.path == "/api/books/star":
                self._handle_star_books()
                return
            self._send_json(404, {"error": "接口不存在"})
        except PoolTimeoutError:
            self._send_json(503, {"error": "服务繁忙，请稍后再试"})

    def _dispatch_get_or_head(self, head_only: bool) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query, keep_blank_values=True)

        try:
            if path == "/api/auth/me":
                authenticated = self._is_authenticated()
                self._send_json(
                    200,
                    {"authenticated": authenticated},
                    head_only=head_only,
                )
                return

            if path == "/api/auth/media-check":
                status = 204 if self._is_authenticated() else 401
                self._send_empty(status)
                return

            if path == "/api/bootstrap":
                self._handle_bootstrap(query, head_only=head_only)
                return

            if path == "/api/books":
                self._handle_get_books(head_only=head_only)
                return

            if path == "/api/words":
                self._handle_get_words(query, head_only=head_only)
                return

            if path.startswith("/api/words/"):
                raw_slug = path[len("/api/words/") :]
                slug = unquote(raw_slug)
                if not slug or "/" in slug:
                    self._send_json(400, {"error": "无效的词条标识"}, head_only=head_only)
                    return
                self._handle_get_word(slug, head_only=head_only)
                return

            if path == "/api/stats":
                self._handle_get_stats(head_only=head_only)
                return

            if path.startswith("/api/"):
                self._send_json(404, {"error": "接口不存在"}, head_only=head_only)
                return

            if self.server.config.dev_mode:
                if path.startswith("/media/"):
                    self._handle_dev_media(path[len("/media/") :], head_only=head_only)
                    return
                self._handle_dev_static(path, head_only=head_only)
                return

            self._send_json(404, {"error": "未找到资源"}, head_only=head_only)
        except PoolTimeoutError:
            if path == "/api/auth/media-check" or (
                self.server.config.dev_mode and path.startswith("/media/")
            ):
                self._send_empty(503)
                return
            self._send_json(503, {"error": "服务繁忙，请稍后再试"}, head_only=head_only)

    def _require_auth(self, head_only: bool = False) -> bool:
        if not self._is_authenticated():
            self._send_json(401, {"error": "请先输入访问暗号"}, head_only=head_only)
            return False
        return True

    def _handle_login(self) -> None:
        ip = self._client_ip()
        if self.server.limiter.is_limited(ip):
            self._send_json(429, {"error": "尝试次数过多，请稍后再试"})
            return

        data, err = self._read_json_body()
        if err is not None or data is None:
            self._send_json(400, {"error": err or "请求格式不正确"})
            return

        raw_passcode = data.get("passcode")
        candidate = raw_passcode.encode("utf-8") if isinstance(raw_passcode, str) else b""
        if not secrets.compare_digest(candidate, self.server.config.passcode_bytes):
            if self.server.limiter.record_failure(ip):
                self._send_json(429, {"error": "尝试次数过多，请稍后再试"})
                return
            self._send_json(401, {"error": "暗号不正确"})
            return

        self.server.limiter.reset(ip)
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        expires_at = now + SESSION_TTL_SECONDS
        user_agent = (self.headers.get("User-Agent") or "")[:255]

        with self.server.db_pool.connection() as conn:
            in_tx = False
            try:
                conn.execute("BEGIN IMMEDIATE;")
                in_tx = True
                conn.execute('DELETE FROM "Session" WHERE "expiresAt" <= ?', (now,))
                conn.execute(
                    'INSERT INTO "Session" ("token", "createdAt", "expiresAt", "userAgent") VALUES (?, ?, ?, ?)',
                    (token, now, expires_at, user_agent),
                )
                conn.execute("COMMIT;")
                in_tx = False
            except Exception:
                if in_tx:
                    conn.execute("ROLLBACK;")
                raise

        self.server.cache_session(token, expires_at)
        cookie = make_cookie(token, SESSION_TTL_SECONDS, self.server.config.dev_mode)
        self._send_json(
            200,
            {"authenticated": True},
            extra_headers={"Set-Cookie": cookie},
        )

    def _handle_logout(self) -> None:
        token = parse_session_token(self.headers.get("Cookie"))
        if token:
            with self.server.session_lock:
                with self.server.db_pool.connection() as conn:
                    in_tx = False
                    try:
                        conn.execute("BEGIN IMMEDIATE;")
                        in_tx = True
                        conn.execute('DELETE FROM "Session" WHERE "token" = ?', (token,))
                        conn.execute("COMMIT;")
                        in_tx = False
                    except Exception:
                        if in_tx:
                            conn.execute("ROLLBACK;")
                        raise
                self.server.evict_session(token)

        clear_cookie = make_cookie("", 0, self.server.config.dev_mode)
        self._send_json(
            200,
            {"ok": True},
            extra_headers={
                "Set-Cookie": clear_cookie,
                "Clear-Site-Data": '"cache"',
            },
        )

    def _fetch_books_rows(
        self, conn: sqlite3.Connection, now: int
    ) -> tuple[list[sqlite3.Row], list[sqlite3.Row], sqlite3.Row | None, int]:
        count_rows = conn.execute(
            """
            SELECT
              bw."bookSlug" AS "bookSlug",
              SUM(CASE WHEN m."isMastered" = 1 THEN 1 ELSE 0 END) AS "masteredCount",
              SUM(CASE WHEN m."isMastered" = 0 AND m."fsrsState" IN (1, 2, 3) THEN 1 ELSE 0 END) AS "learningCount",
              SUM(CASE WHEN m."isMastered" = 0 AND m."fsrsState" IN (1, 2, 3) AND m."dueAt" > 0 AND m."dueAt" <= ? THEN 1 ELSE 0 END) AS "dueCount"
            FROM "WordMemory" m
            CROSS JOIN "BookWord" bw ON bw."wordSlug" = m."wordSlug"
            GROUP BY bw."bookSlug"
            """,
            (now,),
        ).fetchall()

        star_rows = conn.execute(
            'SELECT "bookSlug" FROM "StarBook" ORDER BY "sortOrder" ASC, "bookSlug" ASC'
        ).fetchall()

        global_row = conn.execute(
            """
            SELECT
              SUM(CASE WHEN "isMastered" = 1 THEN 1 ELSE 0 END) AS "totalMastered",
              SUM(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) THEN 1 ELSE 0 END) AS "globalLearningCount",
              SUM(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) AND "dueAt" > 0 AND "dueAt" <= ? THEN 1 ELSE 0 END) AS "globalDueCount",
              MIN(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) AND "dueAt" > ? THEN "dueAt" ELSE NULL END) AS "nextDueAt"
            FROM "WordMemory"
            """,
            (now, now),
        ).fetchone()

        today_start_sec = study_day_index(now) * 86400 - STUDY_DAY_OFFSET_SEC
        today_row = conn.execute(
            """
            SELECT COUNT(DISTINCT "wordSlug") AS "todayDone"
            FROM "ReviewLog"
            WHERE "reviewedAt" >= ?
              AND "rating" NOT IN ('unmaster', 'enqueue')
            """,
            (today_start_sec,),
        ).fetchone()
        today_done = int((today_row["todayDone"] if today_row else 0) or 0)
        return count_rows, star_rows, global_row, today_done

    def _build_books_payload(
        self,
        count_rows: list[sqlite3.Row],
        star_rows: list[sqlite3.Row],
        global_row: sqlite3.Row | None,
        today_done: int = 0,
    ) -> dict[str, Any]:
        counts_map = {
            row["bookSlug"]: (
                int(row["masteredCount"] or 0),
                int(row["dueCount"] or 0),
                int(row["learningCount"] or 0),
            )
            for row in count_rows
        }
        books = []
        for b in self.server.books_catalog:
            mastered_c, due_c, learning_c = counts_map.get(b["slug"], (0, 0, 0))
            books.append(
                {
                    **b,
                    "masteredCount": mastered_c,
                    "dueCount": due_c,
                    "learningCount": learning_c,
                }
            )
        raw_next_due = global_row["nextDueAt"] if global_row else None
        return {
            "books": books,
            "starBooks": [r["bookSlug"] for r in star_rows],
            "globalDueCount": int((global_row["globalDueCount"] if global_row else 0) or 0),
            "globalLearningCount": int((global_row["globalLearningCount"] if global_row else 0) or 0),
            "totalMastered": int((global_row["totalMastered"] if global_row else 0) or 0),
            "todayDone": int(today_done),
            "nextDueAt": int(raw_next_due) if raw_next_due is not None else None,
        }

    def _word_row_to_item(self, row: sqlite3.Row, include_book_name: bool = False) -> dict[str, Any]:
        item: dict[str, Any] = {
            "id": int(row["id"]),
            "slug": row["slug"],
            "word": row["word"],
            "displayWord": row["displayWord"],
            "ipa": row["ipa"],
            "cefr": row["cefr"],
            "gender": row["gender"],
            "posLabel": row["posLabel"],
            "previewZh": row["previewZh"],
            "audioUrl": row["audioPath"],
            "hasImage": bool(row["imagePath"]),
            "isBelgium": bool(row["isBelgium"]),
            "memory": {
                "isMastered": bool(row["m_isMastered"] or 0),
                "fsrsState": int(row["m_fsrsState"] or 0),
                "dueAt": int(row["m_dueAt"] or 0),
                "stability": float(row["m_stability"] or 0.0),
            },
        }
        if include_book_name and row["bookName"]:
            item["bookName"] = row["bookName"]
        return item

    def _fetch_word_detail_raw(
        self, conn: sqlite3.Connection, slug: str
    ) -> tuple[dict[str, Any] | None, sqlite3.Row | None]:
        cached_static = self.server.get_cached_word(slug)
        if cached_static is not None:
            mem_row = conn.execute(
                'SELECT * FROM "WordMemory" WHERE "wordSlug" = ?',
                (slug,),
            ).fetchone()
            return cached_static, mem_row

        row = conn.execute(
            """
            SELECT
              w."id",
              w."slug",
              w."word",
              w."displayWord",
              w."ipa",
              w."cefr",
              w."gender",
              w."posLabel",
              w."previewZh",
              w."sensesJson",
              w."formsJson",
              w."examplesJson",
              w."conjugationsJson",
              w."tip",
              w."enNote",
              w."audioPath",
              w."imagePath",
              w."isBelgium",
              m."wordSlug" AS "m_wordSlug",
              m."isMastered" AS "m_isMastered",
              m."fsrsState" AS "m_fsrsState",
              m."step" AS "m_step",
              m."dueAt" AS "m_dueAt",
              m."stability" AS "m_stability",
              m."difficulty" AS "m_difficulty",
              m."elapsedDays" AS "m_elapsedDays",
              m."scheduledDays" AS "m_scheduledDays",
              m."reps" AS "m_reps",
              m."lapses" AS "m_lapses",
              m."lastReviewedAt" AS "m_lastReviewedAt",
              m."version" AS "m_version"
            FROM "Word" w
            LEFT JOIN "WordMemory" m ON m."wordSlug" = w."slug"
            WHERE w."slug" = ?
            """,
            (slug,),
        ).fetchone()
        return None, row

    def _build_word_detail(
        self,
        slug: str,
        cached_static: dict[str, Any] | None,
        row: sqlite3.Row | None,
        now: int,
    ) -> dict[str, Any] | None:
        if cached_static is not None:
            mem = memory_row_to_state(row)
            return {
                **cached_static,
                "memory": memory_payload(mem),
                "previews": build_previews(mem, now),
            }
        if row is None:
            return None
        static_payload = {
            "id": int(row["id"]),
            "slug": row["slug"],
            "word": row["word"],
            "displayWord": row["displayWord"],
            "ipa": row["ipa"],
            "cefr": row["cefr"],
            "gender": row["gender"],
            "posLabel": row["posLabel"],
            "previewZh": row["previewZh"],
            "senses": parse_json_field(row["sensesJson"]),
            "forms": parse_json_field(row["formsJson"]),
            "examples": parse_json_field(row["examplesJson"]),
            "conjugations": parse_json_field(row["conjugationsJson"]),
            "tip": row["tip"],
            "enNote": row["enNote"],
            "audioUrl": row["audioPath"],
            "imageUrl": row["imagePath"],
            "isBelgium": bool(row["isBelgium"]),
        }
        self.server.put_cached_word(slug, static_payload)
        mem = memory_from_row(row)
        return {
            **static_payload,
            "memory": memory_payload(mem),
            "previews": build_previews(mem, now),
        }

    def _handle_bootstrap(self, query: dict[str, list[str]], head_only: bool) -> None:
        if not self._is_authenticated():
            self._send_json(200, {"authenticated": False}, head_only=head_only)
            return

        last_book = (query.get("lastBook", [""])[0] or "").strip()
        include_detail = (query.get("includeDetail", ["0"])[0] or "0").strip() == "1"
        now = int(time.time())
        catalog_slugs = {b["slug"] for b in self.server.books_catalog}

        word_rows: list[sqlite3.Row] = []
        first_slug = ""
        cached_detail_static: dict[str, Any] | None = None
        detail_row: sqlite3.Row | None = None

        with self.server.db_pool.connection() as conn:
            in_tx = False
            try:
                conn.execute("BEGIN;")
                in_tx = True
                count_rows, star_rows, global_row, today_done = self._fetch_books_rows(conn, now)
                star_books = [r["bookSlug"] for r in star_rows]
                if last_book and last_book in catalog_slugs:
                    active_book_slug = last_book
                elif star_books and star_books[0] in catalog_slugs:
                    active_book_slug = star_books[0]
                elif self.server.books_catalog:
                    active_book_slug = self.server.books_catalog[0]["slug"]
                else:
                    active_book_slug = ""

                if active_book_slug:
                    word_rows = conn.execute(
                        """
                        SELECT
                          w."id",
                          w."slug",
                          w."word",
                          w."displayWord",
                          w."ipa",
                          w."cefr",
                          w."gender",
                          w."posLabel",
                          w."previewZh",
                          w."audioPath",
                          w."imagePath",
                          w."isBelgium",
                          m."isMastered" AS "m_isMastered",
                          m."fsrsState" AS "m_fsrsState",
                          m."dueAt" AS "m_dueAt",
                          m."stability" AS "m_stability"
                        FROM "BookWord" bw
                        JOIN "Word" w ON w."slug" = bw."wordSlug"
                        LEFT JOIN "WordMemory" m ON m."wordSlug" = w."slug"
                        WHERE bw."bookSlug" = ?
                        ORDER BY bw."sortOrder" ASC, w."id" ASC
                        LIMIT ?
                        """,
                        (active_book_slug, PAGE_SIZE + 1),
                    ).fetchall()

                if include_detail and word_rows:
                    first_slug = word_rows[0]["slug"]
                    cached_detail_static, detail_row = self._fetch_word_detail_raw(conn, first_slug)

                conn.execute("COMMIT;")
                in_tx = False
            except Exception:
                if in_tx:
                    conn.execute("ROLLBACK;")
                raise

        books_payload = self._build_books_payload(count_rows, star_rows, global_row, today_done)
        has_more = len(word_rows) > PAGE_SIZE
        words = [self._word_row_to_item(r) for r in word_rows[:PAGE_SIZE]]
        first_detail = (
            self._build_word_detail(first_slug, cached_detail_static, detail_row, now)
            if include_detail and first_slug
            else None
        )
        self._send_json(
            200,
            {
                "authenticated": True,
                "serverNow": now,
                "activeBookSlug": active_book_slug,
                **books_payload,
                "words": words,
                "nextCursor": PAGE_SIZE if has_more else None,
                "firstDetail": first_detail,
            },
            head_only=head_only,
        )

    def _handle_get_books(self, head_only: bool) -> None:
        if not self._require_auth(head_only=head_only):
            return
        now = int(time.time())
        with self.server.db_pool.connection() as conn:
            count_rows, star_rows, global_row, today_done = self._fetch_books_rows(conn, now)

        self._send_json(
            200,
            self._build_books_payload(count_rows, star_rows, global_row, today_done),
            head_only=head_only,
        )

    def _handle_star_books(self) -> None:
        if not self._require_auth():
            return
        data, err = self._read_json_body()
        if err is not None or data is None:
            self._send_json(400, {"error": err or "请求格式不正确"})
            return
        book_slugs = data.get("bookSlugs")
        if not isinstance(book_slugs, list):
            self._send_json(400, {"error": "bookSlugs 必须是数组"})
            return

        now = int(time.time())
        if len(book_slugs) == 0:
            with self.server.db_pool.connection() as conn:
                in_tx = False
                try:
                    conn.execute("BEGIN IMMEDIATE;")
                    in_tx = True
                    conn.execute('DELETE FROM "StarBook"')
                    conn.execute("COMMIT;")
                    in_tx = False
                except Exception:
                    if in_tx:
                        conn.execute("ROLLBACK;")
                    raise
            self._send_json(200, {"starBooks": []})
            return

        ordered: list[str] = []
        seen: set[str] = set()
        for item in book_slugs:
            if not isinstance(item, str) or not item or item != item.strip():
                self._send_json(400, {"error": "包含无效或空白的词书标识"})
                return
            if item not in seen:
                seen.add(item)
                ordered.append(item)

        invalid_slug = False
        with self.server.db_pool.connection() as conn:
            placeholders = ",".join("?" for _ in ordered)
            existing_rows = conn.execute(
                f'SELECT "slug" FROM "Book" WHERE "slug" IN ({placeholders})',
                tuple(ordered),
            ).fetchall()
            existing = {r["slug"] for r in existing_rows}
            if any(slug not in existing for slug in ordered):
                invalid_slug = True
            else:
                in_tx = False
                try:
                    conn.execute("BEGIN IMMEDIATE;")
                    in_tx = True
                    conn.execute('DELETE FROM "StarBook"')
                    conn.executemany(
                        'INSERT INTO "StarBook" ("bookSlug", "sortOrder", "updatedAt") VALUES (?, ?, ?)',
                        [(slug, idx, now) for idx, slug in enumerate(ordered)],
                    )
                    conn.execute("COMMIT;")
                    in_tx = False
                except Exception:
                    if in_tx:
                        conn.execute("ROLLBACK;")
                    raise

        if invalid_slug:
            self._send_json(400, {"error": "包含不存在的词书标识"})
            return
        self._send_json(200, {"starBooks": ordered})

    def _handle_get_words(self, query: dict[str, list[str]], head_only: bool) -> None:
        if not self._require_auth(head_only=head_only):
            return

        book = (query.get("book", [""])[0] or "").strip()
        tab = (query.get("tab", ["all"])[0] or "all").strip()
        scope = (query.get("scope", ["book"])[0] or "book").strip()
        due_mode = (query.get("dueMode", ["due"])[0] or "due").strip()
        raw_cursor = (query.get("cursor", ["0"])[0] or "0").strip()
        raw_limit = (query.get("limit", [str(PAGE_SIZE)])[0] or str(PAGE_SIZE)).strip()
        kw = (query.get("q", [""])[0] or "").strip()

        if tab not in VALID_TABS:
            tab = "all"
        if scope not in ("book", "all"):
            scope = "book"
        if due_mode not in ("due", "queue"):
            due_mode = "due"
        try:
            cursor = int(raw_cursor)
            page_limit = int(raw_limit)
        except ValueError:
            self._send_json(400, {"error": "分页参数无效"}, head_only=head_only)
            return
        if cursor < 0 or cursor > 1_000_000:
            self._send_json(400, {"error": "cursor 参数无效"}, head_only=head_only)
            return
        page_limit = max(1, min(300, page_limit))

        now = int(time.time())
        use_all_scope = scope == "all" or not book
        where_clauses: list[str] = []
        params: list[Any] = []

        if use_all_scope:
            from_sql = """
            FROM "Word" w
            LEFT JOIN "WordMemory" m ON m."wordSlug" = w."slug"
            """
            book_name_expr = """
            (
              SELECT b."name"
              FROM "BookWord" bw2
              JOIN "Book" b ON b."slug" = bw2."bookSlug"
              WHERE bw2."wordSlug" = w."slug"
              ORDER BY b."sortOrder" ASC, b."slug" ASC
              LIMIT 1
            ) AS "bookName"
            """
            base_order = 'w."id" ASC'
        else:
            from_sql = """
            FROM "BookWord" bw
            JOIN "Word" w ON w."slug" = bw."wordSlug"
            LEFT JOIN "WordMemory" m ON m."wordSlug" = w."slug"
            """
            book_name_expr = 'NULL AS "bookName"'
            where_clauses.append('bw."bookSlug" = ?')
            params.append(book)
            base_order = 'bw."sortOrder" ASC, w."id" ASC'

        order_params: list[Any] = []
        if tab == "new":
            where_clauses.append(
                'COALESCE(m."isMastered", 0) = 0 AND COALESCE(m."fsrsState", 0) = 0'
            )
        elif tab == "due":
            if due_mode == "queue":
                where_clauses.append(
                    'COALESCE(m."isMastered", 0) = 0 AND COALESCE(m."fsrsState", 0) IN (1, 2, 3)'
                )
            else:
                where_clauses.append(
                    'COALESCE(m."isMastered", 0) = 0 AND COALESCE(m."fsrsState", 0) IN (1, 2, 3) AND m."dueAt" > 0 AND m."dueAt" <= ?'
                )
                params.append(now)
        elif tab == "mastered":
            where_clauses.append('COALESCE(m."isMastered", 0) = 1')

        select_rank = '0 AS "searchRank"'
        if tab == "due":
            if due_mode == "queue":
                order_sql = f'CASE WHEN m."dueAt" > 0 AND m."dueAt" <= ? THEN 0 ELSE 1 END ASC, m."dueAt" ASC, {base_order}'
                order_params = [now]
            else:
                order_sql = 'm."dueAt" ASC, ' + base_order
        else:
            order_sql = base_order
        rank_params: list[Any] = []

        if kw:
            order_params = []
            if _CJK_RE.search(kw):
                kw_like = f"%{escape_like(kw)}%"
                where_clauses.append(
                    '(w."previewZh" LIKE ? ESCAPE \'\\\' OR w."sensesJson" LIKE ? ESCAPE \'\\\')'
                )
                params.extend([kw_like, kw_like])
                order_sql = f'CASE WHEN w."previewZh" LIKE ? ESCAPE \'\\\' THEN 0 ELSE 1 END ASC, {base_order}'
                order_params = [kw_like]
            else:
                kw_fold = fold_french(kw)
                if not kw_fold:
                    self._send_json(
                        200,
                        {"items": [], "nextCursor": None},
                        head_only=head_only,
                    )
                    return
                kw_escaped = escape_like(kw_fold)
                kw_prefix = f"{kw_escaped}%"
                kw_contains = f"%{kw_escaped}%"
                select_rank = """
                CASE
                  WHEN w."word" = ? THEN 0
                  WHEN w."wordFolded" = ? THEN 1
                  WHEN w."aliasFolded" != '' AND w."aliasFolded" = ? THEN 2
                  WHEN w."wordFolded" LIKE ? ESCAPE '\\' OR (w."aliasFolded" != '' AND w."aliasFolded" LIKE ? ESCAPE '\\') THEN 3
                  ELSE 4
                END AS "searchRank"
                """
                rank_params = [kw, kw_fold, kw_fold, kw_prefix, kw_prefix]
                where_clauses.append(
                    '(w."word" = ? OR w."wordFolded" LIKE ? ESCAPE \'\\\' OR (w."aliasFolded" != \'\' AND w."aliasFolded" LIKE ? ESCAPE \'\\\'))'
                )
                params.extend([kw, kw_contains, kw_contains])
                order_sql = '"searchRank" ASC, LENGTH(w."wordFolded") ASC, w."word" ASC'
                order_params = []

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        sql = f"""
            SELECT
              w."id",
              w."slug",
              w."word",
              w."displayWord",
              w."ipa",
              w."cefr",
              w."gender",
              w."posLabel",
              w."previewZh",
              w."audioPath",
              w."imagePath",
              w."isBelgium",
              m."isMastered" AS "m_isMastered",
              m."fsrsState" AS "m_fsrsState",
              m."dueAt" AS "m_dueAt",
              m."stability" AS "m_stability",
              {book_name_expr},
              {select_rank}
            {from_sql}
            {where_sql}
            ORDER BY {order_sql}
            LIMIT ? OFFSET ?
        """
        full_params = [*rank_params, *params, *order_params, page_limit + 1, cursor]

        with self.server.db_pool.connection() as conn:
            rows = conn.execute(sql, tuple(full_params)).fetchall()

        has_more = len(rows) > page_limit
        items = [self._word_row_to_item(r, include_book_name=use_all_scope) for r in rows[:page_limit]]
        next_cursor = cursor + page_limit if has_more else None
        self._send_json(
            200,
            {"items": items, "nextCursor": next_cursor},
            head_only=head_only,
        )

    def _handle_get_word(self, slug: str, head_only: bool) -> None:
        if not self._require_auth(head_only=head_only):
            return
        now = int(time.time())
        with self.server.db_pool.connection() as conn:
            cached_static, row = self._fetch_word_detail_raw(conn, slug)

        detail = self._build_word_detail(slug, cached_static, row, now)
        if detail is None:
            self._send_json(404, {"error": "词条不存在"}, head_only=head_only)
            return
        self._send_json(200, detail, head_only=head_only)

    def _handle_review(self, slug: str) -> None:
        if not self._require_auth():
            return
        data, err = self._read_json_body()
        if err is not None or data is None:
            self._send_json(400, {"error": err or "请求格式不正确"})
            return
        rating = data.get("rating")
        request_id = data.get("requestId")
        if not isinstance(rating, str) or rating not in VALID_RATINGS:
            self._send_json(400, {"error": "rating 参数无效"})
            return
        if not isinstance(request_id, str) or not (1 <= len(request_id.strip()) <= 128):
            self._send_json(400, {"error": "requestId 参数无效"})
            return
        request_id = request_id.strip()
        raw_dur = data.get("durationSec")
        if raw_dur is None:
            dur_sec = 0
        elif isinstance(raw_dur, bool) or not isinstance(raw_dur, (int, float)):
            self._send_json(400, {"error": "durationSec 参数无效"})
            return
        elif isinstance(raw_dur, float) and (math.isnan(raw_dur) or math.isinf(raw_dur)):
            self._send_json(400, {"error": "durationSec 参数无效"})
            return
        else:
            dur_sec = max(0, min(300, int(raw_dur)))

        now = int(time.time())
        result_status = 200
        error_msg = ""
        result_mem: MemoryState | None = None
        undo_payload: dict[str, Any] | None = None

        with self.server.db_pool.connection() as conn:
            in_tx = False
            try:
                conn.execute("BEGIN IMMEDIATE;")
                in_tx = True
                word_row = conn.execute(
                    'SELECT "slug" FROM "Word" WHERE "slug" = ?',
                    (slug,),
                ).fetchone()
                if word_row is None:
                    conn.execute("ROLLBACK;")
                    in_tx = False
                    result_status = 404
                    error_msg = "词条不存在"
                else:
                    existing_log = conn.execute(
                        'SELECT "wordSlug", "rating" FROM "ReviewLog" WHERE "requestId" = ?',
                        (request_id,),
                    ).fetchone()
                    if existing_log is not None:
                        if existing_log["wordSlug"] != slug or existing_log["rating"] != rating:
                            conn.execute("ROLLBACK;")
                            in_tx = False
                            result_status = 409
                            error_msg = "requestId 已被其他词条或评分使用"
                        else:
                            mem_row = conn.execute(
                                'SELECT * FROM "WordMemory" WHERE "wordSlug" = ?',
                                (slug,),
                            ).fetchone()
                            conn.execute("COMMIT;")
                            in_tx = False
                            result_mem = memory_row_to_state(mem_row)
                    else:
                        mem_row = conn.execute(
                            'SELECT * FROM "WordMemory" WHERE "wordSlug" = ?',
                            (slug,),
                        ).fetchone()
                        prev_memory_payload: dict[str, Any] | None = (
                            None
                            if mem_row is None
                            else {
                                "isMastered": int(mem_row["isMastered"]),
                                "fsrsState": int(mem_row["fsrsState"]),
                                "step": int(mem_row["step"]),
                                "dueAt": int(mem_row["dueAt"]),
                                "stability": float(mem_row["stability"]),
                                "difficulty": float(mem_row["difficulty"]),
                                "elapsedDays": int(mem_row["elapsedDays"]),
                                "scheduledDays": int(mem_row["scheduledDays"]),
                                "reps": int(mem_row["reps"]),
                                "lapses": int(mem_row["lapses"]),
                                "lastReviewedAt": int(mem_row["lastReviewedAt"]),
                                "version": int(mem_row["version"]),
                                "updatedAt": int(mem_row["updatedAt"]),
                            }
                        )
                        prev = memory_row_to_state(mem_row)
                        study_date = study_date_key(now)
                        today_start_sec = study_day_index(now) * 86400 - STUDY_DAY_OFFSET_SEC
                        applied_dur_sec = dur_sec if (dur_sec > 0 and rating != "unmaster") else 0
                        other_today_row = conn.execute(
                            """
                            SELECT 1 FROM "ReviewLog"
                            WHERE "wordSlug" = ?
                              AND "reviewedAt" >= ?
                              AND "rating" NOT IN ('unmaster', 'enqueue')
                              AND "requestId" != ?
                            LIMIT 1
                            """,
                            (slug, today_start_sec, request_id),
                        ).fetchone()
                        had_other_today_study = other_today_row is not None

                        if rating == "enqueue":
                            nxt = enqueue_memory(prev, now)
                        elif rating == "master":
                            keep_due = prev.due_at > now
                            nxt = MemoryState(
                                is_mastered=1,
                                fsrs_state=STATE_REVIEW,
                                step=0,
                                due_at=(
                                    prev.due_at
                                    if keep_due
                                    else next_study_day_start_sec(now, 30)
                                ),
                                stability=max(prev.stability, 30.0),
                                difficulty=prev.difficulty if prev.difficulty > 0 else 5.0,
                                elapsed_days=prev.elapsed_days,
                                scheduled_days=prev.scheduled_days if keep_due else 30,
                                reps=max(1, prev.reps),
                                lapses=prev.lapses,
                                last_reviewed_at=now,
                                version=prev.version + 1,
                            )
                        elif rating == "unmaster":
                            nxt = MemoryState(
                                is_mastered=0,
                                fsrs_state=0,
                                step=0,
                                due_at=0,
                                stability=0.0,
                                difficulty=0.0,
                                elapsed_days=0,
                                scheduled_days=0,
                                reps=prev.reps,
                                lapses=prev.lapses,
                                last_reviewed_at=0,
                                version=prev.version + 1,
                            )
                        else:
                            nxt = schedule(prev, rating, now)

                        conn.execute(
                            """
                            INSERT INTO "ReviewLog" (
                              "requestId", "wordSlug", "rating", "prevState", "nextState",
                              "prevMastered", "nextMastered", "scheduledDays", "reviewedAt"
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                request_id,
                                slug,
                                rating,
                                prev.fsrs_state,
                                nxt.fsrs_state,
                                prev.is_mastered,
                                nxt.is_mastered,
                                nxt.scheduled_days,
                                now,
                            ),
                        )
                        conn.execute(
                            """
                            INSERT INTO "WordMemory" (
                              "wordSlug", "isMastered", "fsrsState", "step", "dueAt",
                              "stability", "difficulty", "elapsedDays", "scheduledDays",
                              "reps", "lapses", "lastReviewedAt", "version", "updatedAt"
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            ON CONFLICT("wordSlug") DO UPDATE SET
                              "isMastered" = excluded."isMastered",
                              "fsrsState" = excluded."fsrsState",
                              "step" = excluded."step",
                              "dueAt" = excluded."dueAt",
                              "stability" = excluded."stability",
                              "difficulty" = excluded."difficulty",
                              "elapsedDays" = excluded."elapsedDays",
                              "scheduledDays" = excluded."scheduledDays",
                              "reps" = excluded."reps",
                              "lapses" = excluded."lapses",
                              "lastReviewedAt" = excluded."lastReviewedAt",
                              "version" = excluded."version",
                              "updatedAt" = excluded."updatedAt"
                            """,
                            (
                                slug,
                                nxt.is_mastered,
                                nxt.fsrs_state,
                                nxt.step,
                                nxt.due_at,
                                nxt.stability,
                                nxt.difficulty,
                                nxt.elapsed_days,
                                nxt.scheduled_days,
                                nxt.reps,
                                nxt.lapses,
                                nxt.last_reviewed_at,
                                nxt.version,
                                now,
                            ),
                        )
                        if applied_dur_sec > 0:
                            conn.execute(
                                """
                                INSERT INTO "StudyDaily" ("studyDate", "durationSec", "updatedAt")
                                VALUES (?, ?, ?)
                                ON CONFLICT("studyDate") DO UPDATE SET
                                  "durationSec" = "StudyDaily"."durationSec" + excluded."durationSec",
                                  "updatedAt" = excluded."updatedAt"
                                """,
                                (study_date, applied_dur_sec, now),
                            )
                        conn.execute("COMMIT;")
                        in_tx = False
                        result_mem = nxt
                        undo_payload = {
                            "wordSlug": slug,
                            "requestId": request_id,
                            "expectedVersion": nxt.version,
                            "studyDate": study_date,
                            "appliedDurationSec": applied_dur_sec,
                            "hadOtherTodayStudy": had_other_today_study,
                            "prevMemory": prev_memory_payload,
                        }
            except Exception:
                if in_tx:
                    conn.execute("ROLLBACK;")
                raise

        if result_status != 200 or result_mem is None:
            self._send_json(result_status, {"error": error_msg})
            return

        self._send_json(
            200,
            {
                "wordSlug": slug,
                "memory": memory_payload(result_mem),
                "previews": build_previews(result_mem, now),
                "undo": undo_payload,
            },
        )

    def _handle_undo(self, slug: str) -> None:
        if not self._require_auth():
            return
        data, err = self._read_json_body()
        if err is not None or data is None:
            self._send_json(400, {"error": err or "请求格式不正确"})
            return
        body_slug = data.get("wordSlug")
        if body_slug != slug:
            self._send_json(400, {"error": "wordSlug 与请求路径不一致"})
            return
        request_id = data.get("requestId")
        if not isinstance(request_id, str) or not (1 <= len(request_id.strip()) <= 128):
            self._send_json(400, {"error": "requestId 参数无效"})
            return
        request_id = request_id.strip()
        expected_version = data.get("expectedVersion")
        if (
            isinstance(expected_version, bool)
            or not isinstance(expected_version, int)
            or expected_version < 1
        ):
            self._send_json(400, {"error": "expectedVersion 参数无效"})
            return
        study_date = data.get("studyDate")
        if not isinstance(study_date, str) or date_key_to_day_index(study_date) is None:
            self._send_json(400, {"error": "studyDate 参数无效"})
            return
        raw_applied_dur = data.get("appliedDurationSec")
        if isinstance(raw_applied_dur, bool) or not isinstance(raw_applied_dur, (int, float)):
            self._send_json(400, {"error": "appliedDurationSec 参数无效"})
            return
        if math.isnan(raw_applied_dur) or math.isinf(raw_applied_dur):
            self._send_json(400, {"error": "appliedDurationSec 参数无效"})
            return
        applied_dur_sec = max(0, min(300, int(raw_applied_dur)))

        prev_memory, prev_err = _parse_undo_prev_memory(data.get("prevMemory"))
        if prev_err is not None:
            self._send_json(400, {"error": prev_err})
            return
        if prev_memory is not None and prev_memory["version"] >= expected_version:
            self._send_json(400, {"error": "prevMemory.version 参数无效"})
            return

        now = int(time.time())
        result_status = 200
        error_msg = ""
        restored_mem: MemoryState | None = None

        with self.server.db_pool.connection() as conn:
            in_tx = False
            try:
                conn.execute("BEGIN IMMEDIATE;")
                in_tx = True
                log_row = conn.execute(
                    'SELECT "requestId" FROM "ReviewLog" WHERE "requestId" = ? AND "wordSlug" = ?',
                    (request_id, slug),
                ).fetchone()
                mem_row = conn.execute(
                    'SELECT "version" FROM "WordMemory" WHERE "wordSlug" = ?',
                    (slug,),
                ).fetchone()
                if (
                    log_row is None
                    or mem_row is None
                    or int(mem_row["version"]) != expected_version
                ):
                    conn.execute("ROLLBACK;")
                    in_tx = False
                    result_status = 409
                    error_msg = "学习记录已在其他页面更新，无法撤销"
                else:
                    if prev_memory is None:
                        cur = conn.execute(
                            'DELETE FROM "WordMemory" WHERE "wordSlug" = ? AND "version" = ?',
                            (slug, expected_version),
                        )
                        if cur.rowcount != 1:
                            conn.execute("ROLLBACK;")
                            in_tx = False
                            result_status = 409
                            error_msg = "学习记录已在其他页面更新，无法撤销"
                        else:
                            restored_mem = MemoryState()
                    else:
                        cur = conn.execute(
                            """
                            UPDATE "WordMemory" SET
                              "isMastered" = ?,
                              "fsrsState" = ?,
                              "step" = ?,
                              "dueAt" = ?,
                              "stability" = ?,
                              "difficulty" = ?,
                              "elapsedDays" = ?,
                              "scheduledDays" = ?,
                              "reps" = ?,
                              "lapses" = ?,
                              "lastReviewedAt" = ?,
                              "version" = ?,
                              "updatedAt" = ?
                            WHERE "wordSlug" = ? AND "version" = ?
                            """,
                            (
                                prev_memory["isMastered"],
                                prev_memory["fsrsState"],
                                prev_memory["step"],
                                prev_memory["dueAt"],
                                prev_memory["stability"],
                                prev_memory["difficulty"],
                                prev_memory["elapsedDays"],
                                prev_memory["scheduledDays"],
                                prev_memory["reps"],
                                prev_memory["lapses"],
                                prev_memory["lastReviewedAt"],
                                prev_memory["version"],
                                prev_memory["updatedAt"],
                                slug,
                                expected_version,
                            ),
                        )
                        if cur.rowcount != 1:
                            conn.execute("ROLLBACK;")
                            in_tx = False
                            result_status = 409
                            error_msg = "学习记录已在其他页面更新，无法撤销"
                        else:
                            restored_mem = MemoryState(
                                is_mastered=prev_memory["isMastered"],
                                fsrs_state=prev_memory["fsrsState"],
                                step=prev_memory["step"],
                                due_at=prev_memory["dueAt"],
                                stability=prev_memory["stability"],
                                difficulty=prev_memory["difficulty"],
                                elapsed_days=prev_memory["elapsedDays"],
                                scheduled_days=prev_memory["scheduledDays"],
                                reps=prev_memory["reps"],
                                lapses=prev_memory["lapses"],
                                last_reviewed_at=prev_memory["lastReviewedAt"],
                                version=prev_memory["version"],
                            )

                    if in_tx:
                        conn.execute(
                            'DELETE FROM "ReviewLog" WHERE "requestId" = ? AND "wordSlug" = ?',
                            (request_id, slug),
                        )
                        if applied_dur_sec > 0:
                            conn.execute(
                                """
                                UPDATE "StudyDaily"
                                SET "durationSec" = MAX(0, "durationSec" - ?),
                                    "updatedAt" = ?
                                WHERE "studyDate" = ?
                                """,
                                (applied_dur_sec, now, study_date),
                            )
                        conn.execute("COMMIT;")
                        in_tx = False
            except Exception:
                if in_tx:
                    conn.execute("ROLLBACK;")
                raise

        if result_status != 200 or restored_mem is None:
            self._send_json(result_status, {"error": error_msg})
            return

        self._send_json(
            200,
            {
                "wordSlug": slug,
                "memory": memory_payload(restored_mem),
                "previews": build_previews(restored_mem, now),
            },
        )

    def _handle_get_stats(self, head_only: bool) -> None:
        if not self._require_auth(head_only=head_only):
            return
        now = int(time.time())
        today_idx = study_day_index(now)
        today_str = study_day_index_to_date_key(today_idx)
        default_window_start_idx = today_idx - 185

        with self.server.db_pool.connection() as conn:
            in_tx = False
            try:
                conn.execute("BEGIN;")
                in_tx = True
                mem_row = conn.execute(
                    """
                    SELECT
                      SUM(CASE WHEN "isMastered" = 1 THEN 1 ELSE 0 END) AS "totalMastered",
                      SUM(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) THEN 1 ELSE 0 END) AS "totalLearning",
                      SUM(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) AND "dueAt" > 0 AND "dueAt" <= ? THEN 1 ELSE 0 END) AS "globalDueCount"
                    FROM "WordMemory"
                    """,
                    (now,),
                ).fetchone()

                day_rows = conn.execute(
                    """
                    WITH daily_words AS (
                      SELECT
                        strftime('%Y-%m-%d', "reviewedAt" + ?, 'unixepoch') AS "day",
                        "wordSlug",
                        COUNT(*) AS "actions"
                      FROM "ReviewLog"
                      WHERE "rating" NOT IN ('unmaster', 'enqueue')
                      GROUP BY "day", "wordSlug"
                    ),
                    marked AS (
                      SELECT
                        "day",
                        "actions",
                        MIN("day") OVER (PARTITION BY "wordSlug") AS "firstDay"
                      FROM daily_words
                    )
                    SELECT
                      "day",
                      COUNT(*) AS "count",
                      SUM(CASE WHEN "day" = "firstDay" THEN 1 ELSE 0 END) AS "newCount",
                      SUM("actions") AS "reviewActions"
                    FROM marked
                    GROUP BY "day"
                    ORDER BY "day" ASC
                    """,
                    (STUDY_DAY_OFFSET_SEC,),
                ).fetchall()

                dur_rows = conn.execute(
                    'SELECT "studyDate", "durationSec" FROM "StudyDaily" ORDER BY "studyDate" ASC'
                ).fetchall()

                conn.execute("COMMIT;")
                in_tx = False
            except Exception:
                if in_tx:
                    conn.execute("ROLLBACK;")
                raise

        log_map: dict[str, tuple[int, int, int]] = {}
        total_study_days = 0
        total_studied = 0
        total_review_actions = 0
        first_study_date: str | None = None
        for r in day_rows:
            day_str = r["day"]
            if not day_str:
                continue
            cnt = int(r["count"] or 0)
            new_cnt = int(r["newCount"] or 0)
            actions = int(r["reviewActions"] or 0)
            log_map[day_str] = (cnt, new_cnt, actions)
            if cnt > 0:
                total_study_days += 1
                if (
                    day_str <= today_str
                    and date_key_to_day_index(day_str) is not None
                    and (first_study_date is None or day_str < first_study_date)
                ):
                    first_study_date = day_str
            total_studied += new_cnt
            total_review_actions += actions

        dur_map: dict[str, int] = {}
        total_duration_sec = 0
        for r in dur_rows:
            d_str = r["studyDate"]
            if not d_str:
                continue
            dur = int(r["durationSec"] or 0)
            dur_map[d_str] = dur
            total_duration_sec += dur
            if (
                dur > 0
                and d_str <= today_str
                and date_key_to_day_index(d_str) is not None
                and (first_study_date is None or d_str < first_study_date)
            ):
                first_study_date = d_str

        series_start_idx = default_window_start_idx
        if first_study_date is not None:
            first_idx = date_key_to_day_index(first_study_date)
            if first_idx is not None:
                clamped_first_idx = min(today_idx, first_idx)
                series_start_idx = min(default_window_start_idx, clamped_first_idx)
        series_start_str = study_day_index_to_date_key(series_start_idx)
        running_cumulative = sum(
            new_cnt
            for d_str, (_, new_cnt, _) in log_map.items()
            if d_str < series_start_str
        )

        today_done, today_new, _ = log_map.get(today_str, (0, 0, 0))
        today_review = max(0, today_done - today_new)
        today_duration_sec = dur_map.get(today_str, 0)

        streak = 0
        cursor_idx = today_idx if today_done > 0 else today_idx - 1
        while log_map.get(study_day_index_to_date_key(cursor_idx), (0, 0, 0))[0] > 0:
            streak += 1
            cursor_idx -= 1

        days = []
        for idx in range(series_start_idx, today_idx + 1):
            d_str = study_day_index_to_date_key(idx)
            cnt, new_cnt, _ = log_map.get(d_str, (0, 0, 0))
            review_cnt = max(0, cnt - new_cnt)
            running_cumulative += new_cnt
            days.append(
                {
                    "date": d_str,
                    "count": cnt,
                    "newCount": new_cnt,
                    "reviewCount": review_cnt,
                    "durationSec": dur_map.get(d_str, 0),
                    "cumulativeCount": running_cumulative,
                }
            )

        self._send_json(
            200,
            {
                "totalMastered": int((mem_row["totalMastered"] if mem_row else 0) or 0),
                "totalStudied": total_studied,
                "totalReviewActions": total_review_actions,
                "totalLearning": int((mem_row["totalLearning"] if mem_row else 0) or 0),
                "globalDueCount": int((mem_row["globalDueCount"] if mem_row else 0) or 0),
                "todayReviewed": today_done,
                "todayDone": today_done,
                "todayNew": today_new,
                "todayReview": today_review,
                "todayDurationSec": today_duration_sec,
                "totalDurationSec": total_duration_sec,
                "totalStudyDays": total_study_days,
                "streakDays": streak,
                "firstStudyDate": first_study_date,
                "days": days,
            },
            head_only=head_only,
        )

    def _handle_dev_media(self, rel_raw: str, head_only: bool) -> None:
        if not self._is_authenticated():
            self._send_empty(401)
            return

        rel = unquote(rel_raw)
        if not rel or "\x00" in rel or "\\" in rel or rel.startswith("/"):
            self._send_empty(404)
            return

        media_root = self.server.config.media_dir
        target = (media_root / rel).resolve()
        if not target.is_relative_to(media_root) or not target.is_file():
            self._send_empty(404)
            return

        st = target.stat()
        file_size = st.st_size
        etag = f'W/"{st.st_mtime_ns:x}-{file_size:x}"'
        content_type = guess_content_type(target)
        cache_control = "private, max-age=86400"

        if etag_matches(self.headers.get("If-None-Match"), etag):
            try:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache_control)
                self.end_headers()
            except (BrokenPipeError, ConnectionResetError):
                return
            return

        range_header = self.headers.get("Range")
        if range_header:
            parsed = parse_byte_range(range_header, file_size)
            if parsed is None:
                self._send_empty(
                    416,
                    extra_headers={
                        "Content-Range": f"bytes */{file_size}",
                        "Accept-Ranges": "bytes",
                        "Cache-Control": "no-store",
                    },
                )
                return
            start, end = parsed
            length = end - start + 1
            try:
                self.send_response(206)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(length))
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache_control)
                self.end_headers()
                if not head_only:
                    with target.open("rb") as fh:
                        fh.seek(start)
                        remaining = length
                        while remaining > 0:
                            chunk = fh.read(min(65536, remaining))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                return
            return

        try:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(file_size))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            self.end_headers()
            if not head_only:
                with target.open("rb") as fh:
                    while True:
                        chunk = fh.read(65536)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            return

    def _handle_dev_static(self, raw_path: str, head_only: bool) -> None:
        rel = unquote(raw_path).lstrip("/")
        if "\x00" in rel or "\\" in rel:
            self._send_empty(404)
            return

        static_root = self.server.config.static_dir
        target = (static_root / rel).resolve() if rel else (static_root / "index.html").resolve()
        if not target.is_relative_to(static_root):
            self._send_empty(404)
            return

        if target.is_dir():
            target = (target / "index.html").resolve()
        if not target.is_relative_to(static_root):
            self._send_empty(404)
            return
        if not target.is_file():
            if "." not in Path(rel).name:
                target = (static_root / "index.html").resolve()
            if not target.is_relative_to(static_root) or not target.is_file():
                self._send_empty(404)
                return

        cache_control = (
            "no-cache"
            if target.name == "index.html"
            else "public, max-age=3600"
        )
        data = target.read_bytes()
        self._send_bytes(
            200,
            data,
            guess_content_type(target),
            extra_headers={"Cache-Control": cache_control},
            head_only=head_only,
        )


def main() -> None:
    config = AppConfig()
    if not config.db_path.is_file():
        raise RuntimeError(f"Database file not found: {config.db_path}")
    server = MotsHTTPServer((config.host, config.port), MotsRequestHandler, config)
    mode = "DEV" if config.dev_mode else "PROD"
    sys.stderr.write(f"mots-server listening on {config.host}:{config.port} ({mode})\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
