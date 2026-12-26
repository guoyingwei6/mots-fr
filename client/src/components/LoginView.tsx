import { useState, type FormEvent } from "react";
import { ArrowRight, Loader2, Lock } from "lucide-react";
import { ApiError, loginWithPasscode } from "../lib/api";

interface LoginViewProps {
  onSuccess: () => void;
}

export function LoginView({ onSuccess }: LoginViewProps) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    const trimmed = passcode.trim();
    if (!trimmed) {
      setError("请输入访问暗号后再继续。");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await loginWithPasscode(trimmed);
      setPasscode("");
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("网络请求失败，请检查连接后重试。");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="min-h-full w-full flex flex-col items-center justify-center px-5 py-12 bg-[var(--bg)] text-[var(--fg)]">
      <div className="w-full max-w-[380px] anim-panel-in">
        <div className="text-center mb-9">
          <div className="inline-flex items-baseline justify-center gap-1 select-none mb-2">
            <span className="font-display font-bold text-[44px] leading-none tracking-[-0.03em] text-[var(--accent)]">
              Mots
            </span>
            <span
              className="inline-block w-2.5 h-2.5 rounded-full bg-[var(--fem)] shrink-0"
              aria-hidden="true"
            />
          </div>
          <h1 className="text-[18px] font-semibold tracking-[-0.01em] text-[var(--fg)] mt-1">
            法语与比利时生活词汇
          </h1>
          <p className="text-[15px] text-[var(--muted)] mt-2">
            输入访问暗号即可进入词书、例句音频与复习进度。
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-[var(--surface)] border border-[var(--border)] rounded-[14px] p-6 shadow-[var(--shadow-sm)]"
          noValidate
        >
          <label
            htmlFor="mots-passcode-input"
            className="flex items-center gap-2 text-[15px] font-medium text-[var(--fg)] mb-2.5"
          >
            <Lock className="w-4 h-4 text-[var(--muted)]" strokeWidth={1.75} />
            访问暗号
          </label>
          <input
            id="mots-passcode-input"
            type="password"
            name="passcode"
            autoComplete="current-password"
            autoFocus
            value={passcode}
            onChange={(e) => {
              setPasscode(e.target.value);
              if (error) setError(null);
            }}
            placeholder="请输入口令"
            disabled={pending}
            aria-invalid={error ? "true" : "false"}
            aria-describedby={error ? "mots-login-error" : undefined}
            className="w-full h-11 px-3.5 rounded-[10px] bg-[var(--bg)] border border-[var(--border-strong)] text-[16px] text-[var(--fg)] placeholder:text-[var(--muted)] focus-visible:border-[var(--accent)] disabled:opacity-60 transition-[border-color,background-color] duration-150"
          />

          {error && (
            <p
              id="mots-login-error"
              role="alert"
              className="mt-3 text-[13px] text-[var(--danger)] bg-[var(--danger-soft)] rounded-[8px] px-3 py-2"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="mt-5 w-full h-11 rounded-[10px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[15px] font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,opacity,transform] duration-150 active:scale-[0.99]"
          >
            {pending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2} />
                正在验证
              </>
            ) : (
              <>
                进入词库
                <ArrowRight className="w-4 h-4" strokeWidth={2} />
              </>
            )}
          </button>
        </form>
      </div>
    </main>
  );
}
