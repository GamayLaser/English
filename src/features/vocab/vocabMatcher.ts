import type { VocabEntry } from "@shared/schemas";
import { getEntryMode, loadVocabIndex, loadVocabMatcherEntries } from "./vocabStore";

export interface VocabMatcher {
  wordLookup: Map<string, VocabEntry>;
  phraseLookup: Map<string, VocabEntry>;
  phraseFirstWords: Set<string>;
  maxPhraseWords: number;
  resolvedCache: Map<string, VocabEntry | null>;
}

export interface VocabToken {
  text: string;
  entry?: VocabEntry;
}

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "so", "as", "at", "by", "for",
  "from", "in", "into", "of", "on", "to", "with", "is", "am", "are", "was",
  "were", "be", "been", "being", "have", "has", "had", "do", "does", "did",
  "will", "would", "can", "could", "may", "might", "must", "shall", "should",
  "i", "me", "my", "you", "your", "he", "him", "his", "she", "her", "it",
  "its", "we", "us", "our", "they", "them", "their", "this", "that", "these",
  "those", "not", "no", "yes", "all", "one", "two",
]);

const WORD_TOKEN_RE = /[A-Za-zÀ-ÿ0-9]+(?:['’-][A-Za-zÀ-ÿ0-9]+)*/g;
const SPACE_ONLY_RE = /^\s+$/;
const LOWER_ALPHA_RE = /^[a-z]+$/;

let cachedMatcherPromise: Promise<VocabMatcher> | null = null;

function normalizeTerm(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function resolveWordEntry(lower: string, matcher: VocabMatcher): VocabEntry | null {
  const direct = matcher.wordLookup.get(lower);
  if (direct) return direct;
  if (STOP_WORDS.has(lower) || lower.length < 5 || !LOWER_ALPHA_RE.test(lower)) return null;

  const cached = matcher.resolvedCache.get(lower);
  if (cached !== undefined) return cached;

  let hit: VocabEntry | null = null;
  const checkBase = (candidate: string, minLen = 4): VocabEntry | null => {
    if (candidate.length < minLen) return null;
    return matcher.wordLookup.get(candidate) ?? null;
  };

  if (lower.endsWith("ies")) {
    hit = checkBase(`${lower.slice(0, -3)}y`);
  } else if (lower.endsWith("ied")) {
    hit = checkBase(`${lower.slice(0, -3)}y`);
  } else if (lower.endsWith("ing")) {
    hit = checkBase(lower.slice(0, -3)) || checkBase(`${lower.slice(0, -3)}e`);
  } else if (lower.endsWith("es")) {
    hit = checkBase(lower.slice(0, -2)) || checkBase(lower.slice(0, -1));
  } else if (lower.endsWith("ed")) {
    hit = checkBase(lower.slice(0, -2)) || checkBase(lower.slice(0, -1));
  } else if (lower.endsWith("s")) {
    hit = checkBase(lower.slice(0, -1));
  }

  if (matcher.resolvedCache.size > 4000) matcher.resolvedCache.clear();
  matcher.resolvedCache.set(lower, hit);
  return hit;
}

export function loadVocabMatcher(): Promise<VocabMatcher> {
  if (cachedMatcherPromise) return cachedMatcherPromise;
  cachedMatcherPromise = (async () => {
    const categories = (await loadVocabIndex()).filter((category) => category.group !== "sentence");
    const entries = await loadVocabMatcherEntries(categories);
    const wordLookup = new Map<string, VocabEntry>();
    const phraseLookup = new Map<string, VocabEntry>();
    const phraseFirstWords = new Set<string>();
    let maxPhraseWords = 1;

    for (const entry of entries) {
      if (getEntryMode(entry) === "sentence") continue;
      const term = normalizeTerm(entry.word || "");
      if (!term || term.length < 3) continue;
      if (!term.includes(" ")) {
        if (!STOP_WORDS.has(term) && !wordLookup.has(term)) {
          wordLookup.set(term, entry);
        }
        continue;
      }
      if (!phraseLookup.has(term)) {
        phraseLookup.set(term, entry);
        const parts = term.split(" ");
        phraseFirstWords.add(parts[0]);
        if (parts.length > maxPhraseWords) maxPhraseWords = parts.length;
      }
    }

    return {
      wordLookup,
      phraseLookup,
      phraseFirstWords,
      maxPhraseWords,
      resolvedCache: new Map<string, VocabEntry | null>(),
    };
  })().catch(() => ({
    wordLookup: new Map(),
    phraseLookup: new Map(),
    phraseFirstWords: new Set(),
    maxPhraseWords: 1,
    resolvedCache: new Map(),
  }));

  return cachedMatcherPromise;
}

export function tokenizeVocabMatches(
  text: string,
  matcher: VocabMatcher | null,
  options?: { seenIds?: Set<string>; excludedIds?: Set<string> },
): VocabToken[] {
  if (!text || !matcher || (matcher.wordLookup.size === 0 && matcher.phraseLookup.size === 0)) {
    return [{ text }];
  }

  const words: Array<{ start: number; end: number; lower: string }> = [];
  WORD_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WORD_TOKEN_RE.exec(text)) !== null) {
    words.push({
      start: m.index,
      end: m.index + m[0].length,
      lower: m[0].toLowerCase().replace(/’/g, "'"),
    });
  }
  if (words.length === 0) return [{ text }];

  const tokens: VocabToken[] = [];
  let cursor = 0;
  let i = 0;

  while (i < words.length) {
    const w = words[i];
    let matchedEntry: VocabEntry | undefined;
    let spanEndIdx = i;

    if (matcher.phraseFirstWords.has(w.lower) && matcher.maxPhraseWords > 1) {
      let maxLookahead = 1;
      for (let k = 1; k < matcher.maxPhraseWords && i + k < words.length; k += 1) {
        if (!SPACE_ONLY_RE.test(text.slice(words[i + k - 1].end, words[i + k].start))) break;
        maxLookahead = k + 1;
      }
      for (let len = maxLookahead; len >= 2; len -= 1) {
        let candidate = words[i].lower;
        for (let k = 1; k < len; k += 1) candidate += ` ${words[i + k].lower}`;
        const hit = matcher.phraseLookup.get(candidate);
        if (hit) {
          matchedEntry = hit;
          spanEndIdx = i + len - 1;
          break;
        }
      }
    }

    if (!matchedEntry) {
      matchedEntry = resolveWordEntry(w.lower, matcher) ?? undefined;
    }

    if (matchedEntry) {
      const spanStart = w.start;
      const spanEnd = words[spanEndIdx].end;
      const isExcluded = options?.excludedIds?.has(matchedEntry.id);
      const isSeen = options?.seenIds?.has(matchedEntry.id);
      if (!isExcluded && !isSeen) {
        if (spanStart > cursor) tokens.push({ text: text.slice(cursor, spanStart) });
        options?.seenIds?.add(matchedEntry.id);
        tokens.push({ text: text.slice(spanStart, spanEnd), entry: matchedEntry });
        cursor = spanEnd;
        i = spanEndIdx + 1;
        continue;
      }
    }
    i += 1;
  }

  if (cursor < text.length) {
    tokens.push({ text: text.slice(cursor) });
  }
  return tokens.length > 0 ? tokens : [{ text }];
}
