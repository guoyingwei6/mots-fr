import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Maximize2,
  Turtle,
  Undo2,
  Volume2,
  X,
} from "lucide-react";
import type { ReviewRating, WordDetail } from "../lib/types";
import {
  formatMemoryBadge,
  genderColorVar,
  genderShortLabel,
  resolveGenderTone,
  splitFrenchArticle,
} from "../lib/french";
import {
  playAudio,
  playExampleAudio,
  useIsAudioPlaying,
  useIsExamplePlaying,
} from "../lib/audio";
import { renderSafeBoldHtml } from "../lib/safeHtml";

interface AudioPlayButtonProps {
  audioUrl: string;
  fallbackText: string;
  rate: 1 | 0.75;
  label: string;
  slow?: boolean;
  onAudioError?: () => void;
}

function AudioPlayButton({
  audioUrl,
  fallbackText,
  rate,
  label,
  slow = false,
  onAudioError,
}: AudioPlayButtonProps) {
  const stateKey = audioUrl || (fallbackText ? `tts:${fallbackText}` : "");
  const isPlaying = useIsAudioPlaying(stateKey, rate);
  const Icon = slow ? Turtle : Volume2;
  const activeClass = slow
    ? "border-[var(--fem)] bg-[var(--fem-soft)] text-[var(--fem)]"
    : "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]";
  return (
    <button
      type="button"
      onClick={() =>
        void playAudio(audioUrl, rate, fallbackText).then((res) => {
          if (res === "error") onAudioError?.();
        })
      }
      className={`h-9 sm:h-8 px-3 rounded-[8px] border text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,border-color,color] duration-150 ${
        isPlaying
          ? activeClass
          : "border-[var(--border-strong)] bg-[var(--bg)] hover:bg-[var(--surface-subtle)] text-[var(--fg)]"
      }`}
    >
      <Icon className="w-3.5 h-3.5" strokeWidth={1.9} />
      {isPlaying ? "暂停" : label}
    </button>
  );
}

interface FormAudioButtonProps {
  text: string;
  label: string;
  audioUrl: string;
  onAudioError?: () => void;
}

function FormAudioButton({
  text,
  label,
  audioUrl,
  onAudioError,
}: FormAudioButtonProps) {
  const canPlay = Boolean(audioUrl || text);
  const stateKey = audioUrl || (text ? `tts:${text}` : "");
  const isPlaying = useIsAudioPlaying(stateKey);
  return (
    <button
      type="button"
      disabled={!canPlay}
      onClick={() => {
        if (canPlay) {
          void playAudio(audioUrl, undefined, text).then((res) => {
            if (res === "error") onAudioError?.();
          });
        }
      }}
      className={`inline-flex items-center gap-1.5 text-[13px] rounded-[7px] px-2 py-1 -ml-2 transition-[background-color,color] duration-150 ${
        canPlay
          ? "hover:bg-[var(--surface-subtle)] text-[var(--fg)] cursor-pointer"
          : "text-[var(--muted)] cursor-default"
      }`}
    >
      {canPlay && (
        <Volume2
          className={`w-3.5 h-3.5 shrink-0 ${
            isPlaying ? "text-[var(--accent)]" : "text-[var(--muted)]"
          }`}
          strokeWidth={1.8}
        />
      )}
      <span className="font-medium">{text}</span>
      {label && <span className="text-[var(--muted)]">{label}</span>}
    </button>
  );
}

interface ExampleAudioButtonProps {
  exampleKey: string;
  text: string;
  audioUrl?: string;
  onAudioError?: () => void;
}

function ExampleAudioButton({
  exampleKey,
  text,
  audioUrl,
  onAudioError,
}: ExampleAudioButtonProps) {
  const isPlaying = useIsExamplePlaying(exampleKey);
  return (
    <button
      type="button"
      onClick={() =>
        void playExampleAudio({ key: exampleKey, text, audioUrl }).then((res) => {
          if (res === "error") onAudioError?.();
        })
      }
      aria-label="播放例句朗读"
      title="播放例句"
      className={`mt-0.5 h-9 w-9 sm:h-8 sm:w-8 rounded-[8px] shrink-0 inline-flex items-center justify-center cursor-pointer transition-[background-color,color] duration-150 ${
        isPlaying
          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
          : "text-[var(--muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-subtle)]"
      }`}
    >
      <Volume2 className="w-4 h-4" strokeWidth={1.8} />
    </button>
  );
}

interface WordDetailPaneProps {
  detail: WordDetail | null;
  loading: boolean;
  error: string | null;
  masked: boolean;
  pendingReview: boolean;
  canUndo?: boolean;
  isUndoing?: boolean;
  isDrawerMode: boolean;
  drawerOpen: boolean;
  nowSec: number;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  onCloseDrawer: () => void;
  onRetry: () => void;
  onReview: (slug: string, rating: ReviewRating) => void;
  onUndo?: () => void;
  onLookupWord: (term: string) => void;
  onOpenImage: (src: string, alt: string) => void;
  onAudioError?: () => void;
}

export function WordDetailPane({
  detail,
  loading,
  error,
  masked,
  pendingReview,
  canUndo = false,
  isUndoing = false,
  isDrawerMode,
  drawerOpen,
  nowSec,
  scrollContainerRef,
  onCloseDrawer,
  onRetry,
  onReview,
  onUndo,
  onLookupWord,
  onOpenImage,
  onAudioError,
}: WordDetailPaneProps) {
  const [meaningRevealed, setMeaningRevealed] = useState(false);
  const [conjugationsOpen, setConjugationsOpen] = useState(false);
  const [showAllTenses, setShowAllTenses] = useState(false);
  const [brokenImgUrl, setBrokenImgUrl] = useState<string | null>(null);

  useEffect(() => {
    setMeaningRevealed(false);
    setConjugationsOpen(false);
    setShowAllTenses(false);
  }, [detail?.slug]);

  const showDrawer = isDrawerMode && drawerOpen;
  if (isDrawerMode && !drawerOpen) return null;

  const tone = detail ? resolveGenderTone(detail.gender, detail.posLabel) : "neutral";
  const headColor = genderColorVar(tone);
  const genderText = genderShortLabel(tone);
  const split = detail ? splitFrenchArticle(detail.displayWord) : { article: "", rest: "" };
  const validImageUrl =
    detail?.imageUrl && detail.imageUrl !== brokenImgUrl ? detail.imageUrl : "";

  const memBadge = detail ? formatMemoryBadge(detail.memory, nowSec) : { text: "", isDue: false };

  const metaParts: string[] = [];
  if (detail) {
    if (detail.posLabel) metaParts.push(detail.posLabel);
    if (genderText && !detail.posLabel.includes(genderText)) {
      metaParts.push(genderText);
    }
    if (detail.cefr) metaParts.push(detail.cefr.toUpperCase());
    if (detail.isBelgium) metaParts.push("比利时常用");
    if (detail.memory.isMastered) metaParts.push("已掌握");
    else if (memBadge.text) metaParts.push(memBadge.text);
    if (detail.memory.reps > 0) metaParts.push(`已复习 ${detail.memory.reps} 次`);
  }

  const coreTenses = detail?.conjugations.filter((c) => c.core) ?? [];
  const otherTenses = detail?.conjugations.filter((c) => !c.core) ?? [];
  const primaryTenses = coreTenses.length > 0 ? coreTenses : (detail?.conjugations ?? []);
  const visibleTenses = showAllTenses ? (detail?.conjugations ?? []) : primaryTenses;
  const hasMoreTenses = coreTenses.length > 0 && otherTenses.length > 0;

  const innerContent = (
    <div className="flex flex-col h-full min-h-0 bg-[var(--surface)]">
      {/* Sticky top 4-equal-column FSRS action bar */}
      <div className="sticky top-0 z-10 shrink-0 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="max-w-[760px] mx-auto px-4 sm:px-6 py-2.5 flex items-center gap-2">
          {detail ? (
            <div className="grid min-w-0 flex-1 grid-cols-2 min-[560px]:grid-cols-4 gap-2">
              <button
                type="button"
                disabled={pendingReview}
                onClick={() => onReview(detail.slug, "again")}
                aria-label={`忘了，${detail.previews.againLabel}后复习（快捷键 A 或 1）`}
                className="mots-grade-again h-11 justify-center min-[640px]:h-9 min-[640px]:justify-between w-full min-w-0 px-2.5 rounded-[8px] border text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums cursor-pointer disabled:opacity-50"
              >
                <span className="truncate">{`忘了 · ${detail.previews.againLabel}`}</span>
                <kbd className="hidden min-[640px]:inline shrink-0 text-[13px] font-normal opacity-75">A</kbd>
              </button>

              <button
                type="button"
                disabled={pendingReview}
                onClick={() => onReview(detail.slug, "hard")}
                aria-label={`模糊，${detail.previews.hardLabel}后复习（快捷键 S 或 2）`}
                className="mots-grade-hard h-11 justify-center min-[640px]:h-9 min-[640px]:justify-between w-full min-w-0 px-2.5 rounded-[8px] border text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums cursor-pointer disabled:opacity-50"
              >
                <span className="truncate">{`模糊 · ${detail.previews.hardLabel}`}</span>
                <kbd className="hidden min-[640px]:inline shrink-0 text-[13px] font-normal opacity-75">S</kbd>
              </button>

              <button
                type="button"
                disabled={pendingReview}
                onClick={() => onReview(detail.slug, "good")}
                aria-label={
                  detail.memory.isMastered
                    ? "记得，保持已掌握（快捷键 D 或 3）"
                    : `记得，${detail.previews.goodLabel}后复习（快捷键 D 或 3）`
                }
                className="mots-grade-good h-11 justify-center min-[640px]:h-9 min-[640px]:justify-between w-full min-w-0 px-2.5 rounded-[8px] border text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums cursor-pointer disabled:opacity-50"
              >
                <span className="truncate">
                  {`记得 · ${detail.memory.isMastered ? "保持" : detail.previews.goodLabel}`}
                </span>
                <kbd className="hidden min-[640px]:inline shrink-0 text-[13px] font-normal opacity-75">D</kbd>
              </button>

              <button
                type="button"
                disabled={pendingReview}
                aria-pressed={detail.memory.isMastered}
                onClick={() =>
                  onReview(
                    detail.slug,
                    detail.memory.isMastered ? "unmaster" : "master"
                  )
                }
                aria-label={
                  detail.memory.isMastered
                    ? "取消已掌握并重置为未学（快捷键 F 或 4）"
                    : "直接标记为已掌握（快捷键 F 或 4）"
                }
                className={`h-11 justify-center min-[640px]:h-9 min-[640px]:justify-between w-full min-w-0 px-2.5 rounded-[8px] border text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-[background-color,border-color,color] duration-150 ${
                  detail.memory.isMastered
                    ? "border-[var(--accent)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)]"
                    : "border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[var(--fg)]"
                }`}
              >
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                  <span className="truncate">
                    {detail.memory.isMastered ? "已掌握" : "直接掌握"}
                  </span>
                </span>
                <kbd className="hidden min-[640px]:inline shrink-0 text-[13px] font-normal opacity-75">F</kbd>
              </button>
            </div>
          ) : (
            <span className="flex-1 text-[15px] font-medium text-[var(--fg)] truncate">
              词条详情
            </span>
          )}

          {onUndo && (
            <button
              type="button"
              disabled={!canUndo || isUndoing}
              onClick={onUndo}
              title="撤销上一步 (Z)"
              aria-label="撤销上一步操作（快捷键 Z 或 Ctrl+Z）"
              className="w-9 h-9 rounded-[8px] shrink-0 inline-flex items-center justify-center border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-[background-color,color,opacity] duration-150"
            >
              {isUndoing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Undo2 className="w-4 h-4" strokeWidth={1.85} />
              )}
            </button>
          )}

          {isDrawerMode && (
            <button
              type="button"
              onClick={onCloseDrawer}
              aria-label="关闭词条详情"
              className="w-9 h-9 rounded-[8px] shrink-0 inline-flex items-center justify-center text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] cursor-pointer transition-[background-color,color] duration-150"
            >
              <X className="w-4 h-4" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto mots-scroll px-5 sm:px-8 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
      >
        {loading && !detail ? (
          <div className="min-h-[260px] flex flex-col items-center justify-center gap-2 text-[var(--muted)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <span className="text-[15px]">正在读取词典详情</span>
          </div>
        ) : error && !detail ? (
          <div className="min-h-[260px] flex flex-col items-center justify-center text-center">
            <p className="text-[15px] text-[var(--danger)]">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 h-9 px-4 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[15px] font-medium text-[var(--fg)] cursor-pointer transition-[background-color] duration-150"
            >
              重新加载
            </button>
          </div>
        ) : !detail ? (
          <div className="min-h-[260px] flex flex-col items-center justify-center text-center text-[var(--muted)]">
            <p className="text-[15px]">从左侧选择一个词条查看详情、例句与变位。</p>
          </div>
        ) : (
          <article className="max-w-[700px] mx-auto anim-panel-in">
            {/* Headword + optional side illustration */}
            <div className="flex items-start justify-between gap-5">
              <div className="min-w-0 flex-1">
                <h1
                  className="font-display font-bold leading-[1.12] tracking-[-0.025em] break-words"
                  style={{
                    fontSize: "clamp(1.9rem, 3.2vw, 2.55rem)",
                    color: headColor,
                  }}
                >
                  {split.article ? (
                    <>
                      <span className="font-normal opacity-90">{split.article}</span>
                      {split.rest}
                    </>
                  ) : (
                    split.rest
                  )}
                </h1>

                {metaParts.length > 0 && (
                  <p className="mt-2 text-[13px] text-[var(--muted)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {metaParts.map((part, idx) => {
                      const isGenderPart = part === "阳性" || part === "阴性";
                      return (
                        <span
                          key={`${part}-${idx}`}
                          className="inline-flex items-center gap-2"
                        >
                          {idx > 0 && (
                            <span className="opacity-45" aria-hidden="true">
                              ·
                            </span>
                          )}
                          <span
                            className={
                              isGenderPart || (part === "待复习" && memBadge.isDue)
                                ? "font-medium"
                                : ""
                            }
                            style={
                              isGenderPart
                                ? {
                                    color:
                                      part === "阴性"
                                        ? "var(--fem)"
                                        : "var(--masc)",
                                  }
                                : part === "待复习" && memBadge.isDue
                                  ? { color: "var(--accent)" }
                                  : undefined
                            }
                          >
                            {part}
                          </span>
                        </span>
                      );
                    })}
                  </p>
                )}

                {/* IPA + audio buttons */}
                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  {detail.ipa && (
                    <span className="text-[15px] text-[var(--muted)] mr-1">
                      {detail.ipa}
                    </span>
                  )}
                  {Boolean(detail.audioUrl || detail.word) && (
                    <>
                      <AudioPlayButton
                        audioUrl={detail.audioUrl}
                        fallbackText={detail.word}
                        rate={1}
                        label="1.0× 朗读"
                        onAudioError={onAudioError}
                      />
                      <AudioPlayButton
                        audioUrl={detail.audioUrl}
                        fallbackText={detail.word}
                        rate={0.75}
                        label="0.75× 慢读"
                        slow
                        onAudioError={onAudioError}
                      />
                    </>
                  )}
                </div>

                {/* Forms audio strip */}
                {detail.forms.length > 0 && (
                  <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                    {detail.forms.map((form, i) => (
                      <FormAudioButton
                        key={`${form.text}-${i}`}
                        text={form.text}
                        label={form.label}
                        audioUrl={form.audioUrl}
                        onAudioError={onAudioError}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Compact AI illustration beside headword (no placeholder when absent) */}
              {validImageUrl && (
                <button
                  type="button"
                  onClick={() => onOpenImage(validImageUrl, detail.displayWord)}
                  aria-label={`放大查看 ${detail.displayWord} 配图`}
                  className="group relative shrink-0 w-24 h-24 sm:w-32 sm:h-32 rounded-[12px] overflow-hidden border border-[var(--border)] bg-[var(--surface-subtle)] cursor-zoom-in shadow-[var(--shadow-sm)]"
                >
                  <img
                    src={validImageUrl}
                    alt={detail.displayWord}
                    fetchPriority="high"
                    decoding="async"
                    onError={() => setBrokenImgUrl(validImageUrl)}
                    className="w-full h-full object-cover transition-[transform] duration-200 group-hover:scale-[1.03]"
                  />
                  <span
                    className="w-7 h-7 rounded-[6px] bg-[rgba(14,17,23,0.58)] text-[#ECEEF3] absolute right-1.5 bottom-1.5 inline-flex items-center justify-center opacity-0 group-hover:opacity-100 transition-[opacity] duration-150"
                    aria-hidden="true"
                  >
                    <Maximize2 className="w-3.5 h-3.5" strokeWidth={2} />
                  </span>
                </button>
              )}
            </div>

            {/* Senses / Chinese meanings */}
            <section className="mt-7 pt-5 border-t border-[var(--border)]">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-[15px] font-semibold text-[var(--fg)]">释义</h2>
                {masked && !meaningRevealed && (
                  <button
                    type="button"
                    onClick={() => setMeaningRevealed(true)}
                    className="text-[13px] font-medium text-[var(--accent)] hover:underline underline-offset-4 cursor-pointer"
                  >
                    揭晓释义
                  </button>
                )}
              </div>
              <div
                onClick={() => {
                  if (masked) setMeaningRevealed(true);
                }}
                data-revealed={!masked || meaningRevealed ? "true" : "false"}
                className={masked ? "mask-blur cursor-pointer" : ""}
              >
                {detail.senses.length > 0 ? (
                  <div className="space-y-3">
                    {detail.senses.map((sense, i) => (
                      <div key={i} className="space-y-1">
                        {sense.pos && (
                          <div className="text-[13px] font-medium text-[var(--muted)]">
                            {sense.pos}
                          </div>
                        )}
                        <ul className="space-y-1 pl-0 list-none">
                          {sense.meanings.map((meaning, mi) => (
                            <li
                              key={mi}
                              className="text-[18px] leading-snug text-[var(--fg)]"
                            >
                              {meaning}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[18px] text-[var(--fg)]">
                    {detail.previewZh || "暂无释义"}
                  </p>
                )}
              </div>
            </section>

            {/* English cognate / false friend note & usage tip */}
            {(detail.enNote || detail.tip) && (
              <section className="mt-6 space-y-3">
                {detail.enNote && (
                  <div className="rounded-[10px] bg-[var(--accent-soft)] px-4 py-3">
                    <h3 className="text-[13px] font-semibold text-[var(--accent)] mb-1">
                      英语对照
                    </h3>
                    <p className="text-[15px] text-[var(--fg)] leading-relaxed">
                      {detail.enNote}
                    </p>
                  </div>
                )}
                {detail.tip && (
                  <div className="rounded-[10px] bg-[var(--surface-subtle)] px-4 py-3">
                    <h3 className="text-[13px] font-semibold text-[var(--fg)] mb-1">
                      用法与辨析
                    </h3>
                    <p className="text-[15px] text-[var(--fg)] leading-relaxed">
                      {detail.tip}
                    </p>
                  </div>
                )}
              </section>
            )}

            {/* Bilingual examples */}
            {detail.examples.length > 0 && (
              <section className="mt-7 pt-5 border-t border-[var(--border)]">
                <h2 className="text-[15px] font-semibold text-[var(--fg)] mb-3">
                  双语例句
                </h2>
                <ul className="divide-y divide-[var(--border)]">
                  {detail.examples.map((ex, idx) => {
                    const highlightClass =
                      tone === "fem" ? "ex-highlight-fem" : "ex-highlight";
                    return (
                      <li key={idx} className="py-3.5 first:pt-1 flex items-start gap-3">
                        <ExampleAudioButton
                          exampleKey={`detail:${detail.slug}:${idx}`}
                          text={ex.fr}
                          audioUrl={ex.audioUrl}
                          onAudioError={onAudioError}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[15px] leading-relaxed text-[var(--fg)]">
                            {renderSafeBoldHtml(
                              ex.frHtml || ex.fr,
                              highlightClass,
                              onLookupWord
                            )}
                          </p>
                          {ex.zh && (
                            <p
                              data-revealed={
                                !masked || meaningRevealed ? "true" : "false"
                              }
                              onClick={() => {
                                if (masked) setMeaningRevealed(true);
                              }}
                              className={`text-[15px] text-[var(--muted)] mt-1 ${
                                masked ? "mask-blur cursor-pointer" : ""
                              }`}
                            >
                              {ex.zh}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {/* Conjugations (collapsed by default) */}
            {detail.conjugations.length > 0 && (
              <section className="mt-7 pt-5 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setConjugationsOpen((v) => !v)}
                  aria-expanded={conjugationsOpen}
                  className="w-full flex items-center justify-between py-1 text-left cursor-pointer group"
                >
                  <span className="text-[15px] font-semibold text-[var(--fg)]">
                    动词变位表
                    <span className="text-[13px] font-normal text-[var(--muted)] ml-2 tabular-nums">
                      共 {detail.conjugations.length} 个时态
                    </span>
                  </span>
                  {conjugationsOpen ? (
                    <ChevronUp
                      className="w-4 h-4 text-[var(--muted)] group-hover:text-[var(--fg)]"
                      strokeWidth={1.8}
                    />
                  ) : (
                    <ChevronDown
                      className="w-4 h-4 text-[var(--muted)] group-hover:text-[var(--fg)]"
                      strokeWidth={1.8}
                    />
                  )}
                </button>

                {conjugationsOpen && (
                  <div className="mt-4 space-y-5 anim-fade-in">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                      {visibleTenses.map((conj, ci) => (
                        <div key={`${conj.tense}-${ci}`}>
                          <h3 className="text-[13px] font-semibold text-[var(--accent)] pb-1.5 border-b border-[var(--border)] mb-2">
                            {conj.tense}
                          </h3>
                          <dl className="space-y-1">
                            {conj.rows.map(([pronoun, verb], ri) => (
                              <div
                                key={ri}
                                className="flex items-baseline justify-between gap-3 text-[15px] py-0.5"
                              >
                                <dt className="text-[var(--muted)] shrink-0">
                                  {pronoun}
                                </dt>
                                <dd className="text-[var(--fg)] font-medium text-right m-0">
                                  {verb}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      ))}
                    </div>

                    {hasMoreTenses && (
                      <button
                        type="button"
                        onClick={() => setShowAllTenses((v) => !v)}
                        className="h-9 px-3.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg)] hover:bg-[var(--surface-subtle)] text-[13px] font-medium text-[var(--fg)] cursor-pointer transition-[background-color] duration-150"
                      >
                        {showAllTenses
                          ? "仅看日常时态"
                          : `展开其余 ${otherTenses.length} 个时态`}
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}
          </article>
        )}
      </div>
    </div>
  );

  if (showDrawer) {
    return (
      <div
        className="fixed inset-0 z-40 flex flex-col justify-end"
        role="dialog"
        aria-modal="true"
        aria-label="词条详情"
      >
        <div
          className="fixed inset-0 bg-[rgba(14,17,23,0.44)] anim-fade-in"
          onClick={onCloseDrawer}
          aria-hidden="true"
        />
        <div className="relative z-10 h-[86dvh] max-h-[90dvh] w-full rounded-t-[16px] overflow-hidden border-t border-[var(--border)] shadow-[var(--shadow-lg)] anim-sheet-up">
          {innerContent}
        </div>
      </div>
    );
  }

  return innerContent;
}
