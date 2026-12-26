import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Loader2 } from "lucide-react";
import {
  ApiError,
  bumpAuthEpoch,
  fetchBootstrap,
  fetchBooks,
  fetchStats,
  fetchWordDetail,
  fetchWords,
  logoutSession,
  saveStarBooks,
  setUnauthorizedHandler,
  submitWordReview,
  submitWordUndo,
} from "./lib/api";
import {
  playAudio,
  preloadAudio,
  stopAudio,
  toggleAudioRate,
  useAudioRate,
} from "./lib/audio";
import {
  createRequestId,
  nextStudyDayStartSec,
  shanghaiStudyDateKey,
} from "./lib/french";
import { applyTheme, nextThemeMode, readStoredTheme } from "./lib/theme";
import type {
  BookSummary,
  BootstrapResponse,
  DueMode,
  ReviewRating,
  StatsResponse,
  ThemeMode,
  ToastItem,
  ToastKind,
  ViewMode,
  WordDetail,
  WordListItem,
  WordScope,
  WordTab,
  WordUndoPayload,
} from "./lib/types";
import { Header } from "./components/Header";
import { LoginView } from "./components/LoginView";
import { ToastHost } from "./components/ToastHost";
import { WordDetailPane } from "./components/WordDetailPane";
import { WordListPane } from "./components/WordListPane";

const BooksDrawer = lazy(() =>
  import("./components/BooksDrawer").then((m) => ({ default: m.BooksDrawer }))
);
const FlashcardStage = lazy(() =>
  import("./components/FlashcardStage").then((m) => ({
    default: m.FlashcardStage,
  }))
);
const ImageLightbox = lazy(() =>
  import("./components/ImageLightbox").then((m) => ({
    default: m.ImageLightbox,
  }))
);
const ManageBooksModal = lazy(() =>
  import("./components/ManageBooksModal").then((m) => ({
    default: m.ManageBooksModal,
  }))
);
const PhonicsDrawer = lazy(() =>
  import("./components/PhonicsDrawer").then((m) => ({
    default: m.PhonicsDrawer,
  }))
);
const StatsModal = lazy(() =>
  import("./components/StatsModal").then((m) => ({ default: m.StatsModal }))
);

const DESKTOP_MEDIA = "(min-width: 960px)";
const AUTOPLAY_KEY = "mots-autoplay";
const LAST_BOOK_KEY = "mots-last-book";
const DETAIL_LRU_CAPACITY = 150;
const BOOKS_REFRESH_DEBOUNCE_MS = 1500;
const MAX_ACTIVE_GAP_MS = 60_000;
const MAX_ACTIVE_BUFFER_MS = 300_000;
const PRELOAD_IMAGE_CACHE_LIMIT = 128;

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

function shouldPreloadImages(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike })
    .connection;
  if (!conn) return true;
  if (conn.saveData) return false;
  if (conn.effectiveType === "2g" || conn.effectiveType === "slow-2g") {
    return false;
  }
  return true;
}

interface InFlightDetailEntry {
  promise: Promise<WordDetail>;
  ver: number;
  controller: AbortController;
}

interface UndoRecord {
  opId: number;
  slug: string;
  rating: ReviewRating;
  prevIndex: number;
  prevWordItem: WordListItem | null;
  prevDetailItem: WordDetail | null;
  wasSelected: boolean;
  prevSelectedSlug: string | null;
  wasFlashRevealed: boolean;
  wasRowRevealed: boolean;
  prevHadSessionReviewed: boolean;
  prevHadConfirmedReviewed: boolean;
  targetTab: WordTab;
  targetDueMode: DueMode;
  targetSearching: boolean;
  targetFilterGen: number;
  deltaMastered: number;
  deltaLearning: number;
  deltaDue: number;
  deltaTodayDone: number;
  targetBookSlug: string;
  reviewDayKey: string;
  addedToWords: boolean;
  addedToDirectOnly: boolean;
  removedFromWords: boolean;
  removedFromDirectOnly: boolean;
  tokenPromise: Promise<WordUndoPayload | null>;
}

function readAutoPlay(): boolean {
  try {
    return localStorage.getItem(AUTOPLAY_KEY) === "1";
  } catch {
    return false;
  }
}

function readLastBook(): string {
  try {
    return localStorage.getItem(LAST_BOOK_KEY) || "";
  } catch {
    return "";
  }
}

function writeLastBook(slug: string): void {
  try {
    if (slug) {
      localStorage.setItem(LAST_BOOK_KEY, slug);
    }
  } catch {
    // Ignore storage errors
  }
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === "AbortError"
  );
}

function buildListKey(
  bookSlug: string,
  tab: WordTab,
  scope: WordScope,
  dueMode: DueMode,
  q: string
): string {
  return `${bookSlug}|${tab}|${scope}|${dueMode}|${q}`;
}

function insertWordInQueueOrder(
  rest: WordListItem[],
  item: WordListItem,
  nowSec: number
): WordListItem[] {
  const itemBucket = item.memory.dueAt <= nowSec ? 0 : 1;
  const itemDue = item.memory.dueAt;
  let insertAt = rest.length;
  for (let i = 0; i < rest.length; i += 1) {
    const otherBucket = rest[i].memory.dueAt <= nowSec ? 0 : 1;
    const otherDue = rest[i].memory.dueAt;
    if (
      otherBucket > itemBucket ||
      (otherBucket === itemBucket && otherDue > itemDue)
    ) {
      insertAt = i;
      break;
    }
  }
  return [...rest.slice(0, insertAt), item, ...rest.slice(insertAt)];
}

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  if (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    tag === "button" ||
    tag === "a"
  ) {
    return true;
  }
  const role = target.getAttribute("role");
  return (
    role === "button" ||
    role === "switch" ||
    role === "radio" ||
    role === "checkbox"
  );
}

function isTextInputElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
}

function shouldStayInTab(
  tab: WordTab,
  dueMode: DueMode,
  memory: { isMastered: boolean; fsrsState: number; dueAt: number },
  nowSec: number
): boolean {
  if (tab === "mastered") return memory.isMastered;
  if (tab === "new") return !memory.isMastered && memory.fsrsState === 0;
  if (tab === "due") {
    if (memory.isMastered || memory.fsrsState < 1 || memory.fsrsState > 3) {
      return false;
    }
    if (dueMode === "queue") return true;
    return memory.dueAt > 0 && memory.dueAt <= nowSec;
  }
  return true;
}

export function App() {
  const audioRate = useAudioRate();

  // Auth state
  const [authStatus, setAuthStatus] = useState<"checking" | "guest" | "auth">(
    "checking"
  );
  const sessionGenRef = useRef(0);
  const bootstrappedRef = useRef(false);
  const hydratedListKeyRef = useRef<string | null>(null);

  // Theme & preferences
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredTheme());
  const [autoPlay, setAutoPlay] = useState<boolean>(() => readAutoPlay());
  const [masked, setMasked] = useState(false);
  const [revealedSlugs, setRevealedSlugs] = useState<Set<string>>(
    () => new Set()
  );
  const revealedSlugsRef = useRef<Set<string>>(revealedSlugs);
  revealedSlugsRef.current = revealedSlugs;
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const viewModeRef = useRef<ViewMode>(viewMode);
  viewModeRef.current = viewMode;

  // Responsive check (>= 960px desktop persistent detail pane)
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia(DESKTOP_MEDIA).matches
      : true
  );
  const isDesktopRef = useRef(isDesktop);
  isDesktopRef.current = isDesktop;

  // Books state
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [starBooks, setStarBooks] = useState<string[]>([]);
  const [globalDueCount, setGlobalDueCount] = useState(0);
  const [globalLearningCount, setGlobalLearningCount] = useState(0);
  const [totalMastered, setTotalMastered] = useState(0);
  const [todayDone, setTodayDone] = useState(0);
  const [nextDueAt, setNextDueAt] = useState<number | null>(null);
  const [activeBookSlug, setActiveBookSlug] = useState<string>("");
  const [booksDrawerOpen, setBooksDrawerOpen] = useState(false);
  const [manageBooksOpen, setManageBooksOpen] = useState(false);
  const [savingStarBooks, setSavingStarBooks] = useState(false);
  const booksSyncSeqRef = useRef(0);
  const booksRefreshTimerRef = useRef<number | null>(null);
  const booksDirtyRef = useRef(false);

  // Study day & anti-AFK focus duration tracking
  const initialDayKeyRef = useRef<string>(
    shanghaiStudyDateKey(Math.floor(Date.now() / 1000))
  );
  const studyDayKeyRef = useRef<string>(initialDayKeyRef.current);
  const studiedTodayTrackerRef = useRef<{
    dateKey: string;
    words: Set<string>;
    directOnlyWords: Set<string>;
  }>({
    dateKey: initialDayKeyRef.current,
    words: new Set(),
    directOnlyWords: new Set(),
  });
  const lastActivityMsRef = useRef<number>(Date.now());
  const activeBufferMsRef = useRef<number>(0);
  const activeBufferDateRef = useRef<string>(initialDayKeyRef.current);
  const loadWordsFirstPageRef = useRef<() => Promise<void>>(async () => {});

  // List filter & pagination state (searchScope & dueScope separated)
  const [tab, setTab] = useState<WordTab>("all");
  const [searchScope, setSearchScope] = useState<WordScope>("book");
  const [dueScope, setDueScope] = useState<WordScope>("book");
  const [dueModePref, setDueModePref] = useState<DueMode>("due");
  const [dueModeExplicit, setDueModeExplicit] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);

  const [words, setWords] = useState<WordListItem[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [wordsLoading, setWordsLoading] = useState(false);
  const [wordsLoadingMore, setWordsLoadingMore] = useState(false);
  const [wordsError, setWordsError] = useState<string | null>(null);
  const [wordsErrorScope, setWordsErrorScope] = useState<"first" | "more">(
    "first"
  );
  const filterGenRef = useRef(0);
  const pageOpRef = useRef(0);
  const queueMutationGenRef = useRef(0);
  const removedSinceFetchRef = useRef<Set<string>>(new Set());
  const queueDirtyRef = useRef(false);
  const wordsRef = useRef<WordListItem[]>([]);
  wordsRef.current = words;
  const wordsLoadingRef = useRef(wordsLoading);
  wordsLoadingRef.current = wordsLoading;
  const wordsErrorRef = useRef<string | null>(wordsError);
  wordsErrorRef.current = wordsError;
  const wordsErrorScopeRef = useRef<"first" | "more">(wordsErrorScope);
  wordsErrorScopeRef.current = wordsErrorScope;
  const queryRef = useRef(query);
  queryRef.current = query;
  const debouncedQueryRef = useRef(debouncedQuery);
  debouncedQueryRef.current = debouncedQuery;

  // Abort controllers for GET requests (POST review is never aborted)
  const bootstrapAbortRef = useRef<AbortController | null>(null);
  const booksAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const pageAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const statsAbortRef = useRef<AbortController | null>(null);

  // Selected word & bounded ref-based detail LRU + unified in-flight dedup
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detailDrawerOpen, setDetailDrawerOpen] = useState(false);
  const [activeDetail, setActiveDetail] = useState<WordDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailLruRef = useRef<Map<string, WordDetail>>(new Map());
  const detailInFlightRef = useRef<Map<string, InFlightDetailEntry>>(new Map());
  const preloadedImagesRef = useRef<Set<string>>(new Set());
  const detailGenRef = useRef(0);
  const detailVersionRef = useRef<Map<string, number>>(new Map());
  const detailScrollRef = useRef<HTMLDivElement | null>(null);

  // Flashcard reveal keyed by word slug
  const [fcRevealedSlug, setFcRevealedSlug] = useState<string | null>(null);
  const fcRevealedSlugRef = useRef<string | null>(null);
  fcRevealedSlugRef.current = fcRevealedSlug;
  const sessionReviewedSlugsRef = useRef<Set<string>>(new Set());
  const confirmedReviewedSlugsRef = useRef<Set<string>>(new Set());
  const pendingAdvanceRef = useRef<{ slug: string; prevIndex: number } | null>(
    null
  );
  const lastAdvanceOpRef = useRef(0);

  // Live clock for relative memory badges and intraday expiry refresh
  const [renderNowSec, setRenderNowSec] = useState<number>(() =>
    Math.floor(Date.now() / 1000)
  );
  const [timerTick, setTimerTick] = useState(0);

  // Pending reviews per slug (requestId map + UI disabled set)
  const [pendingSlugs, setPendingSlugs] = useState<Set<string>>(
    () => new Set()
  );
  const pendingSlugsRef = useRef<Set<string>>(new Set());
  const pendingRequestsRef = useRef<Map<string, string>>(new Map());

  // Single-step undo state
  const [undoRecord, setUndoRecord] = useState<UndoRecord | null>(null);
  const undoRecordRef = useRef<UndoRecord | null>(null);
  undoRecordRef.current = undoRecord;
  const [isUndoing, setIsUndoing] = useState(false);
  const isUndoingRef = useRef(false);
  isUndoingRef.current = isUndoing;
  const undoOpIdRef = useRef(0);

  // Overlays
  const [phonicsOpen, setPhonicsOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(
    null
  );

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(1);

  const pushToast = useCallback((message: string, kind: ToastKind = "info") => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-2), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleAudioError = useCallback(() => {
    pushToast("音频加载失败，请稍后重试。", "error");
  }, [pushToast]);

  const isSearching = Boolean(debouncedQuery);
  const searchPending =
    query.trim() !== debouncedQuery ||
    (wordsLoading && Boolean(debouncedQuery));
  const activeBook = useMemo(
    () => books.find((b) => b.slug === activeBookSlug),
    [books, activeBookSlug]
  );
  const activeScope: WordScope = isSearching
    ? searchScope
    : tab === "due"
      ? dueScope
      : "book";
  const effectiveDueMode: DueMode = tab === "due" ? dueModePref : "due";
  const scrollResetKey = useMemo(
    () =>
      buildListKey(
        activeBookSlug,
        tab,
        activeScope,
        effectiveDueMode,
        debouncedQuery
      ),
    [activeBookSlug, tab, activeScope, effectiveDueMode, debouncedQuery]
  );

  const effectiveSelectedSlug = useMemo(() => {
    if (selectedSlug && words.some((w) => w.slug === selectedSlug)) {
      return selectedSlug;
    }
    return words[0]?.slug ?? null;
  }, [selectedSlug, words]);
  const effectiveSelectedSlugRef = useRef<string | null>(null);
  effectiveSelectedSlugRef.current = effectiveSelectedSlug;

  const selectedIndex = useMemo(
    () =>
      effectiveSelectedSlug
        ? words.findIndex((w) => w.slug === effectiveSelectedSlug)
        : -1,
    [words, effectiveSelectedSlug]
  );

  const selectedItem = selectedIndex >= 0 ? words[selectedIndex] : undefined;
  const displayedDetail =
    activeDetail && activeDetail.slug === effectiveSelectedSlug
      ? activeDetail
      : effectiveSelectedSlug
        ? (detailLruRef.current.get(effectiveSelectedSlug) ?? null)
        : null;
  const flashRevealed = Boolean(
    effectiveSelectedSlug && fcRevealedSlug === effectiveSelectedSlug
  );

  // Refs for stable callbacks
  const lastAutoPlayedSlugRef = useRef<string | null>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const effectiveDueModeRef = useRef(effectiveDueMode);
  effectiveDueModeRef.current = effectiveDueMode;
  const isSearchingRef = useRef(isSearching);
  isSearchingRef.current = isSearching;
  const dueScopeRef = useRef(dueScope);
  dueScopeRef.current = dueScope;
  const activeScopeRef = useRef(activeScope);
  activeScopeRef.current = activeScope;
  const activeBookSlugRef = useRef(activeBookSlug);
  activeBookSlugRef.current = activeBookSlug;
  const booksRef = useRef(books);
  booksRef.current = books;
  const nextDueAtRef = useRef(nextDueAt);
  nextDueAtRef.current = nextDueAt;
  const dueModeExplicitRef = useRef(dueModeExplicit);
  dueModeExplicitRef.current = dueModeExplicit;
  const activeBookRef = useRef(activeBook);
  activeBookRef.current = activeBook;
  const globalDueCountRef = useRef(globalDueCount);
  globalDueCountRef.current = globalDueCount;
  const globalLearningCountRef = useRef(globalLearningCount);
  globalLearningCountRef.current = globalLearningCount;

  // Bounded image preloader (respects Save-Data / 2g, LRU capped at 128)
  const preloadImage = useCallback((url: string) => {
    if (!url || !shouldPreloadImages()) return;
    const set = preloadedImagesRef.current;
    if (set.has(url)) {
      set.delete(url);
      set.add(url);
      return;
    }
    set.add(url);
    while (set.size > PRELOAD_IMAGE_CACHE_LIMIT) {
      const oldest = set.values().next().value;
      if (oldest === undefined) break;
      set.delete(oldest);
    }
    const img = new Image();
    img.decoding = "async";
    img.src = url;
  }, []);

  // Anti-AFK study duration tracker (accumulates active gaps <= 60s, caps buffer at 300s)
  const markStudyActivity = useCallback(() => {
    const nowMs = Date.now();
    const dateKey = shanghaiStudyDateKey(Math.floor(nowMs / 1000));
    if (activeBufferDateRef.current !== dateKey) {
      activeBufferDateRef.current = dateKey;
      activeBufferMsRef.current = 0;
      lastActivityMsRef.current = nowMs;
      return;
    }
    const gap = nowMs - lastActivityMsRef.current;
    if (gap > 0 && gap <= MAX_ACTIVE_GAP_MS) {
      activeBufferMsRef.current = Math.min(
        MAX_ACTIVE_BUFFER_MS,
        activeBufferMsRef.current + gap
      );
    }
    lastActivityMsRef.current = nowMs;
  }, []);

  const takeActiveDurationSec = useCallback((): {
    sec: number;
    dateKey: string;
  } => {
    markStudyActivity();
    const sec = Math.min(300, Math.floor(activeBufferMsRef.current / 1000));
    activeBufferMsRef.current = Math.max(
      0,
      activeBufferMsRef.current - sec * 1000
    );
    return { sec, dateKey: activeBufferDateRef.current };
  }, [markStudyActivity]);

  // Bounded LRU helpers (ref-only, no root re-render on background writes)
  const getDetailFromLru = useCallback((slug: string): WordDetail | undefined => {
    const map = detailLruRef.current;
    const hit = map.get(slug);
    if (!hit) return undefined;
    map.delete(slug);
    map.set(slug, hit);
    return hit;
  }, []);

  const setDetailLru = useCallback((slug: string, detail: WordDetail): void => {
    const map = detailLruRef.current;
    if (map.has(slug)) {
      map.delete(slug);
    }
    map.set(slug, detail);
    if (map.size <= DETAIL_LRU_CAPACITY) return;
    for (const key of map.keys()) {
      if (map.size <= DETAIL_LRU_CAPACITY) break;
      if (
        key === effectiveSelectedSlugRef.current ||
        pendingSlugsRef.current.has(key) ||
        detailInFlightRef.current.has(key)
      ) {
        continue;
      }
      map.delete(key);
    }
  }, []);

  // Complete session state reset for logout & global 401
  const resetSessionState = useCallback(() => {
    bumpAuthEpoch();
    stopAudio();

    if (booksRefreshTimerRef.current !== null) {
      window.clearTimeout(booksRefreshTimerRef.current);
      booksRefreshTimerRef.current = null;
    }
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    bootstrapAbortRef.current?.abort();
    bootstrapAbortRef.current = null;
    booksAbortRef.current?.abort();
    booksAbortRef.current = null;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    pageAbortRef.current?.abort();
    pageAbortRef.current = null;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    statsAbortRef.current?.abort();
    statsAbortRef.current = null;

    for (const entry of detailInFlightRef.current.values()) {
      entry.controller.abort();
    }
    detailInFlightRef.current.clear();
    detailLruRef.current.clear();
    detailVersionRef.current.clear();
    preloadedImagesRef.current.clear();
    sessionReviewedSlugsRef.current.clear();
    confirmedReviewedSlugsRef.current.clear();
    pendingRequestsRef.current.clear();
    pendingSlugsRef.current.clear();
    removedSinceFetchRef.current.clear();
    undoOpIdRef.current += 1;
    undoRecordRef.current = null;
    isUndoingRef.current = false;

    const resetDayKey = shanghaiStudyDateKey(Math.floor(Date.now() / 1000));
    studyDayKeyRef.current = resetDayKey;
    studiedTodayTrackerRef.current = {
      dateKey: resetDayKey,
      words: new Set(),
      directOnlyWords: new Set(),
    };
    lastActivityMsRef.current = Date.now();
    activeBufferMsRef.current = 0;
    activeBufferDateRef.current = resetDayKey;
    booksDirtyRef.current = false;

    sessionGenRef.current += 1;
    filterGenRef.current += 1;
    pageOpRef.current += 1;
    queueMutationGenRef.current += 1;
    detailGenRef.current += 1;
    booksSyncSeqRef.current += 1;
    lastAdvanceOpRef.current += 1;

    queueDirtyRef.current = false;
    pendingAdvanceRef.current = null;
    bootstrappedRef.current = false;
    hydratedListKeyRef.current = null;
    lastAutoPlayedSlugRef.current = null;
    isComposingRef.current = false;

    setBooks([]);
    setStarBooks([]);
    setGlobalDueCount(0);
    setGlobalLearningCount(0);
    setTotalMastered(0);
    setTodayDone(0);
    setNextDueAt(null);
    setActiveBookSlug("");
    setSavingStarBooks(false);
    setTab("all");
    setSearchScope("book");
    setDueScope("book");
    setDueModePref("due");
    setDueModeExplicit(false);
    setQuery("");
    setDebouncedQuery("");
    setSearchOpen(false);
    setViewMode("list");
    setWords([]);
    setNextCursor(null);
    setWordsLoading(false);
    setWordsLoadingMore(false);
    setWordsError(null);
    setWordsErrorScope("first");
    setSelectedSlug(null);
    setActiveDetail(null);
    setDetailLoading(false);
    setDetailError(null);
    setPendingSlugs(new Set());
    setUndoRecord(null);
    setIsUndoing(false);
    setFcRevealedSlug(null);
    setRevealedSlugs(new Set());
    setStats(null);
    setStatsError(null);
    setStatsLoading(false);
    setBooksDrawerOpen(false);
    setManageBooksOpen(false);
    setPhonicsOpen(false);
    setStatsOpen(false);
    setDetailDrawerOpen(false);
    setLightbox(null);
  }, []);

  // Stop audio & cancel timers/requests on root unmount
  useEffect(
    () => () => {
      stopAudio();
      if (booksRefreshTimerRef.current !== null) {
        window.clearTimeout(booksRefreshTimerRef.current);
        booksRefreshTimerRef.current = null;
      }
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      bootstrapAbortRef.current?.abort();
      booksAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      pageAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      statsAbortRef.current?.abort();
      for (const entry of detailInFlightRef.current.values()) {
        entry.controller.abort();
      }
    },
    []
  );

  // Reset per-row reveals when mask turns off
  useEffect(() => {
    if (!masked) {
      setRevealedSlugs((prev) => (prev.size === 0 ? prev : new Set()));
    }
  }, [masked]);

  // Media query listener for 960px breakpoint
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_MEDIA);
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Reset mobile drawer flag when crossing into desktop two-pane layout
  useEffect(() => {
    if (isDesktop && detailDrawerOpen) {
      setDetailDrawerOpen(false);
    }
  }, [isDesktop, detailDrawerOpen]);

  // Theme application and system preference listener
  useEffect(() => {
    applyTheme(themeMode);
    if (themeMode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themeMode]);

  // Auto-play persistence
  const toggleAutoPlay = useCallback(() => {
    setAutoPlay((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTOPLAY_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Handle global 401 redirect to login
  useEffect(() => {
    setUnauthorizedHandler(() => {
      resetSessionState();
      setAuthStatus("guest");
    });
    return () => setUnauthorizedHandler(null);
  }, [resetSessionState]);

  // Apply authenticated bootstrap snapshot
  const applyBootstrap = useCallback(
    (res: Extract<BootstrapResponse, { authenticated: true }>) => {
      bootstrappedRef.current = true;
      hydratedListKeyRef.current = buildListKey(
        res.activeBookSlug,
        "all",
        "book",
        "due",
        ""
      );
      removedSinceFetchRef.current.clear();
      queueDirtyRef.current = false;
      pendingAdvanceRef.current = null;
      filterGenRef.current += 1;

      const serverNow = res.serverNow || Math.floor(Date.now() / 1000);
      const bootDayKey = shanghaiStudyDateKey(serverNow);
      studyDayKeyRef.current = bootDayKey;
      studiedTodayTrackerRef.current = {
        dateKey: bootDayKey,
        words: new Set(),
        directOnlyWords: new Set(),
      };
      lastActivityMsRef.current = Date.now();
      activeBufferMsRef.current = 0;
      activeBufferDateRef.current = bootDayKey;
      booksDirtyRef.current = false;

      setBooks(res.books);
      setStarBooks(res.starBooks);
      setGlobalDueCount(res.globalDueCount);
      setGlobalLearningCount(res.globalLearningCount ?? 0);
      setTotalMastered(res.totalMastered);
      setTodayDone(res.todayDone ?? 0);
      setNextDueAt(res.nextDueAt ?? null);
      setActiveBookSlug(res.activeBookSlug);
      setTab("all");
      setSearchScope("book");
      setDueScope("book");
      setDueModePref("due");
      setDueModeExplicit(false);
      setQuery("");
      setDebouncedQuery("");
      setRenderNowSec(serverNow);
      setWords(res.words);
      setNextCursor(res.nextCursor);
      setWordsLoading(false);
      setWordsLoadingMore(false);
      setWordsError(null);
      setWordsErrorScope("first");

      const firstSlug = res.words[0]?.slug ?? null;
      setSelectedSlug(firstSlug);
      setFcRevealedSlug(null);
      setDetailError(null);
      setDetailLoading(false);

      if (res.firstDetail) {
        setDetailLru(res.firstDetail.slug, res.firstDetail);
        setActiveDetail(
          res.firstDetail.slug === firstSlug ? res.firstDetail : null
        );
      } else {
        setActiveDetail(null);
      }

      setAuthStatus("auth");
    },
    [setDetailLru]
  );

  // Single-RTT bootstrap runner (initial mount + post-login)
  const runBootstrap = useCallback(async () => {
    bootstrapAbortRef.current?.abort();
    const controller = new AbortController();
    bootstrapAbortRef.current = controller;
    const reqSessionGen = sessionGenRef.current;

    try {
      const res = await fetchBootstrap({
        lastBook: readLastBook(),
        includeDetail: isDesktopRef.current,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        reqSessionGen !== sessionGenRef.current ||
        bootstrapAbortRef.current !== controller
      ) {
        return;
      }
      if (!res.authenticated) {
        resetSessionState();
        setAuthStatus("guest");
        return;
      }
      applyBootstrap(res);
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        reqSessionGen !== sessionGenRef.current
      ) {
        return;
      }
      resetSessionState();
      setAuthStatus("guest");
      if (!(err instanceof ApiError && err.status === 401)) {
        pushToast("初始化加载失败，请重试。", "error");
      }
    } finally {
      if (bootstrapAbortRef.current === controller) {
        bootstrapAbortRef.current = null;
      }
    }
  }, [applyBootstrap, pushToast, resetSessionState]);

  // Initial mount bootstrap
  useEffect(() => {
    void runBootstrap();
  }, [runBootstrap]);

  // Refresh books with AbortController + sequence guard
  const refreshBooks = useCallback(
    async (selectInitial = false) => {
      if (booksRefreshTimerRef.current !== null) {
        window.clearTimeout(booksRefreshTimerRef.current);
        booksRefreshTimerRef.current = null;
      }
      booksAbortRef.current?.abort();
      const controller = new AbortController();
      booksAbortRef.current = controller;
      const seq = ++booksSyncSeqRef.current;
      const reqSessionGen = sessionGenRef.current;
      try {
        const res = await fetchBooks(controller.signal);
        if (
          controller.signal.aborted ||
          seq !== booksSyncSeqRef.current ||
          reqSessionGen !== sessionGenRef.current
        ) {
          return;
        }
        if (pendingSlugsRef.current.size > 0) {
          // Do not clobber optimistic counts while reviews are still in flight
          booksDirtyRef.current = true;
          return;
        }
        booksDirtyRef.current = false;
        setBooks(res.books);
        setStarBooks(res.starBooks);
        setGlobalDueCount(res.globalDueCount);
        setGlobalLearningCount(res.globalLearningCount ?? 0);
        setTotalMastered(res.totalMastered);
        setTodayDone(res.todayDone ?? 0);
        setNextDueAt(res.nextDueAt ?? null);
        if (selectInitial) {
          setActiveBookSlug((prev) => {
            if (prev && res.books.some((b) => b.slug === prev)) return prev;
            const last = readLastBook();
            if (last && res.books.some((b) => b.slug === last)) return last;
            if (res.starBooks.length > 0) return res.starBooks[0];
            return res.books[0]?.slug ?? "";
          });
        }
      } catch (err) {
        if (
          isAbortError(err) ||
          controller.signal.aborted ||
          seq !== booksSyncSeqRef.current ||
          reqSessionGen !== sessionGenRef.current
        ) {
          return;
        }
        if (err instanceof ApiError && err.status === 401) return;
        pushToast("加载词书列表失败，请稍后重试。", "error");
      } finally {
        if (booksAbortRef.current === controller) {
          booksAbortRef.current = null;
        }
      }
    },
    [pushToast]
  );

  // Coalesce burst /api/books refreshes (1500ms debounce, defer when hidden or in-flight)
  const scheduleBooksRefresh = useCallback(
    (immediate = false) => {
      if (booksRefreshTimerRef.current !== null) {
        window.clearTimeout(booksRefreshTimerRef.current);
        booksRefreshTimerRef.current = null;
      }
      if (immediate) {
        void refreshBooks(false);
        return;
      }
      booksDirtyRef.current = true;
      booksRefreshTimerRef.current = window.setTimeout(() => {
        booksRefreshTimerRef.current = null;
        if (
          document.visibilityState === "hidden" ||
          pendingSlugsRef.current.size > 0
        ) {
          booksDirtyRef.current = true;
          return;
        }
        void refreshBooks(false);
      }, BOOKS_REFRESH_DEBOUNCE_MS);
    },
    [refreshBooks]
  );

  // Roll over study-day trackers when crossing UTC+8 04:00 boundary
  const syncStudyDay = useCallback(
    (nowSec: number, triggerRefresh = true): boolean => {
      const currentKey = shanghaiStudyDateKey(nowSec);
      if (currentKey === studyDayKeyRef.current) {
        if (studiedTodayTrackerRef.current.dateKey !== currentKey) {
          studiedTodayTrackerRef.current = {
            dateKey: currentKey,
            words: new Set(),
            directOnlyWords: new Set(),
          };
        }
        return false;
      }
      studyDayKeyRef.current = currentKey;
      studiedTodayTrackerRef.current = {
        dateKey: currentKey,
        words: new Set(),
        directOnlyWords: new Set(),
      };
      activeBufferMsRef.current = 0;
      activeBufferDateRef.current = currentKey;
      setTodayDone(0);
      booksDirtyRef.current = true;
      if (triggerRefresh) {
        scheduleBooksRefresh(true);
        if (tabRef.current === "due") {
          void loadWordsFirstPageRef.current();
        }
      }
      return true;
    },
    [scheduleBooksRefresh]
  );

  // Debounce search query (paused during Chinese IME composition)
  useEffect(() => {
    if (isComposingRef.current) return;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    const nextTrimmed = query.trim();
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      if (!isComposingRef.current) {
        setDebouncedQuery(nextTrimmed);
      }
    }, 200);
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [query]);

  // Pause debounced search during IME composition
  useEffect(() => {
    if (authStatus !== "auth" || !searchOpen || viewMode !== "list") return;
    const input = searchInputRef.current;
    if (!input) return;

    const onCompositionStart = () => {
      isComposingRef.current = true;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };

    const onCompositionEnd = () => {
      isComposingRef.current = false;
      const value = input.value.trim();
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        setDebouncedQuery(value);
      }, 200);
    };

    input.addEventListener("compositionstart", onCompositionStart);
    input.addEventListener("compositionend", onCompositionEnd);
    return () => {
      input.removeEventListener("compositionstart", onCompositionStart);
      input.removeEventListener("compositionend", onCompositionEnd);
    };
  }, [authStatus, searchOpen, viewMode]);

  // Load first page of words on filter/book/query change
  const loadWordsFirstPage = useCallback(async () => {
    if (authStatus !== "auth") return;
    if (
      !activeBookSlug &&
      !(tab === "due" && dueScope === "all") &&
      !debouncedQuery
    ) {
      return;
    }

    searchAbortRef.current?.abort();
    pageAbortRef.current?.abort();
    pageAbortRef.current = null;
    pageOpRef.current += 1;

    const controller = new AbortController();
    searchAbortRef.current = controller;
    const gen = ++filterGenRef.current;
    const reqSessionGen = sessionGenRef.current;

    setWordsLoading(true);
    setWordsLoadingMore(false);
    setWordsError(null);
    setWordsErrorScope("first");
    removedSinceFetchRef.current.clear();
    queueDirtyRef.current = false;
    pendingAdvanceRef.current = null;

    try {
      const res = await fetchWords({
        book:
          activeScope === "all" && tab === "due" && !isSearching
            ? ""
            : activeBookSlug,
        tab: isSearching ? "all" : tab,
        scope: activeScope,
        dueMode: tab === "due" && !isSearching ? effectiveDueMode : undefined,
        cursor: 0,
        q: debouncedQuery,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        gen !== filterGenRef.current ||
        reqSessionGen !== sessionGenRef.current
      ) {
        return;
      }
      removedSinceFetchRef.current.clear();
      setRenderNowSec(Math.floor(Date.now() / 1000));
      setWords(res.items);
      setNextCursor(res.nextCursor);
      setFcRevealedSlug(null);
      setSelectedSlug((prev) => {
        if (prev && res.items.some((i) => i.slug === prev)) return prev;
        return res.items[0]?.slug ?? null;
      });
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        gen !== filterGenRef.current ||
        reqSessionGen !== sessionGenRef.current
      ) {
        return;
      }
      if (err instanceof ApiError && err.status === 401) return;
      setWordsErrorScope("first");
      setWordsError(err instanceof Error ? err.message : "加载词汇失败。");
    } finally {
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
      }
      if (
        gen === filterGenRef.current &&
        reqSessionGen === sessionGenRef.current
      ) {
        setWordsLoading(false);
      }
    }
  }, [
    authStatus,
    activeBookSlug,
    tab,
    dueScope,
    activeScope,
    isSearching,
    effectiveDueMode,
    debouncedQuery,
  ]);

  loadWordsFirstPageRef.current = loadWordsFirstPage;

  useEffect(() => {
    if (authStatus !== "auth") return;
    if (hydratedListKeyRef.current !== null) {
      const hydratedKey = hydratedListKeyRef.current;
      hydratedListKeyRef.current = null;
      if (hydratedKey === scrollResetKey) {
        return;
      }
    }
    void loadWordsFirstPage();
  }, [authStatus, scrollResetKey, loadWordsFirstPage]);

  // Refetch currently loaded queue window only when explicitly reconciling
  const reloadQueueSnapshot = useCallback(
    async (targetLimitOverride?: number) => {
      if (authStatus !== "auth") return;
      if (tab !== "due" || effectiveDueMode !== "queue" || isSearching) return;
      if (wordsRef.current.length >= 300) return;

      pageAbortRef.current?.abort();
      const controller = new AbortController();
      pageAbortRef.current = controller;
      const gen = filterGenRef.current;
      const myPageOp = ++pageOpRef.current;
      const reqSessionGen = sessionGenRef.current;
      const reqQueueMutationGen = queueMutationGenRef.current;
      setWordsLoadingMore(false);
      const targetLimit =
        targetLimitOverride !== undefined
          ? Math.min(300, Math.max(30, targetLimitOverride))
          : Math.min(300, Math.max(30, wordsRef.current.length));

      try {
        const res = await fetchWords({
          book: activeScope === "all" ? "" : activeBookSlug,
          tab: "due",
          scope: activeScope,
          dueMode: "queue",
          cursor: 0,
          limit: targetLimit,
          q: "",
          signal: controller.signal,
        });
        if (
          controller.signal.aborted ||
          gen !== filterGenRef.current ||
          myPageOp !== pageOpRef.current ||
          reqSessionGen !== sessionGenRef.current ||
          reqQueueMutationGen !== queueMutationGenRef.current
        ) {
          return;
        }
        queueDirtyRef.current = false;
        removedSinceFetchRef.current.clear();
        setWords(res.items);
        setNextCursor(res.nextCursor);
        setRenderNowSec(Math.floor(Date.now() / 1000));
      } catch {
        // Keep current snapshot on silent refresh error
      } finally {
        if (pageAbortRef.current === controller) {
          pageAbortRef.current = null;
        }
      }
    },
    [
      authStatus,
      tab,
      effectiveDueMode,
      isSearching,
      activeScope,
      activeBookSlug,
    ]
  );

  const reloadQueueSnapshotRef = useRef(reloadQueueSnapshot);
  reloadQueueSnapshotRef.current = reloadQueueSnapshot;

  // Load more words (pagination)
  const loadMoreWords = useCallback(async () => {
    if (
      authStatus !== "auth" ||
      nextCursor === null ||
      wordsLoadingMore ||
      wordsLoading
    ) {
      return;
    }
    if (
      tab === "due" &&
      effectiveDueMode === "queue" &&
      !isSearching &&
      queueDirtyRef.current &&
      wordsRef.current.length < 300
    ) {
      const targetLimit = Math.min(300, wordsRef.current.length + 30);
      await reloadQueueSnapshot(targetLimit);
      return;
    }

    pageAbortRef.current?.abort();
    const controller = new AbortController();
    pageAbortRef.current = controller;
    const gen = filterGenRef.current;
    const myPageOp = ++pageOpRef.current;
    const reqSessionGen = sessionGenRef.current;
    const removedSnapshot = new Set(removedSinceFetchRef.current);
    const effectiveCursor = Math.max(0, nextCursor - removedSnapshot.size);

    setWordsLoadingMore(true);
    setWordsError(null);
    try {
      const res = await fetchWords({
        book:
          activeScope === "all" && tab === "due" && !isSearching
            ? ""
            : activeBookSlug,
        tab: isSearching ? "all" : tab,
        scope: activeScope,
        dueMode: tab === "due" && !isSearching ? effectiveDueMode : undefined,
        cursor: effectiveCursor,
        q: debouncedQuery,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        gen !== filterGenRef.current ||
        myPageOp !== pageOpRef.current ||
        reqSessionGen !== sessionGenRef.current
      ) {
        return;
      }
      for (const removedSlug of removedSnapshot) {
        removedSinceFetchRef.current.delete(removedSlug);
      }
      setWords((prev) => {
        const existing = new Set(prev.map((w) => w.slug));
        const additions = res.items.filter((w) => !existing.has(w.slug));
        return [...prev, ...additions];
      });
      setNextCursor(res.nextCursor);
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        gen !== filterGenRef.current ||
        myPageOp !== pageOpRef.current ||
        reqSessionGen !== sessionGenRef.current
      ) {
        return;
      }
      if (err instanceof ApiError && err.status === 401) return;
      setWordsErrorScope("more");
      setWordsError(err instanceof Error ? err.message : "加载更多词汇失败。");
    } finally {
      if (pageAbortRef.current === controller) {
        pageAbortRef.current = null;
      }
      if (
        gen === filterGenRef.current &&
        myPageOp === pageOpRef.current &&
        reqSessionGen === sessionGenRef.current
      ) {
        setWordsLoadingMore(false);
      }
    }
  }, [
    authStatus,
    nextCursor,
    wordsLoadingMore,
    wordsLoading,
    tab,
    effectiveDueMode,
    isSearching,
    reloadQueueSnapshot,
    activeScope,
    activeBookSlug,
    debouncedQuery,
  ]);

  const loadMoreWordsRef = useRef(loadMoreWords);
  loadMoreWordsRef.current = loadMoreWords;

  // Reset detail scroll position when switching words
  useEffect(() => {
    detailScrollRef.current?.scrollTo({ top: 0 });
  }, [effectiveSelectedSlug]);

  // Auto-load next page in flashcard mode when remaining <= 5
  const remainingFromSelected =
    selectedIndex >= 0 ? words.length - selectedIndex : 0;
  useEffect(() => {
    if (
      viewMode === "flashcard" &&
      (words.length === 0 || remainingFromSelected <= 5) &&
      nextCursor !== null &&
      !wordsLoadingMore &&
      !wordsLoading &&
      !wordsError
    ) {
      void loadMoreWords();
    }
  }, [
    viewMode,
    words.length,
    remainingFromSelected,
    nextCursor,
    wordsLoadingMore,
    wordsLoading,
    wordsError,
    loadMoreWords,
  ]);

  // Advance after pagination arrives or after item leaves tab
  useEffect(() => {
    const pending = pendingAdvanceRef.current;
    if (!pending) return;
    const prevIdx = words.findIndex((w) => w.slug === pending.slug);
    if (prevIdx >= 0) {
      const nextItem = words[prevIdx + 1];
      if (!nextItem) {
        if (nextCursor === null && !wordsLoadingMore) {
          pendingAdvanceRef.current = null;
        }
        return;
      }
      pendingAdvanceRef.current = null;
      setSelectedSlug(nextItem.slug);
      setFcRevealedSlug(null);
      if (viewMode === "list") {
        window.requestAnimationFrame(() => {
          document
            .querySelector(`[data-word-slug="${nextItem.slug}"]`)
            ?.scrollIntoView({ block: "nearest" });
        });
      }
      return;
    }

    pendingAdvanceRef.current = null;
    if (words.length > 0) {
      const fallbackItem = words[Math.min(pending.prevIndex, words.length - 1)];
      if (fallbackItem) {
        setSelectedSlug(fallbackItem.slug);
        setFcRevealedSlug(null);
        if (viewMode === "list") {
          window.requestAnimationFrame(() => {
            document
              .querySelector(`[data-word-slug="${fallbackItem.slug}"]`)
              ?.scrollIntoView({ block: "nearest" });
          });
        }
      }
    }
  }, [words, nextCursor, wordsLoadingMore, viewMode]);

  // Drive intraday due refresh timer from server nextDueAt (fallback UTC+8 04:00 study-day rollover)
  useEffect(() => {
    if (authStatus !== "auth") return;
    const nowSec = Math.floor(Date.now() / 1000);
    const nextRolloverSec = nextStudyDayStartSec(nowSec, 1);
    const targetSec =
      nextDueAt !== null && nextDueAt > nowSec
        ? Math.min(nextDueAt, nextRolloverSec)
        : nextRolloverSec;
    const delayMs = Math.max(500, (targetSec - nowSec) * 1000 + 300);
    const timer = window.setTimeout(() => {
      const fireSec = Math.floor(Date.now() / 1000);
      setRenderNowSec(fireSec);
      setTimerTick((n) => n + 1);
      const rolledOver = syncStudyDay(fireSec, true);
      if (!rolledOver) {
        scheduleBooksRefresh(true);
        if (tabRef.current === "due") {
          void loadWordsFirstPageRef.current();
        }
      }
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [authStatus, nextDueAt, timerTick, scheduleBooksRefresh, syncStudyDay]);

  // Pause focus timer on hide; refresh dirty/expired books, study day, and dirty queue on visible
  useEffect(() => {
    if (authStatus !== "auth") return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        markStudyActivity();
        return;
      }
      if (document.visibilityState !== "visible") return;
      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);
      setRenderNowSec(nowSec);
      const rolledOver = syncStudyDay(nowSec, true);
      lastActivityMsRef.current = nowMs;
      activeBufferDateRef.current = shanghaiStudyDateKey(nowSec);
      if (!rolledOver) {
        const dueExpired =
          nextDueAtRef.current !== null && nextDueAtRef.current <= nowSec;
        if (booksDirtyRef.current || dueExpired) {
          scheduleBooksRefresh(true);
        }
      }
      if (
        queueDirtyRef.current &&
        tabRef.current === "due" &&
        effectiveDueModeRef.current === "queue" &&
        !isSearchingRef.current
      ) {
        void reloadQueueSnapshotRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [authStatus, markStudyActivity, scheduleBooksRefresh, syncStudyDay]);

  // Shared detail fetch helper with single in-flight deduplication
  const startDetailFetch = useCallback(
    (slug: string, slugVer: number, force = false): InFlightDetailEntry => {
      const existing = detailInFlightRef.current.get(slug);
      if (existing && !force && existing.ver === slugVer) {
        return existing;
      }
      if (existing && force) {
        existing.controller.abort();
        detailInFlightRef.current.delete(slug);
      }

      const controller = new AbortController();
      const reqSessionGen = sessionGenRef.current;
      const entry: InFlightDetailEntry = {
        ver: slugVer,
        controller,
        promise: Promise.resolve(null as unknown as WordDetail),
      };

      entry.promise = fetchWordDetail(slug, controller.signal)
        .then((detail) => {
          if (
            controller.signal.aborted ||
            reqSessionGen !== sessionGenRef.current ||
            (detailVersionRef.current.get(slug) ?? 0) !== slugVer
          ) {
            return detail;
          }
          setDetailLru(slug, detail);
          if (detail.imageUrl) {
            preloadImage(detail.imageUrl);
          }
          if (effectiveSelectedSlugRef.current === slug) {
            setActiveDetail(detail);
            setDetailError(null);
            setDetailLoading(false);
          }
          return detail;
        })
        .finally(() => {
          if (detailInFlightRef.current.get(slug) === entry) {
            detailInFlightRef.current.delete(slug);
          }
        });

      detailInFlightRef.current.set(slug, entry);
      return entry;
    },
    [setDetailLru, preloadImage]
  );

  // Foreground detail load (reuses in-flight prefetch Promise)
  const loadDetail = useCallback(
    async (slug: string, force = false) => {
      if (!slug || authStatus !== "auth") return;
      if (!force) {
        const cached = getDetailFromLru(slug);
        if (cached) {
          setActiveDetail(cached);
          setDetailError(null);
          setDetailLoading(false);
          return;
        }
      }

      const gen = ++detailGenRef.current;
      const reqSessionGen = sessionGenRef.current;
      const slugVer = detailVersionRef.current.get(slug) ?? 0;

      const entry = startDetailFetch(slug, slugVer, force);
      if (detailAbortRef.current && detailAbortRef.current !== entry.controller) {
        detailAbortRef.current.abort();
      }
      detailAbortRef.current = entry.controller;

      setDetailLoading(true);
      setDetailError(null);

      try {
        const detail = await entry.promise;
        if (
          entry.controller.signal.aborted ||
          reqSessionGen !== sessionGenRef.current ||
          (detailVersionRef.current.get(slug) ?? 0) !== slugVer ||
          gen !== detailGenRef.current
        ) {
          return;
        }
        if (effectiveSelectedSlugRef.current === slug) {
          setActiveDetail(detail);
        }
      } catch (err) {
        if (
          isAbortError(err) ||
          entry.controller.signal.aborted ||
          reqSessionGen !== sessionGenRef.current ||
          gen !== detailGenRef.current
        ) {
          return;
        }
        if (err instanceof ApiError && err.status === 401) return;
        setDetailError(
          err instanceof Error ? err.message : "加载词条详情失败。"
        );
      } finally {
        if (detailAbortRef.current === entry.controller) {
          detailAbortRef.current = null;
        }
        if (
          gen === detailGenRef.current &&
          reqSessionGen === sessionGenRef.current
        ) {
          setDetailLoading(false);
        }
      }
    },
    [authStatus, getDetailFromLru, startDetailFetch]
  );

  // Silent background prefetch (writes only to ref LRU, zero root re-render)
  const prefetchDetail = useCallback(
    (slug: string) => {
      if (!slug || authStatus !== "auth") return;
      if (detailLruRef.current.has(slug) || detailInFlightRef.current.has(slug)) {
        return;
      }
      const slugVer = detailVersionRef.current.get(slug) ?? 0;
      const entry = startDetailFetch(slug, slugVer, false);
      entry.promise.catch(() => {
        // Silent prefetch miss; foreground load surfaces errors
      });
    },
    [authStatus, startDetailFetch]
  );

  useEffect(() => {
    if (!effectiveSelectedSlug) return;
    if (viewMode === "list" && !isDesktop && !detailDrawerOpen) return;
    void loadDetail(effectiveSelectedSlug);
  }, [
    effectiveSelectedSlug,
    viewMode,
    isDesktop,
    detailDrawerOpen,
    loadDetail,
  ]);

  // Prefetch next 3 word details + images, and next 2 word audios (skipped on mobile when drawer is closed)
  useEffect(() => {
    if (authStatus !== "auth") return;
    if (viewMode === "list" && !isDesktop && !detailDrawerOpen) return;
    if (selectedIndex < 0) return;
    for (let offset = 1; offset <= 3; offset += 1) {
      const idx = selectedIndex + offset;
      if (idx >= words.length) break;
      const nextWord = words[idx];
      const cached = detailLruRef.current.get(nextWord.slug);
      if (cached) {
        if (cached.imageUrl) {
          preloadImage(cached.imageUrl);
        }
      } else {
        prefetchDetail(nextWord.slug);
      }
      if (offset <= 2 && nextWord.audioUrl) {
        preloadAudio(nextWord.audioUrl);
      }
    }
  }, [
    authStatus,
    viewMode,
    isDesktop,
    detailDrawerOpen,
    selectedIndex,
    words,
    prefetchDetail,
    preloadImage,
  ]);

  // Stop audio on word change (declared before auto-play effect)
  const prevAudioWordSlugRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      prevAudioWordSlugRef.current !== null &&
      prevAudioWordSlugRef.current !== effectiveSelectedSlug
    ) {
      stopAudio();
    }
    prevAudioWordSlugRef.current = effectiveSelectedSlug;
  }, [effectiveSelectedSlug]);

  // Stop audio on view mode switch
  const prevAudioViewModeRef = useRef<ViewMode>(viewMode);
  useEffect(() => {
    if (prevAudioViewModeRef.current !== viewMode) {
      stopAudio();
      prevAudioViewModeRef.current = viewMode;
    }
  }, [viewMode]);

  // Stop audio when mobile detail drawer closes in list mode
  useEffect(() => {
    if (viewMode === "list" && !isDesktop && !detailDrawerOpen) {
      stopAudio();
    }
  }, [viewMode, isDesktop, detailDrawerOpen]);

  // Auto-play audio when active word changes (if enabled)
  useEffect(() => {
    if (!autoPlay || authStatus !== "auth") return;
    if (!effectiveSelectedSlug) return;
    if (viewMode === "list" && !isDesktop && !detailDrawerOpen) return;
    if (lastAutoPlayedSlugRef.current === effectiveSelectedSlug) return;
    const detailMatch =
      activeDetail?.slug === effectiveSelectedSlug
        ? activeDetail
        : detailLruRef.current.get(effectiveSelectedSlug);
    const itemAudio = detailMatch?.audioUrl || selectedItem?.audioUrl || "";
    const fallbackWord = detailMatch?.word || selectedItem?.word || "";
    if (!itemAudio && !fallbackWord) return;
    if (lastAutoPlayedSlugRef.current === null) {
      lastAutoPlayedSlugRef.current = effectiveSelectedSlug;
      return;
    }
    lastAutoPlayedSlugRef.current = effectiveSelectedSlug;
    void playAudio(itemAudio, undefined, fallbackWord).then((res) => {
      if (res === "error") handleAudioError();
    });
  }, [
    autoPlay,
    authStatus,
    effectiveSelectedSlug,
    viewMode,
    isDesktop,
    detailDrawerOpen,
    activeDetail,
    selectedItem,
    handleAudioError,
  ]);

  // Load stats when stats modal opens
  const loadStats = useCallback(async () => {
    statsAbortRef.current?.abort();
    const controller = new AbortController();
    statsAbortRef.current = controller;
    const reqSessionGen = sessionGenRef.current;

    setStatsLoading(true);
    setStatsError(null);
    try {
      const res = await fetchStats(controller.signal);
      if (controller.signal.aborted || reqSessionGen !== sessionGenRef.current) {
        return;
      }
      setStats(res);
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        reqSessionGen !== sessionGenRef.current
      ) {
        return;
      }
      if (err instanceof ApiError && err.status === 401) return;
      setStatsError(err instanceof Error ? err.message : "加载统计失败。");
    } finally {
      if (statsAbortRef.current === controller) {
        statsAbortRef.current = null;
      }
      if (reqSessionGen === sessionGenRef.current) {
        setStatsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (statsOpen && authStatus === "auth") {
      void loadStats();
    }
  }, [statsOpen, authStatus, loadStats]);

  // Save starred books
  const handleSaveStarBooks = useCallback(
    async (slugs: string[]) => {
      if (savingStarBooks) return;
      const reqSessionGen = sessionGenRef.current;
      setSavingStarBooks(true);
      try {
        const res = await saveStarBooks(slugs);
        if (reqSessionGen !== sessionGenRef.current) return;
        booksSyncSeqRef.current += 1;
        setStarBooks(res.starBooks);
        setManageBooksOpen(false);
        pushToast("已更新我的词书。", "success");
      } catch (err) {
        if (reqSessionGen !== sessionGenRef.current) return;
        if (err instanceof ApiError && err.status === 401) return;
        pushToast(
          err instanceof Error ? err.message : "保存词书失败，请稍后重试。",
          "error"
        );
        scheduleBooksRefresh(true);
      } finally {
        if (reqSessionGen === sessionGenRef.current) {
          setSavingStarBooks(false);
        }
      }
    },
    [savingStarBooks, pushToast, scheduleBooksRefresh]
  );

  // Navigate list / flashcard selection by delta
  const moveSelection = useCallback(
    (delta: number) => {
      const list = wordsRef.current;
      if (list.length === 0) return;
      markStudyActivity();
      pendingAdvanceRef.current = null;
      lastAdvanceOpRef.current += 1;
      const curSlug = effectiveSelectedSlugRef.current;
      const curIdx = curSlug ? list.findIndex((w) => w.slug === curSlug) : -1;
      const cur = curIdx >= 0 ? curIdx : 0;
      const next = Math.max(0, Math.min(list.length - 1, cur + delta));
      const target = list[next];
      if (!target) return;
      setSelectedSlug(target.slug);
      // Only auto-reveal flashcard back for server-confirmed reviewed words
      if (
        viewMode === "flashcard" &&
        delta < 0 &&
        confirmedReviewedSlugsRef.current.has(target.slug)
      ) {
        setFcRevealedSlug(target.slug);
      } else {
        setFcRevealedSlug(null);
      }
      if (
        next >= list.length - 3 &&
        nextCursor !== null &&
        !wordsLoadingMore &&
        !wordsLoading &&
        !wordsError
      ) {
        void loadMoreWordsRef.current();
      }
      if (viewMode === "list") {
        window.requestAnimationFrame(() => {
          document
            .querySelector(`[data-word-slug="${target.slug}"]`)
            ?.scrollIntoView({ block: "nearest" });
        });
      }
    },
    [
      markStudyActivity,
      viewMode,
      nextCursor,
      wordsLoadingMore,
      wordsLoading,
      wordsError,
    ]
  );

  const advanceAfterReview = useCallback(
    (slug: string, willLeaveTab: boolean) => {
      const list = wordsRef.current;
      setFcRevealedSlug(null);
      const idx = list.findIndex((w) => w.slug === slug);
      if (idx < 0) return;
      if (idx < list.length - 1) {
        const nextTarget = list[idx + 1];
        setSelectedSlug(nextTarget.slug);
        if (viewMode === "list") {
          window.requestAnimationFrame(() => {
            document
              .querySelector(`[data-word-slug="${nextTarget.slug}"]`)
              ?.scrollIntoView({ block: "nearest" });
          });
        }
        if (
          idx + 1 >= list.length - 3 &&
          nextCursor !== null &&
          !wordsLoadingMore &&
          !wordsLoading &&
          !wordsError
        ) {
          void loadMoreWordsRef.current();
        }
        return;
      }

      if (nextCursor !== null && !wordsError) {
        pendingAdvanceRef.current = { slug, prevIndex: idx };
        if (!wordsLoadingMore && !wordsLoading) {
          void loadMoreWordsRef.current();
        }
        return;
      }

      if (willLeaveTab && idx > 0) {
        const prevTarget = list[idx - 1];
        setSelectedSlug(prevTarget.slug);
        if (viewMode === "list") {
          window.requestAnimationFrame(() => {
            document
              .querySelector(`[data-word-slug="${prevTarget.slug}"]`)
              ?.scrollIntoView({ block: "nearest" });
          });
        }
      }
    },
    [viewMode, nextCursor, wordsError, wordsLoadingMore, wordsLoading]
  );

  // Submit review: optimistic UI + exact delta rollback, local queue reorder, debounced books refresh
  const handleReview = useCallback(
    async (
      slug: string,
      rating: ReviewRating,
      options: { advance?: boolean } = {}
    ) => {
      if (
        queryRef.current.trim() !== debouncedQueryRef.current ||
        wordsLoadingRef.current ||
        (wordsErrorRef.current !== null && wordsErrorScopeRef.current === "first")
      ) {
        return;
      }
      if (pendingSlugsRef.current.has(slug)) return;

      const nowGuess = Math.floor(Date.now() / 1000);
      syncStudyDay(nowGuess, true);
      const reviewDayKey = shanghaiStudyDateKey(nowGuess);
      const takenDuration =
        rating !== "unmaster"
          ? takeActiveDurationSec()
          : (() => {
              markStudyActivity();
              return { sec: 0, dateKey: reviewDayKey };
            })();

      const hadReviewed = sessionReviewedSlugsRef.current.has(slug);
      const prevHadConfirmedReviewed =
        confirmedReviewedSlugsRef.current.has(slug);
      sessionReviewedSlugsRef.current.add(slug);

      const requestId = createRequestId();
      const reqSessionGen = sessionGenRef.current;
      const reqFilterGen = filterGenRef.current;
      const reviewDetailVer = (detailVersionRef.current.get(slug) ?? 0) + 1;
      detailVersionRef.current.set(slug, reviewDetailVer);
      const myAdvanceOp = options.advance ? ++lastAdvanceOpRef.current : 0;

      const prevIndex = wordsRef.current.findIndex((w) => w.slug === slug);
      const prevWordItem =
        prevIndex >= 0 ? wordsRef.current[prevIndex] : null;
      const prevDetailItem = detailLruRef.current.get(slug) ?? null;
      const prevSelectedSlug = effectiveSelectedSlugRef.current;
      const wasSelected = prevSelectedSlug === slug;
      const prevRevealedSlug = fcRevealedSlugRef.current;
      const wasFlashRevealed = prevRevealedSlug === slug;
      const wasRowRevealed = revealedSlugsRef.current.has(slug);

      const currentTab = tabRef.current;
      const currentDueMode = effectiveDueModeRef.current;
      const currentSearching = isSearchingRef.current;

      const predictedWillLeave =
        !currentSearching &&
        (currentTab === "new"
          ? rating !== "unmaster"
          : currentTab === "mastered"
            ? rating !== "master" && rating !== "good"
            : currentTab === "due"
              ? rating === "master" ||
                rating === "unmaster" ||
                (currentDueMode === "due" && rating !== "enqueue")
              : false);

      pendingRequestsRef.current.set(slug, requestId);
      pendingSlugsRef.current.add(slug);
      setPendingSlugs((prev) => {
        const next = new Set(prev);
        next.add(slug);
        return next;
      });

      // Local delta tracking so concurrent burst failures only invert their own delta
      let deltaMastered = 0;
      let deltaLearning = 0;
      let deltaDue = 0;
      let deltaTodayDone = 0;
      let targetBookSlug = "";
      let addedToWords = false;
      let addedToDirectOnly = false;
      let removedFromWords = false;
      let removedFromDirectOnly = false;

      if (prevWordItem) {
        let optimisticMem: WordListItem["memory"];
        if (rating === "again") {
          optimisticMem = {
            ...prevWordItem.memory,
            isMastered: false,
            fsrsState: prevWordItem.memory.fsrsState >= 2 ? 3 : 1,
            dueAt: nowGuess + 600,
          };
        } else if (rating === "hard") {
          optimisticMem = {
            ...prevWordItem.memory,
            isMastered: false,
            fsrsState: 2,
            dueAt: nextStudyDayStartSec(nowGuess, 2),
          };
        } else if (rating === "good") {
          optimisticMem = {
            ...prevWordItem.memory,
            isMastered: prevWordItem.memory.isMastered,
            fsrsState: 2,
            dueAt: nextStudyDayStartSec(
              nowGuess,
              prevWordItem.memory.isMastered ? 30 : 4
            ),
          };
        } else if (rating === "master") {
          optimisticMem = {
            ...prevWordItem.memory,
            isMastered: true,
            fsrsState: 2,
            dueAt:
              prevWordItem.memory.dueAt > nowGuess
                ? prevWordItem.memory.dueAt
                : nextStudyDayStartSec(nowGuess, 30),
          };
        } else if (rating === "unmaster") {
          optimisticMem = {
            ...prevWordItem.memory,
            isMastered: false,
            fsrsState: 0,
            dueAt: 0,
          };
        } else {
          optimisticMem = {
            ...prevWordItem.memory,
            isMastered: false,
            fsrsState:
              prevWordItem.memory.fsrsState > 0
                ? prevWordItem.memory.fsrsState
                : 1,
            dueAt: nowGuess,
          };
        }
        setRenderNowSec(nowGuess);

        const prevMem = prevWordItem.memory;
        const prevMastered = prevMem.isMastered;
        const prevLearning =
          !prevMem.isMastered &&
          prevMem.fsrsState >= 1 &&
          prevMem.fsrsState <= 3;
        const prevDue =
          prevLearning && prevMem.dueAt > 0 && prevMem.dueAt <= nowGuess;

        const nextMastered = optimisticMem.isMastered;
        const nextLearning =
          !optimisticMem.isMastered &&
          optimisticMem.fsrsState >= 1 &&
          optimisticMem.fsrsState <= 3;
        const nextDue =
          nextLearning &&
          optimisticMem.dueAt > 0 &&
          optimisticMem.dueAt <= nowGuess;

        deltaMastered = (nextMastered ? 1 : 0) - (prevMastered ? 1 : 0);
        deltaLearning = (nextLearning ? 1 : 0) - (prevLearning ? 1 : 0);
        deltaDue = (nextDue ? 1 : 0) - (prevDue ? 1 : 0);

        const tracker = studiedTodayTrackerRef.current;
        if (tracker.dateKey === reviewDayKey) {
          if (rating === "again" || rating === "hard" || rating === "good") {
            if (!tracker.words.has(slug)) {
              tracker.words.add(slug);
              deltaTodayDone = 1;
              addedToWords = true;
            } else if (tracker.directOnlyWords.has(slug)) {
              tracker.directOnlyWords.delete(slug);
              removedFromDirectOnly = true;
            }
          } else if (rating === "master") {
            if (!prevMastered && !tracker.words.has(slug)) {
              tracker.words.add(slug);
              tracker.directOnlyWords.add(slug);
              deltaTodayDone = 1;
              addedToWords = true;
              addedToDirectOnly = true;
            }
          } else if (rating === "unmaster") {
            if (tracker.directOnlyWords.has(slug)) {
              tracker.directOnlyWords.delete(slug);
              tracker.words.delete(slug);
              deltaTodayDone = -1;
              removedFromDirectOnly = true;
              removedFromWords = true;
            }
          }
        }

        targetBookSlug =
          activeScopeRef.current === "book"
            ? activeBookSlugRef.current
            : prevWordItem.bookName
              ? (booksRef.current.find((b) => b.name === prevWordItem.bookName)
                  ?.slug ?? "")
              : "";

        if (deltaTodayDone !== 0) {
          setTodayDone((prev) => Math.max(0, prev + deltaTodayDone));
        }
        if (deltaMastered !== 0) {
          setTotalMastered((prev) => Math.max(0, prev + deltaMastered));
        }
        if (deltaDue !== 0) {
          setGlobalDueCount((prev) => Math.max(0, prev + deltaDue));
        }
        if (deltaLearning !== 0) {
          setGlobalLearningCount((prev) => Math.max(0, prev + deltaLearning));
        }
        if (
          targetBookSlug &&
          (deltaMastered !== 0 || deltaDue !== 0 || deltaLearning !== 0)
        ) {
          setBooks((prev) =>
            prev.map((b) =>
              b.slug === targetBookSlug
                ? {
                    ...b,
                    masteredCount: Math.max(0, b.masteredCount + deltaMastered),
                    dueCount: Math.max(0, b.dueCount + deltaDue),
                    learningCount: Math.max(0, b.learningCount + deltaLearning),
                  }
                : b
            )
          );
        }

        const appliedMem = optimisticMem;
        setWords((prev) =>
          prev.map((w) =>
            w.slug === slug ? { ...w, memory: appliedMem } : w
          )
        );
        if (prevDetailItem) {
          const optimisticDetail: WordDetail = {
            ...prevDetailItem,
            memory: {
              ...prevDetailItem.memory,
              isMastered: appliedMem.isMastered,
              fsrsState: appliedMem.fsrsState,
              dueAt: appliedMem.dueAt,
            },
          };
          setDetailLru(slug, optimisticDetail);
          if (effectiveSelectedSlugRef.current === slug) {
            setActiveDetail(optimisticDetail);
          }
        }
      }

      const opId = ++undoOpIdRef.current;
      let resolveUndoToken: (token: WordUndoPayload | null) => void = () => {};
      let resolvedUndoToken: WordUndoPayload | null = null;
      const tokenPromise = new Promise<WordUndoPayload | null>((resolve) => {
        resolveUndoToken = resolve;
      });
      const nextUndoRecord: UndoRecord = {
        opId,
        slug,
        rating,
        prevIndex,
        prevWordItem,
        prevDetailItem,
        wasSelected,
        prevSelectedSlug,
        wasFlashRevealed,
        wasRowRevealed,
        prevHadSessionReviewed: hadReviewed,
        prevHadConfirmedReviewed,
        targetTab: currentTab,
        targetDueMode: currentDueMode,
        targetSearching: currentSearching,
        targetFilterGen: reqFilterGen,
        deltaMastered,
        deltaLearning,
        deltaDue,
        deltaTodayDone,
        targetBookSlug,
        reviewDayKey,
        addedToWords,
        addedToDirectOnly,
        removedFromWords,
        removedFromDirectOnly,
        tokenPromise,
      };
      undoRecordRef.current = nextUndoRecord;
      setUndoRecord(nextUndoRecord);

      if (options.advance) {
        advanceAfterReview(slug, predictedWillLeave);
      }

      try {
        // Never abort POST review requests
        const res = await submitWordReview(
          slug,
          rating,
          requestId,
          takenDuration.sec > 0 ? takenDuration.sec : undefined
        );
        if (reqSessionGen !== sessionGenRef.current) return;

        resolvedUndoToken = res.undo ?? null;
        if (!res.undo && undoRecordRef.current?.opId === opId) {
          undoRecordRef.current = null;
          setUndoRecord(null);
        }

        if (rating === "unmaster") {
          confirmedReviewedSlugsRef.current.delete(slug);
        } else {
          confirmedReviewedSlugsRef.current.add(slug);
        }

        const nowSec = Math.floor(Date.now() / 1000);
        setRenderNowSec(nowSec);
        const nextMemSummary = {
          isMastered: res.memory.isMastered,
          fsrsState: res.memory.fsrsState,
          dueAt: res.memory.dueAt,
          stability: res.memory.stability,
        };
        const stayInCurrentTab = shouldStayInTab(
          currentTab,
          currentDueMode,
          nextMemSummary,
          nowSec
        );

        if (reqFilterGen === filterGenRef.current) {
          if (!currentSearching && currentTab !== "all" && prevWordItem) {
            if (!stayInCurrentTab) {
              removedSinceFetchRef.current.add(slug);
            } else {
              removedSinceFetchRef.current.delete(slug);
            }
          }

          if (
            !currentSearching &&
            currentTab === "due" &&
            currentDueMode === "queue"
          ) {
            // Reorder locally by (dueAt <= now ? 0 : 1, dueAt) instead of re-fetching 300 words
            queueMutationGenRef.current += 1;
            queueDirtyRef.current = true;
            setWords((prev) => {
              const target = prev.find((w) => w.slug === slug);
              const rest = prev.filter((w) => w.slug !== slug);
              if (!target) return prev;
              const updatedTarget = { ...target, memory: nextMemSummary };
              return stayInCurrentTab
                ? insertWordInQueueOrder(rest, updatedTarget, nowSec)
                : rest;
            });
          } else {
            setWords((prev) => {
              const updated = prev.map((w) =>
                w.slug === slug ? { ...w, memory: nextMemSummary } : w
              );
              return currentSearching || stayInCurrentTab
                ? updated
                : updated.filter((w) => w.slug !== slug);
            });
          }
        } else {
          // User switched tabs/filters while POST was in flight; revalidate active list
          void loadWordsFirstPageRef.current();
        }

        if ((detailVersionRef.current.get(slug) ?? 0) === reviewDetailVer) {
          const existingDetail = detailLruRef.current.get(slug);
          if (existingDetail) {
            const updatedDetail: WordDetail = {
              ...existingDetail,
              memory: res.memory,
              previews: res.previews,
            };
            setDetailLru(slug, updatedDetail);
            if (effectiveSelectedSlugRef.current === slug) {
              setActiveDetail(updatedDetail);
            }
          } else if (effectiveSelectedSlugRef.current === slug) {
            void loadDetail(slug, true);
          }
        }

        scheduleBooksRefresh(false);
      } catch (err) {
        if (reqSessionGen !== sessionGenRef.current) return;
        if (pendingRequestsRef.current.get(slug) !== requestId) return;

        if (undoRecordRef.current?.opId === opId) {
          undoRecordRef.current = null;
          setUndoRecord(null);
        }

        if (
          takenDuration.sec > 0 &&
          activeBufferDateRef.current === takenDuration.dateKey
        ) {
          activeBufferMsRef.current = Math.min(
            MAX_ACTIVE_BUFFER_MS,
            activeBufferMsRef.current + takenDuration.sec * 1000
          );
        }

        if (studyDayKeyRef.current === reviewDayKey) {
          const tracker = studiedTodayTrackerRef.current;
          if (tracker.dateKey === reviewDayKey) {
            if (addedToWords) tracker.words.delete(slug);
            if (addedToDirectOnly) tracker.directOnlyWords.delete(slug);
            if (removedFromWords) tracker.words.add(slug);
            if (removedFromDirectOnly) tracker.directOnlyWords.add(slug);
          }
          if (deltaTodayDone !== 0) {
            setTodayDone((prev) => Math.max(0, prev - deltaTodayDone));
          }
          if (deltaMastered !== 0) {
            setTotalMastered((prev) => Math.max(0, prev - deltaMastered));
          }
          if (deltaDue !== 0) {
            setGlobalDueCount((prev) => Math.max(0, prev - deltaDue));
          }
          if (deltaLearning !== 0) {
            setGlobalLearningCount((prev) => Math.max(0, prev - deltaLearning));
          }
          if (
            targetBookSlug &&
            (deltaMastered !== 0 || deltaDue !== 0 || deltaLearning !== 0)
          ) {
            setBooks((prev) =>
              prev.map((b) =>
                b.slug === targetBookSlug
                  ? {
                      ...b,
                      masteredCount: Math.max(
                        0,
                        b.masteredCount - deltaMastered
                      ),
                      dueCount: Math.max(0, b.dueCount - deltaDue),
                      learningCount: Math.max(
                        0,
                        b.learningCount - deltaLearning
                      ),
                    }
                  : b
              )
            );
          }
        }

        if (!hadReviewed) {
          sessionReviewedSlugsRef.current.delete(slug);
        }
        if (pendingAdvanceRef.current?.slug === slug) {
          pendingAdvanceRef.current = null;
        }
        if (reqFilterGen === filterGenRef.current && prevWordItem) {
          setWords((prev) => {
            if (prev.some((w) => w.slug === slug)) {
              return prev.map((w) => (w.slug === slug ? prevWordItem : w));
            }
            return [prevWordItem, ...prev];
          });
        }
        if (
          prevDetailItem &&
          (detailVersionRef.current.get(slug) ?? 0) === reviewDetailVer
        ) {
          setDetailLru(slug, prevDetailItem);
          if (effectiveSelectedSlugRef.current === slug) {
            setActiveDetail(prevDetailItem);
          }
        }
        if (
          options.advance &&
          myAdvanceOp === lastAdvanceOpRef.current &&
          reqFilterGen === filterGenRef.current
        ) {
          setSelectedSlug(prevSelectedSlug);
          setFcRevealedSlug(prevRevealedSlug);
        }
        if (err instanceof ApiError && err.status === 401) return;
        pushToast(
          err instanceof Error
            ? `保存进度失败：${err.message}（已回滚当前词）`
            : "保存进度失败，已回滚当前词。",
          "error"
        );
      } finally {
        if (pendingRequestsRef.current.get(slug) === requestId) {
          pendingRequestsRef.current.delete(slug);
          pendingSlugsRef.current.delete(slug);
          setPendingSlugs((prev) => {
            if (!prev.has(slug)) return prev;
            const next = new Set(prev);
            next.delete(slug);
            return next;
          });
          if (
            pendingSlugsRef.current.size === 0 &&
            booksDirtyRef.current &&
            booksRefreshTimerRef.current === null &&
            reqSessionGen === sessionGenRef.current
          ) {
            scheduleBooksRefresh(false);
          }
        }
        resolveUndoToken(resolvedUndoToken);
      }
    },
    [
      advanceAfterReview,
      loadDetail,
      markStudyActivity,
      pushToast,
      scheduleBooksRefresh,
      setDetailLru,
      syncStudyDay,
      takeActiveDurationSec,
    ]
  );

  const handleReviewRef = useRef(handleReview);
  handleReviewRef.current = handleReview;

  // Single-step undo: awaits in-flight review token so fast D -> Z works seamlessly
  const handleUndo = useCallback(async () => {
    const record = undoRecordRef.current;
    if (!record || isUndoingRef.current) return;

    const reqSessionGen = sessionGenRef.current;
    isUndoingRef.current = true;
    setIsUndoing(true);

    let lockedSlug = false;
    try {
      const token = await record.tokenPromise;
      if (
        !token ||
        reqSessionGen !== sessionGenRef.current ||
        undoRecordRef.current?.opId !== record.opId ||
        pendingSlugsRef.current.has(record.slug)
      ) {
        if (
          !token &&
          reqSessionGen === sessionGenRef.current &&
          undoRecordRef.current?.opId === record.opId
        ) {
          undoRecordRef.current = null;
          setUndoRecord(null);
        }
        return;
      }

      lockedSlug = true;
      pendingSlugsRef.current.add(record.slug);
      setPendingSlugs((prev) => {
        const next = new Set(prev);
        next.add(record.slug);
        return next;
      });

      const undoDetailVer = (detailVersionRef.current.get(record.slug) ?? 0) + 1;
      detailVersionRef.current.set(record.slug, undoDetailVer);

      const sameFilter = record.targetFilterGen === filterGenRef.current;
      const undoNowSec = Math.floor(Date.now() / 1000);
      setRenderNowSec(undoNowSec);

      // Snapshot post-review state so failed undo POST can revert accurately
      const postReviewWordIndex = wordsRef.current.findIndex(
        (w) => w.slug === record.slug
      );
      const postReviewWordItem =
        postReviewWordIndex >= 0 ? wordsRef.current[postReviewWordIndex] : null;
      const postReviewDetailItem = detailLruRef.current.get(record.slug) ?? null;
      const postReviewSelectedSlug = effectiveSelectedSlugRef.current;
      const postReviewFlashRevealedSlug = fcRevealedSlugRef.current;
      const postReviewRowRevealed = revealedSlugsRef.current.has(record.slug);
      const postReviewHadSessionReviewed = sessionReviewedSlugsRef.current.has(
        record.slug
      );
      const postReviewHadConfirmedReviewed =
        confirmedReviewedSlugsRef.current.has(record.slug);
      const postReviewWasRemovedSinceFetch = removedSinceFetchRef.current.has(
        record.slug
      );

      // Restore session flags
      if (record.prevHadSessionReviewed) {
        sessionReviewedSlugsRef.current.add(record.slug);
      } else {
        sessionReviewedSlugsRef.current.delete(record.slug);
      }
      if (record.prevHadConfirmedReviewed) {
        confirmedReviewedSlugsRef.current.add(record.slug);
      } else {
        confirmedReviewedSlugsRef.current.delete(record.slug);
      }

      // Restore active study duration buffer (capped at MAX_ACTIVE_BUFFER_MS)
      let restoredDurationMs = 0;
      let restoredDurationDateKey = "";
      if (
        token.appliedDurationSec > 0 &&
        activeBufferDateRef.current === token.studyDate
      ) {
        const beforeMs = activeBufferMsRef.current;
        const afterMs = Math.min(
          MAX_ACTIVE_BUFFER_MS,
          beforeMs + token.appliedDurationSec * 1000
        );
        activeBufferMsRef.current = afterMs;
        restoredDurationMs = afterMs - beforeMs;
        restoredDurationDateKey = token.studyDate;
      }

      // Restore today tracker & todayDone accounting for hadOtherTodayStudy
      const tracker = studiedTodayTrackerRef.current;
      const prevTrackerHadWord = tracker.words.has(record.slug);
      const prevTrackerHadDirectOnly = tracker.directOnlyWords.has(record.slug);
      let undoDeltaTodayDone = 0;
      const matchesReviewDay =
        studyDayKeyRef.current === record.reviewDayKey &&
        tracker.dateKey === record.reviewDayKey;

      if (matchesReviewDay) {
        if (token.hadOtherTodayStudy) {
          if (record.addedToDirectOnly) {
            tracker.directOnlyWords.delete(record.slug);
          }
          if (record.removedFromWords) {
            tracker.words.add(record.slug);
          }
          if (record.removedFromDirectOnly) {
            tracker.directOnlyWords.add(record.slug);
          }
          if (record.deltaTodayDone < 0) {
            undoDeltaTodayDone = -record.deltaTodayDone;
          }
        } else {
          if (record.addedToWords) tracker.words.delete(record.slug);
          if (record.addedToDirectOnly) {
            tracker.directOnlyWords.delete(record.slug);
          }
          if (record.removedFromWords) tracker.words.add(record.slug);
          if (record.removedFromDirectOnly) {
            tracker.directOnlyWords.add(record.slug);
          }
          undoDeltaTodayDone = -record.deltaTodayDone;
        }
      }

      if (undoDeltaTodayDone !== 0) {
        setTodayDone((prev) => Math.max(0, prev + undoDeltaTodayDone));
      }
      if (record.deltaMastered !== 0) {
        setTotalMastered((prev) => Math.max(0, prev - record.deltaMastered));
      }
      if (record.deltaDue !== 0) {
        setGlobalDueCount((prev) => Math.max(0, prev - record.deltaDue));
      }
      if (record.deltaLearning !== 0) {
        setGlobalLearningCount((prev) =>
          Math.max(0, prev - record.deltaLearning)
        );
      }
      if (
        record.targetBookSlug &&
        (record.deltaMastered !== 0 ||
          record.deltaDue !== 0 ||
          record.deltaLearning !== 0)
      ) {
        setBooks((prev) =>
          prev.map((b) =>
            b.slug === record.targetBookSlug
              ? {
                  ...b,
                  masteredCount: Math.max(
                    0,
                    b.masteredCount - record.deltaMastered
                  ),
                  dueCount: Math.max(0, b.dueCount - record.deltaDue),
                  learningCount: Math.max(
                    0,
                    b.learningCount - record.deltaLearning
                  ),
                }
              : b
          )
        );
      }

      if (sameFilter && !record.targetSearching && record.targetTab !== "all") {
        removedSinceFetchRef.current.delete(record.slug);
      }

      if (pendingAdvanceRef.current?.slug === record.slug) {
        pendingAdvanceRef.current = null;
      }

      if (sameFilter && record.prevWordItem) {
        const restoredItem = record.prevWordItem;
        if (
          !record.targetSearching &&
          record.targetTab === "due" &&
          record.targetDueMode === "queue"
        ) {
          queueMutationGenRef.current += 1;
          queueDirtyRef.current = true;
          setWords((prev) => {
            const rest = prev.filter((w) => w.slug !== record.slug);
            return insertWordInQueueOrder(rest, restoredItem, undoNowSec);
          });
        } else {
          setWords((prev) => {
            if (prev.some((w) => w.slug === record.slug)) {
              return prev.map((w) =>
                w.slug === record.slug ? restoredItem : w
              );
            }
            const insertAt = Math.min(Math.max(0, record.prevIndex), prev.length);
            return [
              ...prev.slice(0, insertAt),
              restoredItem,
              ...prev.slice(insertAt),
            ];
          });
        }
      }

      if (record.prevDetailItem) {
        setDetailLru(record.slug, record.prevDetailItem);
        if (
          effectiveSelectedSlugRef.current === record.slug ||
          (record.wasSelected && sameFilter && record.prevWordItem)
        ) {
          setActiveDetail(record.prevDetailItem);
        }
      }

      setRevealedSlugs((prev) => {
        const has = prev.has(record.slug);
        if (record.wasRowRevealed === has) return prev;
        const next = new Set(prev);
        if (record.wasRowRevealed) next.add(record.slug);
        else next.delete(record.slug);
        return next;
      });

      let undoSelectionOp: number | null = null;
      if (record.wasSelected && sameFilter && record.prevWordItem) {
        undoSelectionOp = ++lastAdvanceOpRef.current;
        setSelectedSlug(record.slug);
        setFcRevealedSlug(record.wasFlashRevealed ? record.slug : null);
        if (viewModeRef.current === "list") {
          window.requestAnimationFrame(() => {
            document
              .querySelector(`[data-word-slug="${record.slug}"]`)
              ?.scrollIntoView({ block: "nearest" });
          });
        }
      }

      const revertDurationAndFlags = () => {
        if (
          restoredDurationMs > 0 &&
          activeBufferDateRef.current === restoredDurationDateKey
        ) {
          activeBufferMsRef.current = Math.max(
            0,
            activeBufferMsRef.current - restoredDurationMs
          );
        }
        const curTracker = studiedTodayTrackerRef.current;
        if (
          studyDayKeyRef.current === record.reviewDayKey &&
          curTracker.dateKey === record.reviewDayKey
        ) {
          if (prevTrackerHadWord) curTracker.words.add(record.slug);
          else curTracker.words.delete(record.slug);
          if (prevTrackerHadDirectOnly) {
            curTracker.directOnlyWords.add(record.slug);
          } else {
            curTracker.directOnlyWords.delete(record.slug);
          }
        }
        if (postReviewHadSessionReviewed) {
          sessionReviewedSlugsRef.current.add(record.slug);
        } else {
          sessionReviewedSlugsRef.current.delete(record.slug);
        }
        if (postReviewHadConfirmedReviewed) {
          confirmedReviewedSlugsRef.current.add(record.slug);
        } else {
          confirmedReviewedSlugsRef.current.delete(record.slug);
        }
      };

      try {
        const res = await submitWordUndo(record.slug, token);
        if (reqSessionGen !== sessionGenRef.current) return;

        const nowSec = Math.floor(Date.now() / 1000);
        setRenderNowSec(nowSec);
        const restoredMemSummary = {
          isMastered: res.memory.isMastered,
          fsrsState: res.memory.fsrsState,
          dueAt: res.memory.dueAt,
          stability: res.memory.stability,
        };

        if (record.targetFilterGen === filterGenRef.current) {
          const stayInCurrentTab = shouldStayInTab(
            record.targetTab,
            record.targetDueMode,
            restoredMemSummary,
            nowSec
          );
          if (!record.targetSearching && record.targetTab !== "all") {
            if (stayInCurrentTab) {
              removedSinceFetchRef.current.delete(record.slug);
            } else {
              removedSinceFetchRef.current.add(record.slug);
            }
          }
          if (
            !record.targetSearching &&
            record.targetTab === "due" &&
            record.targetDueMode === "queue"
          ) {
            queueMutationGenRef.current += 1;
            queueDirtyRef.current = true;
            setWords((prev) => {
              const target = prev.find((w) => w.slug === record.slug);
              const rest = prev.filter((w) => w.slug !== record.slug);
              if (!target) return prev;
              const updatedTarget = { ...target, memory: restoredMemSummary };
              return stayInCurrentTab
                ? insertWordInQueueOrder(rest, updatedTarget, nowSec)
                : rest;
            });
          } else {
            setWords((prev) => {
              const updated = prev.map((w) =>
                w.slug === record.slug
                  ? { ...w, memory: restoredMemSummary }
                  : w
              );
              return record.targetSearching || stayInCurrentTab
                ? updated
                : updated.filter((w) => w.slug !== record.slug);
            });
          }
        } else {
          setWords((prev) =>
            prev.some((w) => w.slug === record.slug)
              ? prev.map((w) =>
                  w.slug === record.slug
                    ? { ...w, memory: restoredMemSummary }
                    : w
                )
              : prev
          );
          void loadWordsFirstPageRef.current();
        }

        if ((detailVersionRef.current.get(record.slug) ?? 0) === undoDetailVer) {
          const existingDetail = detailLruRef.current.get(record.slug);
          if (existingDetail) {
            const updatedDetail: WordDetail = {
              ...existingDetail,
              memory: res.memory,
              previews: res.previews,
            };
            setDetailLru(record.slug, updatedDetail);
            if (effectiveSelectedSlugRef.current === record.slug) {
              setActiveDetail(updatedDetail);
            }
          } else if (effectiveSelectedSlugRef.current === record.slug) {
            void loadDetail(record.slug, true);
          }
        }

        if (undoRecordRef.current?.opId === record.opId) {
          undoRecordRef.current = null;
          setUndoRecord(null);
        }
        scheduleBooksRefresh(false);
      } catch (err) {
        if (reqSessionGen !== sessionGenRef.current) return;
        if (err instanceof ApiError && err.status === 401) return;

        if (err instanceof ApiError && err.status === 409) {
          if (undoRecordRef.current?.opId === record.opId) {
            undoRecordRef.current = null;
            setUndoRecord(null);
          }
          revertDurationAndFlags();
          if (
            (detailVersionRef.current.get(record.slug) ?? 0) === undoDetailVer
          ) {
            if (postReviewDetailItem) {
              setDetailLru(record.slug, postReviewDetailItem);
            } else {
              detailLruRef.current.delete(record.slug);
            }
          }
          pushToast("学习记录已在其他页面更新，正在刷新。", "info");
          scheduleBooksRefresh(true);
          void loadWordsFirstPageRef.current();
          if (effectiveSelectedSlugRef.current === record.slug) {
            void loadDetail(record.slug, true);
          }
          return;
        }

        // Revert optimistic undo state and keep undoRecord for retry
        revertDurationAndFlags();
        if (
          undoDeltaTodayDone !== 0 &&
          studyDayKeyRef.current === record.reviewDayKey
        ) {
          setTodayDone((prev) => Math.max(0, prev - undoDeltaTodayDone));
        }
        if (record.deltaMastered !== 0) {
          setTotalMastered((prev) => Math.max(0, prev + record.deltaMastered));
        }
        if (record.deltaDue !== 0) {
          setGlobalDueCount((prev) => Math.max(0, prev + record.deltaDue));
        }
        if (record.deltaLearning !== 0) {
          setGlobalLearningCount((prev) =>
            Math.max(0, prev + record.deltaLearning)
          );
        }
        if (
          record.targetBookSlug &&
          (record.deltaMastered !== 0 ||
            record.deltaDue !== 0 ||
            record.deltaLearning !== 0)
        ) {
          setBooks((prev) =>
            prev.map((b) =>
              b.slug === record.targetBookSlug
                ? {
                    ...b,
                    masteredCount: Math.max(
                      0,
                      b.masteredCount + record.deltaMastered
                    ),
                    dueCount: Math.max(0, b.dueCount + record.deltaDue),
                    learningCount: Math.max(
                      0,
                      b.learningCount + record.deltaLearning
                    ),
                  }
                : b
            )
          );
        }
        if (sameFilter && !record.targetSearching && record.targetTab !== "all") {
          if (postReviewWasRemovedSinceFetch) {
            removedSinceFetchRef.current.add(record.slug);
          } else {
            removedSinceFetchRef.current.delete(record.slug);
          }
        }
        if (sameFilter) {
          if (postReviewWordItem) {
            if (
              !record.targetSearching &&
              record.targetTab === "due" &&
              record.targetDueMode === "queue"
            ) {
              queueMutationGenRef.current += 1;
              queueDirtyRef.current = true;
              const revertNowSec = Math.floor(Date.now() / 1000);
              setWords((prev) => {
                const rest = prev.filter((w) => w.slug !== record.slug);
                return insertWordInQueueOrder(
                  rest,
                  postReviewWordItem,
                  revertNowSec
                );
              });
            } else {
              setWords((prev) => {
                if (prev.some((w) => w.slug === record.slug)) {
                  return prev.map((w) =>
                    w.slug === record.slug ? postReviewWordItem : w
                  );
                }
                const insertAt = Math.min(
                  Math.max(0, postReviewWordIndex),
                  prev.length
                );
                return [
                  ...prev.slice(0, insertAt),
                  postReviewWordItem,
                  ...prev.slice(insertAt),
                ];
              });
            }
          } else {
            setWords((prev) => prev.filter((w) => w.slug !== record.slug));
          }
        }
        if (
          (detailVersionRef.current.get(record.slug) ?? 0) === undoDetailVer
        ) {
          if (postReviewDetailItem) {
            setDetailLru(record.slug, postReviewDetailItem);
            if (effectiveSelectedSlugRef.current === record.slug) {
              setActiveDetail(postReviewDetailItem);
            }
          } else {
            detailLruRef.current.delete(record.slug);
            if (effectiveSelectedSlugRef.current === record.slug) {
              setActiveDetail(null);
            }
          }
        }
        setRevealedSlugs((prev) => {
          const has = prev.has(record.slug);
          if (postReviewRowRevealed === has) return prev;
          const next = new Set(prev);
          if (postReviewRowRevealed) next.add(record.slug);
          else next.delete(record.slug);
          return next;
        });
        if (
          record.wasSelected &&
          sameFilter &&
          undoSelectionOp !== null &&
          undoSelectionOp === lastAdvanceOpRef.current
        ) {
          setSelectedSlug(postReviewSelectedSlug);
          setFcRevealedSlug(postReviewFlashRevealedSlug);
        }
        pushToast(
          err instanceof Error
            ? `撤销失败：${err.message}`
            : "撤销失败，请稍后重试。",
          "error"
        );
      }
    } finally {
      if (reqSessionGen === sessionGenRef.current) {
        if (lockedSlug) {
          pendingSlugsRef.current.delete(record.slug);
          setPendingSlugs((prev) => {
            if (!prev.has(record.slug)) return prev;
            const next = new Set(prev);
            next.delete(record.slug);
            return next;
          });
        }
        isUndoingRef.current = false;
        setIsUndoing(false);
        if (
          pendingSlugsRef.current.size === 0 &&
          booksDirtyRef.current &&
          booksRefreshTimerRef.current === null
        ) {
          scheduleBooksRefresh(false);
        }
      }
    }
  }, [loadDetail, pushToast, scheduleBooksRefresh, setDetailLru]);

  // Logout
  const handleLogout = useCallback(async () => {
    try {
      await logoutSession();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      pushToast(
        err instanceof Error
          ? `退出登录失败：${err.message}`
          : "退出登录失败，请稍后重试。",
        "error"
      );
      return;
    }
    resetSessionState();
    setAuthStatus("guest");
  }, [pushToast, resetSessionState]);

  // Unified search close clears hidden query state
  const closeSearch = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    isComposingRef.current = false;
    setQuery("");
    setDebouncedQuery("");
    setSearchOpen(false);
  }, []);

  // Enter due tab choosing queue automatically once if zero due words exist
  const enterDueTab = useCallback((targetScope: WordScope) => {
    const dueCount =
      targetScope === "all"
        ? globalDueCountRef.current
        : (activeBookRef.current?.dueCount ?? 0);
    const queueCount =
      targetScope === "all"
        ? globalLearningCountRef.current
        : (activeBookRef.current?.learningCount ?? 0);
    setDueScope(targetScope);
    setTab("due");
    setDueModeExplicit(false);
    setDueModePref(dueCount === 0 && queueCount > 0 ? "queue" : "due");
  }, []);

  // Global word lookup from example sentence or phonics drawer
  const handleLookupWord = useCallback(
    (term: string, item?: WordListItem) => {
      const clean = term.trim();
      if (!clean) return;
      markStudyActivity();
      setViewMode("list");
      setSearchOpen(true);
      setQuery(clean);
      setDebouncedQuery(clean);
      setTab("all");
      setSearchScope("all");
      setDetailDrawerOpen(false);
      if (item) {
        setSelectedSlug(item.slug);
        if (!isDesktopRef.current) setDetailDrawerOpen(true);
      }
    },
    [markStudyActivity]
  );

  // Open global due queue from header/drawer
  const handleOpenGlobalDue = useCallback(() => {
    markStudyActivity();
    setViewMode("list");
    closeSearch();
    enterDueTab("all");
    setDetailDrawerOpen(false);
    scheduleBooksRefresh(true);
  }, [markStudyActivity, closeSearch, enterDueTab, scheduleBooksRefresh]);

  // Focus search bar
  const openAndFocusSearch = useCallback(() => {
    markStudyActivity();
    setViewMode("list");
    setSearchOpen(true);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, [markStudyActivity]);

  const handleQueryChange = useCallback(
    (nextQuery: string) => {
      markStudyActivity();
      setQuery(nextQuery);
    },
    [markStudyActivity]
  );

  // Stable callbacks for React.memo(WordListRow) and detail pane
  const handleTabChange = useCallback(
    (nextTab: WordTab) => {
      markStudyActivity();
      if (nextTab === "due") {
        enterDueTab(dueScopeRef.current);
      } else {
        setTab(nextTab);
      }
      scheduleBooksRefresh(true);
    },
    [markStudyActivity, enterDueTab, scheduleBooksRefresh]
  );

  const handleDueScopeChange = useCallback(
    (nextScope: WordScope) => {
      markStudyActivity();
      setDueScope(nextScope);
      if (!dueModeExplicitRef.current) {
        const d =
          nextScope === "all"
            ? globalDueCountRef.current
            : (activeBookRef.current?.dueCount ?? 0);
        const q =
          nextScope === "all"
            ? globalLearningCountRef.current
            : (activeBookRef.current?.learningCount ?? 0);
        setDueModePref(d === 0 && q > 0 ? "queue" : "due");
      }
    },
    [markStudyActivity]
  );

  const handleDueModeChange = useCallback(
    (nextMode: DueMode) => {
      markStudyActivity();
      setDueModeExplicit(true);
      setDueModePref(nextMode);
    },
    [markStudyActivity]
  );

  const handleSelectWord = useCallback(
    (item: WordListItem) => {
      markStudyActivity();
      pendingAdvanceRef.current = null;
      lastAdvanceOpRef.current += 1;
      setSelectedSlug(item.slug);
      if (!isDesktopRef.current) setDetailDrawerOpen(true);
    },
    [markStudyActivity]
  );

  const handleToggleRowReveal = useCallback(
    (slug: string) => {
      markStudyActivity();
      setRevealedSlugs((prev) => {
        const next = new Set(prev);
        if (next.has(slug)) next.delete(slug);
        else next.add(slug);
        return next;
      });
    },
    [markStudyActivity]
  );

  const handleQuickReview = useCallback(
    (item: WordListItem, rating: ReviewRating) => {
      void handleReviewRef.current(item.slug, rating, { advance: false });
    },
    []
  );

  const handleLoadMore = useCallback(() => {
    void loadMoreWordsRef.current();
  }, []);

  const handleRetryWords = useCallback(() => {
    void loadWordsFirstPageRef.current();
  }, []);

  const handleCloseDrawer = useCallback(() => {
    setDetailDrawerOpen(false);
  }, []);

  const handleRetryDetail = useCallback(() => {
    const slug = effectiveSelectedSlugRef.current;
    if (slug) void loadDetail(slug, true);
  }, [loadDetail]);

  const handleDetailReview = useCallback(
    (slug: string, rating: ReviewRating) => {
      void handleReviewRef.current(slug, rating, { advance: true });
    },
    []
  );

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setLightbox({ src, alt });
  }, []);

  const handleLookupFromDetail = useCallback(
    (term: string) => {
      handleLookupWord(term);
    },
    [handleLookupWord]
  );

  const handleLoginSuccess = useCallback(() => {
    bumpAuthEpoch();
    setAuthStatus("checking");
    void runBootstrap();
  }, [runBootstrap]);

  // Global keyboard shortcuts
  useEffect(() => {
    if (authStatus !== "auth") return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;

      const blockingModalOpen =
        Boolean(lightbox) ||
        manageBooksOpen ||
        statsOpen ||
        phonicsOpen ||
        booksDrawerOpen;

      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === "z" || e.key === "Z")
      ) {
        if (
          blockingModalOpen ||
          isTextInputElement(e.target) ||
          e.repeat ||
          !undoRecordRef.current
        ) {
          return;
        }
        e.preventDefault();
        void handleUndo();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "Escape") {
        if (lightbox) {
          setLightbox(null);
          return;
        }
        if (manageBooksOpen) {
          if (!savingStarBooks) setManageBooksOpen(false);
          return;
        }
        if (statsOpen) {
          setStatsOpen(false);
          return;
        }
        if (phonicsOpen) {
          setPhonicsOpen(false);
          return;
        }
        if (booksDrawerOpen) {
          setBooksDrawerOpen(false);
          return;
        }
        if (!isDesktop && detailDrawerOpen) {
          setDetailDrawerOpen(false);
          return;
        }
        if (searchOpen) {
          closeSearch();
          return;
        }
        return;
      }

      if (blockingModalOpen) return;
      if (isTextInputElement(e.target)) {
        return;
      }

      if (e.key === "z" || e.key === "Z") {
        if (e.repeat || !undoRecordRef.current) return;
        e.preventDefault();
        void handleUndo();
        return;
      }

      if (!isDesktop && detailDrawerOpen) {
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        openAndFocusSearch();
        return;
      }

      const lower = e.key.toLowerCase();
      if (
        e.repeat &&
        (e.key === " " ||
          lower === "a" ||
          lower === "s" ||
          lower === "d" ||
          lower === "f" ||
          lower === "m" ||
          lower === "h" ||
          lower === "r" ||
          e.key === "1" ||
          e.key === "2" ||
          e.key === "3" ||
          e.key === "4")
      ) {
        return;
      }

      if (lower === "h") {
        e.preventDefault();
        markStudyActivity();
        setMasked((v) => !v);
        return;
      }

      if (lower === "r") {
        e.preventDefault();
        markStudyActivity();
        const nextRate = toggleAudioRate();
        pushToast(
          nextRate === 0.75 ? "已切换为 0.75× 原调慢速" : "已恢复 1.0× 常速",
          "info"
        );
        return;
      }

      if (e.key === " ") {
        if (isInteractiveElement(e.target)) return;
        e.preventDefault();
        if (!selectedItem) return;
        markStudyActivity();
        if (viewMode === "flashcard" && !flashRevealed) {
          setFcRevealedSlug(selectedItem.slug);
          void loadDetail(selectedItem.slug);
        } else if (masked) {
          setRevealedSlugs((prev) => {
            const next = new Set(prev);
            next.add(selectedItem.slug);
            return next;
          });
        }
        const cachedDetail = detailLruRef.current.get(selectedItem.slug);
        const url = cachedDetail?.audioUrl || selectedItem.audioUrl || "";
        const fallbackWord = cachedDetail?.word || selectedItem.word || "";
        if (url || fallbackWord) {
          void playAudio(url, undefined, fallbackWord).then((res) => {
            if (res === "error") handleAudioError();
          });
        }
        return;
      }

      if (
        lower === "j" ||
        e.key === "ArrowDown" ||
        (viewMode === "flashcard" && e.key === "ArrowRight")
      ) {
        e.preventDefault();
        moveSelection(1);
        return;
      }

      if (
        lower === "k" ||
        e.key === "ArrowUp" ||
        (viewMode === "flashcard" && e.key === "ArrowLeft")
      ) {
        e.preventDefault();
        moveSelection(-1);
        return;
      }

      if (lower === "f" || e.key === "4" || lower === "m") {
        if (!selectedItem) return;
        e.preventDefault();
        const rating: ReviewRating = selectedItem.memory.isMastered
          ? "unmaster"
          : "master";
        void handleReviewRef.current(selectedItem.slug, rating, {
          advance: true,
        });
        return;
      }

      if (
        lower === "a" ||
        e.key === "1" ||
        lower === "s" ||
        e.key === "2" ||
        lower === "d" ||
        e.key === "3"
      ) {
        if (!selectedItem) return;
        e.preventDefault();
        const rating: ReviewRating =
          lower === "a" || e.key === "1"
            ? "again"
            : lower === "s" || e.key === "2"
              ? "hard"
              : "good";
        void handleReviewRef.current(selectedItem.slug, rating, {
          advance: true,
        });
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    authStatus,
    lightbox,
    manageBooksOpen,
    savingStarBooks,
    statsOpen,
    phonicsOpen,
    booksDrawerOpen,
    isDesktop,
    detailDrawerOpen,
    searchOpen,
    closeSearch,
    openAndFocusSearch,
    pushToast,
    viewMode,
    flashRevealed,
    masked,
    selectedItem,
    loadDetail,
    moveSelection,
    markStudyActivity,
    handleAudioError,
    handleUndo,
  ]);

  const currentBookLabel =
    tab === "due" && dueScope === "all" && !isSearching
      ? "全库待复习"
      : activeBook?.name || "我的词书";

  // Loading auth splash
  if (authStatus === "checking") {
    return (
      <div className="mots-app-shell flex flex-col items-center justify-center bg-[var(--bg)] text-[var(--muted)] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
        <span className="text-[15px]">正在检查访问状态</span>
      </div>
    );
  }

  // Unauthenticated login screen
  if (authStatus === "guest") {
    return (
      <div className="mots-app-shell overflow-y-auto bg-[var(--bg)] text-[var(--fg)]">
        <LoginView onSuccess={handleLoginSuccess} />
        <ToastHost toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  return (
    <div className="mots-app-shell flex flex-col overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
      <Header
        currentBookLabel={currentBookLabel}
        activeBook={activeBook}
        globalDueCount={globalDueCount}
        todayDone={todayDone}
        isGlobalDueActive={tab === "due" && dueScope === "all" && !isSearching}
        viewMode={viewMode}
        onViewModeChange={(mode) => {
          markStudyActivity();
          setViewMode(mode);
          if (mode === "flashcard") {
            setDetailDrawerOpen(false);
            setFcRevealedSlug(null);
          } else if (
            queueDirtyRef.current &&
            tabRef.current === "due" &&
            effectiveDueModeRef.current === "queue" &&
            !isSearchingRef.current
          ) {
            void reloadQueueSnapshotRef.current();
          }
        }}
        searchOpen={searchOpen}
        onToggleSearch={() => {
          if (searchOpen) {
            closeSearch();
          } else {
            openAndFocusSearch();
          }
        }}
        masked={masked}
        onToggleMask={() => {
          markStudyActivity();
          setMasked((v) => !v);
        }}
        audioRate={audioRate}
        onToggleRate={() => {
          markStudyActivity();
          const next = toggleAudioRate();
          pushToast(
            next === 0.75 ? "已切换为 0.75× 原调慢速" : "已恢复 1.0× 常速",
            "info"
          );
        }}
        themeMode={themeMode}
        onCycleTheme={() => setThemeMode((prev) => nextThemeMode(prev))}
        onOpenBooks={() => setBooksDrawerOpen(true)}
        onOpenGlobalDue={handleOpenGlobalDue}
        onOpenPhonics={() => setPhonicsOpen(true)}
        onOpenStats={() => setStatsOpen(true)}
      />

      {viewMode === "list" ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 min-[960px]:grid-cols-[380px_1fr] xl:grid-cols-[410px_1fr] overflow-hidden">
          <WordListPane
            activeBook={activeBook}
            items={words}
            loading={wordsLoading}
            loadingMore={wordsLoadingMore}
            error={wordsError}
            errorIsFirstPage={wordsErrorScope === "first"}
            hasMore={nextCursor !== null}
            tab={tab}
            searchScope={searchScope}
            dueScope={dueScope}
            effectiveDueMode={effectiveDueMode}
            dueModeExplicit={dueModeExplicit}
            query={query}
            searchOpen={searchOpen}
            searchInputRef={searchInputRef}
            searchPending={searchPending}
            scrollResetKey={scrollResetKey}
            selectedSlug={effectiveSelectedSlug}
            masked={masked}
            revealedSlugs={revealedSlugs}
            nowSec={renderNowSec}
            globalDueCount={globalDueCount}
            globalLearningCount={globalLearningCount}
            pendingSlugs={pendingSlugs}
            onTabChange={handleTabChange}
            onSearchScopeChange={setSearchScope}
            onDueScopeChange={handleDueScopeChange}
            onDueModeChange={handleDueModeChange}
            onQueryChange={handleQueryChange}
            onCloseSearch={closeSearch}
            onSelectWord={handleSelectWord}
            onToggleRowReveal={handleToggleRowReveal}
            onPrefetchWord={prefetchDetail}
            onQuickReview={handleQuickReview}
            onUndo={handleUndo}
            canUndo={Boolean(undoRecord)}
            isUndoing={isUndoing}
            onLoadMore={handleLoadMore}
            onRetry={handleRetryWords}
            onAudioError={handleAudioError}
          />

          <WordDetailPane
            detail={displayedDetail}
            loading={detailLoading}
            error={detailError}
            masked={masked}
            pendingReview={Boolean(
              effectiveSelectedSlug && pendingSlugs.has(effectiveSelectedSlug)
            )}
            canUndo={Boolean(undoRecord)}
            isUndoing={isUndoing}
            isDrawerMode={!isDesktop}
            drawerOpen={detailDrawerOpen}
            nowSec={renderNowSec}
            scrollContainerRef={detailScrollRef}
            onCloseDrawer={handleCloseDrawer}
            onRetry={handleRetryDetail}
            onReview={handleDetailReview}
            onUndo={handleUndo}
            onLookupWord={handleLookupFromDetail}
            onOpenImage={handleOpenImage}
            onAudioError={handleAudioError}
          />
        </div>
      ) : (
        <Suspense fallback={null}>
          <FlashcardStage
            currentItem={selectedItem}
            detail={displayedDetail}
            detailLoading={detailLoading}
            detailError={detailError}
            revealed={flashRevealed}
            index={Math.max(0, selectedIndex)}
            total={words.length}
            nowSec={renderNowSec}
            loadingQueue={wordsLoading}
            queueError={wordsError}
            submitting={Boolean(
              selectedItem && pendingSlugs.has(selectedItem.slug)
            )}
            canUndo={Boolean(undoRecord)}
            isUndoing={isUndoing}
            onReveal={() => {
              if (selectedItem) {
                markStudyActivity();
                setFcRevealedSlug(selectedItem.slug);
                void loadDetail(selectedItem.slug);
              }
            }}
            onPrev={() => moveSelection(-1)}
            onNext={() => moveSelection(1)}
            onRate={(rating) => {
              if (selectedItem) {
                void handleReviewRef.current(selectedItem.slug, rating, {
                  advance: true,
                });
              }
            }}
            onUndo={handleUndo}
            onLookupWord={handleLookupFromDetail}
            onRetryDetail={handleRetryDetail}
            onRetryQueue={handleRetryWords}
            onOpenImage={handleOpenImage}
            onSwitchToList={() => setViewMode("list")}
            onAudioError={handleAudioError}
          />
        </Suspense>
      )}

      {booksDrawerOpen && (
        <Suspense fallback={null}>
          <BooksDrawer
            open
            books={books}
            starBooks={starBooks}
            activeBookSlug={
              tab === "due" && dueScope === "all" && !isSearching
                ? ""
                : activeBookSlug
            }
            globalDueCount={globalDueCount}
            totalMastered={totalMastered}
            onSelectBook={(slug) => {
              markStudyActivity();
              writeLastBook(slug);
              undoOpIdRef.current += 1;
              undoRecordRef.current = null;
              setUndoRecord(null);
              setActiveBookSlug(slug);
              setDueScope("book");
              setTab("all");
              closeSearch();
              scheduleBooksRefresh(true);
            }}
            onSelectGlobalDue={handleOpenGlobalDue}
            onOpenManage={() => setManageBooksOpen(true)}
            onClose={() => setBooksDrawerOpen(false)}
          />
        </Suspense>
      )}

      {manageBooksOpen && (
        <Suspense fallback={null}>
          <ManageBooksModal
            open
            books={books}
            starBooks={starBooks}
            saving={savingStarBooks}
            onSave={handleSaveStarBooks}
            onClose={() => setManageBooksOpen(false)}
          />
        </Suspense>
      )}

      {phonicsOpen && (
        <Suspense fallback={null}>
          <PhonicsDrawer
            open
            onClose={() => setPhonicsOpen(false)}
            onLookupWord={(word, item) => handleLookupWord(word, item)}
          />
        </Suspense>
      )}

      {statsOpen && (
        <Suspense fallback={null}>
          <StatsModal
            open
            stats={stats}
            loading={statsLoading}
            error={statsError}
            autoPlay={autoPlay}
            themeMode={themeMode}
            onToggleAutoPlay={toggleAutoPlay}
            onSetThemeMode={setThemeMode}
            onRetry={() => {
              void loadStats();
            }}
            onLogout={() => {
              void handleLogout();
            }}
            onClose={() => setStatsOpen(false)}
          />
        </Suspense>
      )}

      {lightbox !== null && (
        <Suspense fallback={null}>
          <ImageLightbox
            src={lightbox.src}
            alt={lightbox.alt}
            onClose={() => setLightbox(null)}
          />
        </Suspense>
      )}

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
