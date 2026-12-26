import { memo, useCallback, useEffect, useRef } from "react";
import {
  Check,
  Loader2,
  RotateCw,
  Search,
  Undo2,
  Volume2,
  X,
} from "lucide-react";
import type {
  BookSummary,
  DueMode,
  ReviewRating,
  WordListItem,
  WordScope,
  WordTab,
} from "../lib/types";
import {
  formatMemoryBadge,
  genderColorVar,
  resolveGenderTone,
  splitFrenchArticle,
} from "../lib/french";
import { playAudio, useIsAudioPlaying } from "../lib/audio";

interface WordListPaneProps {
  activeBook: BookSummary | undefined;
  items: WordListItem[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  errorIsFirstPage: boolean;
  hasMore: boolean;
  tab: WordTab;
  searchScope: WordScope;
  dueScope: WordScope;
  effectiveDueMode: DueMode;
  dueModeExplicit: boolean;
  query: string;
  searchOpen: boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchPending?: boolean;
  scrollResetKey?: string;
  selectedSlug: string | null;
  masked: boolean;
  revealedSlugs: Set<string>;
  nowSec: number;
  globalDueCount: number;
  globalLearningCount: number;
  pendingSlugs: Set<string>;
  onTabChange: (tab: WordTab) => void;
  onSearchScopeChange: (scope: WordScope) => void;
  onDueScopeChange: (scope: WordScope) => void;
  onDueModeChange: (mode: DueMode) => void;
  onQueryChange: (q: string) => void;
  onCloseSearch: () => void;
  onSelectWord: (item: WordListItem) => void;
  onToggleRowReveal: (slug: string) => void;
  onPrefetchWord: (slug: string) => void;
  onQuickReview: (item: WordListItem, rating: ReviewRating) => void;
  onUndo?: () => void;
  canUndo?: boolean;
  isUndoing?: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  onAudioError?: () => void;
}

const TABS: { id: WordTab; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "new", label: "未学" },
  { id: "due", label: "待复习" },
  { id: "mastered", label: "已掌握" },
];

interface RowAudioButtonProps {
  audioUrl: string;
  word: string;
  displayWord: string;
  onAudioError?: () => void;
}

const RowAudioButton = memo(function RowAudioButton({
  audioUrl,
  word,
  displayWord,
  onAudioError,
}: RowAudioButtonProps) {
  const stateKey = audioUrl || (word ? `tts:${word}` : "");
  const isPlaying = useIsAudioPlaying(stateKey);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void playAudio(audioUrl, undefined, word).then((res) => {
          if (res === "error") onAudioError?.();
        });
      }}
      title={isPlaying ? "暂停发音" : "播放发音"}
      aria-label={`${isPlaying ? "暂停" : "播放"} ${displayWord} 发音`}
      className={`h-9 w-9 sm:h-8 sm:w-8 rounded-full border inline-flex items-center justify-center cursor-pointer transition-[background-color,border-color,color] duration-150 ${
        isPlaying
          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
          : "border-transparent text-[var(--muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-subtle)]"
      }`}
    >
      <Volume2 className="w-4 h-4" strokeWidth={1.8} />
    </button>
  );
});

interface WordListRowProps {
  item: WordListItem;
  isSelected: boolean;
  isPending: boolean;
  isRevealed: boolean;
  masked: boolean;
  showBookName: boolean;
  searchPending: boolean;
  nowSec: number;
  onSelectWord: (item: WordListItem) => void;
  onToggleRowReveal: (slug: string) => void;
  onPrefetchStart: (slug: string) => void;
  onPrefetchCancel: () => void;
  onQuickReview: (item: WordListItem, rating: ReviewRating) => void;
  onAudioError?: () => void;
}

const WordListRow = memo(function WordListRow({
  item,
  isSelected,
  isPending,
  isRevealed,
  masked,
  showBookName,
  searchPending,
  nowSec,
  onSelectWord,
  onToggleRowReveal,
  onPrefetchStart,
  onPrefetchCancel,
  onQuickReview,
  onAudioError,
}: WordListRowProps) {
  const tone = resolveGenderTone(item.gender, item.posLabel);
  const headColor = genderColorVar(tone);
  const { article, rest } = splitFrenchArticle(item.displayWord);
  const memBadge = formatMemoryBadge(item.memory, nowSec);
  const isInQueue = !item.memory.isMastered && item.memory.fsrsState > 0;
  const quickRating: ReviewRating = isInQueue ? "good" : "enqueue";
  const quickTitle = isInQueue
    ? "记一次复习"
    : item.memory.isMastered
      ? "重回复习"
      : "加入复习";
  const actionsDisabled = isPending || searchPending;

  return (
    <li
      data-word-slug={item.slug}
      onMouseEnter={() => onPrefetchStart(item.slug)}
      onMouseLeave={onPrefetchCancel}
      className={`mots-list-row mask-host group relative flex items-center gap-2 px-3 py-3 transition-[background-color] duration-150 ${
        isSelected
          ? "bg-[var(--accent-soft)]"
          : "hover:bg-[var(--surface)]"
      }`}
    >
      <button
        type="button"
        onClick={() => {
          if (masked) onToggleRowReveal(item.slug);
          onSelectWord(item);
        }}
        className="flex-1 min-w-0 text-left cursor-pointer"
      >
        <div className="flex items-baseline gap-x-2 gap-y-0.5 flex-wrap min-w-0">
          <span
            className="font-display text-[15px] font-bold truncate"
            style={{ color: headColor }}
          >
            {article ? (
              <>
                <span className="font-normal opacity-90">{article}</span>
                {rest}
              </>
            ) : (
              rest
            )}
          </span>
          {item.ipa && (
            <span className="text-[13px] text-[var(--muted)] truncate shrink">
              {item.ipa}
            </span>
          )}
          {memBadge.text && (
            <span
              className={`text-[13px] tabular-nums shrink-0 ${
                memBadge.isDue
                  ? "text-[var(--accent)] font-medium"
                  : "text-[var(--muted)]"
              }`}
            >
              {memBadge.text}
            </span>
          )}
          {item.isBelgium && (
            <span className="text-[13px] text-[var(--fem)] shrink-0">
              比利时
            </span>
          )}
        </div>

        <div className="mt-0.5 flex items-baseline gap-2 min-w-0">
          <span
            data-revealed={isRevealed ? "true" : "false"}
            className={`text-[13px] text-[var(--muted)] truncate ${
              masked ? "mask-blur" : ""
            }`}
          >
            {item.previewZh || "暂无释义预览"}
          </span>
          {showBookName && item.bookName && (
            <span className="text-[13px] text-[var(--muted)] opacity-80 shrink-0">
              · {item.bookName}
            </span>
          )}
        </div>
      </button>

      {/* Quick inline actions */}
      <div className="flex items-center gap-1 shrink-0">
        {item.audioUrl && (
          <RowAudioButton
            audioUrl={item.audioUrl}
            word={item.word}
            displayWord={item.displayWord}
            onAudioError={onAudioError}
          />
        )}

        <button
          type="button"
          disabled={actionsDisabled}
          onClick={(e) => {
            e.stopPropagation();
            onQuickReview(item, quickRating);
          }}
          title={quickTitle}
          aria-label={`${quickTitle} ${item.displayWord}`}
          className={`h-9 w-9 sm:h-8 sm:w-8 rounded-full border inline-flex items-center justify-center cursor-pointer disabled:opacity-40 transition-[background-color,border-color,color] duration-150 ${
            memBadge.isDue
              ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
              : "border-[var(--border-strong)] bg-transparent text-[var(--muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]"
          }`}
        >
          <RotateCw className="w-3.5 h-3.5" strokeWidth={1.9} />
        </button>

        <button
          type="button"
          disabled={actionsDisabled}
          onClick={(e) => {
            e.stopPropagation();
            onQuickReview(
              item,
              item.memory.isMastered ? "unmaster" : "master"
            );
          }}
          title={item.memory.isMastered ? "取消掌握" : "直接掌握"}
          aria-label={
            item.memory.isMastered
              ? `取消掌握 ${item.displayWord}`
              : `将 ${item.displayWord} 标记为已掌握`
          }
          className={`h-9 w-9 sm:h-8 sm:w-8 rounded-full border inline-flex items-center justify-center cursor-pointer disabled:opacity-40 transition-[background-color,border-color,color] duration-150 ${
            item.memory.isMastered
              ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
              : "border-[var(--border-strong)] bg-transparent text-[var(--muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]"
          }`}
        >
          <Check
            className="w-3.5 h-3.5"
            strokeWidth={item.memory.isMastered ? 2.4 : 1.8}
          />
        </button>
      </div>
    </li>
  );
});

export function WordListPane({
  activeBook,
  items,
  loading,
  loadingMore,
  error,
  errorIsFirstPage,
  hasMore,
  tab,
  searchScope,
  dueScope,
  effectiveDueMode,
  dueModeExplicit,
  query,
  searchOpen,
  searchInputRef,
  searchPending = false,
  scrollResetKey,
  selectedSlug,
  masked,
  revealedSlugs,
  nowSec,
  globalDueCount,
  globalLearningCount,
  pendingSlugs,
  onTabChange,
  onSearchScopeChange,
  onDueScopeChange,
  onDueModeChange,
  onQueryChange,
  onCloseSearch,
  onSelectWord,
  onToggleRowReveal,
  onPrefetchWord,
  onQuickReview,
  onUndo,
  canUndo = false,
  isUndoing = false,
  onLoadMore,
  onRetry,
  onAudioError,
}: WordListPaneProps) {
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  const onPrefetchWordRef = useRef(onPrefetchWord);

  useEffect(() => {
    onLoadMoreRef.current = onLoadMore;
  }, [onLoadMore]);

  useEffect(() => {
    onPrefetchWordRef.current = onPrefetchWord;
  }, [onPrefetchWord]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (scrollResetKey === undefined) return;
    if (listScrollRef.current) {
      listScrollRef.current.scrollTop = 0;
    }
  }, [scrollResetKey]);

  const handlePrefetchStart = useCallback((slug: string) => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
    }
    hoverTimerRef.current = window.setTimeout(() => {
      onPrefetchWordRef.current(slug);
    }, 80);
  }, []);

  const handlePrefetchCancel = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const node = sentinelRef.current;
    const root = listScrollRef.current;
    if (!node || !root || !hasMore || loadingMore || loading || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMoreRef.current();
        }
      },
      { root, rootMargin: "240px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loading, error, items.length]);

  const trimmedQuery = query.trim();
  const isSearching = Boolean(trimmedQuery);
  const bookDueCount = activeBook?.dueCount ?? 0;
  const bookQueueCount = activeBook?.learningCount ?? 0;
  const activeDueCount = dueScope === "all" ? globalDueCount : bookDueCount;
  const activeQueueCount =
    dueScope === "all" ? globalLearningCount : bookQueueCount;
  const activeTabWordCount =
    tab === "all"
      ? (activeBook?.wordsCount ?? 0)
      : tab === "mastered"
        ? (activeBook?.masteredCount ?? 0)
        : tab === "due"
          ? effectiveDueMode === "queue"
            ? activeQueueCount
            : activeDueCount
          : Math.max(
              0,
              (activeBook?.wordsCount ?? 0) -
                (activeBook?.masteredCount ?? 0) -
                bookQueueCount
            );
  const showBookNameInRow =
    (isSearching && searchScope === "all") ||
    (!isSearching && tab === "due" && dueScope === "all");
  const showQueuedNotice =
    !isSearching &&
    tab === "due" &&
    effectiveDueMode === "queue" &&
    activeDueCount === 0 &&
    activeQueueCount > 0;

  return (
    <section
      aria-label="词汇列表"
      className="flex flex-col h-full min-h-0 bg-[var(--bg)] min-[960px]:border-r min-[960px]:border-[var(--border)]"
    >
      {/* Search bar with scope toggle */}
      {searchOpen && (
        <div className="shrink-0 px-3 pt-3 pb-2.5 bg-[var(--surface)] border-b border-[var(--border)] space-y-2">
          <div className="flex items-center gap-2">
            <div className="relative flex items-center flex-1 min-w-0">
              <Search
                className="w-4 h-4 text-[var(--muted)] absolute left-3 pointer-events-none"
                strokeWidth={1.8}
              />
              <input
                ref={searchInputRef}
                type="text"
                enterKeyHint="search"
                autoComplete="off"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder="搜法语（忽略重音）或中文释义"
                aria-label="搜索法语或中文释义"
                className="w-full h-9 pl-9 pr-8 rounded-[9px] bg-[var(--bg)] border border-[var(--border-strong)] text-[16px] sm:text-[15px] text-[var(--fg)] placeholder:text-[var(--muted)] focus-visible:border-[var(--accent)] transition-[border-color] duration-150"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => onQueryChange("")}
                  aria-label="清空搜索词"
                  className="absolute right-1 w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color,color] duration-150"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onCloseSearch}
                  aria-label="收起搜索栏"
                  className="absolute right-1 w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color,color] duration-150"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2} />
                </button>
              )}
            </div>

            <div
              role="radiogroup"
              aria-label="搜索范围"
              className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-subtle)] border border-[var(--border)] shrink-0"
            >
              <button
                type="button"
                role="radio"
                aria-checked={searchScope === "book"}
                onClick={() => onSearchScopeChange("book")}
                className={`h-7 px-2 rounded-[6px] text-[13px] font-medium whitespace-nowrap cursor-pointer transition-[background-color,color,box-shadow] duration-150 ${
                  searchScope === "book"
                    ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                    : "text-[var(--muted)] hover:text-[var(--fg)]"
                }`}
              >
                当前词书
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={searchScope === "all"}
                onClick={() => onSearchScopeChange("all")}
                className={`h-7 px-2 rounded-[6px] text-[13px] font-medium whitespace-nowrap cursor-pointer transition-[background-color,color,box-shadow] duration-150 ${
                  searchScope === "all"
                    ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                    : "text-[var(--muted)] hover:text-[var(--fg)]"
                }`}
              >
                全库
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tabs row */}
      <div className="shrink-0 bg-[var(--surface)] border-b border-[var(--border)] px-3 pt-1">
        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="词汇筛选"
            className="flex items-center gap-0.5 overflow-x-auto no-scrollbar min-w-0"
          >
            {TABS.map((t) => {
              const active = tab === t.id;
              const showDue = t.id === "due";
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(t.id)}
                  className={`relative h-10 px-2.5 text-[15px] whitespace-nowrap shrink-0 inline-flex items-center gap-1 cursor-pointer transition-[color] duration-150 border-b-2 ${
                    active
                      ? "border-[var(--accent)] text-[var(--accent)] font-semibold"
                      : "border-transparent text-[var(--muted)] hover:text-[var(--fg)] font-medium"
                  }`}
                >
                  <span>{t.label}</span>
                  {showDue && (
                    <span
                      className={`text-[13px] tabular-nums ${
                        activeDueCount > 0
                          ? active
                            ? "text-[var(--accent)]"
                            : "text-[var(--fem)]"
                          : "text-[var(--muted)]"
                      }`}
                    >
                      {activeDueCount > 0
                        ? activeDueCount
                        : activeQueueCount > 0
                          ? `队列${activeQueueCount}`
                          : "0"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onUndo && canUndo && (
              <button
                type="button"
                disabled={isUndoing}
                onClick={onUndo}
                title="撤销上一步 (Z)"
                aria-label="撤销上一步操作（快捷键 Z 或 Ctrl+Z）"
                className="min-[960px]:hidden w-7 h-7 rounded-[7px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-[background-color,color,opacity] duration-150"
              >
                {isUndoing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Undo2 className="w-3.5 h-3.5" strokeWidth={1.85} />
                )}
              </button>
            )}
            <span className="text-[13px] text-[var(--muted)] tabular-nums whitespace-nowrap shrink-0">
              {searchPending
                ? "检索中…"
                : isSearching
                  ? `已显示 ${items.length}`
                  : `${activeTabWordCount} 词`}
            </span>
          </div>
        </div>

        {/* Scope & queue switcher when viewing Due */}
        {tab === "due" && !isSearching && (
          <div className="py-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]">
            <div
              role="radiogroup"
              aria-label="待复习范围"
              className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-subtle)] border border-[var(--border)] tabular-nums"
            >
              <button
                type="button"
                role="radio"
                aria-checked={dueScope === "book"}
                onClick={() => onDueScopeChange("book")}
                className={`h-7 px-2 rounded-[6px] text-[13px] font-medium whitespace-nowrap cursor-pointer transition-[background-color,color,box-shadow] duration-150 ${
                  dueScope === "book"
                    ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                    : "text-[var(--muted)] hover:text-[var(--fg)]"
                }`}
              >
                {`本词书 (${effectiveDueMode === "queue" ? bookQueueCount : bookDueCount})`}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={dueScope === "all"}
                onClick={() => onDueScopeChange("all")}
                className={`h-7 px-2 rounded-[6px] text-[13px] font-medium whitespace-nowrap cursor-pointer transition-[background-color,color,box-shadow] duration-150 ${
                  dueScope === "all"
                    ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                    : "text-[var(--muted)] hover:text-[var(--fg)]"
                }`}
              >
                {`全库 (${effectiveDueMode === "queue" ? globalLearningCount : globalDueCount})`}
              </button>
            </div>

            {(activeQueueCount > activeDueCount || dueModeExplicit || effectiveDueMode === "queue") && (
              <div
                role="radiogroup"
                aria-label="复习队列显示方式"
                className="inline-flex items-center p-0.5 rounded-[8px] bg-[var(--surface-subtle)] border border-[var(--border)] tabular-nums"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={effectiveDueMode === "due"}
                  onClick={() => onDueModeChange("due")}
                  className={`h-7 px-2 rounded-[6px] text-[13px] font-medium whitespace-nowrap cursor-pointer transition-[background-color,color,box-shadow] duration-150 ${
                    effectiveDueMode === "due"
                      ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                      : "text-[var(--muted)] hover:text-[var(--fg)]"
                  }`}
                >
                  {`已到期 (${activeDueCount})`}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={effectiveDueMode === "queue"}
                  onClick={() => onDueModeChange("queue")}
                  className={`h-7 px-2 rounded-[6px] text-[13px] font-medium whitespace-nowrap cursor-pointer transition-[background-color,color,box-shadow] duration-150 ${
                    effectiveDueMode === "queue"
                      ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                      : "text-[var(--muted)] hover:text-[var(--fg)]"
                  }`}
                >
                  {`全部队列 (${activeQueueCount})`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {showQueuedNotice && (
        <div className="shrink-0 px-3 py-2 text-[13px] text-[var(--muted)] bg-[var(--surface-subtle)] border-b border-[var(--border)]">
          暂无立即到期词条，以下为排队中的复习词（可提前复习）
        </div>
      )}

      {/* Scrollable rows */}
      <div
        ref={listScrollRef}
        className="flex-1 overflow-y-auto mots-scroll pb-[env(safe-area-inset-bottom)]"
      >
        {loading && items.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-[var(--muted)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <span className="text-[15px]">正在加载词表</span>
          </div>
        ) : error && items.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <p className="text-[15px] text-[var(--danger)]">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 h-9 px-4 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[15px] font-medium text-[var(--fg)] cursor-pointer transition-[background-color] duration-150"
            >
              重试
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <p className="text-[15px] text-[var(--fg)] font-medium">
              当前筛选下没有词条
            </p>
            <p className="text-[13px] text-[var(--muted)] mt-1.5">
              {query
                ? "试试去掉重音或换成更短的法语或中文关键词。"
                : tab === "due"
                  ? "当前没有到期需要复习的词汇，可以切回「全部」继续浏览。"
                  : "换个页签或切换其他词书看看。"}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {items.map((item) => (
              <WordListRow
                key={item.slug}
                item={item}
                isSelected={item.slug === selectedSlug}
                isPending={pendingSlugs.has(item.slug)}
                isRevealed={!masked || revealedSlugs.has(item.slug)}
                masked={masked}
                showBookName={showBookNameInRow}
                searchPending={searchPending}
                nowSec={nowSec}
                onSelectWord={onSelectWord}
                onToggleRowReveal={onToggleRowReveal}
                onPrefetchStart={handlePrefetchStart}
                onPrefetchCancel={handlePrefetchCancel}
                onQuickReview={onQuickReview}
                onAudioError={onAudioError}
              />
            ))}
          </ul>
        )}

        {/* Load more / error footer */}
        {error && items.length > 0 && (
          <div className="px-4 py-4 text-center border-t border-[var(--border)]">
            <p className="text-[13px] text-[var(--danger)]">{error}</p>
            <button
              type="button"
              onClick={errorIsFirstPage ? onRetry : onLoadMore}
              className="mt-2 h-8 px-3 rounded-[7px] border border-[var(--border-strong)] bg-[var(--surface)] text-[13px] font-medium text-[var(--fg)] cursor-pointer hover:bg-[var(--surface-subtle)] transition-[background-color] duration-150"
            >
              重试加载
            </button>
          </div>
        )}

        {hasMore && !error && (
          <div ref={sentinelRef} className="px-4 py-4 flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="h-9 px-4 rounded-[8px] text-[13px] font-medium text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 transition-[background-color,color] duration-150"
            >
              {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {loadingMore ? "加载中" : "加载更多"}
            </button>
          </div>
        )}

        {!hasMore && items.length > 0 && (
          <p className="py-5 text-center text-[13px] text-[var(--muted)] tabular-nums">
            共 {items.length} 词
          </p>
        )}
      </div>
    </section>
  );
}
