export type FsrsRating = "again" | "hard" | "good";

export interface MemoryState {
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
}

export interface ReviewPreviews {
  againLabel: string;
  hardLabel: string;
  goodLabel: string;
}

// Official FSRS-6 default parameters (w0..w20)
const W: readonly number[] = [
  0.212, 1.2931, 2.3065, 8.2956,
  6.4133, 0.8334, 3.0194, 0.001,
  1.8722, 0.1666, 0.796, 1.4835,
  0.0614, 0.2629, 1.6483, 0.6014,
  1.8729, 0.5425, 0.0912, 0.0658,
  0.1542,
];

const DECAY = -W[20];
const FACTOR = Math.pow(0.9, 1.0 / DECAY) - 1.0;
const REQUEST_RETENTION = 0.9;
const MAX_INTERVAL_DAYS = 36500;
const MIN_STABILITY = 0.001;
const LEARNING_STEP_SECONDS = 600;
const HARD_STEP_SECONDS = 900;
const MASTERY_STABILITY_THRESHOLD = 21.0;

export const STATE_NEW = 0;
export const STATE_LEARNING = 1;
export const STATE_REVIEW = 2;
export const STATE_RELEARNING = 3;

const RATING_TO_GRADE: Record<FsrsRating, number> = {
  again: 1,
  hard: 2,
  good: 3,
};

export function emptyMemory(): MemoryState {
  return {
    isMastered: 0,
    fsrsState: STATE_NEW,
    step: 0,
    dueAt: 0,
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    lastReviewedAt: 0,
    version: 0,
  };
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function initStability(grade: number): number {
  return Math.max(MIN_STABILITY, round6(W[grade - 1]));
}

function initDifficulty(grade: number): number {
  return clamp(W[4] - Math.exp(W[5] * (grade - 1)) + 1.0, 1.0, 10.0);
}

function linearDamping(deltaD: number, oldD: number): number {
  return (deltaD * (10.0 - oldD)) / 9.0;
}

function nextDifficulty(difficulty: number, grade: number): number {
  const deltaD = -W[6] * (grade - 3);
  const nextD = difficulty + linearDamping(deltaD, difficulty);
  const reverted = W[7] * initDifficulty(4) + (1.0 - W[7]) * nextD;
  return round6(clamp(reverted, 1.0, 10.0));
}

function forgettingCurve(elapsedDays: number, stability: number): number {
  const s = Math.max(stability, MIN_STABILITY);
  return Math.pow(1.0 + (FACTOR * Math.max(0.0, elapsedDays)) / s, DECAY);
}

function nextIntervalDays(stability: number): number {
  const s = Math.max(stability, MIN_STABILITY);
  const raw = (s / FACTOR) * (Math.pow(REQUEST_RETENTION, 1.0 / DECAY) - 1.0);
  return Math.trunc(clamp(Math.round(raw), 1, MAX_INTERVAL_DAYS));
}

function nextShortTermStability(stability: number, grade: number): number {
  const s = Math.max(stability, MIN_STABILITY);
  let inc = Math.exp(W[17] * (grade - 3 + W[18])) * Math.pow(s, -W[19]);
  if (grade >= 3) {
    inc = Math.max(inc, 1.0);
  }
  return Math.max(MIN_STABILITY, round6(s * inc));
}

function nextRecallStability(
  difficulty: number,
  stability: number,
  retrievability: number,
  grade: number,
): number {
  const s = Math.max(stability, MIN_STABILITY);
  const hardPenalty = grade === 2 ? W[15] : 1.0;
  const mult =
    1.0 +
    Math.exp(W[8]) *
      (11.0 - difficulty) *
      Math.pow(s, -W[9]) *
      (Math.exp((1.0 - retrievability) * W[10]) - 1.0) *
      hardPenalty;
  return Math.max(MIN_STABILITY, round6(s * mult));
}

function nextForgetStability(
  difficulty: number,
  stability: number,
  retrievability: number,
): number {
  const s = Math.max(stability, MIN_STABILITY);
  const sf =
    W[11] *
    Math.pow(difficulty, -W[12]) *
    (Math.pow(s + 1.0, W[13]) - 1.0) *
    Math.exp((1.0 - retrievability) * W[14]);
  return Math.max(MIN_STABILITY, Math.min(s, round6(sf)));
}

export function formatIntervalZh(seconds: number): string {
  if (seconds < 60) {
    return "1 分钟";
  }
  if (seconds < 3600) {
    return `${Math.max(1, Math.round(seconds / 60))} 分钟`;
  }
  if (seconds < 86400) {
    return `${Math.max(1, Math.round(seconds / 3600))} 小时`;
  }
  const days = Math.max(1, Math.round(seconds / 86400));
  if (days < 30) {
    return `${days} 天`;
  }
  if (days < 365) {
    return `${Math.max(1, Math.round(days / 30))} 个月`;
  }
  const rounded = Math.round((days / 365.0) * 10) / 10;
  return `${Number.isInteger(rounded) ? Math.trunc(rounded) : rounded} 年`;
}

export function enqueueMemory(state: MemoryState, now: number): MemoryState {
  return {
    isMastered: 0,
    fsrsState: state.fsrsState === STATE_NEW ? STATE_LEARNING : state.fsrsState,
    step: 0,
    dueAt: now,
    stability: state.stability > 0 ? state.stability : initStability(2),
    difficulty: state.difficulty > 0 ? state.difficulty : round6(initDifficulty(2)),
    elapsedDays: state.elapsedDays,
    scheduledDays: 0,
    reps: state.reps,
    lapses: state.lapses,
    lastReviewedAt: state.lastReviewedAt,
    version: state.version + 1,
  };
}

export function schedule(state: MemoryState, rating: FsrsRating, now: number): MemoryState {
  const grade = RATING_TO_GRADE[rating];
  if (state.isMastered === 1 && rating === "good") {
    const nextS = round6(Math.max(state.stability, 30.0));
    const keptDays = Math.max(30, Math.round(nextS));
    return {
      isMastered: 1,
      fsrsState: STATE_REVIEW,
      step: 0,
      dueAt: now + keptDays * 86400,
      stability: nextS,
      difficulty: state.difficulty > 0 ? state.difficulty : round6(initDifficulty(3)),
      elapsedDays:
        state.lastReviewedAt > 0 ? Math.max(0, Math.floor((now - state.lastReviewedAt) / 86400)) : 0,
      scheduledDays: keptDays,
      reps: Math.max(1, state.reps) + 1,
      lapses: state.lapses,
      lastReviewedAt: now,
      version: state.version + 1,
    };
  }

  const curState = state.fsrsState;
  const elapsedDays =
    state.lastReviewedAt > 0 ? Math.max(0, Math.floor((now - state.lastReviewedAt) / 86400)) : 0;

  const nextMem: MemoryState = {
    isMastered: 0,
    fsrsState: curState,
    step: state.step,
    dueAt: state.dueAt,
    stability: state.stability,
    difficulty: state.difficulty,
    elapsedDays,
    scheduledDays: state.scheduledDays,
    reps: state.reps + 1,
    lapses: state.lapses,
    lastReviewedAt: now,
    version: state.version + 1,
  };

  if (curState === STATE_NEW) {
    nextMem.stability = initStability(grade);
    nextMem.difficulty = initDifficulty(grade);
    if (grade === 1) {
      nextMem.fsrsState = STATE_LEARNING;
      nextMem.step = 0;
      nextMem.scheduledDays = 0;
      nextMem.dueAt = now + LEARNING_STEP_SECONDS;
    } else if (grade === 2) {
      nextMem.fsrsState = STATE_LEARNING;
      nextMem.step = 0;
      nextMem.scheduledDays = 0;
      nextMem.dueAt = now + HARD_STEP_SECONDS;
    } else {
      const days = nextIntervalDays(nextMem.stability);
      nextMem.fsrsState = STATE_REVIEW;
      nextMem.step = 0;
      nextMem.scheduledDays = days;
      nextMem.dueAt = now + days * 86400;
    }
  } else if (curState === STATE_LEARNING || curState === STATE_RELEARNING) {
    const baseS = state.stability > 0 ? state.stability : initStability(grade);
    const baseD = state.difficulty > 0 ? state.difficulty : initDifficulty(grade);
    nextMem.stability = nextShortTermStability(baseS, grade);
    nextMem.difficulty = nextDifficulty(baseD, grade);
    if (grade === 1) {
      nextMem.fsrsState = curState;
      nextMem.step = 0;
      nextMem.scheduledDays = 0;
      nextMem.dueAt = now + LEARNING_STEP_SECONDS;
    } else if (grade === 2) {
      nextMem.fsrsState = curState;
      nextMem.step = state.step;
      nextMem.scheduledDays = 0;
      nextMem.dueAt = now + HARD_STEP_SECONDS;
    } else {
      const days = nextIntervalDays(nextMem.stability);
      nextMem.fsrsState = STATE_REVIEW;
      nextMem.step = 0;
      nextMem.scheduledDays = days;
      nextMem.dueAt = now + days * 86400;
    }
  } else {
    const baseS = state.stability > 0 ? state.stability : initStability(3);
    const baseD = state.difficulty > 0 ? state.difficulty : initDifficulty(3);
    const retrievability = forgettingCurve(elapsedDays, baseS);
    nextMem.difficulty = nextDifficulty(baseD, grade);
    if (grade === 1) {
      nextMem.stability = nextForgetStability(baseD, baseS, retrievability);
      nextMem.lapses += 1;
      nextMem.fsrsState = STATE_RELEARNING;
      nextMem.step = 0;
      nextMem.scheduledDays = 0;
      nextMem.dueAt = now + LEARNING_STEP_SECONDS;
    } else {
      nextMem.stability =
        elapsedDays === 0
          ? nextShortTermStability(baseS, grade)
          : nextRecallStability(baseD, baseS, retrievability, grade);
      let days = nextIntervalDays(nextMem.stability);
      if (grade === 3) {
        const hardS =
          elapsedDays === 0
            ? nextShortTermStability(baseS, 2)
            : nextRecallStability(baseD, baseS, retrievability, 2);
        const hardDays = nextIntervalDays(hardS);
        if (days <= hardDays) {
          days = hardDays + 1;
        }
      }
      nextMem.fsrsState = STATE_REVIEW;
      nextMem.step = 0;
      nextMem.scheduledDays = days;
      nextMem.dueAt = now + days * 86400;
    }
  }

  if (
    rating === "good" &&
    nextMem.fsrsState === STATE_REVIEW &&
    nextMem.stability >= MASTERY_STABILITY_THRESHOLD
  ) {
    nextMem.isMastered = 1;
  }

  return nextMem;
}

export function buildPreviews(state: MemoryState, now: number): ReviewPreviews {
  const again = schedule(state, "again", now);
  const hard = schedule(state, "hard", now);
  const goodLabel =
    state.isMastered === 1
      ? "保持"
      : formatIntervalZh(Math.max(60, schedule(state, "good", now).dueAt - now));
  return {
    againLabel: formatIntervalZh(Math.max(60, again.dueAt - now)),
    hardLabel: formatIntervalZh(Math.max(60, hard.dueAt - now)),
    goodLabel,
  };
}
