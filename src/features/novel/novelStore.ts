import { contentFetch } from "../data/contentFetch";
import { resolveMediaUrl } from "../media/mediaUrl";
import { loadStoredPlaybackRate } from "../media/playbackRates";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";
import { READING_FONT_SIZES } from "../reading/typography";

export type NovelChapterMeta = {
  id: string;
  file: string;
  title: string;
  wordCount: number;
  estimatedMinutes?: number;
  volumeTitle?: string;
  chapterIndex?: number;
};

export type NovelVolumeMeta = {
  id: string;
  name: string;
  chapters: NovelChapterMeta[];
  file?: string;
};

export type NovelIndex = {
  volumes: NovelVolumeMeta[];
};

export type NovelCue = {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  text: string;
  paragraphIndex?: number;
};

export type NovelChapterContent = {
  id: string;
  volumeId: string;
  title: string;
  titleZh?: string;
  wordCount: number;
  story: string;
  zhParagraphs?: string[];
  studyGuide: string;
  /** Chapter audio, e.g. /novels/vol-1/001-The-Red-Bike.mp3 */
  audioUrl?: string;
  audioDurationSec?: number;
  alignment?: string;
  cueGranularity?: "sentence";
  /** Paragraph cues by default; sentence cues opt in through cueGranularity. */
  cues?: NovelCue[];
};

export const DEFAULT_NOVEL_CHAPTER_ID = "vol-1/001-The-Red-Bike";

const LAST_NOVEL_CHAPTER_KEY = "english:last-novel-chapter-v1";
const NOVEL_FONT_IDX_KEY = "english:novel-font-idx-v1";
const NOVEL_RATE_KEY = "english:novel-rate-v1";
const NOVEL_SHOW_ZH_KEY = "english:novel-show-zh-v1";
const NOVEL_INDEX_CACHE_KEY = "novel:index-cache-v4";
const NOVEL_LAST_CHAPTER_CACHE_KEY = "novel:last-chapter-cache-v4";
const CHAPTER_CACHE = new Map<string, NovelChapterContent>();
const CHAPTER_PROMISES = new Map<string, Promise<NovelChapterContent>>();
// Bust HTTP caches together with the revised text and matching audio timelines.
const NOVEL_DATA_REVISION = "20261207-title-zh-v2";
let indexCache: NovelIndex | null = null;
let indexPromise: Promise<NovelIndex> | null = null;
const BOOK_CHAPTER_PREFIX = /^Book (?:One|Two|Three|Four|Five|Six) · Chapter \d+:\s*/i;

const ENGLISH_VOLUME_NAMES: Record<string, string> = {
  "vol-1": "Book One · The Red Bike",
  "vol-2": "Book Two · Prove It to You",
  "vol-3": "Book Three · Leaving River Street",
  "vol-4": "Book Four · No Way Back",
  "vol-5": "Book Five · Our Own Home",
  "vol-6": "Book Six",
};

function stripBookChapterPrefix(title: string): string {
  return title.replace(BOOK_CHAPTER_PREFIX, "").trim() || title;
}

export function getEnglishVolumeName(volumeId: string, fallback = ""): string {
  return ENGLISH_VOLUME_NAMES[volumeId] ?? fallback;
}

export function novelChapterFileFromId(chapterId: string): string {
  if (/^vol-\d+\/[^/]+$/i.test(chapterId)) return `${chapterId}.json`;
  return `${DEFAULT_NOVEL_CHAPTER_ID}.json`;
}

export function readCachedNovelIndex(): NovelIndex | null {
  if (indexCache) return indexCache;
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(NOVEL_INDEX_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NovelIndex;
    if (parsed?.volumes?.length) {
      indexCache = parsed;
      return parsed;
    }
  } catch {
    // Ignore invalid cache.
  }
  return null;
}

export function readCachedLastChapter(expectedId?: string | null): NovelChapterContent | null {
  const targetId = expectedId || DEFAULT_NOVEL_CHAPTER_ID;
  const cachedByFile = CHAPTER_CACHE.get(novelChapterFileFromId(targetId));
  if (cachedByFile) return cachedByFile;
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(NOVEL_LAST_CHAPTER_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as NovelChapterContent;
    if (!data?.id || !data.story || data.id !== targetId) return null;
    data.title = stripBookChapterPrefix(data.title);
    if (data.audioUrl) data.audioUrl = resolveMediaUrl(data.audioUrl);
    CHAPTER_CACHE.set(novelChapterFileFromId(data.id), data);
    return data;
  } catch {
    return null;
  }
}

export function saveCachedLastChapter(data: NovelChapterContent): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(NOVEL_LAST_CHAPTER_CACHE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors.
  }
}

export async function loadNovelIndex(): Promise<NovelIndex> {
  if (indexCache) return indexCache;
  if (!indexPromise) {
    indexPromise = (async () => {
      const res = await contentFetch(`/novel-data/index.json?v=${NOVEL_DATA_REVISION}`);
      if (!res.ok) throw new Error("无法加载小说目录");
      const data = (await res.json()) as NovelIndex;
      const volumes = await Promise.all(data.volumes.map(async (volume) => {
        if (volume.chapters?.length) return volume;
        if (!volume.file) return { ...volume, chapters: [] };
        const fileRes = await contentFetch(`/novel-data/${volume.file}?v=${NOVEL_DATA_REVISION}`);
        if (!fileRes.ok) throw new Error("无法加载分册目录");
        const body = (await fileRes.json()) as { chapters?: NovelChapterMeta[] };
        return { ...volume, chapters: body.chapters ?? [] };
      }));
      for (const volume of volumes) {
        volume.name = getEnglishVolumeName(volume.id, volume.name);
        for (const chapter of volume.chapters) {
          chapter.title = stripBookChapterPrefix(chapter.title);
          if (chapter.volumeTitle) {
            chapter.volumeTitle = getEnglishVolumeName(volume.id, chapter.volumeTitle);
          }
        }
      }
      const next = { volumes };
      indexCache = next;
      try {
        localStorage.setItem(NOVEL_INDEX_CACHE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors.
      }
      return next;
    })().catch((err) => {
      indexPromise = null;
      throw err;
    });
  }
  return indexPromise;
}

export async function loadNovelChapter(file: string): Promise<NovelChapterContent> {
  const cached = CHAPTER_CACHE.get(file);
  if (cached) return cached;
  let pending = CHAPTER_PROMISES.get(file);
  if (!pending) {
    pending = contentFetch(`/novel-data/chapters/${file}?v=${NOVEL_DATA_REVISION}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("无法加载章节内容");
        const data = (await res.json()) as NovelChapterContent;
        data.title = stripBookChapterPrefix(data.title);
        if (data.audioUrl) data.audioUrl = resolveMediaUrl(data.audioUrl);
        CHAPTER_CACHE.set(file, data);
        return data;
      })
      .finally(() => {
        CHAPTER_PROMISES.delete(file);
      });
    CHAPTER_PROMISES.set(file, pending);
  }
  return pending;
}

export function prefetchNovelChapter(file: string | undefined): void {
  if (!file || CHAPTER_CACHE.has(file) || CHAPTER_PROMISES.has(file)) return;
  if (typeof navigator !== "undefined") {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData || conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") return;
  }
  void loadNovelChapter(file).catch(() => undefined);
}

export function loadLastNovelChapterId(): string | null {
  return workspaceStorage.getItem(LAST_NOVEL_CHAPTER_KEY);
}

export function saveLastNovelChapterId(id: string): void {
  workspaceStorage.setItem(LAST_NOVEL_CHAPTER_KEY, id);
}

export function loadNovelFontIdx(): number {
  const raw = Number(workspaceStorage.getItem(NOVEL_FONT_IDX_KEY));
  return Number.isInteger(raw) && raw >= 0 && raw < READING_FONT_SIZES.length ? raw : 0;
}

export function saveNovelFontIdx(idx: number): void {
  workspaceStorage.setItem(NOVEL_FONT_IDX_KEY, String(idx));
}

export function loadNovelRate(): number {
  return loadStoredPlaybackRate(workspaceStorage, NOVEL_RATE_KEY);
}

export function saveNovelRate(rate: number): void {
  workspaceStorage.setItem(NOVEL_RATE_KEY, String(rate));
}

export function loadNovelShowZh(): boolean {
  return workspaceStorage.getItem(NOVEL_SHOW_ZH_KEY) === "1";
}

export function saveNovelShowZh(show: boolean): void {
  workspaceStorage.setItem(NOVEL_SHOW_ZH_KEY, show ? "1" : "0");
}
