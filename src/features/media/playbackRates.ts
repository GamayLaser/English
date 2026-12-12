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

/** Keep a media element's playbackRate in sync with React state (re-applied when the source changes). */
export function useApplyPlaybackRate(ref: RefObject<HTMLMediaElement | null>, rate: number, sourceKey?: unknown) {
  useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate;
  }, [ref, rate, sourceKey]);
}
