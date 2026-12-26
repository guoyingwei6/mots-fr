import type {
  BooksResponse,
  BootstrapResponse,
  DueMode,
  ReviewRating,
  ReviewResponse,
  StatsResponse,
  UndoResponse,
  WordDetail,
  WordScope,
  WordTab,
  WordUndoPayload,
  WordsResponse,
} from "./types";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;
let authEpoch = 0;

export function bumpAuthEpoch(): number {
  authEpoch += 1;
  return authEpoch;
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  options: { skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const reqEpoch = authEpoch;
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  if (
    res.status === 401 &&
    !options.skipAuthRedirect &&
    reqEpoch === authEpoch
  ) {
    unauthorizedHandler?.();
  }

  let data: unknown = null;
  const contentType = res.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const errMsg =
      data &&
      typeof data === "object" &&
      "error" in data &&
      typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : `请求失败 (${res.status})`;
    throw new ApiError(res.status, errMsg);
  }

  return data as T;
}

export function getAuthMe(): Promise<{ authenticated: boolean }> {
  return request<{ authenticated: boolean }>(
    "/api/auth/me",
    { method: "GET" },
    { skipAuthRedirect: true }
  );
}

export function loginWithPasscode(
  passcode: string
): Promise<{ authenticated: boolean }> {
  return request<{ authenticated: boolean }>(
    "/api/auth/login",
    {
      method: "POST",
      body: JSON.stringify({ passcode }),
    },
    { skipAuthRedirect: true }
  );
}

export function logoutSession(): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    "/api/auth/logout",
    { method: "POST" },
    { skipAuthRedirect: true }
  );
}

export function fetchBootstrap(params: {
  lastBook?: string;
  includeDetail?: boolean;
  signal?: AbortSignal;
}): Promise<BootstrapResponse> {
  const sp = new URLSearchParams();
  if (params.lastBook) {
    sp.set("lastBook", params.lastBook);
  }
  if (params.includeDetail !== undefined) {
    sp.set("includeDetail", params.includeDetail ? "1" : "0");
  }
  const qs = sp.toString();
  return request<BootstrapResponse>(
    qs ? `/api/bootstrap?${qs}` : "/api/bootstrap",
    { method: "GET", signal: params.signal },
    { skipAuthRedirect: true }
  );
}

export function fetchBooks(signal?: AbortSignal): Promise<BooksResponse> {
  return request<BooksResponse>("/api/books", { method: "GET", signal });
}

export function saveStarBooks(
  bookSlugs: string[]
): Promise<{ starBooks: string[] }> {
  return request<{ starBooks: string[] }>("/api/books/star", {
    method: "PUT",
    body: JSON.stringify({ bookSlugs }),
  });
}

export function fetchWords(params: {
  book: string;
  tab: WordTab;
  scope: WordScope;
  dueMode?: DueMode;
  cursor: number;
  limit?: number;
  q: string;
  signal?: AbortSignal;
}): Promise<WordsResponse> {
  const sp = new URLSearchParams();
  sp.set("book", params.book);
  sp.set("tab", params.tab);
  sp.set("scope", params.scope);
  if (params.dueMode) {
    sp.set("dueMode", params.dueMode);
  }
  sp.set("cursor", String(params.cursor));
  if (params.limit !== undefined) {
    sp.set("limit", String(params.limit));
  }
  sp.set("q", params.q);
  return request<WordsResponse>(`/api/words?${sp.toString()}`, {
    method: "GET",
    signal: params.signal,
  });
}

export function fetchWordDetail(
  slug: string,
  signal?: AbortSignal
): Promise<WordDetail> {
  return request<WordDetail>(`/api/words/${encodeURIComponent(slug)}`, {
    method: "GET",
    signal,
  });
}

export function submitWordReview(
  slug: string,
  rating: ReviewRating,
  requestId: string,
  durationSec?: number
): Promise<ReviewResponse> {
  const body: {
    rating: ReviewRating;
    requestId: string;
    durationSec?: number;
  } = { rating, requestId };
  if (durationSec !== undefined && durationSec > 0) {
    body.durationSec = durationSec;
  }
  return request<ReviewResponse>(
    `/api/words/${encodeURIComponent(slug)}/review`,
    {
      method: "POST",
      body: JSON.stringify(body),
    }
  );
}

export function submitWordUndo(
  slug: string,
  undo: WordUndoPayload
): Promise<UndoResponse> {
  return request<UndoResponse>(
    `/api/words/${encodeURIComponent(slug)}/undo`,
    {
      method: "POST",
      body: JSON.stringify(undo),
    }
  );
}

export function fetchStats(signal?: AbortSignal): Promise<StatsResponse> {
  return request<StatsResponse>("/api/stats", { method: "GET", signal });
}
