import { flushPlaybackPosition, rememberPlaybackPosition } from "./playbackProgress";
import { BackgroundPlayback, reportPlaybackError } from "../native/backgroundPlayback";
import { isAndroidApp } from "../native/nativeApp";

export type SleepMode = 0 | 10 | 20 | 30 | 60 | "end";
export const sleepOptions = [10, 20, 30, 60, "end"] as const;
let mode: SleepMode = 0;
let deadline = 0;
let timer: number | undefined;
let current: HTMLMediaElement | null = null;
let key = "";
let volume = 1;
let faded = false;
// A final timeupdate can fire just before ended. Remember expiration through both events.
const expired = new WeakSet<HTMLMediaElement>();
const listeners = new Set<() => void>();
export const subscribeTimer = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const timerMode = () => mode;
export const timerLabel = () => {
  if (!mode || mode === "end") return mode ? "结束时" : "定时";
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};
function restoreVolume() {
  if (current && faded) current.volume = volume;
  faded = false;
}
function release() {
  restoreVolume();
  current?.removeEventListener("timeupdate", tick);
  current = null;
  key = "";
}
export function watchSleepMedia(media: HTMLMediaElement, progressKey = "") {
  if (media.hasAttribute("data-native-clock")) return;
  expired.delete(media);
  if (media !== current) {
    current?.pause();
    release();
    current = media;
    media.addEventListener("timeupdate", tick);
  }
  key = progressKey;
  tick();
}
export function releaseSleepMedia(media: HTMLMediaElement) {
  if (current === media) release();
}
function tick() {
  if (!mode) return;
  const remaining = mode === "end" ? current && Number.isFinite(current.duration)
    ? (current.duration - current.currentTime) / current.playbackRate * 1000 : Infinity : deadline - Date.now();
  if (remaining <= 0 && mode !== "end") {
    if (current) {
      expired.add(current);
      current.pause();
      rememberPlaybackPosition(key, current.currentTime);
      flushPlaybackPosition();
    }
    // The native service has its own monotonic clock. Do not cancel its pending
    // pause if the browser timer wins the race by a fraction of a second.
    setSleepTimer(0, false);
    return;
  }
  if (current && remaining <= 10000) {
    if (!faded) volume = current.volume;
    faded = true;
    current.volume = Math.min(1, volume * Math.max(0, remaining) / 10000);
  } else restoreVolume();
  listeners.forEach(fn => fn());
}

export function setSleepTimer(next: SleepMode, notifyNative = true) {
  restoreVolume();
  window.clearInterval(timer);
  mode = next;
  deadline = typeof next === "number" && next ? Date.now() + next * 60000 : 0;
  if (mode) timer = window.setInterval(tick, isAndroidApp() ? 1000 : 250);
  if (isAndroidApp() && notifyNative) {
    void BackgroundPlayback.setSleepTimer({deadline, atEnd: next === "end"}).catch(error => {
      if (next) { setSleepTimer(0, false); reportPlaybackError(error); }
    });
  }
  listeners.forEach(fn => fn());
}

// Return true to suppress the next chapter, including when the page was throttled.
export function sleepAfterTrack(media: HTMLMediaElement) {
  if (media !== current) return false;
  const finished = expired.delete(media) || mode === "end" || (deadline > 0 && Date.now() >= deadline);
  if (finished && mode) setSleepTimer(0);
  release();
  return finished;
}

export function installSleepTimer() {
  let disposed = false;
  const wake = () => {
    tick();
    if (!isAndroidApp() || document.visibilityState !== "visible") return;
    const previous = deadline;
    const previousMode = mode;
    void BackgroundPlayback.getState().then(state => {
      if (disposed || previous !== deadline || previousMode !== mode) return;
      if (state.sleepAtEnd) setSleepTimer("end", false);
      else if (state.sleepRemainingMs && state.sleepRemainingMs > 0) {
        setSleepTimer(typeof mode === "number" && mode ? mode : sleepOptions.find((v): v is 10|20|30|60 => typeof v === "number" && v * 60000 >= state.sleepRemainingMs!) ?? 60, false);
        deadline = Date.now() + state.sleepRemainingMs;
        tick();
      } else if (mode && state.sleepRemainingMs === 0) setSleepTimer(0, false);
    }).catch(reportPlaybackError);
  };
  wake();
  document.addEventListener("visibilitychange", wake);
  const native = isAndroidApp() ? BackgroundPlayback.addListener("sleepExpired", () => {
    current?.pause();
    setSleepTimer(0, false);
  }) : null;
  return () => {
    disposed = true;
    document.removeEventListener("visibilitychange", wake);
    void native?.then(handle => handle.remove());
    if (mode) setSleepTimer(0);
    release();
  };
}
