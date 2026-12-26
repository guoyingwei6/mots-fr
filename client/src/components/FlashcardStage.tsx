import { useEffect, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Maximize2,
  Turtle,
  Undo2,
  Volume2,
} from "lucide-react";
import type { ReviewRating, WordDetail, WordListItem } from "../lib/types";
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

interface CardRateButtonProps {
  audioUrl: string;
  fallbackText: string;
  rate: 1 | 0.75;
  label: string;
  slow?: boolean;
  onAudioError?: () => void;
}

function CardRateButton({
  audioUrl,
  fallbackText,
  rate,
  label,
  slow = false,
  onAudioError,
}: CardRateButtonProps) {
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
      <Icon className="w-3.5 h-3.5" strokeWidth={1.8} />
      {isPlaying ? "暂停" : label}
    </button>
  );
}

interface CardExampleAudioButtonProps {
  exampleKey: string;
  text: string;
  audioUrl?: string;
  onAudioError?: () => void;
}

function CardExampleAudioButton({
  exampleKey,
  text,
  audioUrl,
  onAudioError,
}: CardExampleAudioButtonProps) {
  const isPlaying = useIsExamplePlaying(exampleKey);
  return (
    <button
      type="button"
      onClick={() =>
        void playExampleAudio({ key: exampleKey, text, audioUrl }).then((res) => {
          if (res === "error") onAudioError?.();
        })
      }
      aria-label="播放例句"
      className={`mt-0.5 h-9 w-9 sm:h-8 sm:w-8 rounded-[7px] shrink-0 inline-flex items-center justify-center cursor-pointer transition-[background-color,color] duration-150 ${
        isPlaying
          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
          : "text-[var(--muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-subtle)]"
      }`}
    >
      <Volume2 className="w-4 h-4" strokeWidth={1.8} />
    </button>
  );
}

interface FlashcardStageProps {
  currentItem: WordListItem | undefined;
  detail: WordDetail | null;
  detailLoading: boolean;
  detailError: string | null;
  revealed: boolean;
  index: number;
  total: number;
  nowSec: number;
  loadingQueue: boolean;
  queueError: string | null;
  submitting: boolean;
  canUndo?: boolean;
  isUndoing?: boolean;
  onReveal: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRate: (rating: ReviewRating) => void;
  onUndo?: () => void;
  onLookupWord: (term: string) => void;
  onRetryDetail: () => void;
  onRetryQueue: () => void;
  onOpenImage: (src: string, alt: string) => void;
  onSwitchToList: () => void;
  onAudioError?: () => void;
}

export function FlashcardStage({
  currentItem,
  detail,
  detailLoading,
  detailError,
  revealed,
  index,
  total,
  nowSec,
  loadingQueue,
  queueError,
  submitting,
  canUndo = false,
  isUndoing = false,
  onReveal,
  onPrev,
  onNext,
  onRate,
  onUndo,
  onLookupWord,
  onRetryDetail,
  onRetryQueue,
  onOpenImage,
  onSwitchToList,
  onAudioError,
}: FlashcardStageProps) {
  const [brokenImg, setBrokenImg] = useState<string | null>(null);

  useEffect(() => {
    setBrokenImg(null);
  }, [currentItem?.slug]);

  if (!currentItem) {
    return (
      <main className="flex-1 min-h-0 flex flex-col items-center justify-center px-5 py-12 bg-[var(--bg)] text-center">
        {loadingQueue ? (
          <div className="flex flex-col items-center gap-2 text-[var(--muted)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <span className="text-[15px]">正在准备闪卡队列</span>
          </div>
        ) : queueError ? (
          <div className="max-w-[420px]">
            <h1 className="text-[18px] font-semibold text-[var(--danger)]">
              闪卡队列加载失败
            </h1>
            <p className="text-[15px] text-[var(--muted)] mt-2">{queueError}</p>
            <button
              type="button"
              onClick={onRetryQueue}
              className="mt-5 h-10 px-5 rounded-[9px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[var(--fg)] text-[15px] font-medium cursor-pointer transition-[background-color] duration-150"
            >
              重试
            </button>
          </div>
        ) : (
          <div className="max-w-[420px]">
            <h1 className="text-[18px] font-semibold text-[var(--fg)]">
              当前队列已全部过完
            </h1>
            <p className="text-[15px] text-[var(--muted)] mt-2">
              可以切换到列表视图继续浏览，或在「我的词书」中打开下一本词书。
            </p>
            <button
              type="button"
              onClick={onSwitchToList}
              className="mt-5 h-10 px-5 rounded-[9px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[15px] font-medium cursor-pointer transition-[background-color] duration-150"
            >
              返回列表
            </button>
          </div>
        )}
      </main>
    );
  }

  const readyDetail = detail && detail.slug === currentItem.slug ? detail : null;
  const displayWord = readyDetail?.displayWord || currentItem.displayWord;
  const ipa = readyDetail?.ipa || currentItem.ipa;
  const gender = readyDetail?.gender || currentItem.gender;
  const posLabel = readyDetail?.posLabel || currentItem.posLabel;
  const cefr = readyDetail?.cefr || currentItem.cefr;
  const isBelgium = readyDetail?.isBelgium ?? currentItem.isBelgium;
  const audioUrl = readyDetail?.audioUrl || currentItem.audioUrl;
  const fallbackWord = readyDetail?.word || currentItem.word;
  const imageUrl =
    readyDetail?.imageUrl && readyDetail.imageUrl !== brokenImg
      ? readyDetail.imageUrl
      : "";

  const tone = resolveGenderTone(gender, posLabel);
  const headColor = genderColorVar(tone);
  const genderText = genderShortLabel(tone);
  const { article, rest } = splitFrenchArticle(displayWord);

  const metaParts = [
    posLabel,
    genderText && !posLabel.includes(genderText) ? genderText : "",
    cefr ? cefr.toUpperCase() : "",
    isBelgium ? "比利时常用" : "",
  ].filter(Boolean);

  const mem = readyDetail?.memory ?? currentItem.memory;
  const memBadge = formatMemoryBadge(mem, nowSec);
  const statusText = mem.isMastered ? "已掌握" : memBadge.text || "未学";
  const previewsReady = Boolean(readyDetail?.previews);
  const previews = readyDetail?.previews ?? {
    againLabel: "10分钟",
    hardLabel: "2天",
    goodLabel: mem.isMastered ? "保持" : "4天",
  };

  return (
    <main className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] overflow-hidden">
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[700px] flex-col px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:p-6">
        {/* Top bar */}
        <div className="flex shrink-0 items-center justify-between gap-2 text-[13px] text-[var(--muted)]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={index <= 0}
              onClick={onPrev}
              aria-label="上一个单词"
              className="w-9 h-9 min-[640px]:w-7 min-[640px]:h-7 rounded-[7px] inline-flex items-center justify-center hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-[background-color,color] duration-150"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.8} />
            </button>
            <span className="tabular-nums">
              {`第 ${index + 1} / ${total} 词`}
            </span>
            <button
              type="button"
              disabled={index >= total - 1}
              onClick={onNext}
              aria-label="下一个单词"
              className="w-9 h-9 min-[640px]:w-7 min-[640px]:h-7 rounded-[7px] inline-flex items-center justify-center hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-[background-color,color] duration-150"
            >
              <ChevronRight className="w-4 h-4" strokeWidth={1.8} />
            </button>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`tabular-nums ${
                memBadge.isDue ? "text-[var(--accent)] font-medium" : ""
              }`}
            >
              {statusText}
            </span>
            {onUndo && (
              <button
                type="button"
                disabled={!canUndo || isUndoing}
                onClick={onUndo}
                title="撤销上一步 (Z)"
                aria-label="撤销上一步操作（快捷键 Z 或 Ctrl+Z）"
                className="w-8 h-8 min-[640px]:w-7 min-[640px]:h-7 rounded-[7px] inline-flex items-center justify-center border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--surface-subtle)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-[background-color,color,opacity] duration-150"
              >
                {isUndoing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Undo2 className="w-3.5 h-3.5" strokeWidth={1.85} />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Scrollable main flashcard surface keeps bottom bar visible above fold */}
        <div className="mots-scroll overflow-y-auto my-3 min-h-0 flex-1 rounded-[16px] bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-md)] p-6 sm:p-7 anim-panel-in">
          <div className="flex min-h-full flex-col justify-center">
            <div className="text-center">
              <h1
                className="font-display font-bold leading-[1.12] tracking-[-0.025em] break-words"
                style={{
                  fontSize: "clamp(2.1rem, 4.8vw, 3.1rem)",
                  color: headColor,
                }}
              >
                {article ? (
                  <>
                    <span className="font-normal opacity-90">{article}</span>
                    {rest}
                  </>
                ) : (
                  rest
                )}
              </h1>

              {metaParts.length > 0 && (
                <p className="mt-2.5 text-[13px] text-[var(--muted)] flex flex-wrap items-center justify-center gap-x-2">
                  {metaParts.map((part, idx) => (
                    <span key={`${part}-${idx}`} className="inline-flex items-center gap-2">
                      {idx > 0 && (
                        <span className="opacity-45" aria-hidden="true">
                          ·
                        </span>
                      )}
                      <span
                        style={
                          part === "阴性"
                            ? { color: "var(--fem)" }
                            : part === "阳性"
                              ? { color: "var(--masc)" }
                              : undefined
                        }
                      >
                        {part}
                      </span>
                    </span>
                  ))}
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                {ipa && (
                  <span className="text-[15px] text-[var(--muted)]">{ipa}</span>
                )}
                {Boolean(audioUrl || displayWord) && (
                  <>
                    <CardRateButton
                      audioUrl={audioUrl}
                      fallbackText={fallbackWord}
                      rate={1}
                      label="朗读"
                      onAudioError={onAudioError}
                    />
                    <CardRateButton
                      audioUrl={audioUrl}
                      fallbackText={fallbackWord}
                      rate={0.75}
                      label="0.75×"
                      slow
                      onAudioError={onAudioError}
                    />
                  </>
                )}
              </div>
            </div>

            <div className="mt-7 pt-6 border-t border-[var(--border)]">
              {!revealed ? (
                <p className="m-0 text-center text-[13px] text-[var(--muted)]">
                  <span className="hidden min-[640px]:inline">
                    按 Space 揭晓释义，或直接 A/S/D/F 秒评
                  </span>
                  <span className="min-[640px]:hidden">
                    点击下方按钮揭晓释义
                  </span>
                </p>
              ) : detailLoading && !readyDetail ? (
                <div className="py-6 flex items-center justify-center gap-2 text-[var(--muted)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                  <span className="text-[15px]">正在读取完整释义</span>
                </div>
              ) : detailError && !readyDetail ? (
                <div className="py-6 text-center">
                  <p className="text-[15px] text-[var(--danger)]">{detailError}</p>
                  <button
                    type="button"
                    onClick={onRetryDetail}
                    className="mt-3 h-8 px-3 rounded-[7px] border border-[var(--border-strong)] text-[13px] font-medium cursor-pointer"
                  >
                    重试
                  </button>
                </div>
              ) : (
                <div className="space-y-4 anim-fade-in">
                  <div className="flex flex-col sm:flex-row items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-2">
                      {readyDetail && readyDetail.senses.length > 0 ? (
                        readyDetail.senses.map((sense, i) => (
                          <div key={i}>
                            {sense.pos && (
                              <div className="text-[13px] text-[var(--muted)]">
                                {sense.pos}
                              </div>
                            )}
                            <p className="text-[18px] text-[var(--fg)] font-medium leading-snug">
                              {sense.meanings.join("；")}
                            </p>
                          </div>
                        ))
                      ) : (
                        <p className="text-[18px] text-[var(--fg)] font-medium">
                          {currentItem.previewZh || "暂无释义"}
                        </p>
                      )}
                    </div>

                    {imageUrl && (
                      <button
                        type="button"
                        onClick={() => onOpenImage(imageUrl, displayWord)}
                        aria-label={`放大查看 ${displayWord} 配图`}
                        className="group relative shrink-0 w-28 h-28 rounded-[10px] overflow-hidden border border-[var(--border)] bg-[var(--surface-subtle)] cursor-zoom-in self-center sm:self-start"
                      >
                        <img
                          src={imageUrl}
                          alt={displayWord}
                          fetchPriority="high"
                          decoding="async"
                          onError={() => setBrokenImg(imageUrl)}
                          className="w-full h-full object-cover"
                        />
                        <span
                          className="w-6 h-6 rounded-[5px] bg-[rgba(14,17,23,0.58)] text-[#ECEEF3] absolute right-1.5 bottom-1.5 inline-flex items-center justify-center opacity-0 group-hover:opacity-100 transition-[opacity] duration-150"
                          aria-hidden="true"
                        >
                          <Maximize2 className="w-3.5 h-3.5" strokeWidth={2} />
                        </span>
                      </button>
                    )}
                  </div>

                  {readyDetail?.enNote && (
                    <div className="rounded-[9px] bg-[var(--accent-soft)] px-3.5 py-2.5 text-[15px] text-[var(--fg)]">
                      <span className="text-[13px] font-semibold text-[var(--accent)] mr-2">
                        英语对照
                      </span>
                      {readyDetail.enNote}
                    </div>
                  )}

                  {readyDetail?.tip && (
                    <div className="rounded-[9px] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[15px] text-[var(--fg)]">
                      <span className="text-[13px] font-semibold text-[var(--fg)] mr-2">
                        提示
                      </span>
                      {readyDetail.tip}
                    </div>
                  )}

                  {readyDetail && readyDetail.examples.length > 0 && (
                    <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)] pt-2">
                      {readyDetail.examples.slice(0, 3).map((ex, i) => (
                        <li key={i} className="py-2.5 flex items-start gap-2.5">
                          <CardExampleAudioButton
                            exampleKey={`fc:${currentItem.slug}:${i}`}
                            text={ex.fr}
                            audioUrl={ex.audioUrl}
                            onAudioError={onAudioError}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-[15px] text-[var(--fg)] leading-relaxed">
                              {renderSafeBoldHtml(
                                ex.frHtml || ex.fr,
                                tone === "fem" ? "ex-highlight-fem" : "ex-highlight",
                                onLookupWord
                              )}
                            </p>
                            {ex.zh && (
                              <p className="text-[13px] text-[var(--muted)] mt-0.5">
                                {ex.zh}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Fixed bottom action bar */}
        {!revealed ? (
          <div className="flex shrink-0 items-center justify-between gap-2">
            <button
              type="button"
              disabled={index <= 0}
              onClick={onPrev}
              className="hidden min-[640px]:inline-flex h-10 px-4 rounded-[9px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[13px] font-medium text-[var(--fg)] items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-[background-color] duration-150"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.8} />
              <span>上一个</span>
            </button>

            <button
              type="button"
              onClick={onReveal}
              className="h-11 w-full justify-center min-[640px]:h-10 min-[640px]:w-auto px-5 rounded-[9px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[15px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-[background-color] duration-150"
            >
              <Eye className="w-4 h-4" strokeWidth={1.8} />
              <span>揭晓释义</span>
            </button>

            <button
              type="button"
              disabled={index >= total - 1}
              onClick={onNext}
              className="hidden min-[640px]:inline-flex h-10 px-4 rounded-[9px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[13px] font-medium text-[var(--fg)] items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-[background-color] duration-150"
            >
              <span>下一个</span>
              <ChevronRight className="w-4 h-4" strokeWidth={1.8} />
            </button>
          </div>
        ) : (
          <div className="shrink-0">
            <div className="grid grid-cols-2 min-[640px]:grid-cols-4 gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => onRate("again")}
                className="mots-grade-again h-11 justify-center min-[640px]:h-10 min-[640px]:justify-between w-full min-w-0 px-3 rounded-[9px] border text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums cursor-pointer disabled:opacity-50"
              >
                <span className="truncate">
                  {previewsReady ? `忘了 · ${previews.againLabel}` : "忘了"}
                </span>
                <kbd className="hidden min-[640px]:inline shrink-0 text-[13px] font-normal opacity-75">A</kbd>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => onRate("hard")}
                className="mots-grade-hard h-11 justify-center min-[640px]:h-10 min-[640px]:justify-between w-full min-w-0 px-3 rounded-[9px] border text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums cursor-pointer disabled:opacity-50"
              >
                <span className="truncate">
                  {previewsReady ? `模糊 · ${previews.hardLabel}` : "模糊"}
                </span>
                <kbd className="hidden min-[640px]:inline shrink-0 text-[13px] font-normal opacity-75">S</kbd>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => onRate("good")}
                className="bg-[var(--accent)] hover:bg-[var(--accent-hover)] border-[var(--accent)] text-[var(--accent-fg)] h-11 justify-center min-[640px]:h-10 min-[640px]:justify-between w-full min-w-0 px-3 rounded-[9px] border text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums cursor-pointer disabled:opacity-50 transition-[background-color,border-color,color] duration-150"
              >
                <span className="truncate">
                  {previewsReady
                    ? `记得 · ${mem.isMastered ? "保持" : previews.goodLabel}`
                    : "记得"}
                </span>
                <kbd className="hidden min-[640px]:inline shrink-0 text-[13px] font-normal opacity-75">D</kbd>
              </button>

              <button
                type="button"
                disabled={submitting}
                aria-pressed={mem.isMastered}
                onClick={() => onRate(mem.isMastered ? "unmaster" : "master")}
                className="h-11 justify-center min-[640px]:h-10 min-[640px]:justify-between w-full min-w-0 px-3 rounded-[9px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[var(--fg)] text-[13px] font-medium whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-[background-color,border-color,color] duration-150"
              >
                <span className="inline-flex min-w-0 items-center gap-1">
                  <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                  <span className="truncate">
                    {mem.isMastered ? "已掌握" : "直接掌握"}
                  </span>
                </span>
                <kbd className="hidden min-[640px]:inline shrink-0 text-[13px] font-normal opacity-75">F</kbd>
              </button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
