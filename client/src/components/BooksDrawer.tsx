import { useMemo, useState } from "react";
import { Check, Search, Settings2, X } from "lucide-react";
import type { BookSummary } from "../lib/types";

interface BooksDrawerProps {
  open: boolean;
  books: BookSummary[];
  starBooks: string[];
  activeBookSlug: string;
  globalDueCount: number;
  totalMastered: number;
  onSelectBook: (slug: string) => void;
  onSelectGlobalDue: () => void;
  onOpenManage: () => void;
  onClose: () => void;
}

export function BooksDrawer({
  open,
  books,
  starBooks,
  activeBookSlug,
  globalDueCount,
  totalMastered,
  onSelectBook,
  onSelectGlobalDue,
  onOpenManage,
  onClose,
}: BooksDrawerProps) {
  const [filterText, setFilterText] = useState("");
  const starredSet = useMemo(() => new Set(starBooks), [starBooks]);
  const q = filterText.trim().toLowerCase();

  const starredList = useMemo(
    () =>
      starBooks
        .map((slug) => books.find((b) => b.slug === slug))
        .filter((b): b is BookSummary => Boolean(b))
        .filter(
          (b) =>
            !q ||
            b.name.toLowerCase().includes(q) ||
            b.summary.toLowerCase().includes(q)
        ),
    [starBooks, books, q]
  );

  const otherBooks = useMemo(
    () =>
      books.filter(
        (b) =>
          !starredSet.has(b.slug) &&
          (!q ||
            b.name.toLowerCase().includes(q) ||
            b.summary.toLowerCase().includes(q))
      ),
    [books, starredSet, q]
  );

  if (!open) return null;

  const renderBookRow = (book: BookSummary) => {
    const isActive = book.slug === activeBookSlug;
    const progressPct =
      book.wordsCount > 0
        ? Math.min(100, Math.round((book.masteredCount / book.wordsCount) * 100))
        : 0;
    return (
      <li key={book.slug}>
        <button
          type="button"
          onClick={() => {
            onSelectBook(book.slug);
            onClose();
          }}
          className={`w-full text-left px-3 py-3 rounded-[10px] my-0.5 cursor-pointer transition-[background-color,color] duration-150 ${
            isActive ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-subtle)]"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <span
              className={`text-[15px] font-semibold leading-snug ${
                isActive ? "text-[var(--accent)]" : "text-[var(--fg)]"
              }`}
            >
              {book.name}
            </span>
            {isActive && (
              <Check className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" strokeWidth={2} />
            )}
          </div>
          {book.summary && (
            <p className="text-[13px] text-[var(--muted)] mt-1 line-clamp-2">
              {book.summary}
            </p>
          )}
          <div className="mt-2 flex items-center justify-between text-[13px] text-[var(--muted)] tabular-nums">
            <span>
              {book.masteredCount} / {book.wordsCount} 词
            </span>
            {book.dueCount > 0 ? (
              <span className="text-[var(--fem)] font-medium">
                待复习 {book.dueCount}
              </span>
            ) : book.learningCount > 0 ? (
              <span className="text-[var(--muted)]">
                队列 {book.learningCount}
              </span>
            ) : null}
          </div>
          <div className="mt-1.5 h-1 w-full rounded-full bg-[var(--surface-subtle)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent)] transition-[width] duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </button>
      </li>
    );
  };

  return (
    <div
      className="fixed inset-0 z-40 flex"
      role="dialog"
      aria-modal="true"
      aria-label="我的词书"
    >
      <div
        className="fixed inset-0 bg-[rgba(14,17,23,0.42)] anim-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-[340px] h-full bg-[var(--surface)] border-r border-[var(--border)] shadow-[var(--shadow-lg)] flex flex-col anim-drawer-left">
        <div className="shrink-0 h-14 px-4 flex items-center justify-between border-b border-[var(--border)]">
          <h2 className="text-[18px] font-semibold text-[var(--fg)]">我的词书</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭词书抽屉"
            className="w-9 h-9 rounded-[8px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color,color] duration-150"
          >
            <X className="w-4 h-4" strokeWidth={1.8} />
          </button>
        </div>

        <div className="shrink-0 px-3 py-2.5 border-b border-[var(--border)]">
          <div className="relative flex items-center">
            <Search
              className="w-4 h-4 text-[var(--muted)] absolute left-3 pointer-events-none"
              strokeWidth={1.8}
            />
            <input
              type="text"
              enterKeyHint="search"
              autoComplete="off"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="筛选词书名称或简介"
              aria-label="筛选词书"
              className="w-full h-9 pl-9 pr-3 rounded-[9px] bg-[var(--bg)] border border-[var(--border-strong)] text-[15px] text-[var(--fg)] placeholder:text-[var(--muted)] focus-visible:border-[var(--accent)] transition-[border-color] duration-150"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto mots-scroll px-3 py-3">
          <div className="px-2 pb-3 mb-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
            <span className="text-[13px] text-[var(--muted)] tabular-nums">
              已掌握 {totalMastered} 词
            </span>
            <button
              type="button"
              onClick={() => {
                onSelectGlobalDue();
                onClose();
              }}
              className="text-[13px] font-medium text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer tabular-nums"
            >
              全库待复习 {globalDueCount}
            </button>
          </div>

          {starredList.length === 0 && otherBooks.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <p className="text-[15px] text-[var(--muted)]">
                {q ? "未找到匹配的词书。" : "暂未加入常用词书。"}
              </p>
              {!q && (
                <button
                  type="button"
                  onClick={onOpenManage}
                  className="mt-4 h-9 px-4 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[15px] font-medium cursor-pointer transition-[background-color] duration-150"
                >
                  去选择词书
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {starredList.length > 0 && (
                <div>
                  <h3 className="px-2 mb-1 text-[13px] font-medium text-[var(--muted)]">
                    在学词书
                  </h3>
                  <ul className="divide-y divide-[var(--border)]">
                    {starredList.map(renderBookRow)}
                  </ul>
                </div>
              )}

              {otherBooks.length > 0 && (
                <div>
                  <h3 className="px-2 mb-1 text-[13px] font-medium text-[var(--muted)]">
                    全部词书
                  </h3>
                  <ul className="divide-y divide-[var(--border)]">
                    {otherBooks.map(renderBookRow)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="shrink-0 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] border-t border-[var(--border)]">
          <button
            type="button"
            onClick={onOpenManage}
            className="w-full h-10 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[15px] font-medium text-[var(--fg)] inline-flex items-center justify-center gap-2 cursor-pointer transition-[background-color,border-color] duration-150"
          >
            <Settings2 className="w-4 h-4 text-[var(--muted)]" strokeWidth={1.8} />
            管理词书
          </button>
        </div>
      </aside>
    </div>
  );
}
