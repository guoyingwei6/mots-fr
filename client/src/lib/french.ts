export type GenderTone = "masc" | "fem" | "neutral";

export function resolveGenderTone(gender: string, posLabel?: string): GenderTone {
  const g = (gender || "").trim().toLowerCase();
  if (g === "m" || g === "masc" || g === "masculine" || g === "阳性") {
    return "masc";
  }
  if (g === "f" || g === "fem" || g === "feminine" || g === "阴性") {
    return "fem";
  }
  const p = (posLabel || "").toLowerCase();
  if (p.includes("阳性") && !p.includes("阴性")) return "masc";
  if (p.includes("阴性") && !p.includes("阳性")) return "fem";
  return "neutral";
}

export function genderColorVar(tone: GenderTone): string {
  if (tone === "masc") return "var(--masc)";
  if (tone === "fem") return "var(--fem)";
  return "var(--fg)";
}

export function genderShortLabel(tone: GenderTone): string {
  if (tone === "masc") return "阳性";
  if (tone === "fem") return "阴性";
  return "";
}

/**
 * Splits a French display headword into an optional leading article and the
 * remaining word stem so articles can be subtly distinguished by gender color.
 */
export function splitFrenchArticle(displayWord: string): {
  article: string;
  rest: string;
} {
  const trimmed = (displayWord || "").trim();
  const match = trimmed.match(/^(l['’]|le\s+|la\s+|les\s+|un\s+|une\s+|des\s+)(.+)$/i);
  if (!match) {
    return { article: "", rest: trimmed };
  }
  return { article: match[1], rest: match[2] };
}

export function createRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function normalizeWordKey(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc\u2032]/g, "'")
    .replace(/^(?:l'|le\s+|la\s+|les\s+|un\s+|une\s+)/, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

export const STUDY_DAY_OFFSET_SEC = 4 * 3600;

export function shanghaiStudyDayIndex(sec: number): number {
  return Math.floor((sec + STUDY_DAY_OFFSET_SEC) / 86400);
}

export function shanghaiStudyDateKey(sec: number): string {
  return new Date((sec + STUDY_DAY_OFFSET_SEC) * 1000).toISOString().slice(0, 10);
}

export function studyDayIndexToDateKey(dayIdx: number): string {
  return new Date(dayIdx * 86400 * 1000).toISOString().slice(0, 10);
}

export function nextStudyDayStartSec(nowSec: number, addDays = 1): number {
  return (shanghaiStudyDayIndex(nowSec) + addDays) * 86400 - STUDY_DAY_OFFSET_SEC;
}

export function formatMemoryBadge(
  memory: { isMastered: boolean; fsrsState: number; dueAt: number },
  nowSec: number
): { text: string; isDue: boolean } {
  if (memory.isMastered || memory.fsrsState <= 0) {
    return { text: "", isDue: false };
  }
  if (memory.dueAt <= 0 || memory.dueAt <= nowSec) {
    return { text: "待复习", isDue: true };
  }
  const diffSec = memory.dueAt - nowSec;
  if (diffSec < 3600) {
    return { text: `${Math.max(1, Math.ceil(diffSec / 60))}分钟后`, isDue: false };
  }
  const dayDiff = shanghaiStudyDayIndex(memory.dueAt) - shanghaiStudyDayIndex(nowSec);
  if (dayDiff <= 0) {
    return { text: "今日稍后", isDue: false };
  }
  return { text: `${dayDiff}天后`, isDue: false };
}

export function extractFrenchLookupTerm(token: string): string {
  return token
    .trim()
    .replace(/^[^A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]+|[^A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]+$/g, "")
    .replace(/^(?:qu|l|d|j|n|s|c|m|t)['’]/i, "");
}
