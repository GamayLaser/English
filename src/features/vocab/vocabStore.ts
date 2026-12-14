import { contentFetch } from "../data/contentFetch";
import { withDataVersion } from "../data/dataVersion";
import type { VocabCategoryMeta, VocabEntry } from "@shared/schemas";
import { resolveMediaUrl } from "../media/mediaUrl";
import { resolveApiUrl } from "../native/nativeApp";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";

export type VocabMode = "word" | "phrase" | "sentence";

export function getEntryMode(item: VocabEntry): VocabMode {
  if (item.entryType === "sentence") return "sentence";
  return /\s+/.test((item.word || "").trim()) ? "phrase" : "word";
}

export function dialogueLines(item: VocabEntry): string[] {
  if (item.context && item.context.length) return item.context;
  return String(item.sentence || "")
    .split(/\s+(?=[AB]:)/)
    .filter(Boolean);
}

let indexCache: VocabCategoryMeta[] | null = null;
let indexPromise: Promise<VocabCategoryMeta[]> | null = null;
const categoryCache = new Map<string, VocabEntry[]>();
const categoryPromises = new Map<string, Promise<VocabEntry[]>>();
let cardsCdnBase = "";

export function setCardsBaseUrl(url: string): void {
  cardsCdnBase = url.replace(/\/$/, "");
}

export function getCardsBaseUrl(): string {
  return cardsCdnBase;
}

const VOCAB_DATA_REVISION = "20261212-vocab-dedupe-difficulty";

export async function loadVocabIndex(): Promise<VocabCategoryMeta[]> {
  if (indexCache) return indexCache;
  if (!indexPromise) {
    indexPromise = contentFetch(`/vocab-data/index.json?v=${VOCAB_DATA_REVISION}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("无法加载词库目录");
        const data = (await res.json()) as VocabCategoryMeta[];
        indexCache = data;
        return data;
      })
      .catch((err) => {
        indexPromise = null;
        throw err;
      });
  }
  return indexPromise;
}

export async function loadCategoryEntries(categoryId: string): Promise<VocabEntry[]> {
  const cached = categoryCache.get(categoryId);
  if (cached) return cached;
  let pending = categoryPromises.get(categoryId);
  if (!pending) {
    pending = contentFetch(`/vocab-data/categories/${encodeURIComponent(categoryId)}.json?v=${VOCAB_DATA_REVISION}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`无法加载分类 ${categoryId}`);
        const list = (await res.json()) as VocabEntry[];
        categoryCache.set(categoryId, list);
        return list;
      })
      .finally(() => {
        categoryPromises.delete(categoryId);
      });
    categoryPromises.set(categoryId, pending);
  }
  return pending;
}

let catalogCache: VocabEntry[] | null = null;
let catalogPromise: Promise<VocabEntry[]> | null = null;
let matcherCache: VocabEntry[] | null = null;
let matcherPromise: Promise<VocabEntry[]> | null = null;

export async function loadVocabMatcherEntries(categories: VocabCategoryMeta[]): Promise<VocabEntry[]> {
  if (catalogCache) return catalogCache;
  if (matcherCache) return matcherCache;
  if (!matcherPromise) {
    matcherPromise = (async () => {
      try {
        const res = await contentFetch(withDataVersion("/vocab-data/matcher-index.json?v=" + VOCAB_DATA_REVISION));
        if (res.ok) {
          matcherCache = (await res.json()) as VocabEntry[];
          return matcherCache;
        }
      } catch {
        // Fall back to full catalog below.
      }
      return loadAllVocabEntries(categories);
    })().catch((err) => {
      matcherPromise = null;
      throw err;
    });
  }
  return matcherPromise;
}

export async function loadAllVocabEntries(categories: VocabCategoryMeta[]): Promise<VocabEntry[]> {
  if (catalogCache) return catalogCache;
  if (!catalogPromise) {
    const wordCategories = categories.filter((category) => category.count > 0 && category.group !== "sentence");
    catalogPromise = (async () => {
      try {
        const catalogRes = await contentFetch(withDataVersion("/vocab-data/catalog.json?v=" + VOCAB_DATA_REVISION));
        if (catalogRes.ok) {
          catalogCache = (await catalogRes.json()) as VocabEntry[];
          return catalogCache;
        }
      } catch {
        // Fall back to loading per-category files below.
      }
      const lists = await Promise.all(wordCategories.map((category) => loadCategoryEntries(category.id)));
      return lists.flat();
    })().catch((err) => {
      catalogPromise = null;
      throw err;
    });
  }
  return catalogPromise;
}

export function getCardImageUrl(item: VocabEntry, cdnBaseUrl = cardsCdnBase): string {
  const imageId = item.imageId || item.id;
  const base = (cdnBaseUrl || cardsCdnBase).replace(/\/$/, "");
  if (base) return `${base}/${encodeURIComponent(imageId)}.webp`;
  return resolveApiUrl(`/api/media/cards/${encodeURIComponent(imageId)}.webp`);
}

const prefetchedImageUrls = new Set<string>();

export function prefetchCardImage(item: VocabEntry, cdnBaseUrl = cardsCdnBase): void {
  if (typeof window === "undefined" || item.entryType === "sentence") return;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") return;
  const url = getCardImageUrl(item, cdnBaseUrl);
  if (prefetchedImageUrls.has(url)) return;
  if (prefetchedImageUrls.size > 400) prefetchedImageUrls.clear();
  prefetchedImageUrls.add(url);
  const img = new Image();
  img.decoding = "async";
  img.src = url;
}

let cachedVoice: SpeechSynthesisVoice | null | undefined;
let speechTimer: number | undefined;
let speechActiveReject: ((err: Error) => void) | null = null;

function selectPreferredEnglishVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  // Local OS voices speak in <50ms; remote "Natural"/"Google" voices incur 0.6–3s cloud TTS latency per click.
  const localEnUs = voices.filter((v) => v.localService && v.lang.startsWith("en-US"));
  const localEn = voices.filter((v) => v.localService && v.lang.startsWith("en"));
  const remoteEnUs = voices.filter((v) => v.lang.startsWith("en-US"));
  const remoteEn = voices.filter((v) => v.lang.startsWith("en"));

  const pickBest = (list: SpeechSynthesisVoice[]) =>
    list.find((v) => /samantha|aria|jenny|guy|zira|david|mark|daniel/i.test(v.name)) || list[0];

  return (
    (localEnUs.length ? pickBest(localEnUs) : undefined) ||
    (localEn.length ? pickBest(localEn) : undefined) ||
    (remoteEnUs.length ? pickBest(remoteEnUs) : undefined) ||
    (remoteEn.length ? pickBest(remoteEn) : undefined) ||
    null
  );
}

function getEnglishVoice(): SpeechSynthesisVoice | undefined {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return undefined;
  if (cachedVoice !== undefined) return cachedVoice ?? undefined;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return undefined;
  cachedVoice = selectPreferredEnglishVoice(voices);
  return cachedVoice ?? undefined;
}

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  const synth = window.speechSynthesis;
  const warmVoices = () => {
    const voices = synth.getVoices();
    if (voices.length) {
      cachedVoice = selectPreferredEnglishVoice(voices);
    }
  };
  warmVoices();
  synth.addEventListener?.("voiceschanged", warmVoices);
}

export function stopBrowserSpeech(): void {
  if (speechTimer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(speechTimer);
    speechTimer = undefined;
  }
  if (speechActiveReject) {
    speechActiveReject = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) synth.cancel();
  }
}

export function playBrowserSpeech(text: string, rate = 1.0): Promise<void> {
  const content = text.trim();
  if (!content) return Promise.reject(new Error("没有可朗读的内容。"));
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return Promise.reject(new Error("当前浏览器不支持语音朗读。"));
  }
  const synth = window.speechSynthesis;
  if (speechTimer !== undefined) {
    window.clearTimeout(speechTimer);
    speechTimer = undefined;
  }
  const needsCancel = synth.speaking || synth.pending;
  if (needsCancel) synth.cancel();
  if (synth.paused) synth.resume();

  return new Promise((resolve, reject) => {
    speechActiveReject = reject;
    const speakNow = () => {
      const utterance = new SpeechSynthesisUtterance(content);
      const preferred = getEnglishVoice();
      if (preferred) utterance.voice = preferred;
      utterance.lang = preferred?.lang || "en-US";
      utterance.rate = rate;
      utterance.onend = () => {
        if (speechActiveReject === reject) speechActiveReject = null;
        resolve();
      };
      utterance.onerror = (event) => {
        if (speechActiveReject === reject) speechActiveReject = null;
        if (event.error === "canceled" || event.error === "interrupted") {
          resolve();
          return;
        }
        reject(new Error("朗读失败，请重试。"));
      };
      synth.speak(utterance);
    };

    // Calling cancel() and speak() synchronously in Chromium on Windows can stall the speech queue;
    // only yield a brief tick when cancelling active speech, otherwise speak synchronously on click.
    if (needsCancel) {
      speechTimer = window.setTimeout(() => {
        speechTimer = undefined;
        speakNow();
      }, 20);
    } else {
      speakNow();
    }
  });
}

let vocabClipAudio: HTMLAudioElement | null = null;
let vocabClipStopAt: number | null = null;
let vocabClipPlayToken = 0;

/** Dictionary TTS for words/phrases that have no bundled clip (works in Android WebView where speechSynthesis often stays silent). */
function wordPronunciationUrl(text: string): string {
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text.trim())}&type=2`;
}

export function speakVocabText(text: string, rate = 1.0): void {
  const content = text.trim();
  if (!content || typeof window === "undefined") return;
  stopBrowserSpeech();
  stopVocabClipMonitor();
  vocabClipStopAt = null;
  const token = ++vocabClipPlayToken;
  if (!vocabClipAudio) {
    vocabClipAudio = new Audio();
    vocabClipAudio.preload = "auto";
  }
  const audio = vocabClipAudio;
  const fallback = () => {
    if (token !== vocabClipPlayToken) return;
    void playBrowserSpeech(content, rate).catch(() => undefined);
  };
  audio.onerror = fallback;
  audio.onended = null;
  try {
    audio.pause();
  } catch {
    /* ignore */
  }
  audio.src = wordPronunciationUrl(content);
  // Remote short clips ignore exotic rates; keep near 1 for intelligibility.
  audio.playbackRate = rate >= 0.85 && rate <= 1.15 ? rate : 1;
  void audio.play().then(() => {
    if (token !== vocabClipPlayToken) {
      try {
        audio.pause();
      } catch {
        /* ignore */
      }
    }
  }).catch(fallback);
}

let vocabClipRaf = 0;

function stopVocabClipMonitor(): void {
  if (vocabClipRaf) {
    cancelAnimationFrame(vocabClipRaf);
    vocabClipRaf = 0;
  }
}

function startVocabClipMonitor(audio: HTMLAudioElement, token: number): void {
  stopVocabClipMonitor();
  const tick = () => {
    if (token !== vocabClipPlayToken || audio.paused) {
      vocabClipRaf = 0;
      return;
    }
    if (!audio.seeking && vocabClipStopAt !== null && audio.currentTime >= vocabClipStopAt) {
      audio.pause();
      vocabClipStopAt = null;
      vocabClipRaf = 0;
      return;
    }
    vocabClipRaf = requestAnimationFrame(tick);
  };
  vocabClipRaf = requestAnimationFrame(tick);
}

export function stopVocabClipAudio(): void {
  vocabClipPlayToken++;
  vocabClipStopAt = null;
  stopVocabClipMonitor();
  if (vocabClipAudio && !vocabClipAudio.paused) {
    vocabClipAudio.pause();
  }
}

export function preloadVocabEntryAudio(
  item: Pick<VocabEntry, "audioUrl">,
): void {
  if (!item.audioUrl || typeof window === "undefined") return;
  const resolved = resolveMediaUrl(item.audioUrl);
  const targetHref = new URL(resolved, window.location.origin).href;
  if (!vocabClipAudio) {
    vocabClipAudio = new Audio();
    vocabClipAudio.preload = "auto";
  }
  if (vocabClipAudio.src !== targetHref) {
    vocabClipAudio.src = resolved;
    vocabClipAudio.load();
  }
}

export function playVocabEntryAudio(
  item: Pick<VocabEntry, "audioText" | "exampleAudio" | "sentence" | "word" | "audioUrl" | "audioStartSec" | "audioEndSec" | "entryType">,
  rate = 1.0,
  fallbackText?: string,
): void {
  const textFallback =
    fallbackText ||
    (item.entryType === "sentence"
      ? item.word
      : item.exampleAudio || item.sentence || item.audioText || item.word);
  if (!item.audioUrl || typeof window === "undefined") {
    speakVocabText(textFallback, rate);
    return;
  }

  stopBrowserSpeech();
  stopVocabClipMonitor();
  vocabClipStopAt = null;
  const token = ++vocabClipPlayToken;
  const resolved = resolveMediaUrl(item.audioUrl);
  const targetHref = new URL(resolved, window.location.origin).href;

  if (!vocabClipAudio) {
    vocabClipAudio = new Audio();
    vocabClipAudio.preload = "auto";
  }

  const audio = vocabClipAudio;
  const startSec = Math.max(0, Number(item.audioStartSec ?? 0));
  const endSec = Number.isFinite(item.audioEndSec) ? Number(item.audioEndSec) : null;

  const startMonitoring = () => {
    if (token !== vocabClipPlayToken) return;
    audio.muted = false;
    audio.playbackRate = rate;
    vocabClipStopAt = endSec;
    if (audio.paused) {
      void audio.play().catch(() => undefined);
    }
    startVocabClipMonitor(audio, token);
  };

  if (audio.src !== targetHref) {
    audio.pause();
    audio.muted = true;
    audio.src = resolved;
    audio.addEventListener(
      "loadedmetadata",
      () => {
        if (token !== vocabClipPlayToken) return;
        if (startSec > 0.05) {
          audio.currentTime = startSec;
        }
        startMonitoring();
      },
      { once: true },
    );
    audio.addEventListener(
      "error",
      () => {
        if (token === vocabClipPlayToken) {
          audio.muted = false;
          speakVocabText(textFallback, rate);
        }
      },
      { once: true },
    );
    audio.load();
    void audio.play().catch(() => undefined);
  } else if (audio.readyState >= 1) {
    audio.muted = false;
    audio.playbackRate = rate;
    if (Math.abs(audio.currentTime - startSec) > 0.08) {
      audio.currentTime = startSec;
    }
    startMonitoring();
  } else {
    audio.addEventListener(
      "loadedmetadata",
      () => {
        if (token !== vocabClipPlayToken) return;
        if (startSec > 0.05) {
          audio.addEventListener("seeked", startMonitoring, { once: true });
          audio.currentTime = startSec;
        } else {
          startMonitoring();
        }
      },
      { once: true },
    );
    void audio.play().catch(() => undefined);
  }
}

const BOOKMARK_KEY = "english:vocab-bookmarked-v1";
const MASTERED_KEY = "english:vocab-mastered-v1";
const SPEED_KEY = "english:vocab-speed-v1";
const MODE_KEY = "english:vocab-mode-v1";

function readSet(key: string): Set<string> {
  try {
    const raw = workspaceStorage.getItem(key);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

export function loadVocabProgress() {
  const speedRaw = Number(workspaceStorage.getItem(SPEED_KEY) || "1");
  const modeRaw = workspaceStorage.getItem(MODE_KEY);
  const knownSpeeds = [0.75, 0.8, 0.9, 1, 1.2, 1.25, 1.5];
  return {
    bookmarked: readSet(BOOKMARK_KEY),
    mastered: readSet(MASTERED_KEY),
    speed: knownSpeeds.some((rate) => Math.abs(rate - speedRaw) < 0.02) ? speedRaw : 1,
    mode: (modeRaw === "word" || modeRaw === "phrase" || modeRaw === "sentence"
      ? modeRaw
      : "word") as VocabMode,
  };
}

function notifyStatsUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("workspace:stats-updated"));
  }
}

export function saveVocabBookmarks(ids: Set<string>): void {
  workspaceStorage.setItem(BOOKMARK_KEY, JSON.stringify([...ids]));
  notifyStatsUpdated();
}

export function saveVocabMastered(ids: Set<string>): void {
  workspaceStorage.setItem(MASTERED_KEY, JSON.stringify([...ids]));
  notifyStatsUpdated();
}

export function saveVocabSpeed(speed: number): void {
  workspaceStorage.setItem(SPEED_KEY, String(speed));
}
