import { planTargetDifficulty, scoreTextDifficulty } from "@shared/adaptiveDifficulty";
import type { VocabEntry } from "@shared/schemas";
import { loadAbilityProfile, loadAdaptivePreference } from "../adaptive/adaptiveStore";
import { loadUserChunks } from "../chunks/chunksStore";
import { hydrateLegacySentenceChunks } from "../vocab/sentenceTranslations";
import { PRACTICE_GROUP_SIZE, createWrongBookSet, type PracticeDirectionMode } from "./practiceScheduler";
import { loadWrongBook } from "./storage";
import type { PracticeQuestion, Sentence } from "./types";

export type TranslationSourceFilter = "wrongbook" | "chunks" | "adaptive";

function shuffled<T>(items: T[]) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function sentenceDifficulty(sentence: Sentence, entryMap: Map<string, VocabEntry>): number {
  const scored = entryMap.get(sentence.id)?.difficultyScore;
  if (typeof scored === "number" && scored > 0) return scored;
  return scoreTextDifficulty(sentence.en || sentence.zh).score;
}

function poolInDifficultyBand(
  pool: Sentence[],
  entryMap: Map<string, VocabEntry>,
  min: number,
  max: number,
  minCount: number,
) {
  const inBand = (low: number, high: number) =>
    pool.filter((sentence) => {
      const score = sentenceDifficulty(sentence, entryMap);
      return score >= low && score <= high;
    });
  let band = inBand(min, max);
  for (let widen = 5; band.length < minCount && widen <= 30; widen += 5) {
    band = inBand(min - widen, max + widen);
  }
  return band.length >= Math.min(8, minCount) ? band : pool;
}

function directionOf(
  sentence: Sentence,
  index: number,
  directionMode: PracticeDirectionMode,
  kind: "fresh" | "review",
  previousIssues: PracticeQuestion["previousIssues"],
): PracticeQuestion {
  const direction =
    directionMode === "zh2en"
      ? "zh2en"
      : directionMode === "en2zh"
        ? "en2zh"
        : index % 2 === 0
          ? "zh2en"
          : "en2zh";
  return { sentence, direction, kind, previousIssues };
}

export function buildTranslationQuestionBatch(
  directionMode: PracticeDirectionMode,
  sourceFilter: TranslationSourceFilter,
  sentencePool: Sentence[],
  sentenceEntries: VocabEntry[],
  seenIds: ReadonlySet<string>,
): PracticeQuestion[] {
  const entryMap = new Map(sentenceEntries.map((entry) => [entry.id, entry]));
  const hasZhPool = sentencePool.filter((sentence) => Boolean(sentence.zh?.trim()));
  const basePool = directionMode === "en2zh" ? sentencePool : hasZhPool.length > 0 ? hasZhPool : sentencePool;
  const unseenPool = basePool.filter((sentence) => !seenIds.has(sentence.id));
  const activePool = unseenPool.length >= 20 ? unseenPool : basePool;

  if (sourceFilter === "wrongbook") {
    return createWrongBookSet(loadWrongBook(), directionMode).slice(0, PRACTICE_GROUP_SIZE);
  }

  const profile = loadAbilityProfile("translation");
  const plan = planTargetDifficulty(profile, loadAdaptivePreference());

  if (sourceFilter === "chunks") {
    const chunkSentences = hydrateLegacySentenceChunks(loadUserChunks(), sentenceEntries)
      .filter((ch) => !ch.mastered && ch.en.trim() && (directionMode === "en2zh" || ch.zh.trim()))
      .map((ch) => ({ id: `chunk:${ch.id}`, en: ch.en, zh: ch.zh || ch.en, source: "imported" as const }));
    if (!chunkSentences.length) return [];
    const band = poolInDifficultyBand(chunkSentences, entryMap, plan.min, plan.max, Math.min(PRACTICE_GROUP_SIZE, chunkSentences.length));
    return shuffled(band)
      .slice(0, PRACTICE_GROUP_SIZE)
      .map((sentence, index) => directionOf(sentence, index, directionMode, "review", []));
  }

  const band = poolInDifficultyBand(activePool, entryMap, plan.min, plan.max, PRACTICE_GROUP_SIZE);
  return shuffled(band)
    .slice(0, PRACTICE_GROUP_SIZE)
    .map((sentence, index) => directionOf(sentence, index, directionMode, "fresh", []));
}

export function normalizeTranslationSourceFilter(value: unknown): TranslationSourceFilter {
  if (value === "chunks" || value === "adaptive" || value === "wrongbook") return value;
  if (value === "random") return "adaptive";
  if (value === "smart") return "wrongbook";
  return "wrongbook";
}