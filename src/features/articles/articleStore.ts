import { resolveMediaUrl } from "../media/mediaUrl";
import { loadStoredPlaybackRate } from "../media/playbackRates";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";
import { ARTICLE_DATA_REVISION } from "./revision";

export type ArticleMeta = {
  id: string;
  number: number;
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

function withAudio<T extends ArticleMeta>(article: T): T {
  return { ...article, audioUrl: resolveMediaUrl(article.audioUrl) || article.audioUrl };
}

export async function loadArticleIndex(): Promise<ArticleIndex> {
  if (indexCache) return indexCache;
  if (!indexPromise) {
    indexPromise = fetch(`/article-data/index.json?v=${ARTICLE_DATA_REVISION}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("无法加载文章目录");
        const data = (await res.json()) as ArticleIndex;
        data.articles = (data.articles ?? []).map(withAudio);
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

export async function loadArticle(file: string): Promise<ArticleContent> {
  const cached = ARTICLE_CACHE.get(file);
  if (cached) return cached;
  let pending = ARTICLE_PROMISES.get(file);
  if (!pending) {
    pending = fetch(`/article-data/articles/${file}?v=${ARTICLE_DATA_REVISION}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("无法加载这篇文章");
        const data = withAudio((await res.json()) as ArticleContent);
        ARTICLE_CACHE.set(file, data);
        return data;
      })
      .finally(() => {
        ARTICLE_PROMISES.delete(file);
      });
    ARTICLE_PROMISES.set(file, pending);
  }
  return pending;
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
