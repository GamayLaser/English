import { flushPlaybackPosition, rememberPlaybackPosition } from "./playbackProgress";

export type MobileTrack = { title: string; route: string; progressKey: string };
type Player = { media: HTMLMediaElement; track: MobileTrack; playing: boolean };
let player: Player | null = null;
let detach: (() => void) | undefined;
const listeners = new Set<() => void>();

export function subscribeMini(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getMini = () => player;
export const isMiniMedia = (media: HTMLMediaElement) => player?.media === media;

function update(next: Player | null) {
  player = next;
  listeners.forEach(listener => listener());
}

export function closeMini() {
  if (!player) return;
  const { media } = player;
  detach?.();
  detach = undefined;
  update(null);
  media.pause();
}

export function stopOtherMiniMedia(media: HTMLMediaElement) {
  if (!isMiniMedia(media)) closeMini();
}

// Keep the actual page media element, including its buffered data and playback rate.
export function minimize(media: HTMLMediaElement, track: MobileTrack) {
  if (media.paused || media.ended || isMiniMedia(media)) return;
  closeMini();
  // Keep DOM media connected across route changes. Browsers pause removed video
  // and audio nodes at the next stable state.
  const holder = document.createElement("div");
  holder.hidden = true;
  queueMicrotask(() => {
    if (!isMiniMedia(media) || media.isConnected) return;
    document.body.append(holder);
    holder.append(media);
    if (media.paused && !media.ended) void media.play().catch(changed);
  });
  const save = () => rememberPlaybackPosition(track.progressKey, media.currentTime);
  const changed = () => {
    if (media.ended || media.error) closeMini();
    else update({ media, track, playing: !media.paused });
  };
  const events = ["play", "pause", "ended", "error"];
  events.forEach(event => media.addEventListener(event, changed));
  media.addEventListener("timeupdate", save);
  detach = () => {
    events.forEach(event => media.removeEventListener(event, changed));
    media.removeEventListener("timeupdate", save);
    holder.remove();
    save();
    flushPlaybackPosition();
  };
  changed();
}

export function attachPageMedia(media: HTMLMediaElement, track: MobileTrack, restore: (playing: boolean, rate: number) => void) {
  const start = () => stopOtherMiniMedia(media);
  media.addEventListener("play", start);
  const previous = player;
  function resume() {
    if (!previous || !isMiniMedia(previous.media)) return;
    const { currentTime, playbackRate, paused } = previous.media;
    closeMini();
    media.currentTime = currentTime;
    media.playbackRate = playbackRate;
    restore(!paused, playbackRate);
    if (!paused) void media.play().catch(() => restore(false, playbackRate));
  }
  if (previous && previous.track.route === track.route) {
    if (media.readyState >= 1) resume();
    else media.addEventListener("loadedmetadata", resume, { once: true });
  }
  return () => {
    media.removeEventListener("play", start);
    media.removeEventListener("loadedmetadata", resume);
  };
}
