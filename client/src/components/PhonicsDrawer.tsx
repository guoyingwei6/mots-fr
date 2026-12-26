import { useEffect, useState } from "react";
import { Search, Volume2, X } from "lucide-react";
import { playAudio, useAudioRate, useIsAudioPlaying } from "../lib/audio";
import { PHONICS_GROUPS, type PhonicsExample } from "../lib/phonics";
import type { WordListItem } from "../lib/types";

interface PhonicsDrawerProps {
  open: boolean;
  onClose: () => void;
  onLookupWord: (word: string, item?: WordListItem) => void;
}

interface PhonicsExampleRowProps {
  ex: PhonicsExample;
  onPlayStart: () => void;
  onPlayError: (word: string) => void;
  onLookup: (word: string) => void;
}

function PhonicsExampleRow({
  ex,
  onPlayStart,
  onPlayError,
  onLookup,
}: PhonicsExampleRowProps) {
  const stateKey = ex.audioUrl || (ex.word ? `tts:${ex.word}` : "");
  const isPlaying = useIsAudioPlaying(stateKey);

  function handlePlay() {
    onPlayStart();
    void playAudio(ex.audioUrl, undefined, ex.word).then((result) => {
      if (result === "error") {
        onPlayError(ex.word);
      }
    });
  }

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={handlePlay}
        className={`flex-1 min-w-0 text-left px-2.5 py-2 rounded-[8px] border cursor-pointer transition-[background-color,border-color,color] duration-150 ${
          isPlaying
            ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]"
            : "bg-[var(--bg)] border-[var(--border)] hover:bg-[var(--surface-subtle)]"
        }`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-display font-bold text-[15px] text-[var(--fg)] truncate">
            {ex.word}
          </span>
          <Volume2
            className={`w-3.5 h-3.5 shrink-0 ${
              isPlaying ? "text-[var(--accent)]" : "text-[var(--muted)]"
            }`}
            strokeWidth={1.8}
          />
        </div>
        <div className="text-[13px] text-[var(--muted)] truncate mt-0.5">
          {ex.ipa} · {ex.zh}
        </div>
      </button>
      <button
        type="button"
        title={`在词库中查找 ${ex.word}`}
        aria-label={`在词库中查找 ${ex.word}`}
        onClick={() => onLookup(ex.word)}
        className="w-9 h-full min-h-[54px] rounded-[8px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color,color] duration-150"
      >
        <Search className="w-3.5 h-3.5" strokeWidth={1.8} />
      </button>
    </div>
  );
}

export function PhonicsDrawer({
  open,
  onClose,
  onLookupWord,
}: PhonicsDrawerProps) {
  const rate = useAudioRate();
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setNotice(null);
    }
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="5 分钟法语拼读速查卡"
    >
      <div
        className="fixed inset-0 bg-[rgba(14,17,23,0.42)] anim-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-[420px] h-full bg-[var(--surface)] border-l border-[var(--border)] shadow-[var(--shadow-lg)] flex flex-col anim-drawer-right">
        <div className="shrink-0 h-14 px-5 flex items-center justify-between border-b border-[var(--border)]">
          <h2 className="text-[18px] font-semibold text-[var(--fg)]">
            5 分钟法语拼读
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭拼读速查卡"
            className="w-9 h-9 rounded-[8px] inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color,color] duration-150"
          >
            <X className="w-4 h-4" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto mots-scroll px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <p className="text-[13px] text-[var(--muted)] mb-4">
            点击示例词即可按当前语速（
            <span className="tabular-nums font-medium text-[var(--fg)]">
              {rate === 0.75 ? "0.75× 慢速" : "1.0× 常速"}
            </span>
            ）直接播放原声。
          </p>

          {notice && (
            <p
              role="status"
              className="mb-4 rounded-[8px] bg-[var(--warn-soft)] text-[var(--warn)] px-3 py-2 text-[13px]"
            >
              {notice}
            </p>
          )}

          <div className="space-y-6">
            {PHONICS_GROUPS.map((group) => (
              <section key={group.id}>
                <h3 className="text-[15px] font-semibold text-[var(--fg)] pb-1.5 border-b border-[var(--border)]">
                  {group.title}
                </h3>
                <p className="text-[13px] text-[var(--muted)] mt-2 mb-3">
                  {group.summary}
                </p>

                <ul className="divide-y divide-[var(--border)]">
                  {group.rules.map((rule) => (
                    <li key={rule.pattern} className="py-3 first:pt-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[15px] font-semibold text-[var(--accent)]">
                          {rule.pattern}
                        </span>
                        <span className="text-[13px] text-[var(--fem)] font-medium shrink-0">
                          {rule.sound}
                        </span>
                      </div>
                      <p className="text-[13px] text-[var(--muted)] mt-1">
                        {rule.note}
                      </p>

                      <div className="mt-2.5 grid grid-cols-2 gap-2">
                        {rule.examples.map((ex) => (
                          <PhonicsExampleRow
                            key={`${rule.pattern}-${ex.word}`}
                            ex={ex}
                            onPlayStart={() => setNotice(null)}
                            onPlayError={(word) =>
                              setNotice(
                                `「${word}」音频播放失败，请检查网络或再次点击。`
                              )
                            }
                            onLookup={(word) => {
                              onLookupWord(word);
                              onClose();
                            }}
                          />
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
