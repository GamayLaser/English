import { resolveMediaUrl } from "../media/mediaUrl";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";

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
};

export type NovelChapterContent = {
  id: string;
  volumeId: string;
  title: string;
  wordCount: number;
  story: string;
  studyGuide: string;
  /** Chapter audio, e.g. /novels/vol-1/001-The-Red-Bike.mp3 */
  audioUrl?: string;
  audioDurationSec?: number;
  alignment?: string;
  /** One cue per story paragraph, in the same order. */
  cues?: NovelCue[];
};

const LAST_NOVEL_CHAPTER_KEY = "english:last-novel-chapter-v1";
const CHAPTER_CACHE = new Map<string, NovelChapterContent>();
let indexCache: NovelIndex | null = null;
const BOOK_CHAPTER_PREFIX = /^Book (?:One|Two|Three|Four|Five) · Chapter \d+:\s*/i;

function stripBookChapterPrefix(title: string): string {
  return title.replace(BOOK_CHAPTER_PREFIX, "").trim() || title;
}

export async function loadNovelIndex(): Promise<NovelIndex> {
  if (indexCache) return indexCache;
  const res = await fetch("/novel-data/index.json");
  if (!res.ok) throw new Error("无法加载小说目录");
  const data = (await res.json()) as NovelIndex;
  const volumes = await Promise.all(data.volumes.map(async (volume) => {
    if (volume.chapters?.length) return volume;
    if (!volume.file) return { ...volume, chapters: [] };
    const fileRes = await fetch(`/novel-data/${volume.file}`);
    if (!fileRes.ok) throw new Error("无法加载分册目录");
    const body = (await fileRes.json()) as { chapters?: NovelChapterMeta[] };
    return { ...volume, chapters: body.chapters ?? [] };
  }));
  for (const volume of volumes) {
    for (const chapter of volume.chapters) {
      chapter.title = stripBookChapterPrefix(chapter.title);
    }
  }
  indexCache = { volumes };
  return indexCache;
}

export async function loadNovelChapter(file: string): Promise<NovelChapterContent> {
  const cached = CHAPTER_CACHE.get(file);
  if (cached) return cached;
  const res = await fetch(`/novel-data/chapters/${file}`);
  if (!res.ok) throw new Error("无法加载章节内容");
  const data = (await res.json()) as NovelChapterContent;
  data.title = stripBookChapterPrefix(data.title);
  if (data.audioUrl) data.audioUrl = resolveMediaUrl(data.audioUrl);
  CHAPTER_CACHE.set(file, data);
  return data;
}

export function loadLastNovelChapterId(): string | null {
  return workspaceStorage.getItem(LAST_NOVEL_CHAPTER_KEY);
}

export function saveLastNovelChapterId(id: string): void {
  workspaceStorage.setItem(LAST_NOVEL_CHAPTER_KEY, id);
}
