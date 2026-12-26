import { useEffect, useRef, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import type { BookSummary } from "../lib/types";

interface ManageBooksModalProps {
  open: boolean;
  books: BookSummary[];
  starBooks: string[];
  saving: boolean;
  onSave: (slugs: string[]) => Promise<void>;
  onClose: () => void;
}

function isBelgiumBook(book: BookSummary): boolean {
  const g = (book.groupName || "").toLowerCase();
  return (
    g.includes("比利时") || g.includes("belgium") || book.slug.startsWith("be-")
  );
}

export function ManageBooksModal({
  open,
  books,
  starBooks,
  saving,
  onSave,
  onClose,
}: ManageBooksModalProps) {
  const [selected, setSelected] = useState<string[]>(starBooks);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSelected(starBooks);
    }
    wasOpenRef.current = open;
  }, [open, starBooks]);

  if (!open) return null;

  const belgiumBooks = books.filter(isBelgiumBook);
  const cefrBooks = books.filter((b) => !isBelgiumBook(b));

  function toggleSlug(slug: string) {
    if (saving) return;
    setSelected((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  }

  async function handleConfirm() {
    if (saving) return;
    const ordered = books
      .map((b) => b.slug)
      .filter((slug) => selected.includes(slug));
    await onSave(ordered);
  }

  function renderGroup(title: string, list: BookSummary[]) {
    if (list.length === 0) return null;
    return (
      <section className="mb-6 last:mb-0">
        <h3 className="text-[15px] font-semibold text-[var(--fg)] mb-2 pb-1.5 border-b border-[var(--border)]">
          {title}
        </h3>
        <ul className="divide-y divide-[var(--border)]">
          {list.map((book) => {
            const checked = selected.includes(book.slug);
            return (
              <li key={book.slug}>
                <label className="flex items-start gap-3 py-3 px-2 rounded-[8px] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color] duration-150">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={saving}
                    onChange={() => toggleSlug(book.slug)}
                    className="sr-only"
                  />
                  <span
                    className={`mt-0.5 w-5 h-5 rounded-[6px] border inline-flex items-center justify-center shrink-0 transition-[background-color,border-color] duration-150 ${
                      checked
                        ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-fg)]"
                        : "bg-[var(--surface)] border-[var(--border-strong)]"
                    }`}
                    aria-hidden="true"
                  >
                    {checked && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[15px] font-medium text-[var(--fg)]">
                        {book.name}
                      </span>
                      <span className="text-[13px] text-[var(--muted)] tabular-nums shrink-0">
                        {book.wordsCount} 词
                      </span>
                    </div>
                    {book.summary && (
                      <p className="text-[13px] text-[var(--muted)] mt-0.5">
                        {book.summary}
                      </p>
                    )}
                  </div>
                </label>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="管理常用词书"
    >
      <div
        className="fixed inset-0 bg-[rgba(14,17,23,0.48)] anim-fade-in"
        onClick={() => {
          if (!saving) onClose();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-[540px] max-h-[calc(100dvh-2rem)] sm:max-h-[85vh] bg-[var(--surface)] border border-[var(--border)] rounded-[14px] shadow-[var(--shadow-lg)] flex flex-col anim-panel-in">
        <div className="shrink-0 px-5 py-4 flex items-center justify-between border-b border-[var(--border)]">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--fg)]">
              管理词书
            </h2>
            <p className="text-[13px] text-[var(--muted)] mt-0.5 tabular-nums">
              已勾选 {selected.length} 本，将显示在「我的词书」抽屉中
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="关闭管理词书弹窗"
            className="w-9 h-9 rounded-[8px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-[background-color,color] duration-150"
          >
            <X className="w-4 h-4" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto mots-scroll px-5 py-4">
          {renderGroup("比利时生活", belgiumBooks)}
          {renderGroup("欧标 A1 至 C1", cefrBooks)}
        </div>

        <div className="shrink-0 px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] border-t border-[var(--border)] flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-9 px-4 rounded-[8px] text-[15px] font-medium text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-[background-color,color] duration-150"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleConfirm}
            className="h-9 px-4 rounded-[8px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[15px] font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,opacity] duration-150"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2} />}
            {saving ? "保存中" : "保存选择"}
          </button>
        </div>
      </div>
    </div>
  );
}
