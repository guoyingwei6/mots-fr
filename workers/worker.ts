import {
  buildPreviews,
  emptyMemory,
  enqueueMemory,
  schedule,
  STATE_NEW,
  STATE_REVIEW,
  type FsrsRating,
  type MemoryState,
} from "./fsrs";

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

interface R2ObjectBody {
  size: number;
  httpEtag?: string;
  httpMetadata?: { contentType?: string };
  body: ReadableStream;
  range?: { offset: number; length: number };
}

interface R2Bucket {
  get(
    key: string,
    options?: { range?: { offset: number; length: number } | { suffix: number } },
  ): Promise<R2ObjectBody | null>;
  head(key: string): Promise<{ size: number; httpMetadata?: { contentType?: string } } | null>;
}

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS?: AssetsBinding;
  APP_PASSCODE: string;
  DEV_MODE?: string;
}

const SESSION_COOKIE = "mots_session";
const SESSION_TTL_SECONDS = 365 * 86400;
const RATE_WINDOW_MS = 600_000;
const RATE_MAX_FAILURES = 10;
const PAGE_SIZE = 30;
const MAX_BODY_BYTES = 65_536;
const CJK_RE = /[\u4e00-\u9fff]/;
const APOSTROPHE_RE = /[\u2018\u2019\u02bc\u2032]/g;
const COMBINING_RE = /\p{Mn}/gu;
const WHITESPACE_RE = /\s+/g;
const RANGE_RE = /^bytes=(\d*)-(\d*)$/;
const VALID_RATINGS = new Set(["again", "hard", "good", "enqueue", "master", "unmaster"]);
const VALID_TABS = new Set(["all", "new", "due", "mastered"]);
const WORD_LRU_LIMIT = 256;

interface BookCatalogItem {
  slug: string;
  name: string;
  groupName: string;
  summary: string;
  sortOrder: number;
  wordsCount: number;
}

let cachedBooksCatalog: BookCatalogItem[] | null = null;
const wordStaticLru = new Map<string, Record<string, unknown>>();

function lruGetWord(slug: string): Record<string, unknown> | undefined {
  const hit = wordStaticLru.get(slug);
  if (!hit) return undefined;
  wordStaticLru.delete(slug);
  wordStaticLru.set(slug, hit);
  return hit;
}

function lruSetWord(slug: string, val: Record<string, unknown>): void {
  if (wordStaticLru.has(slug)) {
    wordStaticLru.delete(slug);
  } else if (wordStaticLru.size >= WORD_LRU_LIMIT) {
    const oldest = wordStaticLru.keys().next().value;
    if (oldest !== undefined) wordStaticLru.delete(oldest);
  }
  wordStaticLru.set(slug, val);
}

// Best-effort per-isolate rate limiter; pair with a Cloudflare WAF Rate Limiting rule on /api/auth/login.
const failureMap = new Map<string, number[]>();

const MIME_BY_EXT: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function foldFrench(value: string): string {
  if (!value) return "";
  return value
    .toLowerCase()
    .replace(APOSTROPHE_RE, "'")
    .replaceAll("œ", "oe")
    .replaceAll("æ", "ae")
    .normalize("NFD")
    .replace(COMBINING_RE, "")
    .replace(WHITESPACE_RE, " ")
    .trim();
}

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function constantTimeEqualUtf8(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function parseSessionToken(cookieHeader: string | null): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === SESSION_COOKIE) {
      return part.slice(idx + 1).trim();
    }
  }
  return "";
}

function makeCookie(value: string, maxAge: number, devMode: boolean): string {
  const parts = [
    `${SESSION_COOKIE}=${value}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (!devMode) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
  headOnly = false,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  return new Response(headOnly ? null : JSON.stringify(body), { status, headers });
}

function emptyResponse(status: number, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  return new Response(null, { status, headers });
}

function clientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Real-IP") ||
    "unknown"
  ).trim();
}

function isLimited(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const arr = (failureMap.get(ip) ?? []).filter((t) => t > cutoff);
  if (arr.length === 0) {
    failureMap.delete(ip);
    return false;
  }
  failureMap.set(ip, arr);
  return arr.length >= RATE_MAX_FAILURES;
}

function recordFailure(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const arr = (failureMap.get(ip) ?? []).filter((t) => t > cutoff);
  arr.push(now);
  failureMap.set(ip, arr);
  return arr.length > RATE_MAX_FAILURES;
}

async function readJsonBody(
  request: Request,
): Promise<{ data: Record<string, unknown> | null; error: string | null }> {
  const lenHeader = request.headers.get("Content-Length");
  if (lenHeader && Number(lenHeader) > MAX_BODY_BYTES) {
    return { data: null, error: "请求体过大" };
  }
  let rawBytes: Uint8Array;
  if (!request.body) {
    rawBytes = new Uint8Array(0);
  } else {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > MAX_BODY_BYTES) {
          await reader.cancel();
          return { data: null, error: "请求体过大" };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    rawBytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      rawBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
  } catch {
    return { data: null, error: "请求格式不正确" };
  }
  try {
    const parsed = JSON.parse(text || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { data: null, error: "请求格式不正确" };
    }
    return { data: parsed as Record<string, unknown>, error: null };
  } catch {
    return { data: null, error: "请求格式不正确" };
  }
}

async function isAuthenticated(request: Request, env: Env): Promise<boolean> {
  const token = parseSessionToken(request.headers.get("Cookie"));
  if (!token) return false;
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare('SELECT "expiresAt" FROM "Session" WHERE "token" = ?')
    .bind(token)
    .first<{ expiresAt: number }>();
  if (!row) return false;
  if (Number(row.expiresAt) <= now) {
    await env.DB.prepare('DELETE FROM "Session" WHERE "token" = ?').bind(token).run();
    return false;
  }
  return true;
}

function rowToMemory(row: Record<string, unknown> | null, prefixed = false): MemoryState {
  if (!row) return emptyMemory();
  const key = (name: string) => (prefixed ? `m_${name}` : name);
  if (prefixed && row[key("wordSlug")] == null) return emptyMemory();
  return {
    isMastered: Number(row[key("isMastered")] ?? 0),
    fsrsState: Number(row[key("fsrsState")] ?? 0),
    step: Number(row[key("step")] ?? 0),
    dueAt: Number(row[key("dueAt")] ?? 0),
    stability: Number(row[key("stability")] ?? 0),
    difficulty: Number(row[key("difficulty")] ?? 0),
    elapsedDays: Number(row[key("elapsedDays")] ?? 0),
    scheduledDays: Number(row[key("scheduledDays")] ?? 0),
    reps: Number(row[key("reps")] ?? 0),
    lapses: Number(row[key("lapses")] ?? 0),
    lastReviewedAt: Number(row[key("lastReviewedAt")] ?? 0),
    version: Number(row[key("version")] ?? 0),
  };
}

function memoryPayload(mem: MemoryState) {
  return {
    isMastered: Boolean(mem.isMastered),
    fsrsState: mem.fsrsState,
    step: mem.step,
    dueAt: mem.dueAt,
    stability: mem.stability,
    difficulty: mem.difficulty,
    reps: mem.reps,
    lapses: mem.lapses,
  };
}

function mediaContentType(key: string, r2Type?: string): string {
  if (r2Type) return r2Type;
  const dot = key.lastIndexOf(".");
  if (dot !== -1) {
    const mapped = MIME_BY_EXT[key.slice(dot).toLowerCase()];
    if (mapped) return mapped;
  }
  return "application/octet-stream";
}

function parseRangeHeader(
  header: string,
  size: number,
): { offset: number; length: number; end: number } | null {
  const m = RANGE_RE.exec(header.trim());
  if (!m || size <= 0) return null;
  const [, startStr, endStr] = m;
  if (!startStr && !endStr) return null;
  if (!startStr) {
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return null;
    const start = Math.max(0, size - suffix);
    return { offset: start, length: size - start, end: size - 1 };
  }
  const start = Number(startStr);
  if (!Number.isInteger(start) || start >= size) return null;
  const end = endStr ? Math.min(Number(endStr), size - 1) : size - 1;
  if (!Number.isInteger(end) || end < start) return null;
  return { offset: start, length: end - start + 1, end };
}

async function handleMedia(request: Request, env: Env, rawKey: string, headOnly: boolean) {
  if (!(await isAuthenticated(request, env))) {
    return emptyResponse(401);
  }
  let key: string;
  try {
    key = decodeURIComponent(rawKey);
  } catch {
    return emptyResponse(404);
  }
  if (
    !key ||
    key.startsWith("/") ||
    key.includes("\\") ||
    key.includes("\0") ||
    key.split("/").some((seg) => seg === "..")
  ) {
    return emptyResponse(404);
  }

  const meta = await env.MEDIA.head(key);
  if (!meta) return emptyResponse(404);
  const size = meta.size;
  const contentType = mediaContentType(key, meta.httpMetadata?.contentType);
  const rangeHeader = request.headers.get("Range");

  if (rangeHeader) {
    const parsed = parseRangeHeader(rangeHeader, size);
    if (!parsed) {
      return new Response(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${size}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
        },
      });
    }
    const headers = new Headers({
      "Content-Type": contentType,
      "Content-Length": String(parsed.length),
      "Content-Range": `bytes ${parsed.offset}-${parsed.end}/${size}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=86400",
    });
    if (headOnly) {
      return new Response(null, { status: 206, headers });
    }
    const obj = await env.MEDIA.get(key, {
      range: { offset: parsed.offset, length: parsed.length },
    });
    if (!obj) return emptyResponse(404);
    return new Response(obj.body, { status: 206, headers });
  }

  const headers = new Headers({
    "Content-Type": contentType,
    "Content-Length": String(size),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=86400",
  });
  if (headOnly) {
    return new Response(null, { status: 200, headers });
  }
  const obj = await env.MEDIA.get(key);
  if (!obj) return emptyResponse(404);
  return new Response(obj.body, { status: 200, headers });
}

function utc8DateString(epochSeconds: number): string {
  return new Date((epochSeconds + 28800) * 1000).toISOString().slice(0, 10);
}

function shiftDateString(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

async function getBooksCatalog(env: Env): Promise<BookCatalogItem[]> {
  if (cachedBooksCatalog) return cachedBooksCatalog;
  const catRes = await env.DB.prepare(`
    SELECT b."slug", b."name", b."groupName", b."summary", b."sortOrder",
           COUNT(bw."wordSlug") AS "wordsCount"
    FROM "Book" b
    LEFT JOIN "BookWord" bw ON bw."bookSlug" = b."slug"
    GROUP BY b."slug"
    ORDER BY b."sortOrder" ASC, b."slug" ASC
  `).all<Record<string, unknown>>();
  cachedBooksCatalog = catRes.results.map((r) => ({
    slug: String(r.slug),
    name: String(r.name),
    groupName: String(r.groupName),
    summary: String(r.summary),
    sortOrder: Number(r.sortOrder),
    wordsCount: Number(r.wordsCount ?? 0),
  }));
  return cachedBooksCatalog;
}

async function fetchBooksSnapshot(env: Env, now: number) {
  const [catalog, countsRes, starsRes, globalRes] = await Promise.all([
    getBooksCatalog(env),
    env.DB.prepare(`
      SELECT
        bw."bookSlug" AS "bookSlug",
        SUM(CASE WHEN m."isMastered" = 1 THEN 1 ELSE 0 END) AS "masteredCount",
        SUM(CASE WHEN m."isMastered" = 0 AND m."fsrsState" IN (1, 2, 3) THEN 1 ELSE 0 END) AS "learningCount",
        SUM(CASE WHEN m."isMastered" = 0 AND m."fsrsState" IN (1, 2, 3) AND m."dueAt" > 0 AND m."dueAt" <= ? THEN 1 ELSE 0 END) AS "dueCount"
      FROM "WordMemory" m
      CROSS JOIN "BookWord" bw ON bw."wordSlug" = m."wordSlug"
      GROUP BY bw."bookSlug"
    `)
      .bind(now)
      .all<Record<string, unknown>>(),
    env.DB.prepare('SELECT "bookSlug" FROM "StarBook" ORDER BY "sortOrder" ASC, "bookSlug" ASC').all<{
      bookSlug: string;
    }>(),
    env.DB.prepare(`
      SELECT
        SUM(CASE WHEN "isMastered" = 1 THEN 1 ELSE 0 END) AS "totalMastered",
        SUM(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) THEN 1 ELSE 0 END) AS "globalLearningCount",
        SUM(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) AND "dueAt" > 0 AND "dueAt" <= ? THEN 1 ELSE 0 END) AS "globalDueCount",
        MIN(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) AND "dueAt" > ? THEN "dueAt" ELSE NULL END) AS "nextDueAt"
      FROM "WordMemory"
    `)
      .bind(now, now)
      .first<{
        totalMastered: number | null;
        globalLearningCount: number | null;
        globalDueCount: number | null;
        nextDueAt: number | null;
      }>(),
  ]);

  const countsMap = new Map<string, { masteredCount: number; dueCount: number; learningCount: number }>();
  for (const r of countsRes.results) {
    countsMap.set(String(r.bookSlug), {
      masteredCount: Number(r.masteredCount ?? 0),
      dueCount: Number(r.dueCount ?? 0),
      learningCount: Number(r.learningCount ?? 0),
    });
  }

  return {
    books: catalog.map((b) => {
      const c = countsMap.get(b.slug);
      return {
        ...b,
        masteredCount: c?.masteredCount ?? 0,
        dueCount: c?.dueCount ?? 0,
        learningCount: c?.learningCount ?? 0,
      };
    }),
    starBooks: starsRes.results.map((r) => r.bookSlug),
    globalDueCount: Number(globalRes?.globalDueCount ?? 0),
    globalLearningCount: Number(globalRes?.globalLearningCount ?? 0),
    totalMastered: Number(globalRes?.totalMastered ?? 0),
    nextDueAt: globalRes?.nextDueAt != null ? Number(globalRes.nextDueAt) : null,
  };
}

function rowToWordItem(r: Record<string, unknown>, includeBookName = false): Record<string, unknown> {
  const item: Record<string, unknown> = {
    id: Number(r.id),
    slug: String(r.slug),
    word: String(r.word),
    displayWord: String(r.displayWord),
    ipa: String(r.ipa),
    cefr: String(r.cefr),
    gender: String(r.gender),
    posLabel: String(r.posLabel),
    previewZh: String(r.previewZh),
    audioUrl: String(r.audioPath),
    hasImage: Boolean(r.imagePath),
    isBelgium: Boolean(r.isBelgium),
    memory: {
      isMastered: Boolean(r.m_isMastered ?? 0),
      fsrsState: Number(r.m_fsrsState ?? 0),
      dueAt: Number(r.m_dueAt ?? 0),
      stability: Number(r.m_stability ?? 0),
    },
  };
  if (includeBookName && r.bookName) {
    item.bookName = String(r.bookName);
  }
  return item;
}

async function fetchWordDetail(
  env: Env,
  slug: string,
  now: number,
): Promise<Record<string, unknown> | null> {
  const cachedStatic = lruGetWord(slug);
  if (cachedStatic) {
    const memRow = await env.DB.prepare('SELECT * FROM "WordMemory" WHERE "wordSlug" = ?')
      .bind(slug)
      .first<Record<string, unknown>>();
    const mem = rowToMemory(memRow);
    return {
      ...cachedStatic,
      memory: memoryPayload(mem),
      previews: buildPreviews(mem, now),
    };
  }
  const row = await env.DB.prepare(`
    SELECT
      w."id", w."slug", w."word", w."displayWord", w."ipa", w."cefr",
      w."gender", w."posLabel", w."previewZh", w."sensesJson", w."formsJson",
      w."examplesJson", w."conjugationsJson", w."tip", w."enNote",
      w."audioPath", w."imagePath", w."isBelgium",
      m."wordSlug" AS "m_wordSlug", m."isMastered" AS "m_isMastered",
      m."fsrsState" AS "m_fsrsState", m."step" AS "m_step", m."dueAt" AS "m_dueAt",
      m."stability" AS "m_stability", m."difficulty" AS "m_difficulty",
      m."elapsedDays" AS "m_elapsedDays", m."scheduledDays" AS "m_scheduledDays",
      m."reps" AS "m_reps", m."lapses" AS "m_lapses",
      m."lastReviewedAt" AS "m_lastReviewedAt", m."version" AS "m_version"
    FROM "Word" w
    LEFT JOIN "WordMemory" m ON m."wordSlug" = w."slug"
    WHERE w."slug" = ?
  `)
    .bind(slug)
    .first<Record<string, unknown>>();
  if (!row) return null;
  const staticPayload: Record<string, unknown> = {
    id: Number(row.id),
    slug: String(row.slug),
    word: String(row.word),
    displayWord: String(row.displayWord),
    ipa: String(row.ipa),
    cefr: String(row.cefr),
    gender: String(row.gender),
    posLabel: String(row.posLabel),
    previewZh: String(row.previewZh),
    senses: JSON.parse(String(row.sensesJson || "[]")),
    forms: JSON.parse(String(row.formsJson || "[]")),
    examples: JSON.parse(String(row.examplesJson || "[]")),
    conjugations: JSON.parse(String(row.conjugationsJson || "[]")),
    tip: String(row.tip),
    enNote: String(row.enNote),
    audioUrl: String(row.audioPath),
    imageUrl: String(row.imagePath),
    isBelgium: Boolean(row.isBelgium),
  };
  lruSetWord(slug, staticPayload);
  const mem = rowToMemory(row, true);
  return {
    ...staticPayload,
    memory: memoryPayload(mem),
    previews: buildPreviews(mem, now),
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const headOnly = method === "HEAD";
    const devMode = env.DEV_MODE === "1";

    if (path === "/api/auth/me" && (method === "GET" || headOnly)) {
      return jsonResponse(200, { authenticated: await isAuthenticated(request, env) }, undefined, headOnly);
    }

    if (path === "/api/auth/media-check" && (method === "GET" || headOnly)) {
      return emptyResponse((await isAuthenticated(request, env)) ? 204 : 401);
    }

    if (path === "/api/auth/login" && method === "POST") {
      if (!env.APP_PASSCODE) {
        return jsonResponse(500, { error: "服务未配置访问暗号" });
      }
      const ip = clientIp(request);
      if (isLimited(ip)) {
        return jsonResponse(429, { error: "尝试次数过多，请稍后再试" });
      }
      const { data, error } = await readJsonBody(request);
      if (error || !data) {
        return jsonResponse(400, { error: error ?? "请求格式不正确" });
      }
      const candidate = typeof data.passcode === "string" ? data.passcode : "";
      if (!constantTimeEqualUtf8(candidate, env.APP_PASSCODE)) {
        if (recordFailure(ip)) {
          return jsonResponse(429, { error: "尝试次数过多，请稍后再试" });
        }
        return jsonResponse(401, { error: "暗号不正确" });
      }
      failureMap.delete(ip);
      const token = generateSessionToken();
      const now = Math.floor(Date.now() / 1000);
      const expiresAt = now + SESSION_TTL_SECONDS;
      const ua = (request.headers.get("User-Agent") ?? "").slice(0, 255);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM "Session" WHERE "expiresAt" <= ?').bind(now),
        env.DB.prepare(
          'INSERT INTO "Session" ("token", "createdAt", "expiresAt", "userAgent") VALUES (?, ?, ?, ?)',
        ).bind(token, now, expiresAt, ua),
      ]);
      return jsonResponse(200, { authenticated: true }, {
        "Set-Cookie": makeCookie(token, SESSION_TTL_SECONDS, devMode),
      });
    }

    if (path === "/api/auth/logout" && method === "POST") {
      const token = parseSessionToken(request.headers.get("Cookie"));
      if (token) {
        await env.DB.prepare('DELETE FROM "Session" WHERE "token" = ?').bind(token).run();
      }
      return jsonResponse(200, { ok: true }, {
        "Set-Cookie": makeCookie("", 0, devMode),
        "Clear-Site-Data": '"cache"',
      });
    }

    if (path.startsWith("/media/") && (method === "GET" || headOnly)) {
      return handleMedia(request, env, path.slice("/media/".length), headOnly);
    }

    if (!path.startsWith("/api/")) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return emptyResponse(404);
    }

    if (path === "/api/bootstrap" && (method === "GET" || headOnly)) {
      if (!(await isAuthenticated(request, env))) {
        return jsonResponse(200, { authenticated: false }, undefined, headOnly);
      }
      const now = Math.floor(Date.now() / 1000);
      const lastBook = (url.searchParams.get("lastBook") ?? "").trim();
      const includeDetail = (url.searchParams.get("includeDetail") ?? "0").trim() === "1";
      const booksSnapshot = await fetchBooksSnapshot(env, now);
      const catalogSlugs = new Set(booksSnapshot.books.map((b) => b.slug));
      let activeBookSlug = "";
      if (lastBook && catalogSlugs.has(lastBook)) {
        activeBookSlug = lastBook;
      } else if (booksSnapshot.starBooks.length > 0 && catalogSlugs.has(booksSnapshot.starBooks[0])) {
        activeBookSlug = booksSnapshot.starBooks[0];
      } else if (booksSnapshot.books.length > 0) {
        activeBookSlug = booksSnapshot.books[0].slug;
      }

      let wordRows: Record<string, unknown>[] = [];
      if (activeBookSlug) {
        const res = await env.DB.prepare(`
          SELECT
            w."id", w."slug", w."word", w."displayWord", w."ipa", w."cefr",
            w."gender", w."posLabel", w."previewZh", w."audioPath", w."imagePath", w."isBelgium",
            m."isMastered" AS "m_isMastered", m."fsrsState" AS "m_fsrsState",
            m."dueAt" AS "m_dueAt", m."stability" AS "m_stability"
          FROM "BookWord" bw
          JOIN "Word" w ON w."slug" = bw."wordSlug"
          LEFT JOIN "WordMemory" m ON m."wordSlug" = w."slug"
          WHERE bw."bookSlug" = ?
          ORDER BY bw."sortOrder" ASC, w."id" ASC
          LIMIT ?
        `)
          .bind(activeBookSlug, PAGE_SIZE + 1)
          .all<Record<string, unknown>>();
        wordRows = res.results;
      }

      const hasMore = wordRows.length > PAGE_SIZE;
      const words = wordRows.slice(0, PAGE_SIZE).map((r) => rowToWordItem(r));
      const firstDetail =
        includeDetail && wordRows.length > 0
          ? await fetchWordDetail(env, String(wordRows[0].slug), now)
          : null;

      return jsonResponse(
        200,
        {
          authenticated: true,
          serverNow: now,
          activeBookSlug,
          ...booksSnapshot,
          words,
          nextCursor: hasMore ? PAGE_SIZE : null,
          firstDetail,
        },
        undefined,
        headOnly,
      );
    }

    if (!(await isAuthenticated(request, env))) {
      return jsonResponse(401, { error: "请先输入访问暗号" }, undefined, headOnly);
    }

    if (path === "/api/books" && (method === "GET" || headOnly)) {
      const now = Math.floor(Date.now() / 1000);
      return jsonResponse(200, await fetchBooksSnapshot(env, now), undefined, headOnly);
    }

    if (path === "/api/books/star" && method === "PUT") {
      const { data, error } = await readJsonBody(request);
      if (error || !data) {
        return jsonResponse(400, { error: error ?? "请求格式不正确" });
      }
      const bookSlugs = data.bookSlugs;
      if (!Array.isArray(bookSlugs)) {
        return jsonResponse(400, { error: "bookSlugs 必须是数组" });
      }
      if (bookSlugs.length > 50) {
        return jsonResponse(400, { error: "收藏词书数量超出上限" });
      }
      if (bookSlugs.length === 0) {
        await env.DB.prepare('DELETE FROM "StarBook"').run();
        return jsonResponse(200, { starBooks: [] });
      }
      const ordered: string[] = [];
      const seen = new Set<string>();
      for (const item of bookSlugs) {
        if (typeof item !== "string" || !item || item !== item.trim()) {
          return jsonResponse(400, { error: "包含无效或空白的词书标识" });
        }
        if (!seen.has(item)) {
          seen.add(item);
          ordered.push(item);
        }
      }
      const placeholders = ordered.map(() => "?").join(",");
      const existing = await env.DB.prepare(
        `SELECT "slug" FROM "Book" WHERE "slug" IN (${placeholders})`,
      )
        .bind(...ordered)
        .all<{ slug: string }>();
      const valid = new Set(existing.results.map((r) => r.slug));
      if (ordered.some((s) => !valid.has(s))) {
        return jsonResponse(400, { error: "包含不存在的词书标识" });
      }
      const now = Math.floor(Date.now() / 1000);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM "StarBook"'),
        ...ordered.map((slug, idx) =>
          env.DB.prepare(
            'INSERT INTO "StarBook" ("bookSlug", "sortOrder", "updatedAt") VALUES (?, ?, ?)',
          ).bind(slug, idx, now),
        ),
      ]);
      return jsonResponse(200, { starBooks: ordered });
    }

    if (path === "/api/words" && (method === "GET" || headOnly)) {
      const book = (url.searchParams.get("book") ?? "").trim();
      const rawTab = (url.searchParams.get("tab") ?? "all").trim();
      const rawScope = (url.searchParams.get("scope") ?? "book").trim();
      const rawDueMode = (url.searchParams.get("dueMode") ?? "due").trim();
      const rawCursor = (url.searchParams.get("cursor") ?? "0").trim();
      const rawLimit = (url.searchParams.get("limit") ?? String(PAGE_SIZE)).trim();
      const kw = (url.searchParams.get("q") ?? "").trim();

      const tab = VALID_TABS.has(rawTab) ? rawTab : "all";
      const scope = rawScope === "all" ? "all" : "book";
      const dueMode = rawDueMode === "queue" ? "queue" : "due";
      const cursor = Number(rawCursor);
      const parsedLimit = Number(rawLimit);
      if (!Number.isInteger(cursor) || cursor < 0 || cursor > 1_000_000) {
        return jsonResponse(400, { error: "cursor 参数无效" }, undefined, headOnly);
      }
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
        return jsonResponse(400, { error: "limit 参数无效" }, undefined, headOnly);
      }
      const pageLimit = Math.min(300, parsedLimit);

      const now = Math.floor(Date.now() / 1000);
      const useAllScope = scope === "all" || !book;
      const where: string[] = [];
      const params: unknown[] = [];

      const fromSql = useAllScope
        ? `FROM "Word" w LEFT JOIN "WordMemory" m ON m."wordSlug" = w."slug"`
        : `FROM "BookWord" bw JOIN "Word" w ON w."slug" = bw."wordSlug" LEFT JOIN "WordMemory" m ON m."wordSlug" = w."slug"`;
      const bookNameExpr = useAllScope
        ? `(SELECT b."name" FROM "BookWord" bw2 JOIN "Book" b ON b."slug" = bw2."bookSlug" WHERE bw2."wordSlug" = w."slug" ORDER BY b."sortOrder" ASC, b."slug" ASC LIMIT 1) AS "bookName"`
        : `NULL AS "bookName"`;
      const baseOrder = useAllScope ? 'w."id" ASC' : 'bw."sortOrder" ASC, w."id" ASC';

      if (!useAllScope) {
        where.push('bw."bookSlug" = ?');
        params.push(book);
      }
      if (tab === "new") {
        where.push('COALESCE(m."isMastered", 0) = 0 AND COALESCE(m."fsrsState", 0) = 0');
      } else if (tab === "due") {
        if (dueMode === "queue") {
          where.push('COALESCE(m."isMastered", 0) = 0 AND COALESCE(m."fsrsState", 0) IN (1, 2, 3)');
        } else {
          where.push(
            'COALESCE(m."isMastered", 0) = 0 AND COALESCE(m."fsrsState", 0) IN (1, 2, 3) AND m."dueAt" > 0 AND m."dueAt" <= ?',
          );
          params.push(now);
        }
      } else if (tab === "mastered") {
        where.push('COALESCE(m."isMastered", 0) = 1');
      }

      let selectRank = '0 AS "searchRank"';
      let rankParams: unknown[] = [];
      let orderSql =
        tab === "due"
          ? dueMode === "queue"
            ? `CASE WHEN m."dueAt" > 0 AND m."dueAt" <= ? THEN 0 ELSE 1 END ASC, m."dueAt" ASC, ${baseOrder}`
            : `m."dueAt" ASC, ${baseOrder}`
          : baseOrder;
      let orderParams: unknown[] = tab === "due" && dueMode === "queue" ? [now] : [];

      if (kw) {
        orderParams = [];
        if (CJK_RE.test(kw)) {
          const kwLike = `%${escapeLike(kw)}%`;
          where.push('(w."previewZh" LIKE ? ESCAPE \'\\\' OR w."sensesJson" LIKE ? ESCAPE \'\\\')');
          params.push(kwLike, kwLike);
          orderSql = `CASE WHEN w."previewZh" LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END ASC, ${baseOrder}`;
          orderParams = [kwLike];
        } else {
          const kwFold = foldFrench(kw);
          if (!kwFold) {
            return jsonResponse(200, { items: [], nextCursor: null }, undefined, headOnly);
          }
          const esc = escapeLike(kwFold);
          const prefix = `${esc}%`;
          const contains = `%${esc}%`;
          selectRank = `
            CASE
              WHEN w."word" = ? THEN 0
              WHEN w."wordFolded" = ? THEN 1
              WHEN w."aliasFolded" != '' AND w."aliasFolded" = ? THEN 2
              WHEN w."wordFolded" LIKE ? ESCAPE '\\' OR (w."aliasFolded" != '' AND w."aliasFolded" LIKE ? ESCAPE '\\') THEN 3
              ELSE 4
            END AS "searchRank"
          `;
          rankParams = [kw, kwFold, kwFold, prefix, prefix];
          where.push(
            '(w."word" = ? OR w."wordFolded" LIKE ? ESCAPE \'\\\' OR (w."aliasFolded" != \'\' AND w."aliasFolded" LIKE ? ESCAPE \'\\\'))',
          );
          params.push(kw, contains, contains);
          orderSql = '"searchRank" ASC, LENGTH(w."wordFolded") ASC, w."word" ASC';
        }
      }

      const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
      const res = await env.DB.prepare(`
        SELECT
          w."id", w."slug", w."word", w."displayWord", w."ipa", w."cefr",
          w."gender", w."posLabel", w."previewZh", w."audioPath", w."imagePath", w."isBelgium",
          m."isMastered" AS "m_isMastered", m."fsrsState" AS "m_fsrsState",
          m."dueAt" AS "m_dueAt", m."stability" AS "m_stability",
          ${bookNameExpr},
          ${selectRank}
        ${fromSql}
        ${whereSql}
        ORDER BY ${orderSql}
        LIMIT ? OFFSET ?
      `)
        .bind(...rankParams, ...params, ...orderParams, pageLimit + 1, cursor)
        .all<Record<string, unknown>>();

      const hasMore = res.results.length > pageLimit;
      const items = res.results.slice(0, pageLimit).map((r) => rowToWordItem(r, useAllScope));
      return jsonResponse(
        200,
        { items, nextCursor: hasMore ? cursor + pageLimit : null },
        undefined,
        headOnly,
      );
    }

    if (path.startsWith("/api/words/") && path.endsWith("/review") && method === "POST") {
      let slug: string;
      try {
        slug = decodeURIComponent(path.slice("/api/words/".length, -"/review".length));
      } catch {
        return jsonResponse(400, { error: "无效的词条标识" });
      }
      if (!slug || slug.includes("/")) {
        return jsonResponse(400, { error: "无效的词条标识" });
      }
      const { data, error } = await readJsonBody(request);
      if (error || !data) {
        return jsonResponse(400, { error: error ?? "请求格式不正确" });
      }
      const rating = typeof data.rating === "string" ? data.rating : "";
      const requestId = typeof data.requestId === "string" ? data.requestId.trim() : "";
      if (!VALID_RATINGS.has(rating)) {
        return jsonResponse(400, { error: "rating 参数无效" });
      }
      if (requestId.length < 1 || requestId.length > 128) {
        return jsonResponse(400, { error: "requestId 参数无效" });
      }

      const now = Math.floor(Date.now() / 1000);
      const wordRow = await env.DB.prepare('SELECT "slug" FROM "Word" WHERE "slug" = ?')
        .bind(slug)
        .first<{ slug: string }>();
      if (!wordRow) {
        return jsonResponse(404, { error: "词条不存在" });
      }

      const existingLog = await env.DB.prepare(
        'SELECT "wordSlug", "rating" FROM "ReviewLog" WHERE "requestId" = ?',
      )
        .bind(requestId)
        .first<{ wordSlug: string; rating: string }>();
      if (existingLog) {
        if (existingLog.wordSlug !== slug || existingLog.rating !== rating) {
          return jsonResponse(409, { error: "requestId 已被其他词条或评分使用" });
        }
        const curRow = await env.DB.prepare('SELECT * FROM "WordMemory" WHERE "wordSlug" = ?')
          .bind(slug)
          .first<Record<string, unknown>>();
        const cur = rowToMemory(curRow);
        return jsonResponse(200, {
          wordSlug: slug,
          memory: memoryPayload(cur),
          previews: buildPreviews(cur, now),
        });
      }

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const prevRow = await env.DB.prepare('SELECT * FROM "WordMemory" WHERE "wordSlug" = ?')
          .bind(slug)
          .first<Record<string, unknown>>();
        const prev = rowToMemory(prevRow);
        let nxt: MemoryState;
        if (rating === "enqueue") {
          nxt = enqueueMemory(prev, now);
        } else if (rating === "master") {
          nxt = {
            ...prev,
            isMastered: 1,
            fsrsState: prev.fsrsState === STATE_NEW ? STATE_REVIEW : prev.fsrsState,
            step: prev.fsrsState === STATE_NEW ? 0 : prev.step,
            dueAt: prev.dueAt > now ? prev.dueAt : now + 30 * 86400,
            stability: Math.max(prev.stability, 30),
            scheduledDays: prev.dueAt > now ? prev.scheduledDays : 30,
            reps: Math.max(1, prev.reps),
            version: prev.version + 1,
          };
        } else if (rating === "unmaster") {
          nxt = {
            ...emptyMemory(),
            reps: prev.reps,
            lapses: prev.lapses,
            version: prev.version + 1,
          };
        } else {
          nxt = schedule(prev, rating as FsrsRating, now);
        }

        const memoryStmt = prevRow
          ? env.DB.prepare(`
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
                "version" = CASE WHEN "version" = ? THEN ? ELSE NULL END,
                "updatedAt" = ?
              WHERE "wordSlug" = ?
            `).bind(
              nxt.isMastered,
              nxt.fsrsState,
              nxt.step,
              nxt.dueAt,
              nxt.stability,
              nxt.difficulty,
              nxt.elapsedDays,
              nxt.scheduledDays,
              nxt.reps,
              nxt.lapses,
              nxt.lastReviewedAt,
              prev.version,
              nxt.version,
              now,
              slug,
            )
          : env.DB.prepare(`
              INSERT INTO "WordMemory" (
                "wordSlug", "isMastered", "fsrsState", "step", "dueAt",
                "stability", "difficulty", "elapsedDays", "scheduledDays",
                "reps", "lapses", "lastReviewedAt", "version", "updatedAt"
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(
              slug,
              nxt.isMastered,
              nxt.fsrsState,
              nxt.step,
              nxt.dueAt,
              nxt.stability,
              nxt.difficulty,
              nxt.elapsedDays,
              nxt.scheduledDays,
              nxt.reps,
              nxt.lapses,
              nxt.lastReviewedAt,
              nxt.version,
              now,
            );

        try {
          await env.DB.batch([
            env.DB.prepare(`
              INSERT INTO "ReviewLog" (
                "requestId", "wordSlug", "rating", "prevState", "nextState",
                "prevMastered", "nextMastered", "scheduledDays", "reviewedAt"
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(
              requestId,
              slug,
              rating,
              prev.fsrsState,
              nxt.fsrsState,
              prev.isMastered,
              nxt.isMastered,
              nxt.scheduledDays,
              now,
            ),
            memoryStmt,
          ]);
          return jsonResponse(200, {
            wordSlug: slug,
            memory: memoryPayload(nxt),
            previews: buildPreviews(nxt, now),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "";
          if (!msg.includes("UNIQUE") && !msg.includes("NOT NULL") && !msg.includes("constraint")) {
            throw err;
          }
          const raceLog = await env.DB.prepare(
            'SELECT "wordSlug", "rating" FROM "ReviewLog" WHERE "requestId" = ?',
          )
            .bind(requestId)
            .first<{ wordSlug: string; rating: string }>();
          if (raceLog) {
            if (raceLog.wordSlug !== slug || raceLog.rating !== rating) {
              return jsonResponse(409, { error: "requestId 已被其他词条或评分使用" });
            }
            const curRow = await env.DB.prepare('SELECT * FROM "WordMemory" WHERE "wordSlug" = ?')
              .bind(slug)
              .first<Record<string, unknown>>();
            const cur = rowToMemory(curRow);
            return jsonResponse(200, {
              wordSlug: slug,
              memory: memoryPayload(cur),
              previews: buildPreviews(cur, now),
            });
          }
        }
      }

      return jsonResponse(409, { error: "并发更新冲突，请重试" });
    }

    if (path.startsWith("/api/words/") && (method === "GET" || headOnly)) {
      let slug: string;
      try {
        slug = decodeURIComponent(path.slice("/api/words/".length));
      } catch {
        return jsonResponse(400, { error: "无效的词条标识" }, undefined, headOnly);
      }
      if (!slug || slug.includes("/")) {
        return jsonResponse(400, { error: "无效的词条标识" }, undefined, headOnly);
      }
      const now = Math.floor(Date.now() / 1000);
      const detail = await fetchWordDetail(env, slug, now);
      if (!detail) {
        return jsonResponse(404, { error: "词条不存在" }, undefined, headOnly);
      }
      return jsonResponse(200, detail, undefined, headOnly);
    }

    if (path === "/api/stats" && (method === "GET" || headOnly)) {
      const now = Math.floor(Date.now() / 1000);
      const todayStr = utc8DateString(now);
      const startStr = shiftDateString(todayStr, -181);
      const [memRow, dayRes] = await Promise.all([
        env.DB.prepare(`
          SELECT
            SUM(CASE WHEN "isMastered" = 1 THEN 1 ELSE 0 END) AS "totalMastered",
            SUM(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) THEN 1 ELSE 0 END) AS "totalLearning",
            SUM(CASE WHEN "isMastered" = 0 AND "fsrsState" IN (1, 2, 3) AND "dueAt" > 0 AND "dueAt" <= ? THEN 1 ELSE 0 END) AS "globalDueCount"
          FROM "WordMemory"
        `)
          .bind(now)
          .first<{ totalMastered: number | null; totalLearning: number | null; globalDueCount: number | null }>(),
        env.DB.prepare(`
          SELECT strftime('%Y-%m-%d', "reviewedAt" + 28800, 'unixepoch') AS "day", COUNT(*) AS "cnt"
          FROM "ReviewLog"
          WHERE "rating" NOT IN ('unmaster', 'enqueue')
          GROUP BY "day"
          ORDER BY "day" DESC
        `).all<{ day: string; cnt: number }>(),
      ]);

      const counts = new Map<string, number>();
      for (const r of dayRes.results) {
        if (r.day) counts.set(r.day, Number(r.cnt));
      }
      const todayReviewed = counts.get(todayStr) ?? 0;
      let streakDays = 0;
      let cursor = todayReviewed > 0 ? todayStr : shiftDateString(todayStr, -1);
      while ((counts.get(cursor) ?? 0) > 0) {
        streakDays += 1;
        cursor = shiftDateString(cursor, -1);
      }
      const days: Array<{ date: string; count: number }> = [];
      for (let i = 0; i < 182; i += 1) {
        const d = shiftDateString(startStr, i);
        days.push({ date: d, count: counts.get(d) ?? 0 });
      }
      return jsonResponse(
        200,
        {
          totalMastered: Number(memRow?.totalMastered ?? 0),
          totalLearning: Number(memRow?.totalLearning ?? 0),
          todayReviewed,
          globalDueCount: Number(memRow?.globalDueCount ?? 0),
          streakDays,
          days,
        },
        undefined,
        headOnly,
      );
    }

    return jsonResponse(404, { error: "接口不存在" }, undefined, headOnly);
  },
};
