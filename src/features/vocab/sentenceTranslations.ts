import type { VocabEntry } from "@shared/schemas";
import type { PracticeQuestion, Sentence } from "../english/types";
import repairs from "./sentenceRepairs.json";

/** A topic label or English definition is never a sentence translation. */
export function getSentenceTranslation(item: VocabEntry): string {
  return item.sentenceZh?.trim() || "";
}

export function toPracticeSentence(item: VocabEntry): Sentence | null {
  const en = item.word?.trim();
  const zh = getSentenceTranslation(item);
  if (!en || !zh) return null;
  return { id: item.id, en, zh, source: "imported", ...(item.legacyIds?.length ? { legacyIds: item.legacyIds } : {}) };
}

export function getBookmarkTranslation(item: VocabEntry): string {
  return item.entryType === "sentence" ? getSentenceTranslation(item) : item.definition;
}

type SavedChunk = { id: string; en: string; zh: string; source?: string; context?: string };
const sentenceKey = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
const removedIds = new Set(repairs.removedIds);
const removedEnglish = new Set(repairs.removedEnglish.map(sentenceKey));

function englishIndex(entries: VocabEntry[]) {
  const index = new Map(entries.map((item) => [sentenceKey(item.word), item]));
  for (const item of entries) for (const alias of item.aliases || []) {
    const key = sentenceKey(alias);
    if (!index.has(key)) index.set(key, item);
  }
  return index;
}

/** Hydrate display only. Preserve user edits and never rewrite stored history. */
export function hydrateLegacySentenceChunks<T extends SavedChunk>(chunks: T[], entries: VocabEntry[]): T[] {
  const byEnglish = englishIndex(entries);
  return chunks.filter((chunk) => chunk.source !== "card" || !removedEnglish.has(sentenceKey(chunk.en)) || byEnglish.has(sentenceKey(chunk.en))).map((chunk) => {
    if (chunk.source !== "card") return chunk;
    const item = byEnglish.get(sentenceKey(chunk.en));
    if (!item || !getSentenceTranslation(item)) return chunk;
    const isOldDefinition = [item.definition, ...(item.legacyDefinitions || [])].some((text) => chunk.zh.trim() === text.trim());
    return {
      ...chunk,
      en: item.word,
      zh: isOldDefinition ? getSentenceTranslation(item) : chunk.zh,
      ...(chunk.context && sentenceKey(chunk.context) === sentenceKey(chunk.en) ? { context: item.word } : {}),
    };
  });
}

/** Resolve merged IDs and corrected English without rewriting stored history. */
export function hydrateSentenceQuestions(questions: PracticeQuestion[], entries: VocabEntry[], chunks: SavedChunk[]): PracticeQuestion[] {
  const byId = new Map(entries.map((item) => [item.id, item]));
  for (const item of entries) for (const id of item.legacyIds || []) {
    if (!byId.has(id)) byId.set(id, item);
  }
  const byChunkId = new Map(hydrateLegacySentenceChunks(chunks, entries).map((chunk) => [`chunk:${chunk.id}`, chunk]));
  const retiredChunks = new Set(chunks.filter((chunk) => chunk.source === "card" && removedEnglish.has(sentenceKey(chunk.en)) && !byChunkId.has(`chunk:${chunk.id}`)).map((chunk) => `chunk:${chunk.id}`));
  return questions.flatMap((question) => {
    const item = byId.get(question.sentence.id);
    if (!item && (removedIds.has(question.sentence.id) || retiredChunks.has(question.sentence.id))) return [];
    const chunk = byChunkId.get(question.sentence.id);
    const zh = item ? getSentenceTranslation(item) : chunk?.zh;
    const en = item?.word ?? chunk?.en ?? question.sentence.en;
    const id = question.sentence.id;
    if (!zh || (zh === question.sentence.zh && en === question.sentence.en && id === question.sentence.id)) return [question];
    return [{ ...question, sentence: { ...question.sentence, id, en, zh } }];
  });
}
