import { SleepButton } from "../media/SleepButton";
import { watchSleepMedia, sleepAfterTrack, releaseSleepMedia } from "../media/sleepTimer";
import { closeMini } from "../media/mobilePlayback";
import { useEffect, useRef, useState } from "react";
import { SelectDropdown } from "../../components/ui";
import { EnglishButton } from "../../components/english/EnglishUi";
import type { ThemeColors } from "../../types";
import { resolveMediaUrl } from "../media/mediaUrl";
import { findCueIndexAtTime } from "../media/cueLookup";
import { isNonDictationIntroCue } from "../listening/dictationWords";
import { registerSpacebarMedia } from "../media/spacebarPlayback";
import { useStudyActivity } from "../learning/useStudyActivity";
import type { CourseLesson } from "./course";

export default function CourseAudio({
  lesson,
  c,
  transcript = true,
  onPlayingChange,
  showSleepTimer = true,
  showSpeedPicker = true,
  playbackRate: playbackRateProp,
  onPlaybackRateChange,
}: {
  lesson: CourseLesson;
  c: ThemeColors;
  transcript?: boolean;
  onPlayingChange?: (playing: boolean) => void;
  showSleepTimer?: boolean;
  showSpeedPicker?: boolean;
  playbackRate?: string;
  onPlaybackRateChange?: (rate: string) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const stopAt = useRef<number | null>(null);
  const generation = useRef(0);
  const [playbackRateInternal, setPlaybackRateInternal] = useState("1");
  const playbackRate = playbackRateProp ?? playbackRateInternal;
  const setPlaybackRate = (rate: string) => {
    if (onPlaybackRateChange) onPlaybackRateChange(rate);
    else setPlaybackRateInternal(rate);
  };
  const [active, setActive] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [showCuePicker, setShowCuePicker] = useState(false);
  const [error, setError] = useState("");
  const activeCues = transcript ? lesson.cues : lesson.cues.filter((cue) => !isNonDictationIntroCue(cue.text));
  useStudyActivity({ module: "listening", contentId: lesson.id, title: lesson.title, media: () => audioRef.current });
  const stop = () => { generation.current++; audioRef.current?.pause(); };
  const play = async (index?: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const request = ++generation.current;
    setError("");
    audio.pause();
    try {
      if (!audio.readyState) {
        await new Promise<void>((resolve, reject) => {
          const clear = () => { clearTimeout(timer); audio.removeEventListener("loadedmetadata", ready); audio.removeEventListener("error", fail); };
          const ready = () => { clear(); resolve(); };
          const fail = () => { clear(); reject(new Error("原录音加载失败，请检查媒体文件后重试。")); };
          const timer = window.setTimeout(fail, 15000);
          audio.addEventListener("loadedmetadata", ready, { once: true });
          audio.addEventListener("error", fail, { once: true });
          audio.load();
        });
      }
      if (request !== generation.current) return;
      if (index !== undefined && activeCues[index]) {
        audio.currentTime = activeCues[index].startSec;
        stopAt.current = activeCues[index].endSec;
        setActive(index);
      } else {
        stopAt.current = null;
        if (audio.ended || audio.currentTime >= lesson.duration - .05) audio.currentTime = 0;
      }
      await audio.play();
      if (request !== generation.current) return;
    } catch (reason) {
      if (request === generation.current) setError(reason instanceof Error ? reason.message : "播放失败，请重试。");
    }
  };
  const latest = useRef({ play, stop, playing }); latest.current = { play, stop, playing };
  const syncPlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (stopAt.current !== null && !audio.paused && audio.currentTime >= stopAt.current) {
      audio.pause();
      audio.currentTime = stopAt.current;
    }
    setActive(findCueIndexAtTime(activeCues, audio.currentTime, { inclusiveEnd: false }));
  };
  useEffect(() => registerSpacebarMedia(() => {
    if (latest.current.playing) latest.current.stop(); else void latest.current.play();
    return true;
  }), []);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        if (stopAt.current !== null && audio.currentTime >= stopAt.current) {
          audio.pause();
          audio.currentTime = stopAt.current;
        }
        setActive(findCueIndexAtTime(activeCues, audio.currentTime, { inclusiveEnd: false }));
      }
      frame = requestAnimationFrame(tick);
    };
    if (playing) frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, activeCues]);
  useEffect(() => {
    const audio = audioRef.current;
    return () => { generation.current++; audio?.pause(); if(audio) releaseSleepMedia(audio); };
  }, []);
  useEffect(() => { onPlayingChange?.(playing); }, [playing, onPlayingChange]);
  useEffect(() => {
    const audio = audioRef.current;
    if (audio && playbackRate) audio.playbackRate = Number(playbackRate);
  }, [playbackRate]);
  return <section className="space-y-3" aria-label="课程原录音与逐句播放">
    <div className="flex flex-wrap items-center gap-2">
      {showSleepTimer && playing && <SleepButton />}
      <EnglishButton
        c={c}
        variant="primary"
        className={!transcript ? "min-w-[116px] flex-1 sm:flex-none justify-center tabular-nums" : undefined}
        onClick={() => {
          if (playing) stop();
          else if (!transcript && active >= 0) void play(active);
          else void play();
        }}
      >
        {playing ? "暂停" : !transcript && active >= 0 ? `重听第 ${active + 1} 句` : "播放原录音"}
      </EnglishButton>
      {showSpeedPicker && (
        <SelectDropdown
          c={c}
          value={playbackRate}
          ariaLabel="播放速度"
          className="w-[72px] shrink-0"
          buttonClassName="!h-10 md:!h-9 !rounded-xl !text-xs"
          options={[0.75, 1, 1.25, 1.5].map((rate) => ({
            value: String(rate),
            label: `${rate}×`,
          }))}
          onChange={(nextRate) => {
            setPlaybackRate(nextRate);
            if (audioRef.current) audioRef.current.playbackRate = Number(nextRate);
          }}
        />
      )}
      {!transcript ? (
        <button
          type="button"
          onClick={() => setShowCuePicker((v) => !v)}
          className="sm:ml-auto w-[108px] h-10 md:h-9 inline-flex items-center justify-between rounded-xl border px-2.5 text-xs font-semibold tabular-nums cursor-pointer transition-colors shrink-0"
          style={{
            background: showCuePicker ? c.accentDim : c.inputBg,
            borderColor: showCuePicker ? c.accent : c.border,
            color: showCuePicker ? c.accent : c.fg,
          }}
        >
          <span className="truncate">{active >= 0 ? `第 ${active + 1}/${activeCues.length} 句` : `选句 (${activeCues.length})`}</span>
          <span aria-hidden="true" className="shrink-0">{showCuePicker ? "▴" : "▾"}</span>
        </button>
      ) : (
        <span className="text-xs" style={{ color: c.fgMuted }}>{activeCues.length} 句 · 点击一句，仅播放该句</span>
      )}
    </div>
    <audio ref={audioRef} src={resolveMediaUrl(lesson.audioUrl)} preload="metadata" controls={transcript} className={transcript ? "w-full" : "hidden"} aria-label={`${lesson.title} 原录音`}
      onPointerDown={() => { stopAt.current = null; generation.current++; }}
      onTimeUpdate={syncPlayback}
      onPlay={e => {closeMini();watchSleepMedia(e.currentTarget);setPlaying(true)}} onPause={() => setPlaying(false)} onEnded={e => {sleepAfterTrack(e.currentTarget);setPlaying(false)}}
      onError={() => { setPlaying(false); setError("原录音无法加载，请检查本地媒体文件。"); }} />
    {error && <p role="alert" className="text-sm" style={{ color: c.danger }}>{error}</p>}
    {(transcript || showCuePicker) && (
      <div
        className={transcript ? "space-y-1" : "grid grid-cols-7 sm:grid-cols-10 md:grid-cols-12 gap-1 pt-2 border-t"}
        style={!transcript ? { borderColor: c.borderSub } : undefined}
        aria-label={transcript ? "英文逐句文本" : "逐句听写播放"}
      >
        {activeCues.map((cue, i) => (
          <button
            type="button"
            key={cue.id}
            aria-label={`播放第 ${i + 1} 句`}
            aria-current={active === i ? "true" : undefined}
            onClick={() => void play(i)}
            className={
              transcript
                ? "w-full rounded-xl px-3 py-3 text-left flex gap-4 leading-relaxed transition-colors"
                : "w-full h-7 rounded-md text-[11px] font-semibold tabular-nums inline-flex items-center justify-center cursor-pointer transition-colors"
            }
            style={
              transcript
                ? { background: active === i ? c.accentDim : "transparent", color: active === i ? c.accent : c.fg, border: `1px solid ${active === i ? c.accent : c.borderSub}` }
                : {
                    background: active === i ? c.accent : c.inputBg,
                    color: active === i ? c.accentFg : c.fg,
                    border: `1px solid ${active === i ? c.accent : c.borderSub}`,
                  }
            }
          >
            {transcript ? (
              <>
                <span className="text-xs tabular-nums shrink-0 pt-0.5" style={{ color: c.fgMuted }}>{String(i + 1).padStart(2, "0")}</span>
                <span className="font-serif text-lg sm:text-xl">{cue.text}</span>
              </>
            ) : (
              <span>{i + 1}</span>
            )}
          </button>
        ))}
      </div>
    )}
  </section>;
}
