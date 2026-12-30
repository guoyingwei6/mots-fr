---
name: verify-mots-fr
description: Mots 法语词汇学习站（Python 3.12 标准库 + SQLite WAL + React 19）隔离构建、接口与媒体 Range 验收流程。
---

# Mots (`mots-fr`) 隔离验收

> **硬红线**：严禁提交 `*.db`、`*.db-shm`、`*.db-wal`、`.build/`、`wrangler.jsonc`、真实口令、Token 或 VPS IP。线上更新通过推送 `main` 触发 `.github/workflows/build-release.yml` 发布滚动 GitHub Release `latest-build`，由 VPS `deploy/mots-fr-autodeploy.timer`（每 2 分钟）执行 `deploy/mots-autodeploy.sh` 拉取校验并原子热更（VPS 免 Node.js）。

## Doctor
- 环境：后端纯 Python 3.12 标准库（无 `requirements.txt`）；前端锁文件为 `client/package-lock.json`（Node `>= 20`）。
- 预检与构建（对齐 `build-release.yml`，单独检查每个脚本）：
  ```bash
  set -eu
  python3 --version && node --version && npm --version
  python3 -m py_compile server/fold_french.py server/fsrs.py server/vps_server.py scripts/build_mots_dataset.py
  bash -n deploy/mots-backup.sh && bash -n deploy/mots-autodeploy.sh
  npm --prefix client ci
  (cd client && npx --no-install tsc --noEmit && npm run build)
  ```
- 线上外网非破坏探活（与下方本地隔离验收分开报告）：
  ```bash
  ( set -eu
    TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
    CODE="$(curl -sS --max-time 10 -o "$TMP" -w '%{http_code}' https://mots.guoyingwei.top/api/bootstrap)"
    test "$CODE" -eq 200
    python3 -c 'import json,sys; d=json.load(open(sys.argv[1],encoding="utf-8")); d.get("authenticated") is False or sys.exit(str(d))' "$TMP"
    echo "LIVE_BOOTSTRAP_OK"
  )
  ```

## Launch & Isolate / Drive / Teardown
须设 `DEV_MODE=1` 才由 Python 直出 `client/dist` 与 `/media/*` 且 HTTP Cookie 不加 `Secure`。同一子 shell 内执行（`trap` 自动停进程、等待退出并清理 `$STATE`）：
```bash
( set -eu
  STATE="$(mktemp -d)"; PID=""
  cleanup() {
    if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
      kill "$PID" 2>/dev/null || true
      wait "$PID" 2>/dev/null || true
    fi
    rm -rf "$STATE"
  }
  trap cleanup EXIT
  mkdir -p "$STATE/media/audio/word"
  printf 'ID3test-audio' > "$STATE/media/audio/word/test.mp3"
  python3 - "$STATE" <<'PY'
import sqlite3, sys, time
from pathlib import Path
state = Path(sys.argv[1])
conn = sqlite3.connect(state / "mots.db")
for p in ("migrations/0001_init.sql", "migrations/0002_study_daily.sql"):
    conn.executescript(Path(p).read_text(encoding="utf-8"))
now = int(time.time())
conn.execute('INSERT INTO "Book" ("slug","name","groupName","sortOrder","wordsCount") VALUES (?,?,?,?,?)', ("verify-book","验收词书","测试",0,1))
conn.execute('INSERT INTO "Word" ("slug","word","displayWord","wordFolded","previewZh","audioPath") VALUES (?,?,?,?,?,?)', ("bonjour-verify","bonjour","bonjour","bonjour","你好","/media/audio/word/test.mp3"))
conn.execute('INSERT INTO "BookWord" ("bookSlug","wordSlug","sortOrder") VALUES (?,?,?)', ("verify-book","bonjour-verify",0))
conn.execute('INSERT INTO "WordMemory" ("wordSlug","isMastered","fsrsState","dueAt","updatedAt") VALUES (?,?,?,?,?)', ("bonjour-verify",0,1,now-60,now))
conn.commit(); conn.close()
PY
  DEV_MODE=1 APP_PASSCODE=test-only-local MOTS_DB="$STATE/mots.db" \
  MOTS_MEDIA_DIR="$STATE/media" MOTS_STATIC_DIR=client/dist \
  MOTS_HOST=127.0.0.1 MOTS_PORT=18098 python3 server/vps_server.py \
  >"$STATE/server.log" 2>&1 & PID=$!
  ready=0
  for _ in $(seq 1 30); do
    kill -0 "$PID" 2>/dev/null || { cat "$STATE/server.log" >&2; exit 1; }
    if curl -fsS --max-time 2 http://127.0.0.1:18098/api/bootstrap >/dev/null 2>&1; then ready=1; break; fi
    sleep 0.1
  done
  test "$ready" -eq 1 || { cat "$STATE/server.log" >&2; exit 1; }
  test "$(curl -sS --max-time 10 -o "$STATE/b0.json" -w '%{http_code}' http://127.0.0.1:18098/api/bootstrap)" -eq 200
  python3 -c 'import json,sys; json.load(open(sys.argv[1],encoding="utf-8")).get("authenticated") is False or sys.exit("bootstrap auth mismatch")' "$STATE/b0.json"
  test "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' http://127.0.0.1:18098/api/books)" -eq 401
  test "$(curl -sS --max-time 10 -c "$STATE/cookies.txt" -H 'Content-Type: application/json' -d '{"passcode":"test-only-local"}' -o "$STATE/login.json" -w '%{http_code}' http://127.0.0.1:18098/api/auth/login)" -eq 200
  python3 -c 'import json,sys; json.load(open(sys.argv[1],encoding="utf-8")).get("authenticated") is True or sys.exit("login failed")' "$STATE/login.json"
  test "$(curl -sS --max-time 10 -b "$STATE/cookies.txt" -o "$STATE/books.json" -w '%{http_code}' http://127.0.0.1:18098/api/books)" -eq 200
  python3 -c 'import json,sys; any(b["slug"]=="verify-book" for b in json.load(open(sys.argv[1],encoding="utf-8"))["books"]) or sys.exit("missing verify-book")' "$STATE/books.json"
  test "$(curl -sS --max-time 10 -b "$STATE/cookies.txt" -o "$STATE/words.json" -w '%{http_code}' 'http://127.0.0.1:18098/api/words?tab=due&dueMode=queue')" -eq 200
  python3 -c 'import json,sys; any(w["slug"]=="bonjour-verify" for w in json.load(open(sys.argv[1],encoding="utf-8"))["items"]) or sys.exit("missing bonjour-verify")' "$STATE/words.json"
  test "$(curl -sS --max-time 10 -D "$STATE/r206.hdr" -o "$STATE/r206.bin" -b "$STATE/cookies.txt" -H 'Range: bytes=0-1' -w '%{http_code}' http://127.0.0.1:18098/media/audio/word/test.mp3)" -eq 206
  grep -qi '^Content-Range: bytes 0-1/13' "$STATE/r206.hdr"
  test "$(curl -sS --max-time 10 -D "$STATE/r416.hdr" -o /dev/null -b "$STATE/cookies.txt" -H 'Range: bytes=99-100' -w '%{http_code}' http://127.0.0.1:18098/media/audio/word/test.mp3)" -eq 416
  grep -qi '^Content-Range: bytes \*/13' "$STATE/r416.hdr"
  echo "LOCAL_VERIFY_OK"
)
```
- 移动视口目检（单独报告，勿与接口探针混同）：服务运行期间以 `390×844` 打开 `http://127.0.0.1:18098`，核查登录页与工作台无横向溢出或按钮裁切。
