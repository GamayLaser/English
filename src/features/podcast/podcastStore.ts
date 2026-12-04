import { resolveMediaUrl } from "../media/mediaUrl";
import { PLAYBACK_RATES } from "../media/playbackRates";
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
export const PODCAST_DATA_REVISION = "20261204-bilingual-1";

const LAST_PODCAST_KEY = "english:last-podcast-ep-v1";
const COMPLETED_PODCASTS_KEY = "english:completed-podcasts-v1";
const PODCAST_FONT_IDX_KEY = "english:podcast-font-idx-v1";
const PODCAST_RATE_KEY = "english:podcast-rate-v1";
const PODCAST_SHOW_ZH_KEY = "english:podcast-show-zh-v1";
const PODCAST_INDEX_CACHE_KEY = "podcast:index-cache-v2";
const PODCAST_LAST_EP_CACHE_KEY = "podcast:last-ep-cache-v3";
const EPISODE_CACHE = new Map<string, PodcastEpisodeContent>();
const EPISODE_PROMISES = new Map<string, Promise<PodcastEpisodeContent>>();
let indexCache: PodcastIndex | null = null;
let indexPromise: Promise<PodcastIndex> | null = null;

export function podcastFileFromId(id: string): string {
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

export async function loadPodcastIndex(): Promise<PodcastIndex> {
  if (indexCache) return indexCache;
  if (!indexPromise) {
    indexPromise = fetch(`/podcast-data/index.json?v=${PODCAST_DATA_REVISION}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("无法加载播客目录");
        const data = (await res.json()) as PodcastIndex;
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
    pending = Promise.all([
      fetch(`/podcast-data/episodes/${file}?v=${PODCAST_DATA_REVISION}`),
      fetch(`/podcast-data/cues/${file}?v=${PODCAST_DATA_REVISION}`),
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
    EPISODE_PROMISES.set(file, pending);
  }
  return pending;
}

export function prefetchPodcastEpisode(file: string | undefined): void {
  if (!file || EPISODE_CACHE.has(file) || EPISODE_PROMISES.has(file)) return;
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
  const raw = Number(workspaceStorage.getItem(PODCAST_RATE_KEY));
  return PLAYBACK_RATES.some((r) => Math.abs(r - raw) < 0.02) ? raw : 1;
}

export function savePodcastRate(rate: number): void {
  workspaceStorage.setItem(PODCAST_RATE_KEY, String(rate));
}

export function loadPodcastShowZh(): boolean {
  return workspaceStorage.getItem(PODCAST_SHOW_ZH_KEY) !== "0";
}

export function savePodcastShowZh(show: boolean): void {
  workspaceStorage.setItem(PODCAST_SHOW_ZH_KEY, show ? "1" : "0");
}
