import type { VocabEntry } from "@shared/schemas";
import { dayKey } from "@shared/learning";
import type { ReviewLog } from "@shared/learningGoals";
import { buildReviewQueue, isReviewState, scheduleReview, type ReviewGrade, type ReviewState } from "@shared/spacedRepetition";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";
import { loadUserChunks, recordUserChunkReview, type UserChunk } from "../chunks/chunksStore";
import { loadWrongBook } from "../english/storage";
import { getEntryMode, loadVocabProgress } from "../vocab/vocabStore";
import { loadAdaptiveHistory } from "../adaptive/adaptiveStore";

const SCHEDULE_KEY = "english:review-schedule-v1";
const LOG_KEY = "english:review-log-v1";
const CONTEXT_KEY = "english:vocab-context-v1";
const MAX_CONTEXTS = 1500;
const LOG_DAYS = 120;

export type ReviewKind = "word" | "phrase" | "sentence" | "wrong" | "ai-writing";
export const REVIEW_KIND_LABELS: Record<ReviewKind, string> = { word: "生词", phrase: "词组", sentence: "句子", wrong: "翻译错题", "ai-writing": "写作错题" };

export type VocabContext = {
  entryId?: string;
  word: string;
  definition: string;
  pos?: string;
  contextSentence: string;
  route?: string;
  sourceLabel?: string;
  at: number;
};

export type ReviewItem = {
  id: string;
  kind: ReviewKind;
  refId: string;
  front: string;
  back: string;
  frontLang: "en" | "zh";
  context?: string;
  sourceLabel?: string;
  route?: string;
  dueAt: number;
  priority: number;
  state: ReviewState | null;
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const value = JSON.parse(workspaceStorage.getItem(key) ?? "") as unknown;
    return (value ?? fallback) as T;
  } catch {
    return fallback;
  }
}
const notify = () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("workspace:stats-updated")); };

export function loadReviewSchedule(): Record<string, ReviewState> {
  const raw = readJson<Record<string, unknown>>(SCHEDULE_KEY, {});
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, ReviewState] => isReviewState(entry[1])));
}

export function loadReviewLog(): ReviewLog {
  const raw = readJson<ReviewLog>(LOG_KEY, {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

export function loadVocabContexts(): Record<string, VocabContext> {
  const raw = readJson<Record<string, VocabContext>>(CONTEXT_KEY, {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

const contextKey = (word: string) => word.trim().toLowerCase();

/** Called when a word is saved from a reader/player so the review queue can jump back to it. */
export function rememberVocabContext(entry: Pick<VocabEntry, "id" | "word" | "definition" | "pos">, contextSentence: string, route?: string, sourceLabel?: string) {
  const word = entry.word?.trim();
  if (!word) return;
  const contexts = loadVocabContexts();
  contexts[contextKey(word)] = {
    entryId: entry.id, word, definition: (entry.definition ?? "").slice(0, 240), pos: entry.pos,
    contextSentence: contextSentence.trim().slice(0, 300), route: route?.slice(0, 300), sourceLabel: sourceLabel?.slice(0, 80), at: Date.now(),
  };
  const trimmed = Object.entries(contexts).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_CONTEXTS);
  workspaceStorage.setItem(CONTEXT_KEY, JSON.stringify(Object.fromEntries(trimmed)));
}

export function findVocabContext(word: string): VocabContext | undefined {
  return loadVocabContexts()[contextKey(word)];
}

const SOURCE_LABELS: Record<string, string> = { reading: "阅读", novel: "小说", shows: "影视", show: "影视", podcast: "播客", article: "文章", card: "词卡", translator: "划词翻译" };

export function chunkRoute(chunk: UserChunk, context?: VocabContext): string | undefined {
  const route = chunk.route ?? context?.route;
  if (route && /^\/(reading|podcasts|articles|shows|american-english|englishpod|words|phrases|sentences)(?:\?|$)/.test(route)) return route;
  if (chunk.source === "novel" && chunk.sourceRef) return "/reading?chapter=" + encodeURIComponent(chunk.sourceRef);
  return undefined;
}

/** Aggregates saved words/phrases/sentences, vocab bookmarks, translation and AI writing mistakes. */
export function collectReviewItems(options: { now?: number; vocabEntries?: ReadonlyMap<string, VocabEntry> } = {}): ReviewItem[] {
  const now = options.now ?? Date.now();
  const schedule = loadReviewSchedule();
  const contexts = loadVocabContexts();
  const items: ReviewItem[] = [];
  const seenText = new Set<string>();

  for (const chunk of loadUserChunks()) {
    if (chunk.mastered || !chunk.en.trim()) continue;
    const id = "chunk:" + chunk.id;
    const text = contextKey(chunk.en);
    seenText.add(text);
    const context = contexts[text];
    const words = chunk.en.trim().split(/\s+/).length;
    const state = schedule[id] ?? null;
    items.push({
      id, kind: words >= 5 ? "sentence" : words > 1 ? "phrase" : "word", refId: chunk.id, front: chunk.en, back: chunk.zh, frontLang: "en",
      context: chunk.context || context?.contextSentence, sourceLabel: context?.sourceLabel || (chunk.sourceRef ? (SOURCE_LABELS[chunk.source] ?? "") + " · " + chunk.sourceRef : SOURCE_LABELS[chunk.source]),
      route: chunkRoute(chunk, context), dueAt: state?.dueAt ?? chunk.nextReviewAt ?? chunk.createdAt, priority: 1, state,
    });
  }

  const progress = loadVocabProgress();
  for (const entryId of progress.bookmarked) {
    if (progress.mastered.has(entryId)) continue;
    const entry = options.vocabEntries?.get(entryId);
    const context = Object.values(contexts).find((item) => item.entryId === entryId);
    const word = entry?.word ?? context?.word;
    if (!word || seenText.has(contextKey(word))) continue;
    seenText.add(contextKey(word));
    const id = "vocab:" + entryId;
    const state = schedule[id] ?? null;
    const mode = entry ? getEntryMode(entry) : word.split(/\s+/).length > 1 ? "phrase" : "word";
    items.push({
      id, kind: mode, refId: entryId, front: word, back: entry?.definition ?? context?.definition ?? "", frontLang: "en",
      context: context?.contextSentence || entry?.sentence, sourceLabel: context?.sourceLabel ?? "词卡收藏", route: context?.route,
      dueAt: state?.dueAt ?? 0, priority: 1, state,
    });
  }

  for (const wrong of loadWrongBook()) {
    const id = "wrong:" + wrong.sentence.id;
    const state = schedule[id] ?? null;
    const pending = wrong.lastVerdict !== "acceptable";
    if (!pending && (!state || state.repetitions >= 3)) continue;
    items.push({
      id, kind: "wrong", refId: wrong.sentence.id, front: wrong.sentence.zh || wrong.sentence.en, back: wrong.sentence.en,
      frontLang: wrong.sentence.zh ? "zh" : "en", context: wrong.latestAttempt?.answer ? "上次作答：" + wrong.latestAttempt.answer : undefined,
      sourceLabel: "翻译训练 · 错 " + wrong.wrongCount + " 次", route: "/practice?wrongId=" + encodeURIComponent(wrong.sentence.id),
      dueAt: state?.dueAt ?? (wrong.lastReviewedAt || 0), priority: 2, state,
    });
  }

  for (const attempt of loadAdaptiveHistory()) {
    if (attempt.type !== "writing" || !attempt.needsReview) continue;
    const id = "ai:" + attempt.id;
    const state = schedule[id] ?? null;
    if (state && state.repetitions >= 3) continue;
    items.push({
      id, kind: "ai-writing", refId: attempt.id, front: attempt.prompt, back: attempt.reference.slice(0, 600), frontLang: "zh",
      context: attempt.feedback, sourceLabel: "AI 写作 · " + attempt.score + " 分", route: "/writing?ai=" + encodeURIComponent(attempt.id),
      dueAt: state?.dueAt ?? attempt.at, priority: 2, state,
    });
  }
  return items;
}

export function loadDueReviewQueue(options: { now?: number; vocabEntries?: ReadonlyMap<string, VocabEntry>; limit?: number } = {}): ReviewItem[] {
  const now = options.now ?? Date.now();
  return buildReviewQueue(collectReviewItems({ ...options, now }), now, options.limit ?? 200);
}

/** Persists the SM-2 result, the daily review log, and keeps the legacy chunk ladder in step. */
export function gradeReviewItem(item: Pick<ReviewItem, "id" | "kind" | "refId">, grade: ReviewGrade, now = Date.now()): ReviewState {
  const schedule = loadReviewSchedule();
  const next = scheduleReview(schedule[item.id], grade, now);
  schedule[item.id] = next;
  workspaceStorage.setItem(SCHEDULE_KEY, JSON.stringify(schedule));
  const log = loadReviewLog();
  const key = dayKey(now);
  const day = log[key] ?? { reviewed: 0, know: 0, fuzzy: 0, forgot: 0 };
  log[key] = { ...day, reviewed: day.reviewed + 1, [grade]: day[grade] + 1 };
  const kept = Object.keys(log).sort().slice(-LOG_DAYS);
  workspaceStorage.setItem(LOG_KEY, JSON.stringify(Object.fromEntries(kept.map((k) => [k, log[k]]))));
  if (item.id.startsWith("chunk:")) recordUserChunkReview(item.refId, grade !== "forgot", now);
  notify();
  return next;
}

export function todayReviewedCount(now = Date.now()): number {
  return loadReviewLog()[dayKey(now)]?.reviewed ?? 0;
}
