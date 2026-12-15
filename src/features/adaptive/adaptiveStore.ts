import { blendDifficulty, DEFAULT_ABILITY, estimateAbility, pickFocusTag, planTargetDifficulty, scoreTextDifficulty, tagsFromTranslationErrors, type AbilityProfile, type AbilitySample, type AdaptivePreference, type DifficultyPlan, type WeakTag, isWeakTag } from "@shared/adaptiveDifficulty";
import type { AiGenerateExerciseRequest, ExerciseDirection, ExerciseType, GeneratedExercise } from "@shared/aiExercise";
import { isGeneratedExercise } from "@shared/aiExercise";
import type { LearningEvent } from "@shared/learning";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";
import { learningSnapshot } from "../learning/learningStore";
import { loadWrongBook } from "../english/storage";

const HISTORY_KEY = "english:adaptive-history-v1";
const PREF_KEY = "english:adaptive-pref-v1";
const CURRENT_KEY = "english:adaptive-current-v1";
const MAX_HISTORY = 150;
export const NEEDS_REVIEW_SCORE = 70;

export type AdaptiveAttempt = {
  id: string;
  type: ExerciseType;
  direction: ExerciseDirection;
  title: string;
  prompt: string;
  reference: string;
  difficulty: number;
  score: number;
  verdict: "acceptable" | "needs_improvement";
  weakTags: WeakTag[];
  knowledgePoints: string[];
  answer: string;
  feedback?: string;
  needsReview: boolean;
  learningEventId?: string;
  at: number;
  exercise?: GeneratedExercise;
};

function readJson<T>(key: string, fallback: T): T {
  try { return (JSON.parse(workspaceStorage.getItem(key) ?? "") as T) ?? fallback; } catch { return fallback; }
}

export function loadAdaptiveHistory(): AdaptiveAttempt[] {
  const raw = readJson<unknown>(HISTORY_KEY, []);
  return Array.isArray(raw) ? raw.filter((item): item is AdaptiveAttempt => Boolean(item && typeof item === "object" && typeof (item as AdaptiveAttempt).id === "string" && typeof (item as AdaptiveAttempt).score === "number")) : [];
}

export function recordAdaptiveAttempt(attempt: AdaptiveAttempt): AdaptiveAttempt[] {
  const slim: AdaptiveAttempt = {
    ...attempt,
    prompt: attempt.prompt.slice(0, 600),
    reference: attempt.reference.slice(0, 1500),
    answer: attempt.answer.slice(0, 1500),
    feedback: attempt.feedback?.slice(0, 400),
    exercise: attempt.exercise ? { ...attempt.exercise, reference: attempt.exercise.reference.slice(0, 1500) } : undefined,
  };
  const next = [slim, ...loadAdaptiveHistory().filter((item) => item.id !== attempt.id)].slice(0, MAX_HISTORY);
  workspaceStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("workspace:stats-updated"));
  return next;
}

export function loadAdaptivePreference(): AdaptivePreference {
  const value = workspaceStorage.getItem(PREF_KEY);
  return value === "consolidate" || value === "challenge" ? value : "balanced";
}
export function saveAdaptivePreference(preference: AdaptivePreference) { workspaceStorage.setItem(PREF_KEY, preference); }

export function loadCurrentExercise(type: ExerciseType): GeneratedExercise | null {
  const value = readJson<Record<string, unknown>>(CURRENT_KEY, {})[type];
  return isGeneratedExercise(value) ? value : null;
}
export function saveCurrentExercise(type: ExerciseType, exercise: GeneratedExercise | null) {
  const current = readJson<Record<string, unknown>>(CURRENT_KEY, {});
  workspaceStorage.setItem(CURRENT_KEY, JSON.stringify({ ...current, [type]: exercise }));
}

/** Ability samples come from AI exercises plus regular graded practice in the same module (real data only). */
export function buildAbilitySamples(type: ExerciseType, history = loadAdaptiveHistory(), events: readonly LearningEvent[] = learningSnapshot().events): AbilitySample[] {
  const own = history.filter((item) => item.type === type);
  const linked = new Set(own.map((item) => item.learningEventId).filter(Boolean));
  const wrongTags = new Map(loadWrongBook().map((item) => [item.sentence.id, tagsFromTranslationErrors(item.latestAttempt?.evaluation.errorTags ?? [])]));
  const samples: AbilitySample[] = own.map((item) => ({ score: item.score, difficulty: item.difficulty, at: item.at, tags: item.weakTags }));
  for (const event of events) {
    if (event.kind !== "assessment" || event.module !== type || linked.has(event.id) || typeof event.score !== "number") continue;
    const text = type === "translation" ? event.title : event.details?.answer ?? "";
    const difficulty = type === "translation" ? scoreTextDifficulty(text).score : text ? Math.max(15, Math.round(scoreTextDifficulty(text).score * 0.9)) : 35;
    samples.push({ score: event.score, difficulty, at: event.occurredAt, tags: type === "translation" ? wrongTags.get(event.contentId) ?? [] : [] });
  }
  return samples;
}

const TRANSLATION_ABILITY_PRIOR = 10;

export function loadAbilityProfile(type: ExerciseType, now = Date.now()): AbilityProfile {
  const prior = type === "translation" ? TRANSLATION_ABILITY_PRIOR : DEFAULT_ABILITY;
  return estimateAbility(buildAbilitySamples(type), now, prior);
}

export function buildGenerateRequest(type: ExerciseType, direction: ExerciseDirection, preference: AdaptivePreference, now = Date.now()): { request: AiGenerateExerciseRequest; profile: AbilityProfile; plan: DifficultyPlan } {
  const profile = loadAbilityProfile(type, now);
  const plan = planTargetDifficulty(profile, preference);
  const history = loadAdaptiveHistory().filter((item) => item.type === type);
  const focusTag = pickFocusTag(plan, profile.weakTags, history.length);
  const wrongBook = type === "translation" ? loadWrongBook() : [];
  const resolved = new Set(wrongBook.filter(item => item.lastVerdict === "acceptable").map(item => item.sentence.id));
  const mistakes = history
    .filter(item => item.needsReview && (type !== "translation" || (item.direction === direction && !resolved.has("ai-" + item.id))))
    .slice(0, 4)
    .map(item => ({ prompt: item.prompt.slice(0, 300), answer: item.answer.slice(0, 300), tags: item.weakTags.filter(isWeakTag).slice(0, 4) }));
  for (const wrong of wrongBook.reverse()) {
    if (mistakes.length >= 4) break;
    const attempt = wrong.latestAttempt;
    if (wrong.lastVerdict === "acceptable" || !attempt || attempt.question.direction !== direction) continue;
    const prompt = (direction === "en2zh" ? wrong.sentence.en : wrong.sentence.zh).slice(0, 300);
    if (mistakes.some(item => item.prompt === prompt)) continue;
    mistakes.push({ prompt, answer: attempt.answer.slice(0, 300), tags: tagsFromTranslationErrors(attempt.evaluation.errorTags).slice(0, 4) });
  }
  return {
    profile,
    plan,
    request: {
      type, direction, ability: profile.ability, target: { min: plan.min, max: plan.max, target: plan.target }, preference, focusTag,
      weakTags: profile.weakTags, recentPrompts: history.slice(0, 12).map((item) => item.prompt.slice(0, 240)), mistakes,
    },
  };
}

export { blendDifficulty };
