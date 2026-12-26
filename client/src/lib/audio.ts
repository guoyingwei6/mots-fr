import { useSyncExternalStore } from "react";

type AudioState = {
  playingUrl: string | null;
  playingKey: string | null;
  errorUrl: string | null;
  rate: 1 | 0.75;
  activeRate: 1 | 0.75;
};

let state: AudioState = {
  playingUrl: null,
  playingKey: null,
  errorUrl: null,
  rate: 1,
  activeRate: 1,
};

let audioEl: HTMLAudioElement | null = null;
let playToken = 0;
let eventToken = 0;
let currentTargetUrl = "";
let activeUtterance: SpeechSynthesisUtterance | null = null;
let currentSpeechFallback: ((token: number) => void) | null = null;
const listeners = new Set<() => void>();
const rateListeners = new Set<() => void>();
const playingListeners = new Set<() => void>();

const PRELOAD_MAX = 100;
const PRELOAD_CONCURRENCY = 3;
const preloadedUrls = new Set<string>();
const preloadingMap = new Map<string, AbortController>();

function notifyAll(set: Set<() => void>): void {
  set.forEach((fn) => fn());
}

function updateState(next: AudioState): void {
  const prev = state;
  if (
    prev.playingUrl === next.playingUrl &&
    prev.playingKey === next.playingKey &&
    prev.errorUrl === next.errorUrl &&
    prev.rate === next.rate &&
    prev.activeRate === next.activeRate
  ) {
    return;
  }
  state = next;
  notifyAll(listeners);
  if (prev.rate !== next.rate) {
    notifyAll(rateListeners);
  }
  if (
    prev.playingUrl !== next.playingUrl ||
    prev.playingKey !== next.playingKey ||
    prev.activeRate !== next.activeRate
  ) {
    notifyAll(playingListeners);
  }
}

function subscribeState(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function subscribeRate(cb: () => void): () => void {
  rateListeners.add(cb);
  return () => {
    rateListeners.delete(cb);
  };
}

function subscribePlaying(cb: () => void): () => void {
  playingListeners.add(cb);
  return () => {
    playingListeners.delete(cb);
  };
}

function getStateSnapshot(): AudioState {
  return state;
}

function getRateSnapshot(): 1 | 0.75 {
  return state.rate;
}

function getFalseSnapshot(): boolean {
  return false;
}

function getRateFromStorage(): 1 | 0.75 {
  try {
    return localStorage.getItem("mots-audio-rate") === "0.75" ? 0.75 : 1;
  } catch {
    return 1;
  }
}

const initialRate = typeof window !== "undefined" ? getRateFromStorage() : 1;
state = {
  ...state,
  rate: initialRate,
  activeRate: initialRate,
};

function applyPitchPreservedRate(el: HTMLAudioElement, rate: number): void {
  el.defaultPlaybackRate = rate;
  el.playbackRate = rate;
  const media = el as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ("preservesPitch" in media) {
    media.preservesPitch = true;
  }
  if ("mozPreservesPitch" in media) {
    media.mozPreservesPitch = true;
  }
  if ("webkitPreservesPitch" in media) {
    media.webkitPreservesPitch = true;
  }
}

function cancelSpeechSynthesis(): void {
  activeUtterance = null;
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore synthesis cancellation errors
    }
  }
}

const PREFERRED_FR_VOICE_RE =
  /premium|enhanced|natural|google|siri|thomas|amelie|audrey|aurelie/i;

function pickPreferredFrenchVoice(): SpeechSynthesisVoice | undefined {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return undefined;
  }
  let voices: SpeechSynthesisVoice[] = [];
  try {
    voices = window.speechSynthesis.getVoices();
  } catch {
    return undefined;
  }
  const frenchVoices = voices.filter((v) =>
    /^fr([-_]|$)/i.test(v.lang.replace("_", "-"))
  );
  if (frenchVoices.length === 0) return undefined;

  const rankVoice = (v: SpeechSynthesisVoice): number => {
    const langNorm = v.lang.replace("_", "-").toLowerCase();
    const qualityScore = PREFERRED_FR_VOICE_RE.test(v.name) ? 10 : 0;
    const regionScore = langNorm === "fr-be" ? 2 : langNorm === "fr-fr" ? 1 : 0;
    return qualityScore + regionScore;
  };

  return frenchVoices.reduce((best, curr) =>
    rankVoice(curr) > rankVoice(best) ? curr : best
  );
}

function speakFrenchTts(
  expectedToken: number,
  text: string,
  rate: 1 | 0.75,
  key: string | null,
  urlForState: string
): Promise<PlayResult> {
  currentSpeechFallback = null;
  currentTargetUrl = "";
  eventToken = 0;
  cancelSpeechSynthesis();
  if (audioEl) {
    audioEl.pause();
    audioEl.currentTime = 0;
  }

  const trimmed = text.trim();
  if (
    typeof window === "undefined" ||
    !("speechSynthesis" in window) ||
    typeof SpeechSynthesisUtterance === "undefined" ||
    !trimmed
  ) {
    if (expectedToken === playToken) {
      updateState({ ...state, playingUrl: null, playingKey: null, errorUrl: urlForState });
    }
    return Promise.resolve("error");
  }

  if (expectedToken !== playToken) {
    return Promise.resolve("cancelled");
  }

  const preferredVoice = pickPreferredFrenchVoice();
  const utterance = new SpeechSynthesisUtterance(trimmed);
  if (preferredVoice) {
    utterance.voice = preferredVoice;
  }
  utterance.lang = preferredVoice?.lang || "fr-FR";
  utterance.rate = rate === 0.75 ? 0.72 : 0.95;

  const finish = () => {
    if (expectedToken !== playToken) return;
    activeUtterance = null;
    updateState({ ...state, playingUrl: null, playingKey: null });
  };
  utterance.onend = finish;
  utterance.onerror = finish;

  try {
    activeUtterance = utterance;
    updateState({
      ...state,
      playingUrl: urlForState,
      playingKey: key,
      errorUrl: null,
      activeRate: rate,
    });
    window.speechSynthesis.speak(utterance);
    return Promise.resolve("played");
  } catch {
    if (expectedToken !== playToken) return Promise.resolve("cancelled");
    activeUtterance = null;
    updateState({ ...state, playingUrl: null, playingKey: null, errorUrl: urlForState });
    return Promise.resolve("error");
  }
}

function ensureAudio(): HTMLAudioElement {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.preload = "none";
    audioEl.addEventListener("ended", () => {
      if (activeUtterance !== null) return;
      if (eventToken !== playToken) return;
      if (currentTargetUrl && audioEl?.src !== currentTargetUrl) return;
      currentSpeechFallback = null;
      currentTargetUrl = "";
      updateState({ ...state, playingUrl: null, playingKey: null });
    });
    audioEl.addEventListener("pause", () => {
      if (activeUtterance !== null) return;
      if (eventToken !== playToken) return;
      if (!audioEl?.paused) return;
      if (currentTargetUrl && audioEl.src !== currentTargetUrl) return;
      if (state.playingUrl || state.playingKey) {
        updateState({ ...state, playingUrl: null, playingKey: null });
      }
    });
    audioEl.addEventListener("error", () => {
      if (activeUtterance !== null) return;
      if (eventToken !== playToken) return;
      if (currentTargetUrl && audioEl?.src !== currentTargetUrl) return;
      if (currentSpeechFallback) {
        const cb = currentSpeechFallback;
        currentSpeechFallback = null;
        const ttsToken = ++playToken;
        eventToken = ttsToken;
        cb(ttsToken);
        return;
      }
      const failed = state.playingUrl;
      updateState({ ...state, playingUrl: null, playingKey: null, errorUrl: failed });
    });
  }
  return audioEl;
}

export function setAudioRate(nextRate: 1 | 0.75): void {
  try {
    localStorage.setItem("mots-audio-rate", String(nextRate));
  } catch {
    // Ignore storage failures
  }
  if (audioEl) {
    applyPitchPreservedRate(audioEl, nextRate);
  }
  updateState({ ...state, rate: nextRate, activeRate: nextRate });
}

export function toggleAudioRate(): 1 | 0.75 {
  const next: 1 | 0.75 = state.rate === 1 ? 0.75 : 1;
  setAudioRate(next);
  return next;
}

export function cancelAudioPreloads(): void {
  const controllers = Array.from(preloadingMap.values());
  preloadingMap.clear();
  for (const ac of controllers) {
    ac.abort();
  }
}

export function preloadAudio(url: string): void {
  if (!url || typeof window === "undefined") return;
  if (preloadedUrls.has(url) || preloadingMap.has(url)) return;
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  if (nav.connection?.saveData) return;
  const effectiveType = nav.connection?.effectiveType || "";
  if (effectiveType.includes("2g")) return;

  while (preloadingMap.size >= PRELOAD_CONCURRENCY) {
    const oldest = preloadingMap.entries().next().value;
    if (!oldest) break;
    const [oldestUrl, oldestAc] = oldest;
    preloadingMap.delete(oldestUrl);
    oldestAc.abort();
  }

  const ac = new AbortController();
  preloadingMap.set(url, ac);

  void (async () => {
    try {
      const res = await fetch(url, { credentials: "include", signal: ac.signal });
      if (!res.ok) return;
      await res.arrayBuffer();
      if (ac.signal.aborted) return;
      if (preloadedUrls.size >= PRELOAD_MAX) {
        const oldest = preloadedUrls.values().next().value;
        if (oldest !== undefined) preloadedUrls.delete(oldest);
      }
      preloadedUrls.add(url);
    } catch {
      // Aborted or failed: leave out of preloadedUrls so it can be retried later
    } finally {
      if (preloadingMap.get(url) === ac) {
        preloadingMap.delete(url);
      }
    }
  })();
}

export function stopAudio(): void {
  playToken += 1;
  currentTargetUrl = "";
  currentSpeechFallback = null;
  cancelSpeechSynthesis();
  if (audioEl) {
    audioEl.pause();
    audioEl.currentTime = 0;
  }
  if (state.playingUrl !== null || state.playingKey !== null) {
    updateState({ ...state, playingUrl: null, playingKey: null });
  }
}

export type PlayResult = "played" | "cancelled" | "error";

function isAbortError(err: unknown): boolean {
  if (typeof DOMException !== "undefined" && err instanceof DOMException) {
    return err.name === "AbortError";
  }
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name?: unknown }).name === "AbortError"
  );
}

async function playMediaWithFallback(params: {
  url: string;
  key: string | null;
  targetRate: 1 | 0.75;
  overrideRate?: 1 | 0.75;
  fallbackText?: string;
}): Promise<PlayResult> {
  const { url, key, targetRate, overrideRate, fallbackText } = params;
  const trimmedFallback = fallbackText?.trim() || "";
  const el = ensureAudio();

  const token = ++playToken;
  currentSpeechFallback = null;
  currentTargetUrl = "";
  eventToken = 0;
  cancelSpeechSynthesis();

  try {
    el.pause();
    if (el.getAttribute("src") !== url) {
      el.setAttribute("src", url);
      el.load();
    } else {
      el.currentTime = 0;
    }
    applyPitchPreservedRate(el, targetRate);

    eventToken = token;
    currentTargetUrl =
      typeof window !== "undefined" ? new URL(url, window.location.href).href : url;
    currentSpeechFallback = trimmedFallback
      ? (ttsToken: number) => {
          void speakFrenchTts(ttsToken, trimmedFallback, targetRate, key, url);
        }
      : null;

    updateState({
      ...state,
      playingUrl: url,
      playingKey: key,
      errorUrl: null,
      activeRate: targetRate,
    });
    await el.play();
    if (token !== playToken) return "cancelled";
    applyPitchPreservedRate(el, overrideRate ?? state.rate);
    return "played";
  } catch (err) {
    if (token !== playToken) return "cancelled";
    currentSpeechFallback = null;
    if (isAbortError(err)) {
      return "cancelled";
    }
    if (trimmedFallback) {
      const ttsToken = ++playToken;
      return speakFrenchTts(ttsToken, trimmedFallback, targetRate, key, url);
    }
    updateState({ ...state, playingUrl: null, playingKey: null, errorUrl: url });
    return "error";
  }
}

export async function playAudio(
  url: string,
  overrideRate?: 1 | 0.75,
  fallbackText?: string
): Promise<PlayResult> {
  const targetRate = overrideRate ?? state.rate;
  const trimmedFallback = fallbackText?.trim() || "";

  if (!url) {
    if (!trimmedFallback) return "error";
    const ttsStateUrl = `tts:${trimmedFallback}`;
    if (
      state.playingUrl === ttsStateUrl &&
      state.playingKey === null &&
      state.activeRate === targetRate &&
      activeUtterance !== null
    ) {
      stopAudio();
      return "played";
    }
    const token = ++playToken;
    return speakFrenchTts(token, trimmedFallback, targetRate, null, ttsStateUrl);
  }

  const isCurrentlyActive =
    activeUtterance !== null || Boolean(audioEl && !audioEl.paused);
  if (
    state.playingUrl === url &&
    state.playingKey === null &&
    state.activeRate === targetRate &&
    isCurrentlyActive
  ) {
    stopAudio();
    return "played";
  }

  return playMediaWithFallback({
    url,
    key: null,
    targetRate,
    overrideRate,
    fallbackText: trimmedFallback,
  });
}

export async function playExampleAudio(params: {
  key: string;
  text: string;
  audioUrl?: string;
  overrideRate?: 1 | 0.75;
}): Promise<PlayResult> {
  const { key, text, audioUrl, overrideRate } = params;
  const targetRate = overrideRate ?? state.rate;
  const isCurrentlyActive =
    activeUtterance !== null || Boolean(audioEl && !audioEl.paused);

  if (state.playingKey === key && isCurrentlyActive) {
    stopAudio();
    return "played";
  }

  const trimmed = text.trim();
  if (audioUrl) {
    return playMediaWithFallback({
      url: audioUrl,
      key,
      targetRate,
      overrideRate,
      fallbackText: trimmed,
    });
  }

  if (!trimmed) return "error";
  const token = ++playToken;
  return speakFrenchTts(token, trimmed, targetRate, key, `tts:${key}`);
}

export function useAudioState(): AudioState {
  return useSyncExternalStore(
    subscribeState,
    getStateSnapshot,
    getStateSnapshot
  );
}

export function useAudioRate(): 1 | 0.75 {
  return useSyncExternalStore(subscribeRate, getRateSnapshot, getRateSnapshot);
}

export function useIsAudioPlaying(url: string, rate?: 1 | 0.75): boolean {
  return useSyncExternalStore(
    subscribePlaying,
    () =>
      Boolean(
        url &&
          state.playingKey === null &&
          state.playingUrl === url &&
          (rate === undefined || state.activeRate === rate)
      ),
    getFalseSnapshot
  );
}

export function useIsExamplePlaying(key: string): boolean {
  return useSyncExternalStore(
    subscribePlaying,
    () => Boolean(key && state.playingKey === key),
    getFalseSnapshot
  );
}
