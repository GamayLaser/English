import { contentFetch } from "../data/contentFetch";
import type { VocabEntry } from "@shared/schemas";
import { getEntryMode } from "./vocabStore";

let mapPromise: Promise<Record<string, string>> | null = null;
let mapCache: Record<string, string> | null = null;

const REV = "20261214-meaning-zh-reviewed-complete";

export async function loadMeaningZhMap(): Promise<Record<string, string>> {
  if (mapCache) return mapCache;
  if (!mapPromise) {
    mapPromise = contentFetch(`/vocab-data/meaning-zh.json?v=${REV}`)
      .then(async (res) => {
        if (!res.ok) return {};
        const data = (await res.json()) as Record<string, string>;
        mapCache = data;
        return data;
      })
      .catch(() => {
        mapPromise = null;
        return {};
      });
  }
  return mapPromise;
}

export function getMeaningZh(entry: VocabEntry, map?: Record<string, string>): string {
  const direct = entry.meaningZh?.trim();
  if (direct) return direct;
  const fromMap = map?.[entry.id]?.trim();
  if (fromMap) return fromMap;
  return "";
}

/** Cards / popover: Chinese gloss for headword only (not English definition). */
export function getHeadwordZh(entry: VocabEntry, map?: Record<string, string>): string {
  if (getEntryMode(entry) === "sentence") return entry.sentenceZh?.trim() || "";
  return getMeaningZh(entry, map);
}

export const SHOW_VOCAB_ZH_KEY = "cards:showZh";