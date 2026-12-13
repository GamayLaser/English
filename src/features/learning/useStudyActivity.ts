import { useEffect, useRef, useSyncExternalStore } from "react";
import { ActivityClock, type LearningModule } from "@shared/learning";
import { captureLearningOwner, isLearningOwnerCurrent, learningSnapshot, recordLearningEvent, registerLearningCapture, rememberLearningResume, subscribeLearning } from "./learningStore";

export const useLearningSnapshot = () => useSyncExternalStore(subscribeLearning, learningSnapshot, learningSnapshot);

export function useStudyActivity(options: { module: LearningModule; contentId: string; title: string; enabled?: boolean; background?: boolean; media?: () => HTMLMediaElement | null }) {
  const latest = useRef(options); latest.current = options;
  const { actorId, ready } = useLearningSnapshot();
  useEffect(() => {
    if (!ready || !options.contentId || !options.title) return;
    const owner = captureLearningOwner();
    rememberLearningResume(options.module, options.contentId, options.title);
    const clock = new ActivityClock(options, event => recordLearningEvent(event,owner));
    let previous: {time:number;wall:number} | null = null;
    const sample = () => {
      if (!isLearningOwnerCurrent(owner)) return;
      const current = latest.current;
      let active = current.enabled !== false && (current.background || document.visibilityState === "visible");
      const now = Date.now();
      if (current.media) {
        const media = current.media();
        if (!media || media.hasAttribute("data-native-clock") || media.paused || media.ended || media.seeking || media.readyState < 3) { active = false; previous = null; }
        else {
          if (previous) {
            const wall = (now-previous.wall)/1000;
            const moved = media.currentTime-previous.time;
            active = active && wall>0 && moved>0 && moved <= wall * Math.max(1,media.playbackRate) + .75;
          } else active = false;
          previous = {time:media.currentTime,wall:now};
        }
      }
      clock.sample(now,Boolean(active));
    };
    sample();
    const timer = window.setInterval(sample,1000);
    const stop = () => { clock.stop(); previous = null; };
    const visibility = () => { if(document.visibilityState!=="visible" && !latest.current.background) stop(); else sample(); };
    const unregister = registerLearningCapture(stop);
    document.addEventListener("visibilitychange",visibility);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange",visibility); unregister(); stop(); };
  }, [actorId,ready,options.module,options.contentId,options.title]);
}
