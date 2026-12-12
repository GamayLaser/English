import { dayKey, deduplicateEvents, mergeIntervals, startOfLearningDay, type LearningEvent } from "./learning";

export type DailyGoals = {
  minutes: number;
  reviews: number;
  exercises: number;
  reminderEnabled: boolean;
  reminderTime: string;
  notify: boolean;
};
export const DEFAULT_DAILY_GOALS: DailyGoals = { minutes: 15, reviews: 20, exercises: 5, reminderEnabled: false, reminderTime: "20:30", notify: false };

const intIn = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

export function normalizeDailyGoals(value: unknown): DailyGoals {
  const v = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    minutes: intIn(v.minutes, 0, 600, DEFAULT_DAILY_GOALS.minutes),
    reviews: intIn(v.reviews, 0, 500, DEFAULT_DAILY_GOALS.reviews),
    exercises: intIn(v.exercises, 0, 200, DEFAULT_DAILY_GOALS.exercises),
    reminderEnabled: v.reminderEnabled === true,
    reminderTime: typeof v.reminderTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.reminderTime) ? v.reminderTime : DEFAULT_DAILY_GOALS.reminderTime,
    notify: v.notify === true,
  };
}

export type ReviewLog = Record<string, { reviewed: number; know: number; fuzzy: number; forgot: number }>;
export type GoalMetric = { done: number; target: number; ratio: number; met: boolean };
export type DailyGoalProgress = { minutes: GoalMetric; reviews: GoalMetric; exercises: GoalMetric; overall: number; met: boolean };

const metric = (done: number, target: number): GoalMetric => ({ done, target, ratio: target <= 0 ? 1 : Math.min(1, done / target), met: target <= 0 || done >= target });

/** Per-day study seconds and assessment counts from real learning events (Beijing days). */
export function dailyActivity(input: readonly LearningEvent[]) {
  const byDay = new Map<string, Array<[number, number]>>();
  const assessments = new Map<string, number>();
  for (const event of deduplicateEvents([...input])) {
    if (event.kind === "assessment") {
      const key = dayKey(event.occurredAt);
      assessments.set(key, (assessments.get(key) ?? 0) + 1);
      continue;
    }
    const end = event.endedAt ?? event.occurredAt;
    for (let cursor = event.occurredAt; cursor < end;) {
      const sliceEnd = Math.min(end, startOfLearningDay(cursor) + 86_400_000);
      const key = dayKey(cursor);
      const list = byDay.get(key) ?? [];
      list.push([cursor, sliceEnd]); byDay.set(key, list);
      cursor = sliceEnd;
    }
  }
  const result = new Map<string, { seconds: number; assessments: number }>();
  for (const [key, list] of byDay) result.set(key, { seconds: Math.floor(mergeIntervals(list).reduce((t, [a, b]) => t + b - a, 0) / 1000), assessments: 0 });
  for (const [key, count] of assessments) result.set(key, { seconds: result.get(key)?.seconds ?? 0, assessments: count });
  return result;
}

export function computeDailyGoalProgress(input: { events: readonly LearningEvent[]; reviewLog: ReviewLog; goals: DailyGoals; now: number }): DailyGoalProgress {
  const today = dailyActivity(input.events.filter((e) => e.occurredAt <= input.now)).get(dayKey(input.now)) ?? { seconds: 0, assessments: 0 };
  const minutes = metric(Math.floor(today.seconds / 60), input.goals.minutes);
  const reviews = metric(input.reviewLog[dayKey(input.now)]?.reviewed ?? 0, input.goals.reviews);
  const exercises = metric(today.assessments, input.goals.exercises);
  const overall = Math.round(((minutes.ratio + reviews.ratio + exercises.ratio) / 3) * 100);
  return { minutes, reviews, exercises, overall, met: minutes.met && reviews.met && exercises.met };
}

/** A day counts when the learner studied ≥ 60 s, finished an assessment, or reviewed at least one item. */
export function computeStreak(input: { events: readonly LearningEvent[]; reviewLog: ReviewLog; now: number }) {
  const days = new Set<string>();
  for (const [key, day] of dailyActivity(input.events)) if (day.seconds >= 60 || day.assessments > 0) days.add(key);
  for (const [key, day] of Object.entries(input.reviewLog)) if (day.reviewed > 0) days.add(key);
  const todayKey = dayKey(input.now);
  const todayDone = days.has(todayKey);
  let current = 0;
  for (let cursor = startOfLearningDay(input.now) - (todayDone ? 0 : 86_400_000); days.has(dayKey(cursor)); cursor -= 86_400_000) current++;
  const sorted = [...days].sort();
  let best = 0, run = 0, previous: number | null = null;
  for (const key of sorted) {
    const at = Date.parse(key + "T00:00:00+08:00");
    run = previous !== null && at - previous === 86_400_000 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = at;
  }
  return { current, best: Math.max(best, current), todayDone };
}

/** Reminder is due once local reminder time has passed and today's goals are not met. */
export function shouldShowGoalReminder(goals: DailyGoals, progress: Pick<DailyGoalProgress, "met">, now: number, dismissedDay: string | null): boolean {
  if (!goals.reminderEnabled || progress.met || dismissedDay === dayKey(now)) return false;
  const [h, m] = goals.reminderTime.split(":").map(Number);
  return now >= startOfLearningDay(now) + (h * 60 + m) * 60_000;
}
