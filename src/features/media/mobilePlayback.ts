import { releaseSleepMedia, sleepAfterTrack, watchSleepMedia, timerMode } from "./sleepTimer";
import { flushPlaybackPosition, rememberPlaybackPosition } from "./playbackProgress";

type NextTrack = MobileTrack & { src: string };
export type MobileTrack = { title: string; route: string; progressKey: string; next?: () => Promise<NextTrack | null> };

// Reuse the page's ordering, including series boundaries, without preloading the entire library.
export function nextInQueue<T extends {id:string;title:string}>(
  items: readonly T[], index: number, routePrefix: string, keyPrefix: string,
  getSource: (item:T) => Promise<string | null | undefined>,
): MobileTrack["next"] {
  const item = items[index+1];
  if (index < 0 || !item) return;
  return async () => {
    const src = await getSource(item);
    return src ? {
      title:item.title, src, route:routePrefix + encodeURIComponent(item.id), progressKey:keyPrefix + item.id,
      next:nextInQueue(items,index+1,routePrefix,keyPrefix,getSource),
    } : null;
  };
}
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
  releaseSleepMedia(media);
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
    if (media.paused && !media.ended) void media.play().catch(() => { if (isMiniMedia(media)) changed(); });
  });
  const save = () => rememberPlaybackPosition(track.progressKey, media.currentTime);
  const changed = () => {
    if (!isMiniMedia(media) && player) return;
    if (media.error) closeMini();
    else if (!media.ended) update({ media, track, playing: !media.paused });
  };
  const advance = async () => {
    save();
    flushPlaybackPosition();
    if (sleepAfterTrack(media) || !track.next) { closeMini(); return; }
    const timed = !!timerMode();
    const rate = media.playbackRate;
    const previous = track;
    const next = await track.next().catch(() => null);
    if (player?.track !== previous || !media.ended) return;
    if (!next || (timed && !timerMode())) { closeMini(); return; }
    track = next;
    media.src = next.src;
    media.defaultPlaybackRate = rate;
    media.playbackRate = rate;
    watchSleepMedia(media, track.progressKey);
    if (timed && !timerMode()) { closeMini(); return; }
    update({media,track,playing:true});
    void media.play().catch(() => { if (player?.track === next) changed(); });
  };
  media.addEventListener("ended",advance);
  const events = ["play", "pause", "error"];
  events.forEach(event => media.addEventListener(event, changed));
  media.addEventListener("timeupdate", save);
  detach = () => {
    media.removeEventListener("ended",advance);
    events.forEach(event => media.removeEventListener(event, changed));
    media.removeEventListener("timeupdate", save);
    holder.remove();
    save();
    flushPlaybackPosition();
  };
  changed();
}

export function attachPageMedia(media: HTMLMediaElement, track: MobileTrack, restore: (playing: boolean, rate: number) => void) {
  const start = () => {
    stopOtherMiniMedia(media);
    watchSleepMedia(media,track.progressKey);
  };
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
    queueMicrotask(() => { if (!isMiniMedia(media)) releaseSleepMedia(media); });
    media.removeEventListener("loadedmetadata", resume);
  };
}
