"""Simplified FSRS three-button scheduler (again / hard / good) with UTC+8 04:00 study day rollover."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone

STUDY_DAY_OFFSET_SEC = 4 * 3600  # UTC+8 04:00 == UTC 20:00 of previous calendar day
LEARNING_STEP_SECONDS = 600  # 10 minutes
MASTERY_STABILITY_THRESHOLD = 21.0

STATE_NEW = 0
STATE_LEARNING = 1
STATE_REVIEW = 2
STATE_RELEARNING = 3

RATING_TO_GRADE = {
    "again": 1,
    "hard": 2,
    "good": 3,
}


@dataclass(slots=True)
class MemoryState:
    is_mastered: int = 0
    fsrs_state: int = STATE_NEW
    step: int = 0
    due_at: int = 0
    stability: float = 0.0
    difficulty: float = 0.0
    elapsed_days: int = 0
    scheduled_days: int = 0
    reps: int = 0
    lapses: int = 0
    last_reviewed_at: int = 0
    version: int = 0


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _round_half_up(value: float) -> int:
    return math.floor(value + 0.5)


def study_day_index(ts_sec: int) -> int:
    return (ts_sec + STUDY_DAY_OFFSET_SEC) // 86400


def study_date_key(ts_sec: int) -> str:
    return datetime.fromtimestamp(ts_sec + STUDY_DAY_OFFSET_SEC, tz=timezone.utc).strftime(
        "%Y-%m-%d"
    )


def study_day_index_to_date_key(day_idx: int) -> str:
    return datetime.fromtimestamp(day_idx * 86400, tz=timezone.utc).strftime("%Y-%m-%d")


def next_study_day_start_sec(now_sec: int, add_days: int = 1) -> int:
    return (study_day_index(now_sec) + add_days) * 86400 - STUDY_DAY_OFFSET_SEC


def enqueue_memory(state: MemoryState, now: int) -> MemoryState:
    return MemoryState(
        is_mastered=0,
        fsrs_state=STATE_LEARNING if state.fsrs_state == STATE_NEW else state.fsrs_state,
        step=0,
        due_at=now,
        stability=state.stability if state.stability > 0 else 0.5,
        difficulty=state.difficulty if state.difficulty > 0 else 5.6,
        elapsed_days=state.elapsed_days,
        scheduled_days=0,
        reps=state.reps,
        lapses=state.lapses,
        last_reviewed_at=state.last_reviewed_at,
        version=state.version + 1,
    )


def schedule_with_meta(state: MemoryState, rating: str, now: int) -> tuple[MemoryState, str]:
    _ = RATING_TO_GRADE[rating]

    if state.is_mastered == 1 and rating == "good":
        next_s = round(max(state.stability, 30.0), 4)
        kept_days = max(30, _round_half_up(next_s))
        due_at = next_study_day_start_sec(now, kept_days)
        elapsed_int = (
            max(
                0,
                (now - state.last_reviewed_at) // 86400,
                study_day_index(now) - study_day_index(state.last_reviewed_at),
            )
            if state.last_reviewed_at > 0
            else 0
        )
        return (
            MemoryState(
                is_mastered=1,
                fsrs_state=STATE_REVIEW,
                step=0,
                due_at=due_at,
                stability=next_s,
                difficulty=state.difficulty if state.difficulty > 0 else 5.0,
                elapsed_days=elapsed_int,
                scheduled_days=kept_days,
                reps=max(1, state.reps) + 1,
                lapses=state.lapses,
                last_reviewed_at=now,
                version=state.version + 1,
            ),
            "保持",
        )

    has_review_history = (
        state.is_mastered == 0
        and state.fsrs_state in (STATE_LEARNING, STATE_REVIEW, STATE_RELEARNING)
        and state.reps > 0
        and state.stability > 0
    )

    if not has_review_history:
        next_reps = state.reps + 1
        next_lapses = state.lapses + (1 if (rating == "again" and state.reps > 0) else 0)
        elapsed_int = 0
        if rating == "again":
            next_s = 0.5
            next_d = 6.8
            next_state = STATE_LEARNING
            scheduled_days = 0
            due_at = now + LEARNING_STEP_SECONDS
        elif rating == "hard":
            next_s = 2.0
            next_d = 5.6
            next_state = STATE_REVIEW
            scheduled_days = 2
            due_at = next_study_day_start_sec(now, 2)
        else:
            next_s = 4.0
            next_d = 4.8
            next_state = STATE_REVIEW
            scheduled_days = 4
            due_at = next_study_day_start_sec(now, 4)
    else:
        s = state.stability
        d = state.difficulty if state.difficulty > 0 else 5.0
        if state.last_reviewed_at > 0:
            if state.fsrs_state == STATE_REVIEW:
                elapsed_float = max(
                    0.0,
                    (now - state.last_reviewed_at) / 86400.0,
                    float(study_day_index(now) - study_day_index(state.last_reviewed_at)),
                )
            else:
                elapsed_float = max(0.0, (now - state.last_reviewed_at) / 86400.0)
        else:
            elapsed_float = 0.0
        elapsed_int = int(math.floor(elapsed_float))
        r = math.pow(1.0 + elapsed_float / (9.0 * s), -1.0)
        next_reps = state.reps + 1
        next_lapses = state.lapses + (1 if rating == "again" else 0)
        if rating == "again":
            next_s = max(0.25, min(s * 0.35, 2.0))
            next_d = _clamp(d + 0.8, 1.0, 10.0)
            next_state = STATE_RELEARNING
            scheduled_days = 0
            due_at = now + LEARNING_STEP_SECONDS
        elif rating == "hard":
            next_s = max(1.0, s * (1.0 + 0.25 * (1.0 - r) + 0.15))
            next_d = _clamp(d + 0.25, 1.0, 10.0)
            next_state = STATE_REVIEW
            scheduled_days = max(1, _round_half_up(next_s))
            due_at = next_study_day_start_sec(now, scheduled_days)
        else:
            growth = s * (1.0 + (11.0 - d) * 0.14 * (0.4 + 0.8 * (1.0 - r)))
            next_s = max(2.0, growth, max(s, 1.0) * 1.45)
            next_d = _clamp(d - 0.15, 1.0, 10.0)
            next_state = STATE_REVIEW
            scheduled_days = max(2, _round_half_up(next_s))
            due_at = next_study_day_start_sec(now, scheduled_days)

    next_s = round(next_s, 4)
    next_d = round(next_d, 4)
    graduated = rating == "good" and next_reps >= 2 and next_s >= MASTERY_STABILITY_THRESHOLD
    is_mastered = 1 if graduated else 0

    if rating == "again":
        label = "10分钟"
    elif graduated:
        label = f"{scheduled_days}天·毕业"
    else:
        label = f"{scheduled_days}天"

    return (
        MemoryState(
            is_mastered=is_mastered,
            fsrs_state=next_state,
            step=0,
            due_at=due_at,
            stability=next_s,
            difficulty=next_d,
            elapsed_days=elapsed_int,
            scheduled_days=scheduled_days,
            reps=next_reps,
            lapses=next_lapses,
            last_reviewed_at=now,
            version=state.version + 1,
        ),
        label,
    )


def schedule(state: MemoryState, rating: str, now: int) -> MemoryState:
    return schedule_with_meta(state, rating, now)[0]


def build_previews(state: MemoryState, now: int) -> dict[str, str]:
    return {
        "againLabel": schedule_with_meta(state, "again", now)[1],
        "hardLabel": schedule_with_meta(state, "hard", now)[1],
        "goodLabel": schedule_with_meta(state, "good", now)[1],
    }
