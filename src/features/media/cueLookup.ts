export type TimedCue = {
  startSec: number;
  endSec: number;
};

/** Binary-search the cue covering `timeSec`, falling back safely if cues overlap or have gaps. */
export function findCueIndexAtTime<T extends TimedCue>(
  cues: readonly T[],
  timeSec: number,
  options?: { inclusiveEnd?: boolean },
): number {
  const len = cues.length;
  if (len === 0) return -1;
  const inclusiveEnd = options?.inclusiveEnd ?? true;
  let lo = 0;
  let hi = len - 1;
  let candidate = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].startSec <= timeSec) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (candidate < 0) return -1;
  const cue = cues[candidate];
  if (inclusiveEnd ? timeSec <= cue.endSec : timeSec < cue.endSec) {
    return candidate;
  }

  // If adjacent cues overlap slightly, check neighboring candidates before returning -1.
  for (let i = candidate - 1; i >= 0 && candidate - i <= 4; i -= 1) {
    const prev = cues[i];
    if (timeSec >= prev.startSec && (inclusiveEnd ? timeSec <= prev.endSec : timeSec < prev.endSec)) {
      return i;
    }
  }
  return -1;
}
