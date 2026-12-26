import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import type { ToastItem } from "../lib/types";

interface ToastHostProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}

export function ToastHost({ toasts, onDismiss }: ToastHostProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-[calc(6.75rem+env(safe-area-inset-bottom))] min-[640px]:bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[70] flex flex-col items-center gap-2 w-full max-w-[420px] px-4 pointer-events-none"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.kind === "error"
            ? AlertCircle
            : toast.kind === "success"
              ? CheckCircle2
              : Info;
        const toneClass =
          toast.kind === "error"
            ? "text-[var(--danger)] border-[var(--danger)]/35"
            : toast.kind === "success"
              ? "text-[var(--ok)] border-[var(--ok)]/35"
              : "text-[var(--accent)] border-[var(--border-strong)]";

        return (
          <div
            key={toast.id}
            role={toast.kind === "error" ? "alert" : "status"}
            className={`pointer-events-auto w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-[10px] bg-[var(--surface)] border shadow-[var(--shadow-md)] anim-panel-in ${toneClass}`}
          >
            <Icon className="w-4 h-4 shrink-0" strokeWidth={2} />
            <span className="text-[15px] text-[var(--fg)] flex-1 leading-snug">
              {toast.message}
            </span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="关闭提示"
              className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color,color] duration-150"
            >
              <X className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
