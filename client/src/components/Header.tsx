import {
  BarChart3,
  BookOpen,
  Eye,
  EyeOff,
  Gauge,
  Languages,
  Monitor,
  Moon,
  Search,
  Sun,
} from "lucide-react";
import type { BookSummary, ThemeMode, ViewMode } from "../lib/types";
import { themeLabel } from "../lib/theme";

interface HeaderProps {
  currentBookLabel: string;
  activeBook: BookSummary | undefined;
  globalDueCount: number;
  todayDone?: number;
  isGlobalDueActive: boolean;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  masked: boolean;
  onToggleMask: () => void;
  audioRate: 1 | 0.75;
  onToggleRate: () => void;
  themeMode: ThemeMode;
  onCycleTheme: () => void;
  onOpenBooks: () => void;
  onOpenGlobalDue: () => void;
  onOpenPhonics: () => void;
  onOpenStats: () => void;
}

export function Header({
  currentBookLabel,
  activeBook,
  globalDueCount,
  todayDone = 0,
  isGlobalDueActive,
  viewMode,
  onViewModeChange,
  searchOpen,
  onToggleSearch,
  masked,
  onToggleMask,
  audioRate,
  onToggleRate,
  themeMode,
  onCycleTheme,
  onOpenBooks,
  onOpenGlobalDue,
  onOpenPhonics,
  onOpenStats,
}: HeaderProps) {
  const ThemeIcon =
    themeMode === "light" ? Sun : themeMode === "dark" ? Moon : Monitor;
  const wordsCount = activeBook?.wordsCount ?? 0;
  const masteredCount = activeBook?.masteredCount ?? 0;
  const progressPct =
    wordsCount > 0 ? Math.min(100, (masteredCount / wordsCount) * 100) : 0;

  const iconBtnBase =
    "h-9 w-9 sm:w-auto px-0 sm:px-2.5 rounded-[8px] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium cursor-pointer shrink-0 transition-[background-color,color,border-color] duration-150";

  return (
    <header className="shrink-0 h-14 px-2 sm:px-4 flex items-center justify-between gap-1 sm:gap-3 bg-[var(--surface)] border-b border-[var(--border)] overflow-x-clip">
      {/* Left: Brand + Books trigger + compact progress */}
      <div className="flex items-center gap-1 sm:gap-3 min-w-0 flex-1">
        <div className="hidden sm:inline-flex items-baseline gap-1 select-none shrink-0 pr-2 border-r border-[var(--border)]">
          <span className="font-display font-bold text-[20px] leading-none tracking-[-0.03em] text-[var(--accent)]">
            Mots
          </span>
          <span
            className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--fem)] shrink-0"
            aria-hidden="true"
          />
        </div>

        <button
          type="button"
          onClick={onOpenBooks}
          aria-label="打开我的词书"
          className="h-9 px-1.5 sm:px-2.5 rounded-[8px] inline-flex items-center gap-1.5 text-[15px] font-medium cursor-pointer min-w-0 max-w-full sm:max-w-[220px] text-[var(--fg)] hover:bg-[var(--surface-subtle)] border border-transparent hover:border-[var(--border)] transition-[background-color,color,border-color] duration-150"
        >
          <BookOpen
            className="w-4 h-4 text-[var(--accent)] shrink-0"
            strokeWidth={1.8}
          />
          <span className="truncate font-medium">
            {currentBookLabel}
          </span>
        </button>

        {activeBook && !isGlobalDueActive && (
          <div className="hidden min-[960px]:flex items-center gap-2 shrink-0">
            <div
              className="h-[4px] w-16 lg:w-24 overflow-hidden rounded-full bg-[var(--surface-subtle)]"
              aria-hidden="true"
            >
              <div
                className="h-full bg-[var(--accent)] transition-[width] duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="text-[13px] text-[var(--muted)] tabular-nums whitespace-nowrap">
              {masteredCount} / {wordsCount}
            </span>
          </div>
        )}
      </div>

      {/* Right: Single-line controls */}
      <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenStats}
          aria-label={`今日已学 ${todayDone} 词，点击查看统计`}
          className={`hidden min-[640px]:inline-flex h-8 px-2.5 rounded-[8px] border text-[13px] font-medium items-center tabular-nums whitespace-nowrap cursor-pointer shrink-0 transition-[background-color,border-color,color] duration-150 ${
            todayDone > 0
              ? "border-[color-mix(in_srgb,var(--accent)_32%,var(--border))] bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--accent-soft)]"
              : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
          }`}
        >
          {`今日 ${todayDone}`}
        </button>

        {globalDueCount > 0 && (
          <button
            type="button"
            onClick={onOpenGlobalDue}
            aria-label={`查看全库 ${globalDueCount} 个待复习单词`}
            className={`hidden min-[640px]:inline-flex h-8 px-2.5 rounded-[8px] border text-[13px] font-medium items-center tabular-nums whitespace-nowrap cursor-pointer shrink-0 transition-[background-color,border-color,color] duration-150 ${
              isGlobalDueActive
                ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-fg)]"
                : "border-[color-mix(in_srgb,var(--accent)_32%,var(--border))] bg-[var(--surface)] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
            }`}
          >
            {`待复习 ${globalDueCount}`}
          </button>
        )}

        <button
          type="button"
          onClick={onToggleSearch}
          title="搜索词汇 (/)"
          aria-label="搜索词汇"
          aria-pressed={searchOpen}
          className={`${iconBtnBase} ${
            searchOpen
              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
              : "text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)]"
          }`}
        >
          <Search className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          <span className="hidden lg:inline">搜索</span>
        </button>

        <button
          type="button"
          onClick={onToggleMask}
          title="遮罩自测 (H)"
          aria-label={masked ? "关闭遮罩自测" : "开启遮罩自测"}
          aria-pressed={masked}
          className={`${iconBtnBase} ${
            masked
              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
              : "text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)]"
          }`}
        >
          {masked ? (
            <EyeOff className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          ) : (
            <Eye className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          )}
          <span className="hidden xl:inline">遮罩</span>
        </button>

        <button
          type="button"
          onClick={onToggleRate}
          title="切换原调慢速播音 (R)"
          aria-label={`当前语速 ${audioRate === 0.75 ? "0.75 倍" : "1.0 倍"}，点击切换`}
          aria-pressed={audioRate === 0.75}
          className={`h-9 min-w-9 px-1.5 sm:px-2.5 rounded-[8px] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium cursor-pointer shrink-0 tabular-nums transition-[background-color,color,border-color] duration-150 ${
            audioRate === 0.75
              ? "bg-[var(--fem-soft)] text-[var(--fem)]"
              : "text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)]"
          }`}
        >
          <Gauge className="w-4 h-4 shrink-0 hidden sm:block" strokeWidth={1.8} />
          <span>{audioRate === 0.75 ? "0.75×" : "1.0×"}</span>
        </button>

        <button
          type="button"
          onClick={onOpenPhonics}
          title="5 分钟法语拼读速查卡"
          aria-label="打开 5 分钟拼读速查卡"
          className={`${iconBtnBase} text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)]`}
        >
          <Languages className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          <span className="hidden md:inline">拼读</span>
        </button>

        {/* Segmented list / flashcard switch */}
        <div
          role="radiogroup"
          aria-label="切换学习视图"
          className="inline-flex items-center p-0.5 rounded-[9px] bg-[var(--surface-subtle)] border border-[var(--border)] shrink-0"
        >
          <button
            type="button"
            role="radio"
            aria-checked={viewMode === "list"}
            onClick={() => onViewModeChange("list")}
            className={`h-8 px-1.5 sm:px-2.5 rounded-[7px] text-[13px] font-medium cursor-pointer transition-[background-color,color,box-shadow] duration-150 ${
              viewMode === "list"
                ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                : "text-[var(--muted)] hover:text-[var(--fg)]"
            }`}
          >
            列表
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={viewMode === "flashcard"}
            onClick={() => onViewModeChange("flashcard")}
            className={`h-8 px-1.5 sm:px-2.5 rounded-[7px] text-[13px] font-medium cursor-pointer transition-[background-color,color,box-shadow] duration-150 ${
              viewMode === "flashcard"
                ? "bg-[var(--surface)] text-[var(--fg)] shadow-[var(--shadow-sm)]"
                : "text-[var(--muted)] hover:text-[var(--fg)]"
            }`}
          >
            闪卡
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenStats}
          title="统计与偏好"
          aria-label="打开统计与偏好"
          className={`${iconBtnBase} sm:w-9 sm:px-0 text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)]`}
        >
          <BarChart3 className="w-4 h-4" strokeWidth={1.8} />
        </button>

        <button
          type="button"
          onClick={onCycleTheme}
          title={`外观主题：${themeLabel(themeMode)}`}
          aria-label={`切换主题，当前为${themeLabel(themeMode)}`}
          className="h-9 w-9 rounded-[8px] hidden sm:inline-flex items-center justify-center shrink-0 cursor-pointer text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] transition-[background-color,color,border-color] duration-150"
        >
          <ThemeIcon className="w-4 h-4" strokeWidth={1.8} />
        </button>
      </div>
    </header>
  );
}
