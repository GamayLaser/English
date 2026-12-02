/** Shared keyboard behavior for the novel, podcast and show players. */

export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

/** Move the playhead by a few seconds. Returns false when there is nothing to seek. */
export function nudgeMediaTime(media: HTMLMediaElement | null, deltaSec: number): boolean {
  if (!media || !Number.isFinite(media.duration) || media.duration <= 0) return false;
  const next = Math.min(Math.max(0, media.currentTime + deltaSec), Math.max(0, media.duration - 0.05));
  media.currentTime = next;
  return true;
}

export const MEDIA_SHORTCUT_HINT = "方向键 5 秒 · [ ] 上一句 / 下一句 · S 倍速 · 空格播放";
