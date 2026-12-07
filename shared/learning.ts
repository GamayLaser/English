export const LEARNING_MODULES = ["novel", "shows", "podcasts", "translation", "writing", "listening"] as const;
export type LearningModule = typeof LEARNING_MODULES[number];
export type LearningPeriod = "week" | "month";
export type LearningEvent = {
  id: string;
  kind: "activity" | "assessment";
  module: LearningModule;
  contentId: string;
  title: string;
  occurredAt: number;
  endedAt?: number;
  score?: number;
  verdict?: "acceptable" | "needs_improvement";
  details?: { prompt?: string; answer?: string; feedback?: string; kind?: "fresh" | "review" };
};
export const MODULE_LABELS: Record<LearningModule, string> = { novel: "小说", shows: "影视", podcasts: "播客", translation: "翻译练习", writing: "写作练习", listening: "听力练习" };
export const MODULE_PATHS: Record<LearningModule, string> = { novel: "/reading", shows: "/shows", podcasts: "/podcasts", translation: "/practice", writing: "/writing", listening: "/listening" };
// Stable migration identity, shared by reports and their still-open drafts.
export function legacyLearningId(module: LearningModule, contentId: string, at: number) {
  let hash = 2166136261, second = 5381;
  for (const char of contentId) { hash = Math.imul(hash ^ char.charCodeAt(0), 16777619); second = Math.imul(second, 33) ^ char.charCodeAt(0); }
  return `legacy-${module}-${at}-${(hash >>> 0).toString(16)}${(second >>> 0).toString(16)}`;
}
const DAY = 86_400_000;
const OFFSET = 8 * 3_600_000;
export const startOfLearningDay = (at: number) => Math.floor((at + OFFSET) / DAY) * DAY - OFFSET;
export const dayKey = (at: number) => new Date(at + OFFSET).toISOString().slice(0, 10);

export function periodBounds(now: number, period: LearningPeriod) {
  const shifted = new Date(now + OFFSET);
  const today = startOfLearningDay(now);
  const start = period === "week" ? today - ((shifted.getUTCDay() + 6) % 7) * DAY
    : Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - OFFSET;
  const end = period === "week" ? start + 7 * DAY
    : Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1) - OFFSET;
  return { start, end };
}

export function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  for (const [start, end] of intervals.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(end, last[1]);
    else result.push([start, end]);
  }
  return result;
}
const secondsOf = (intervals: Array<[number, number]>) => Math.floor(mergeIntervals(intervals).reduce((total, [a, b]) => total + b - a, 0) / 1000);

export function deduplicateEvents(events: LearningEvent[]): LearningEvent[] {
  const unique = new Map<string, LearningEvent>();
  for (const event of events) {
    const previous = unique.get(event.id);
    if (!previous) unique.set(event.id, event);
    else if (previous.kind === "activity" && event.kind === "activity") {
      unique.set(event.id, { ...previous, endedAt: Math.max(previous.endedAt ?? previous.occurredAt, event.endedAt ?? event.occurredAt) });
    }
  }
  return [...unique.values()];
}

export function summarizeLearning(input: LearningEvent[], now: number, period: LearningPeriod) {
  const bounds = periodBounds(now, period);
  const daily: Record<string, { seconds: number; assessments: number; done: boolean }> = {};
  const modules = Object.fromEntries(LEARNING_MODULES.map(module => [module, {
    seconds: 0, assessments: 0, needsImprovement: 0, averageScore: null as number | null, passRate: null as number | null,
  }])) as Record<LearningModule, { seconds: number; assessments: number; needsImprovement: number; averageScore: number | null; passRate: number | null }>;
  const intervals: Array<[number, number]> = [];
  const byModule = new Map<LearningModule, Array<[number, number]>>();
  const byDay = new Map<string, Array<[number, number]>>();
  const scores = new Map<LearningModule, number[]>();
  const events = deduplicateEvents(input);
  for (const event of events) {
    if (event.kind === "assessment" && event.occurredAt >= bounds.start && event.occurredAt < bounds.end && event.occurredAt <= now) {
      const module = modules[event.module];
      module.assessments++;
      if (event.verdict === "needs_improvement") module.needsImprovement++;
      if (typeof event.score === "number" && Number.isFinite(event.score)) scores.set(event.module, [...(scores.get(event.module) ?? []), event.score]);
      const date = dayKey(event.occurredAt);
      daily[date] ??= { seconds: 0, assessments: 0, done: false };
      daily[date].assessments++;
    } else if (event.kind === "activity") {
      const start = Math.max(bounds.start, event.occurredAt);
      const end = Math.min(bounds.end, now, event.endedAt ?? event.occurredAt);
      if (end <= start) continue;
      intervals.push([start, end]);
      const moduleIntervals = byModule.get(event.module) ?? [];
      moduleIntervals.push([start, end]); byModule.set(event.module, moduleIntervals);
      for (let cursor = start; cursor < end;) {
        const date = dayKey(cursor);
        const sliceEnd = Math.min(end, startOfLearningDay(cursor) + DAY);
        const dayIntervals = byDay.get(date) ?? [];
        dayIntervals.push([cursor, sliceEnd]); byDay.set(date, dayIntervals);
        cursor = sliceEnd;
      }
    }
  }
  for (const [date, dayIntervals] of byDay) {
    daily[date] ??= { seconds: 0, assessments: 0, done: false };
    daily[date].seconds = secondsOf(dayIntervals);
  }
  for (const day of Object.values(daily)) day.done = day.seconds >= 60 || day.assessments > 0;
  for (const module of LEARNING_MODULES) {
    modules[module].seconds = secondsOf(byModule.get(module) ?? []);
    const values = scores.get(module) ?? [];
    if (values.length) modules[module].averageScore = Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10;
    if (modules[module].assessments) modules[module].passRate = Math.round((modules[module].assessments - modules[module].needsImprovement) / modules[module].assessments * 100);
  }
  const today = daily[dayKey(now)] ?? { seconds: 0, assessments: 0, done: false };
  return { ...bounds, modules, daily, today, seconds: secondsOf(intervals), days: Object.values(daily).filter(day => day.done).length };
}

export class ActivityClock {
  private current: LearningEvent | null = null;
  private last: number | null = null;
  private checkpoint = 0;
  constructor(private metadata: Pick<LearningEvent, "module" | "contentId" | "title">, private emit: (event: LearningEvent) => void, private nextId = () => crypto.randomUUID()) {}
  sample(now: number, active: boolean) {
    if (!active || (this.last !== null && (now - this.last > 5000 || now < this.last))) this.stop();
    if (!active) return;
    if (!this.current) {
      this.current = { module: this.metadata.module, contentId: this.metadata.contentId.slice(0,255), title: this.metadata.title.slice(0,255), id: this.nextId(), kind: "activity", occurredAt: now, endedAt: now };
      this.checkpoint = now;
    }
    this.last = now;
    this.current.endedAt = now;
    if (now - this.current.occurredAt >= 60_000) {
      this.current.endedAt = this.current.occurredAt + 60_000;
      const nextStart = this.current.endedAt;
      this.stop();
      this.sample(nextStart, true);
      if (now > nextStart) this.sample(now, true);
    } else if (now - this.checkpoint >= 15_000) {
      this.emit({ ...this.current }); this.checkpoint = now;
    }
  }
  stop() {
    if (this.current && (this.current.endedAt ?? 0) > this.current.occurredAt) this.emit({ ...this.current });
    this.current = null; this.last = null;
  }
}
