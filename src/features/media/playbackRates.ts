import { useEffect, type RefObject } from "react";

/** Shared playback speeds for novels, podcasts, shows and vocab audio. */
export const PLAYBACK_RATES: number[] = [0.75, 0.9, 1, 1.25, 1.5];

/** Snap any stored/restored value onto a supported speed (1× when unknown). */
export function normalizePlaybackRate(raw: unknown): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  const match = PLAYBACK_RATES.find((rate) => Math.abs(rate - value) < 0.02);
  return match ?? 1;
}

/** Next speed in the cycle. Tolerates float drift, so it never jumps back to the first entry by mistake. */
export function nextPlaybackRate(current: number): number {
  const index = PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - current) < 0.02);
  return PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length];
}

/** Read a persisted speed from a Storage-like object. */
export function loadStoredPlaybackRate(storage: { getItem(key: string): string | null }, key: string): number {
  try {
    const raw = storage.getItem(key);
    return raw === null ? 1 : normalizePlaybackRate(raw);
  } catch {
    return 1;
  }
}

/**
 * Browsers reset playbackRate to 1 when a new source loads, often after the first assignment.
 * Re-apply the chosen speed on each load and play event so the audible rate matches the label.
 */
export function bindPlaybackRate(media: HTMLMediaElement, getRate: () => number): () => void {
  const apply = () => {
    const rate = getRate();
    if (!Number.isFinite(rate) || rate <= 0) return;
    if (Math.abs(media.playbackRate - rate) > 0.02) media.playbackRate = rate;
  };
  apply();
  media.addEventListener("loadedmetadata", apply);
  media.addEventListener("canplay", apply);
  media.addEventListener("play", apply);
  media.addEventListener("playing", apply);
  media.addEventListener("ratechange", apply);
  return () => {
    media.removeEventListener("loadedmetadata", apply);
    media.removeEventListener("canplay", apply);
    media.removeEventListener("play", apply);
    media.removeEventListener("playing", apply);
    media.removeEventListener("ratechange", apply);
  };
}

/** Keep a media element's playbackRate in sync with React state (re-applied when the source changes). */
export function useApplyPlaybackRate(ref: RefObject<HTMLMediaElement | null>, rate: number, sourceKey?: unknown) {
  useEffect(() => {
    const media = ref.current;
    if (!media) return;
    return bindPlaybackRate(media, () => rate);
  }, [ref, rate, sourceKey]);
}
