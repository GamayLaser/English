import { contentFetch } from "../data/contentFetch";
import { resolveMediaUrl } from "../media/mediaUrl";
import { loadStoredPlaybackRate } from "../media/playbackRates";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";
import { READING_FONT_SIZES } from "../reading/typography";

export type PodcastEpisodeMeta = {
  id: string;
  number: number;
  title: string;
  file: string;
  audioUrl: string | null;
  size: number;
  wordCount: number;
  estimatedMinutes: number;
};

export type PodcastIndex = {
  episodes: PodcastEpisodeMeta[];
};

export function podcastVolumeId(episode: Pick<PodcastEpisodeMeta, 'id' | 'number'>): string {
  const source = episode.id.startsWith('englishpod-') ? 'englishpod' : 'podcast';
  return `${source}-vol-${Math.floor((episode.number - 1) / 20) * 20 + 1}`;
}

export function groupPodcastVolumes(episodes: PodcastEpisodeMeta[]) {
  const groups = new Map<string, { id: string; name: string; chapters: PodcastEpisodeMeta[] }>();
  for (const episode of episodes) {
    const id = podcastVolumeId(episode);
    let group = groups.get(id);
    if (!group) {
      const start = Math.floor((episode.number - 1) / 20) * 20 + 1;
      const source = episode.id.startsWith('englishpod-') ? 'EnglishPod 讲解' : '日常英语播客';
      group = { id, name: `${source} · 第 ${start}–${start + 19} 集`, chapters: [] };
      groups.set(id, group);
    }
    group.chapters.push(episode);
  }
  return [...groups.values()];
}

export type PodcastCue = {
  id: string;
  paragraphIndex: number;
  startSec: number;
  endSec: number;
  text: string;
  zh?: string;
};

export type PodcastEpisodeContent = {
  id: string;
  number: number;
  title: string;
  titleZh?: string;
  audioUrl: string | null;
  wordCount: number;
  estimatedMinutes: number;
  paragraphs: string[];
  zhParagraphs?: string[];
  cues?: PodcastCue[];
};

export const DEFAULT_PODCAST_ID = "ep-001";
export const PODCAST_DATA_REVISION = "20261210-podcast-zh-apk-1.3.2";

const LAST_PODCAST_KEY = "english:last-podcast-ep-v1";
const COMPLETED_PODCASTS_KEY = "english:completed-podcasts-v1";
const PODCAST_FONT_IDX_KEY = "english:podcast-font-idx-v1";
const PODCAST_RATE_KEY = "english:podcast-rate-v1";
const PODCAST_SHOW_ZH_KEY = "english:podcast-show-zh-v1";
const PODCAST_INDEX_CACHE_KEY = "podcast:index-cache-v4";
const PODCAST_LAST_EP_CACHE_KEY = "podcast:last-ep-cache-v5";
const EPISODE_CACHE = new Map<string, PodcastEpisodeContent>();
const EPISODE_PROMISES = new Map<string, Promise<PodcastEpisodeContent>>();
let indexCache: PodcastIndex | null = null;
let indexPromise: Promise<PodcastIndex> | null = null;

export function podcastFileFromId(id: string): string {
  if (/^englishpod-podcast-\d{4}$/.test(id)) return `${id}.json`;
  const m = /^ep-(\d+)$/i.exec(id);
  if (m) return `${m[1].padStart(3, "0")}.json`;
  return "001.json";
}

export function readCachedPodcastIndex(): PodcastIndex | null {
  if (indexCache) return indexCache;
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(PODCAST_INDEX_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PodcastIndex;
    if (parsed?.episodes?.length) {
      for (const ep of parsed.episodes) ep.audioUrl = resolveMediaUrl(ep.audioUrl) || null;
      indexCache = parsed;
      return parsed;
    }
  } catch {
    // Ignore invalid cache.
  }
  return null;
}

export function readCachedLastEpisode(expectedId?: string | null): PodcastEpisodeContent | null {
  const targetId = expectedId || DEFAULT_PODCAST_ID;
  const cached = EPISODE_CACHE.get(podcastFileFromId(targetId));
  if (cached) return cached;
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(PODCAST_LAST_EP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PodcastEpisodeContent;
    if (!parsed?.id || parsed.id !== targetId) return null;
    parsed.audioUrl = resolveMediaUrl(parsed.audioUrl) || null;
    EPISODE_CACHE.set(podcastFileFromId(parsed.id), parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedLastEpisode(ep: PodcastEpisodeContent): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PODCAST_LAST_EP_CACHE_KEY, JSON.stringify(ep));
  } catch {
    // Ignore storage quota errors.
  }
}

function shouldSkipPrefetch(): boolean {
  if (typeof navigator === "undefined") return true;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(conn?.saveData || conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g");
}

export async function loadPodcastIndex(): Promise<PodcastIndex> {
  if (indexCache) return indexCache;
  if (!indexPromise) {
    indexPromise = Promise.all([
      contentFetch(`/podcast-data/index.json?v=${PODCAST_DATA_REVISION}`),
      contentFetch(`/englishpod/podcasts.json?v=${PODCAST_DATA_REVISION}`).catch(() => null),
    ])
      .then(async ([res, englishPodRes]) => {
        if (!res.ok) throw new Error("无法加载播客目录");
        const data = (await res.json()) as PodcastIndex;
        if (englishPodRes?.ok && englishPodRes.headers.get('content-type')?.includes('json')) {
          const englishPod = await englishPodRes.json() as PodcastIndex;
          const existing = new Set(data.episodes.map(item => item.id));
          data.episodes.push(...englishPod.episodes.filter(item => !existing.has(item.id)));
        }
        try {
          localStorage.setItem(PODCAST_INDEX_CACHE_KEY, JSON.stringify(data));
        } catch {
          // Ignore storage quota errors.
        }
        for (const episode of data.episodes) episode.audioUrl = resolveMediaUrl(episode.audioUrl) || null;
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

export async function loadPodcastEpisode(file: string): Promise<PodcastEpisodeContent> {
  const cached = EPISODE_CACHE.get(file);
  if (cached) return cached;
  let pending = EPISODE_PROMISES.get(file);
  if (!pending) {
    if (/^englishpod-podcast-\d{4}\.json$/.test(file)) {
      pending = contentFetch(`/englishpod/podcasts/${file}?v=${PODCAST_DATA_REVISION}`)
        .then(async (res) => {
          if (!res.ok || !res.headers.get("content-type")?.includes("json")) {
            throw new Error("这期 EnglishPod 尚未通过制作检查。");
          }
          const data = (await res.json()) as PodcastEpisodeContent;
          data.audioUrl = resolveMediaUrl(data.audioUrl) || null;
          EPISODE_CACHE.set(file, data);
          return data;
        })
        .finally(() => {
          EPISODE_PROMISES.delete(file);
        });
    } else {
      pending = Promise.all([
        contentFetch(`/podcast-data/episodes/${file}?v=${PODCAST_DATA_REVISION}`),
        contentFetch(`/podcast-data/cues/${file}?v=${PODCAST_DATA_REVISION}`),
      ])
        .then(async ([res, cueRes]) => {
          if (!res.ok) throw new Error("无法加载播客文稿");
          const data = (await res.json()) as PodcastEpisodeContent;
          if (!data.cues?.length && cueRes.ok) data.cues = (await cueRes.json()) as PodcastCue[];
          data.audioUrl = resolveMediaUrl(data.audioUrl) || null;
          EPISODE_CACHE.set(file, data);
          return data;
        })
        .finally(() => {
          EPISODE_PROMISES.delete(file);
        });
    }
    EPISODE_PROMISES.set(file, pending);
  }
  return pending;
}

export function prefetchPodcastEpisode(file: string | undefined): void {
  if (!file || shouldSkipPrefetch() || EPISODE_CACHE.has(file) || EPISODE_PROMISES.has(file)) return;
  void loadPodcastEpisode(file).catch(() => undefined);
}

export function loadLastPodcastId(): string | null {
  return workspaceStorage.getItem(LAST_PODCAST_KEY);
}

export function saveLastPodcastId(id: string): void {
  workspaceStorage.setItem(LAST_PODCAST_KEY, id);
}

export function loadCompletedPodcastIds(): Set<string> {
  try {
    const raw = workspaceStorage.getItem(COMPLETED_PODCASTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as string[];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

export function saveCompletedPodcastIds(ids: Set<string>): void {
  workspaceStorage.setItem(COMPLETED_PODCASTS_KEY, JSON.stringify([...ids]));
}

export function loadPodcastFontIdx(): number {
  const raw = Number(workspaceStorage.getItem(PODCAST_FONT_IDX_KEY));
  return Number.isInteger(raw) && raw >= 0 && raw < READING_FONT_SIZES.length ? raw : 0;
}

export function savePodcastFontIdx(idx: number): void {
  workspaceStorage.setItem(PODCAST_FONT_IDX_KEY, String(idx));
}

export function loadPodcastRate(): number {
  return loadStoredPlaybackRate(workspaceStorage, PODCAST_RATE_KEY);
}

export function savePodcastRate(rate: number): void {
  workspaceStorage.setItem(PODCAST_RATE_KEY, String(rate));
}

export function loadPodcastShowZh(): boolean {
  return workspaceStorage.getItem(PODCAST_SHOW_ZH_KEY) === "1";
}

export function savePodcastShowZh(show: boolean): void {
  workspaceStorage.setItem(PODCAST_SHOW_ZH_KEY, show ? "1" : "0");
}
