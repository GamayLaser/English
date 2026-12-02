import { resolveMediaUrl } from "../media/mediaUrl";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";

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
};

export type PodcastEpisodeContent = {
  id: string;
  number: number;
  title: string;
  audioUrl: string | null;
  wordCount: number;
  estimatedMinutes: number;
  paragraphs: string[];
  cues?: PodcastCue[];
};

const LAST_PODCAST_KEY = "english:last-podcast-ep-v1";
const COMPLETED_PODCASTS_KEY = "english:completed-podcasts-v1";
const EPISODE_CACHE = new Map<string, PodcastEpisodeContent>();
let indexCache: PodcastIndex | null = null;

export async function loadPodcastIndex(): Promise<PodcastIndex> {
  if (indexCache) return indexCache;
  const res = await fetch("/podcast-data/index.json");
  if (!res.ok) throw new Error("无法加载播客目录");
  const data = (await res.json()) as PodcastIndex;
  for (const episode of data.episodes) episode.audioUrl = resolveMediaUrl(episode.audioUrl) || null;
  indexCache = data;
  return indexCache;
}

export async function loadPodcastEpisode(file: string): Promise<PodcastEpisodeContent> {
  const cached = EPISODE_CACHE.get(file);
  if (cached) return cached;
  const [res, cueRes] = await Promise.all([
    fetch(`/podcast-data/episodes/${file}`),
    fetch(`/podcast-data/cues/${file}`),
  ]);
  if (!res.ok) throw new Error("无法加载播客文稿");
  const data = (await res.json()) as PodcastEpisodeContent;
  if (!data.cues?.length && cueRes.ok) data.cues = (await cueRes.json()) as PodcastCue[];
  data.audioUrl = resolveMediaUrl(data.audioUrl) || null;
  EPISODE_CACHE.set(file, data);
  return data;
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
