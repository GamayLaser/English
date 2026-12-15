import { containsChinese, containsEnglish, planTargetDifficulty, scoreTextDifficulty } from "@shared/adaptiveDifficulty";
import type { VocabEntry } from "@shared/schemas";
import { loadAbilityProfile, loadAdaptivePreference } from "../adaptive/adaptiveStore";
import { loadUserChunks } from "../chunks/chunksStore";
import { hydrateLegacySentenceChunks, hydrateSentenceQuestions } from "../vocab/sentenceTranslations";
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
  const scores = pool.map(sentence => sentenceDifficulty(sentence, entryMap));
  const inBand = (low: number, high: number) =>
    pool.filter((_, index) => scores[index] >= low && scores[index] <= high);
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
  if (sourceFilter === "wrongbook") {
    const review = createWrongBookSet(loadWrongBook().filter(item => item.lastVerdict !== "acceptable"), directionMode);
    return hydrateSentenceQuestions(review, sentenceEntries, loadUserChunks());
  }
  const entryMap = new Map(sentenceEntries.map((entry) => [entry.id, entry]));
  const bilingual = (item: Pick<Sentence, "en" | "zh">) => containsEnglish(item.en) && containsChinese(item.zh) && item.en.trim() !== item.zh.trim();
  const profile = loadAbilityProfile("translation");
  const plan = planTargetDifficulty(profile, loadAdaptivePreference());

  if (sourceFilter === "chunks") {
    const chunkSentences = hydrateLegacySentenceChunks(loadUserChunks(), sentenceEntries)
      .filter((ch) => !ch.mastered && bilingual(ch))
      .map((ch) => ({ id: `chunk:${ch.id}`, en: ch.en, zh: ch.zh, source: "imported" as const }));
    if (!chunkSentences.length) return [];
    const band = poolInDifficultyBand(chunkSentences, entryMap, plan.min, plan.max, Math.min(PRACTICE_GROUP_SIZE, chunkSentences.length));
    return shuffled(band)
      .slice(0, PRACTICE_GROUP_SIZE)
      .map((sentence, index) => directionOf(sentence, index, directionMode, "review", []));
  }

  const basePool = sentencePool.filter(bilingual);
  const unseen = basePool.filter(sentence => !seenIds.has(sentence.id));
  const activePool = poolInDifficultyBand(unseen.length ? unseen : basePool, entryMap, plan.min, plan.max, PRACTICE_GROUP_SIZE);
  return shuffled(activePool)
    .slice(0, PRACTICE_GROUP_SIZE)
    .map((sentence, index) => directionOf(sentence, index, directionMode, "fresh", []));
}

export function normalizeTranslationSourceFilter(value: unknown): TranslationSourceFilter {
  if (value === "chunks" || value === "adaptive" || value === "wrongbook") return value;
  if (value === "random") return "adaptive";
  if (value === "smart") return "wrongbook";
  return "wrongbook";
}