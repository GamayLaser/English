import { startOfLearningDay } from "./learning";

/** Three-level learner feedback mapped onto SM-2 quality scores. */
export type ReviewGrade = "know" | "fuzzy" | "forgot";
export const REVIEW_GRADES: readonly ReviewGrade[] = ["forgot", "fuzzy", "know"];
export const REVIEW_GRADE_LABELS: Record<ReviewGrade, string> = { know: "认识", fuzzy: "模糊", forgot: "忘记" };

export type ReviewState = {
  ease: number;
  intervalDays: number;
  repetitions: number;
  lapses: number;
  dueAt: number;
  lastReviewedAt: number | null;
  lastGrade?: ReviewGrade;
  reviewCount: number;
};

export const DAY_MS = 86_400_000;
export const DEFAULT_EASE = 2.5;
export const MIN_EASE = 1.3;
export const MAX_EASE = 3.0;
export const MAX_INTERVAL_DAYS = 180;
/** A forgotten card comes back in the same session after a short pause. */
export const RELEARN_DELAY_MS = 10 * 60_000;

const round2 = (value: number) => Math.round(value * 100) / 100;
const clampEase = (value: number) => round2(Math.min(MAX_EASE, Math.max(MIN_EASE, value)));

export function initialReviewState(now: number, dueAt = now): ReviewState {
  return { ease: DEFAULT_EASE, intervalDays: 0, repetitions: 0, lapses: 0, dueAt, lastReviewedAt: null, reviewCount: 0 };
}

export function isReviewState(value: unknown): value is ReviewState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return [v.ease, v.intervalDays, v.repetitions, v.lapses, v.dueAt].every((item) => typeof item === "number" && Number.isFinite(item));
}

/**
 * Simplified SM-2: know = quality 5, fuzzy = quality 3, forgot = lapse.
 * Intervals follow the Ebbinghaus-like ladder 1 → 3 → interval × ease, capped at 180 days.
 */
export function scheduleReview(previous: ReviewState | null | undefined, grade: ReviewGrade, now: number): ReviewState {
  const state = previous && isReviewState(previous) ? previous : initialReviewState(now);
  const reviewCount = (state.reviewCount ?? 0) + 1;
  if (grade === "forgot") {
    return { ...state, ease: clampEase(state.ease - 0.2), intervalDays: 0, repetitions: 0, lapses: state.lapses + 1, dueAt: now + RELEARN_DELAY_MS, lastReviewedAt: now, lastGrade: grade, reviewCount };
  }
  const quality = grade === "know" ? 5 : 3;
  const ease = clampEase(state.ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
  let intervalDays: number;
  if (grade === "fuzzy") {
    intervalDays = state.repetitions === 0 ? 1 : Math.max(1, Math.round(state.intervalDays * 1.2));
  } else if (state.repetitions === 0) {
    intervalDays = 1;
  } else if (state.repetitions === 1) {
    intervalDays = 3;
  } else {
    intervalDays = Math.max(state.intervalDays + 1, Math.round(state.intervalDays * ease));
  }
  intervalDays = Math.min(MAX_INTERVAL_DAYS, intervalDays);
  return { ease, intervalDays, repetitions: state.repetitions + 1, lapses: state.lapses, dueAt: now + intervalDays * DAY_MS, lastReviewedAt: now, lastGrade: grade, reviewCount };
}

/** Interval preview for buttons, e.g. "10 分钟" / "3 天". */
export function describeNextInterval(previous: ReviewState | null | undefined, grade: ReviewGrade, now: number): string {
  const next = scheduleReview(previous, grade, now);
  const ms = next.dueAt - now;
  if (ms < 3_600_000) return Math.max(1, Math.round(ms / 60_000)) + " 分钟";
  if (ms < DAY_MS) return Math.round(ms / 3_600_000) + " 小时";
  return Math.round(ms / DAY_MS) + " 天";
}

/** Due today means due before the end of the current Beijing learning day. */
export function isDueToday(dueAt: number, now: number): boolean {
  return dueAt < startOfLearningDay(now) + DAY_MS;
}

export type QueueCandidate = { id: string; dueAt: number; priority?: number };

/** Due items first by priority (wrong answers first), then most overdue. */
export function buildReviewQueue<T extends QueueCandidate>(items: readonly T[], now: number, limit = 200): T[] {
  const seen = new Set<string>();
  return items
    .filter((item) => {
      if (seen.has(item.id) || !isDueToday(item.dueAt, now)) return false;
      seen.add(item.id);
      return true;
    })
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.dueAt - b.dueAt || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, limit));
}

export function masteryLevel(state: ReviewState | null | undefined): "new" | "learning" | "young" | "mature" {
  if (!state || state.reviewCount === 0) return "new";
  if (state.repetitions < 2) return "learning";
  return state.intervalDays >= 21 ? "mature" : "young";
}
