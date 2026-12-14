import { useEffect, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { CloseIcon, navigationIcons } from "../../components/ui/navigationIcons";
import { BackgroundPlayback, allowedPlaybackRoute, playbackController, reportPlaybackError, stopPlayback } from "../native/backgroundPlayback";
import { isAndroidApp } from "../native/nativeApp";
import { SleepButton } from "./SleepButton";
import { setSleepTimer } from "./sleepTimer";
import { closeMini, getMini, subscribeMini } from "./mobilePlayback";

function subscribeNative(listener: () => void) {
  window.addEventListener("background-playback-state", listener);
  return () => window.removeEventListener("background-playback-state", listener);
}
const nativeSnapshot = () => playbackController.state;

export function MobileMiniPlayer() {
  const web = useSyncExternalStore(subscribeMini, getMini);
  const native = useSyncExternalStore(subscribeNative, nativeSnapshot);
  const android = isAndroidApp();
  const track = android ? native.items[native.index] : web?.track;
  const playing = android ? native.playing : web?.playing;
  useEffect(() => () => closeMini(), []);
  if (!track || !allowedPlaybackRoute(track.route) || (android && (native.ended || native.owner !== "native"))) return null;

  async function control(action: "play" | "pause" | "stop") {
    try {
      if (action === "stop") setSleepTimer(0);
      if (!android) {
        if (action === "stop") closeMini();
        else await web?.media[action]();
        return;
      }
      if (action === "stop") await stopPlayback();
      else {
        const next = await BackgroundPlayback.control({ sessionId: native.sessionId, index: native.index, action });
        playbackController.accept(next);
      }
      window.dispatchEvent(new Event("background-playback-state"));
    } catch (error) { reportPlaybackError(error); }
  }

  return (
    <div className="mx-auto flex h-14 max-w-xl items-center gap-1 border-b border-border-sub px-3">
      <Link to={track.route} aria-label={`返回播放 · ${track.title}`} className="flex h-11 min-w-0 flex-1 items-center gap-2">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-info-dim text-accent [&_svg]:size-5">{navigationIcons.listening}</span>
        <span className="truncate text-sm font-medium">{track.title}</span>
      </Link>
      <SleepButton route={track.route} />
      <button type="button" aria-label={playing ? "暂停播放" : "继续播放"} className="grid size-11 place-items-center text-accent" onClick={() => void control(playing ? "pause" : "play")}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d={playing ? "M5 4h5v16H5zm9 0h5v16h-5z" : "M6 3v18l15-9z"} /></svg>
      </button>
      <button type="button" aria-label="关闭播放" className="grid size-11 place-items-center text-muted-fg" onClick={() => void control("stop")}><CloseIcon size={17} /></button>
    </div>
  );
}
