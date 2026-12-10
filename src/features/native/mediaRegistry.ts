/** Tracks every HTML media element that can hold Android audio focus, including off-DOM `new Audio()`. */
type MediaBag = { media: Set<HTMLMediaElement> };
const root = globalThis as typeof globalThis & { __cadenceMediaBag?: MediaBag };
const bag: MediaBag = root.__cadenceMediaBag ?? (root.__cadenceMediaBag = { media: new Set() });

function isMediaLike(el: unknown): el is HTMLMediaElement {
  return !!el && typeof el === "object" && typeof (el as HTMLMediaElement).pause === "function";
}

export function registerPlaybackMedia(el: HTMLMediaElement | null | undefined): void {
  if (!isMediaLike(el)) return;
  bag.media.add(el);
}

export function unregisterPlaybackMedia(el: HTMLMediaElement | null | undefined): void {
  if (!el) return;
  bag.media.delete(el);
}

export function registeredPlaybackMedia(): HTMLMediaElement[] {
  return [...bag.media].filter((el) => {
    if (isMediaLike(el)) return true;
    bag.media.delete(el);
    return false;
  });
}

/** Pause + mute every registered player and every DOM audio/video. Returns whether all are paused. */
export function silenceAllWebMedia(): { paused: boolean; position: number; rate: number } {
  const seen = new Set<HTMLMediaElement>();
  const pick: { best: HTMLMediaElement | null } = { best: null };
  const consider = (el: HTMLMediaElement | null | undefined) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    if (!pick.best || !el.paused) pick.best = el;
    try {
      el.pause();
      el.muted = true;
    } catch {}
  };
  for (const el of registeredPlaybackMedia()) consider(el);
  if (typeof document !== "undefined") {
    document.querySelectorAll("audio,video").forEach((node) => consider(node as HTMLMediaElement));
  }
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  } catch {}
  return {
    paused: [...seen].every((el) => el.paused),
    position: pick.best ? pick.best.currentTime : 0,
    rate: pick.best ? pick.best.playbackRate : 1,
  };
}

export function unmuteRegisteredMedia(): void {
  for (const el of registeredPlaybackMedia()) {
    try {
      el.muted = false;
    } catch {}
  }
  if (typeof document !== "undefined") {
    document.querySelectorAll("audio,video").forEach((node) => {
      try {
        (node as HTMLMediaElement).muted = false;
      } catch {}
    });
  }
}
