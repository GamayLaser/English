import { resolveMediaUrl } from "../media/mediaUrl";
import { loadStoredPlaybackRate } from "../media/playbackRates";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";
import { isAndroidApp, resolveApiUrl } from "../native/nativeApp";
import { onlineFile } from "../data/contentFetch";
import type { PlaybackTrack } from "../native/backgroundPlaybackController";
import { ARTICLE_DATA_REVISION } from "./revision";

export type ArticleMeta = {
  id: string;
  number: number;
  genre?: string;
  publishedAt?: string;
  revision?: string;
  title: string;
  titleZh: string;
  category: string;
  level: string;
  wordRange: string;
  file: string;
  audioUrl: string;
  wordCount: number;
  durationSec: number;
};

export type ArticleCue = {
  id: string;
  paragraphIndex: number;
  startSec: number;
  endSec: number;
  text: string;
  zh?: string;
};

export type ArticleContent = ArticleMeta & {
  cues: ArticleCue[];
};

export type ArticleIndex = {
  articles: ArticleMeta[];
};

const LAST_KEY = "english:last-article-v1";
const COMPLETED_KEY = "english:completed-articles-v1";
const RATE_KEY = "english:article-rate-v1";
const SHOW_ZH_KEY = "english:article-show-zh-v1";

const ARTICLE_CACHE = new Map<string, ArticleContent>();
const ARTICLE_PROMISES = new Map<string, Promise<ArticleContent>>();
let indexCache: ArticleIndex | null = null;
let indexPromise: Promise<ArticleIndex> | null = null;

let lastChecked = 0;
export const ARTICLE_REFRESH_MS = 5 * 60_000;

function checkMeta(item: ArticleMeta) {
  if (!/^ART\d{4,}$/.test(item?.id) || item.file !== item.id + ".json" ||
      item.audioUrl !== "/article-data/audio/" + item.id + ".mp3" ||
      !Number.isFinite(item.number) || !Number.isFinite(item.wordCount) ||
      ![item.title, item.titleZh, item.category, item.level].every(v => typeof v === "string")) {
    throw new Error("文章目录格式异常");
  }
  const suffix = item.revision ? "?v=" + encodeURIComponent(item.revision) : "";
  return { ...item, audioUrl: resolveMediaUrl(item.audioUrl + suffix) };
}

async function readData<T>(path: string, parse: (value: any) => T, index = false): Promise<T> {
  const url = resolveApiUrl(path);
  let cache: Cache | undefined;
  try { cache = await globalThis.caches?.open("cadence-articles-1"); } catch { /* private browsing */ }
  const readCache = async () => {
    try {
      const hit = await cache?.match(url);
      if (hit) return parse(await hit.json());
    } catch { /* corrupt or evicted */ }
  };
  if (!index && path.includes("?v=")) {
    const previous = await readCache();
    if (previous) return previous;
  }
  try {
    if (navigator.onLine === false) throw new Error();
    const response = await onlineFile(url, index ? 5000 : 10000, undefined, true);
    const data = parse(await response.clone().json());
    void cache?.put(url, response).catch(() => {});
    return data;
  } catch {
    const previous = await readCache();
    if (previous) return previous;
    if (isAndroidApp()) {
      try {
        const local = await fetch(path.split("?")[0] + "?v=" + ARTICLE_DATA_REVISION);
        if (local.ok) return parse(await local.json());
      } catch { /* no copy in this build */ }
    }
    throw new Error(index ? "无法刷新文章目录，请检查网络" : "这篇文章尚未缓存，请联网重试");
  }
}

export function loadArticleIndex(force = false): Promise<ArticleIndex> {
  if (indexCache && !force && Date.now() - lastChecked < ARTICLE_REFRESH_MS) return Promise.resolve(indexCache);
  return indexPromise ??= readData("/article-data/index.json?feed=1", (data: ArticleIndex) => {
    if (!Array.isArray(data?.articles)) throw new Error();
    return { articles: data.articles.map(checkMeta) };
  }, true).then(data => {
    lastChecked = Date.now();
    indexCache = data;
    return data;
  }).finally(() => { indexPromise = null; });
}

export async function loadArticle(file: string): Promise<ArticleContent> {
  const meta = indexCache?.articles.find(row => row.file === file);
  if (!meta) throw new Error("请先刷新文章目录");
  const key = file + (meta.revision ? "?v=" + encodeURIComponent(meta.revision) : "?feed=1");
  const cached = ARTICLE_CACHE.get(key);
  if (cached) return cached;
  let pending = ARTICLE_PROMISES.get(key);
  if (!pending) {
    pending = readData("/article-data/articles/" + key, (data: ArticleContent) => {
      if (data?.id !== meta.id || data.revision !== meta.revision || !Array.isArray(data.cues) ||
          !data.cues.length || data.cues.some(cue => typeof cue.text !== "string" ||
            !Number.isFinite(cue.startSec) || !(cue.endSec > cue.startSec))) throw new Error();
      return { ...checkMeta(data), cues: data.cues };
    }).then(data => {
      if (ARTICLE_CACHE.size >= 20) ARTICLE_CACHE.delete(ARTICLE_CACHE.keys().next().value!);
      ARTICLE_CACHE.set(key, data);
      return data;
    }).finally(() => { ARTICLE_PROMISES.delete(key); });
    ARTICLE_PROMISES.set(key, pending);
  }
  return pending;
}

// Keep service snapshots small even after years of daily releases.
export function articlePlaylist(queue: ArticleMeta[], index: number) {
  const start = Math.max(0, index - 10);
  const tracks: PlaybackTrack[] = queue.slice(start, start + 80).map(item => ({
    id: item.id, title: item.title, subtitle: item.category, uri: item.audioUrl,
    remoteUrl: "/article-data/audio/" + item.id + ".mp3", route: "/articles?item=" + item.id,
    progressKey: "article:" + item.id, duration: item.durationSec,
  }));
  return { tracks, index: index - start };
}

export function loadLastArticleId(): string | null {
  return workspaceStorage.getItem(LAST_KEY);
}

export function saveLastArticleId(id: string): void {
  workspaceStorage.setItem(LAST_KEY, id);
}

export function loadCompletedArticleIds(): Set<string> {
  try {
    const raw = workspaceStorage.getItem(COMPLETED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as string[];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

export function saveCompletedArticleIds(ids: Set<string>): void {
  workspaceStorage.setItem(COMPLETED_KEY, JSON.stringify([...ids]));
}

export function loadArticleRate(): number {
  return loadStoredPlaybackRate(workspaceStorage, RATE_KEY);
}

export function saveArticleRate(rate: number): void {
  workspaceStorage.setItem(RATE_KEY, String(rate));
}

export function loadArticleShowZh(): boolean {
  const saved = workspaceStorage.getItem(SHOW_ZH_KEY);
  return saved == null ? true : saved === "1";
}

export function saveArticleShowZh(show: boolean): void {
  workspaceStorage.setItem(SHOW_ZH_KEY, show ? "1" : "0");
}

export function formatArticleLength(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  if (sec < 60) return `${Math.max(1, Math.round(sec))} 秒`;
  const minutes = Math.round(sec / 60);
  return `${minutes} 分钟`;
}
