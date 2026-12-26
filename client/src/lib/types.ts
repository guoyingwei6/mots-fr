export interface BookSummary {
  slug: string;
  name: string;
  groupName: string;
  summary: string;
  sortOrder: number;
  wordsCount: number;
  masteredCount: number;
  dueCount: number;
  learningCount: number;
}

export interface BooksResponse {
  books: BookSummary[];
  starBooks: string[];
  globalDueCount: number;
  globalLearningCount: number;
  totalMastered: number;
  todayDone: number;
  nextDueAt: number | null;
}

export type BootstrapResponse =
  | { authenticated: false }
  | {
      authenticated: true;
      serverNow: number;
      activeBookSlug: string;
      books: BookSummary[];
      starBooks: string[];
      globalDueCount: number;
      globalLearningCount: number;
      totalMastered: number;
      todayDone: number;
      nextDueAt: number | null;
      words: WordListItem[];
      nextCursor: number | null;
      firstDetail: WordDetail | null;
    };

export interface WordMemorySummary {
  isMastered: boolean;
  fsrsState: number;
  dueAt: number;
  stability: number;
}

export interface WordMemoryDetail extends WordMemorySummary {
  step: number;
  difficulty: number;
  reps: number;
  lapses: number;
}

export interface WordListItem {
  id: number;
  slug: string;
  word: string;
  displayWord: string;
  ipa: string;
  cefr: string;
  gender: string;
  posLabel: string;
  previewZh: string;
  audioUrl: string;
  hasImage: boolean;
  isBelgium: boolean;
  bookName?: string;
  memory: WordMemorySummary;
}

export interface WordsResponse {
  items: WordListItem[];
  nextCursor: number | null;
}

export interface WordSense {
  pos: string;
  meanings: string[];
}

export interface WordForm {
  text: string;
  label: string;
  audioUrl: string;
}

export interface WordExample {
  fr: string;
  frHtml: string;
  zh: string;
  audioUrl: string;
}

export interface ConjugationTable {
  tense: string;
  core: boolean;
  rows: [string, string][];
}

export interface ReviewPreviews {
  againLabel: string;
  hardLabel: string;
  goodLabel: string;
}

export interface WordDetail {
  id: number;
  slug: string;
  word: string;
  displayWord: string;
  ipa: string;
  cefr: string;
  gender: string;
  posLabel: string;
  previewZh: string;
  senses: WordSense[];
  forms: WordForm[];
  examples: WordExample[];
  conjugations: ConjugationTable[];
  tip: string;
  enNote: string;
  audioUrl: string;
  imageUrl: string;
  isBelgium: boolean;
  memory: WordMemoryDetail;
  previews: ReviewPreviews;
}

export type ReviewRating = "again" | "hard" | "good" | "enqueue" | "master" | "unmaster";

export interface WordUndoPrevMemory {
  isMastered: number;
  fsrsState: number;
  step: number;
  dueAt: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  lastReviewedAt: number;
  version: number;
  updatedAt: number;
}

export interface WordUndoPayload {
  wordSlug: string;
  requestId: string;
  expectedVersion: number;
  studyDate: string;
  appliedDurationSec: number;
  hadOtherTodayStudy: boolean;
  prevMemory: WordUndoPrevMemory | null;
}

export interface UndoResponse {
  wordSlug: string;
  memory: WordMemoryDetail;
  previews: ReviewPreviews;
}

export interface ReviewResponse {
  wordSlug: string;
  memory: WordMemoryDetail;
  previews: ReviewPreviews;
  undo: WordUndoPayload | null;
}

export interface StatsDay {
  date: string;
  count: number;
  newCount: number;
  reviewCount: number;
  durationSec: number;
  cumulativeCount: number;
}

export interface StatsResponse {
  totalMastered: number;
  totalStudied: number;
  totalReviewActions: number;
  totalLearning: number;
  globalDueCount: number;
  todayReviewed: number;
  todayDone: number;
  todayNew: number;
  todayReview: number;
  todayDurationSec: number;
  totalDurationSec: number;
  totalStudyDays: number;
  streakDays: number;
  firstStudyDate: string | null;
  days: StatsDay[];
}

export type WordTab = "all" | "new" | "due" | "mastered";
export type WordScope = "book" | "all";
export type DueMode = "due" | "queue";
export type ViewMode = "list" | "flashcard";
export type ThemeMode = "system" | "light" | "dark";
export type ToastKind = "info" | "success" | "error";

export interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}
