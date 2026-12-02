/** Shared playback speeds for novels, podcasts, shows and vocab audio. */
export const PLAYBACK_RATES: number[] = [0.75, 0.9, 1, 1.25, 1.5];

export function nextPlaybackRate(current: number): number {
  const index = PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - current) < 0.02);
  return PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length];
}
