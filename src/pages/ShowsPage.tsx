import { memo, useCallback, useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { VocabEntry } from "@shared/schemas";
import { EnglishPageHeader } from "../components/english/EnglishUi";
import { placeVocabCard, VocabCardPopover, VocabLinkedText, type VocabCardAnchor } from "../components/english/VocabCardPopover";
import { Button, Card } from "../components/ui";
import { addUserChunk, loadUserChunks } from "../features/chunks/chunksStore";
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { resolveMediaUrl } from "../features/media/mediaUrl";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { isTypingTarget, MEDIA_SHORTCUT_HINT, nudgeMediaTime } from "../features/media/mediaKeys";
import { nextPlaybackRate, PLAYBACK_RATES } from "../features/media/playbackRates";
import { READING_FONT_FAMILY, READING_FONT_SIZES } from "../features/reading/typography";
import { formatTime, parseSubtitles, type SubtitleCue } from "../features/video/srtParser";
import { loadVocabMatcher, type VocabMatcher } from "../features/vocab/vocabMatcher";
import { loadVocabProgress, saveVocabBookmarks, saveVocabMastered, speakVocabText } from "../features/vocab/vocabStore";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";

type ShowItem = {
  id: string;
  title: string;
  videoUrl: string;
  subtitleUrl: string | null;
  posterUrl?: string | null;
  size: number;
  cropBottom: number;
};

type SubtitleMode = "bilingual" | "en" | "hidden";

const SPEEDS = PLAYBACK_RATES;

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type TranscriptRowProps = {
  cue: SubtitleCue;
  isActive: boolean;
  isSaved: boolean;
  subMode: SubtitleMode;
  fontSize: number;
  c: ThemeColors;
  activeLineRef: RefObject<HTMLDivElement | null>;
  vocabMatcher: VocabMatcher | null;
  vocabMastered: Set<string>;
  onJump: (cue: SubtitleCue) => void;
  onSave: (cue: SubtitleCue) => void;
  onOpenVocab: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
};

const TranscriptRow = memo(function TranscriptRow({
  cue,
  isActive,
  isSaved,
  subMode,
  fontSize,
  c,
  activeLineRef,
  vocabMatcher,
  vocabMastered,
  onJump,
  onSave,
  onOpenVocab,
}: TranscriptRowProps) {
  const rowLineHeight = 1.5;
  return (
    <div
      ref={isActive ? activeLineRef : undefined}
      className="rounded-xl px-1.5 py-1.5 sm:px-2.5 sm:py-2 transition-colors"
      style={{
        background: isActive ? c.accentDim : "transparent",
        border: `1px solid ${isActive ? `${c.accent}44` : "transparent"}`,
      }}
    >
      <div className="flex items-center justify-between gap-2 mb-0.5">
        <button
          type="button"
          onClick={() => onJump(cue)}
          className="text-[11px] font-medium zen-tnum leading-none cursor-pointer"
          style={{ color: isActive ? c.accent : c.fgDim }}
        >
          {formatTime(cue.startSec)}
        </button>
        <button
          type="button"
          onClick={() => onSave(cue)}
          className="grid size-6 -mr-0.5 place-items-center rounded-md cursor-pointer transition-colors"
          style={{
            background: isSaved ? c.successDim : "transparent",
            color: isSaved ? c.success : c.fgDim,
          }}
          title={isSaved ? "已存语块本" : "收藏到个人语块本"}
          aria-label={isSaved ? "已收藏" : "收藏到个人语块本"}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill={isSaved ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
          </svg>
        </button>
      </div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => onJump(cue)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onJump(cue);
          }
        }}
        className="w-full text-left cursor-pointer min-w-0 space-y-1 outline-none"
      >
        {subMode !== "hidden" ? (
          <p
            style={{
              color: isActive ? c.accent : c.fg,
              fontFamily: READING_FONT_FAMILY,
              fontSize: `${fontSize}px`,
              lineHeight: rowLineHeight,
            }}
            lang="en"
          >
            <VocabLinkedText
              text={cue.en}
              matcher={vocabMatcher}
              excludedIds={vocabMastered}
              onOpen={onOpenVocab}
            />
          </p>
        ) : (
          <p className="text-[13px] italic" style={{ color: c.fgMuted }}>
            （盲听隐藏 · 点击可跳播）
          </p>
        )}
        {subMode === "bilingual" && cue.zh && (
          <p
            className="leading-snug"
            style={{ color: c.fgMuted, fontSize: `${Math.max(13, fontSize - 6)}px` }}
          >
            {cue.zh}
          </p>
        )}
      </div>
    </div>
  );
});

export default function ShowsPage({ c }: { c: ThemeColors }) {
  const [statusMessage, setStatusMessage] = useState("");
  const [shows, setShows] = useState<ShowItem[]>([]);
  const [showsLoading, setShowsLoading] = useState(true);

  const [activeTitle, setActiveTitle] = useState("未选择视频");
  const activeShowIdRef = useRef("");
  const [videoSrc, setVideoSrc] = useState("");
  const [cropBottom, setCropBottom] = useState(0);
  const [videoAspect, setVideoAspect] = useState("16 / 9");
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [cueShown, setCueShown] = useState(90);
  const [activeCueIndex, setActiveCueIndex] = useState(-1);
  const activeCueIndexRef = useRef(-1);
  const [subMode, setSubMode] = useState<SubtitleMode>("bilingual");
  const [speed, setSpeed] = useState(1.0);
  const [fontIdx, setFontIdx] = useState(0);
  const fontStyle = READING_FONT_SIZES[fontIdx] ?? READING_FONT_SIZES[0];
  const [loopSentence, setLoopSentence] = useState(false);
  const [lockedCue, setLockedCue] = useState<SubtitleCue | null>(null);
  const [recording, setRecording] = useState(false);
  const [myRecordingUrl, setMyRecordingUrl] = useState<string | null>(null);
  const [savedCueIds, setSavedCueIds] = useState<Set<string>>(() => new Set());
  const [rightTab, setRightTab] = useState<"transcript" | "cloze">("transcript");
  const [clozeInputs, setClozeInputs] = useState<Record<string, string>>({});
  const [clozeChecked, setClozeChecked] = useState(false);
  const [vocabMatcher, setVocabMatcher] = useState<VocabMatcher | null>(null);
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");
  const [vocabBookmarks, setVocabBookmarks] = useState<Set<string>>(() => loadVocabProgress().bookmarked);
  const [vocabMastered, setVocabMastered] = useState<Set<string>>(() => loadVocabProgress().mastered);
  const [activeVocabCard, setActiveVocabCard] = useState<VocabCardAnchor | null>(null);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [pcDockCollapsed, setPcDockCollapsed] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordAudioRef = useRef<HTMLAudioElement | null>(null);
  const compareTimerRef = useRef<number | null>(null);
  const pendingSeekSecRef = useRef<number | null>(null);
  const skipNextAutoScrollRef = useRef(false);

  useEffect(() => {
    if (!toolsDrawerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (toolsDrawerRef.current && !toolsDrawerRef.current.contains(event.target as Node)) {
        setToolsDrawerOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [toolsDrawerOpen]);

  useEffect(() => {
    return () => {
      if (compareTimerRef.current !== null) window.clearTimeout(compareTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const saved = loadUserChunks().filter((chunk) => chunk.source === "shows");
    const ids = new Set<string>();
    for (const cue of cues) {
      const en = cue.en.trim().toLowerCase();
      if (saved.some((chunk) => chunk.sourceRef === cue.id || chunk.en.trim().toLowerCase() === en)) ids.add(cue.id);
    }
    setSavedCueIds(ids);
  }, [cues]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (activeVocabCard || isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        if (nudgeMediaTime(videoRef.current, event.key === "ArrowRight" ? 5 : -5)) event.preventDefault();
      } else if (event.key === "[") {
        event.preventDefault();
        stepCue(-1);
      } else if (event.key === "]") {
        event.preventDefault();
        stepCue(1);
      } else if (event.key === "s" || event.key === "S") {
        event.preventDefault();
        setSpeed((current) => nextPlaybackRate(current));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeVocabCard, cues]);

  useEffect(() => {
    return registerSpacebarMedia(() => {
      const recAudio = recordAudioRef.current;
      if (recAudio && !recAudio.paused && !recAudio.ended) {
        recAudio.pause();
        return true;
      }
      return false;
    });
  }, []);

  useEffect(() => {
    loadVocabMatcher().then(setVocabMatcher).catch(() => {});
    api.health().then((health) => setCdnBaseUrl(health.cardsCdnUrl || "")).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/shows/index.json")
      .then((res) => (res.ok ? res.json() : fetch("/api/shows").then((live) => (live.ok ? live.json() : Promise.reject(new Error("无法读取片库"))))))
      .then((data: { videos?: ShowItem[] }) => {
        if (!active) return;
        setShows((data.videos ?? []).map((item) => ({ ...item, videoUrl: resolveMediaUrl(item.videoUrl) })));
      })
      .catch(() => {
        if (active) setStatusMessage("无法读取 public/shows 片库。");
      })
      .finally(() => {
        if (active) setShowsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeCue = activeCueIndex >= 0 ? cues[activeCueIndex] : null;

  useEffect(() => {
    setCueShown(90);
  }, [videoSrc]);

  useEffect(() => {
    if (activeCueIndex + 12 > cueShown) setCueShown(activeCueIndex + 36);
  }, [activeCueIndex, cueShown]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [speed, videoSrc]);

  useEffect(() => {
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    const container = transcriptScrollRef.current;
    const el = activeLineRef.current;
    if (activeCueIndex < 0 || !container || !el) return;
    // Scroll only inside the transcript container so ancestor <main> never pushes the mobile video out of view.
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    if (eRect.top < cRect.top + 8) {
      container.scrollBy({ top: eRect.top - cRect.top - 12, behavior: "smooth" });
    } else if (eRect.bottom > cRect.bottom - 8) {
      container.scrollBy({ top: eRect.bottom - cRect.bottom + 12, behavior: "smooth" });
    }
  }, [activeCueIndex]);

  function handleTimeUpdate() {
    const el = videoRef.current;
    if (!el) return;
    const t = el.currentTime;
    if (activeShowIdRef.current) rememberPlaybackPosition(`show:${activeShowIdRef.current}`, t);
    const idx = findCueIndexAtTime(cues, t);
    if (idx !== activeCueIndexRef.current) {
      activeCueIndexRef.current = idx;
      setActiveCueIndex(idx);
    }
    if (loopSentence && lockedCue && t >= lockedCue.endSec) {
      el.currentTime = lockedCue.startSec;
      void el.play().catch(() => {});
    }
  }

  const jumpToCue = useCallback(
    (cue: SubtitleCue) => {
      const el = videoRef.current;
      if (!el) return;
      skipNextAutoScrollRef.current = true;
      setLockedCue(cue);
      const idx = findCueIndexAtTime(cues, cue.startSec + 0.001);
      const resolvedIdx = idx >= 0 ? idx : cues.findIndex((cItem) => cItem.id === cue.id);
      if (resolvedIdx >= 0) {
        activeCueIndexRef.current = resolvedIdx;
        setActiveCueIndex(resolvedIdx);
      }
      const targetSec = cue.startSec + 0.01;
      if (el.readyState >= 1) {
        pendingSeekSecRef.current = null;
        el.currentTime = targetSec;
      } else {
        pendingSeekSecRef.current = targetSec;
      }
      void el.play().catch(() => {});
    },
    [cues],
  );

  const saveCue = useCallback(
    (cue: SubtitleCue) => {
      addUserChunk({ en: cue.en, zh: cue.zh, context: activeTitle, source: "shows", sourceRef: cue.id });
      setSavedCueIds((prev) => {
        if (prev.has(cue.id)) return prev;
        const next = new Set(prev);
        next.add(cue.id);
        return next;
      });
    },
    [activeTitle],
  );

  async function toggleShadowRecord() {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (myRecordingUrl) URL.revokeObjectURL(myRecordingUrl);
        const url = URL.createObjectURL(blob);
        setMyRecordingUrl(url);
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setStatusMessage("无法访问麦克风，请检查浏览器权限。");
    }
  }

  function playShadowComparison() {
    if (!myRecordingUrl) return;
    const targetCue = lockedCue ?? activeCue;
    const vid = videoRef.current;
    if (vid && targetCue) {
      vid.currentTime = targetCue.startSec;
      void vid.play().catch(() => {});
      const ms = Math.max(800, (targetCue.endSec - targetCue.startSec) * 1000 / speed);
      if (compareTimerRef.current !== null) window.clearTimeout(compareTimerRef.current);
      compareTimerRef.current = window.setTimeout(() => {
        compareTimerRef.current = null;
        vid.pause();
        const audio = new Audio(myRecordingUrl);
        recordAudioRef.current?.pause();
        recordAudioRef.current = audio;
        void audio.play().catch(() => {});
      }, ms);
      return;
    }
    const audio = new Audio(myRecordingUrl);
    recordAudioRef.current?.pause();
    recordAudioRef.current = audio;
    void audio.play().catch(() => {});
  }

  function stepCue(delta: -1 | 0 | 1) {
    if (!cues.length) return;
    const base = activeCueIndex >= 0 ? activeCueIndex : 0;
    const targetIdx = Math.max(0, Math.min(cues.length - 1, base + delta));
    jumpToCue(cues[targetIdx]);
  }

  const openVocabCard = useCallback((entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => {
    const card = placeVocabCard(entry, event, sentence);
    if (!card) return;
    setActiveVocabCard(card);
    speakVocabText(entry.audioText || entry.word, 0.95);
  }, []);

  function toggleVocabCardBookmark(entry: VocabEntry, contextSentence: string) {
    const next = new Set(vocabBookmarks);
    if (next.has(entry.id)) {
      next.delete(entry.id);
    } else {
      next.add(entry.id);
      addUserChunk({
        en: entry.word,
        zh: entry.definition,
        context: contextSentence.slice(0, 120),
        source: "shows",
        sourceRef: activeTitle,
      });
    }
    setVocabBookmarks(next);
    saveVocabBookmarks(next);
  }

  function toggleVocabCardMastered(entryId: string) {
    const next = new Set(vocabMastered);
    if (next.has(entryId)) next.delete(entryId);
    else next.add(entryId);
    setVocabMastered(next);
    saveVocabMastered(next);
  }

  async function selectShow(item: ShowItem) {
    flushPlaybackPosition();
    pendingSeekSecRef.current = null;
    activeShowIdRef.current = item.id;
    setStatusMessage("");
    setVideoSrc(resolveMediaUrl(item.videoUrl));
    setCropBottom(item.cropBottom || 0);
    setVideoAspect("16 / 9");
    setActiveTitle(item.title);
    setLockedCue(null);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
    setCues([]);
    if (!item.subtitleUrl) return;
    try {
      const res = await fetch(item.subtitleUrl);
      if (!res.ok) return;
      setCues(parseSubtitles(await res.text()));
    } catch {
      setStatusMessage("字幕读取失败。");
    }
  }

  function backToLibrary() {
    videoRef.current?.pause();
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {}
    }
    setRecording(false);
    setVideoSrc("");
    setActiveTitle("未选择视频");
    setCropBottom(0);
    setVideoAspect("16 / 9");
    setCues([]);
    setLockedCue(null);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
    setActiveVocabCard(null);
    setClozeInputs({});
    setClozeChecked(false);
  }

  const activeShowIdx = shows.findIndex((s) => s.videoUrl === videoSrc);
  const prevShow = activeShowIdx > 0 ? shows[activeShowIdx - 1] : null;
  const nextShow = activeShowIdx >= 0 && activeShowIdx < shows.length - 1 ? shows[activeShowIdx + 1] : null;

  const cycleSubMode = () => {
    setSubMode((curr) => (curr === "bilingual" ? "en" : curr === "en" ? "hidden" : "bilingual"));
  };
  const subModeLabel = subMode === "bilingual" ? "双语" : subMode === "en" ? "英文" : "盲听";

  function toolChip(
    label: string,
    onClick: () => void,
    active = false,
    disabled = false,
    danger = false,
  ) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        title={label.includes("×") ? MEDIA_SHORTCUT_HINT : undefined}
        className="w-full shrink-0 whitespace-nowrap min-h-8 rounded-xl px-2.5 text-xs font-medium text-center cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
        style={
          danger
            ? { background: c.dangerDim, color: c.danger }
            : active
              ? { background: c.accentDim, color: c.accent }
              : { background: c.inputBg, color: c.fgSub }
        }
      >
        {label}
      </button>
    );
  }

  function renderShowsTools() {
    return (
      <>
        {toolChip("返回片库", () => { setToolsDrawerOpen(false); backToLibrary(); })}
        {toolChip(`字幕 ${subModeLabel}`, cycleSubMode, subMode !== "bilingual")}
        {toolChip(
          rightTab === "cloze" ? "看台词" : "盲听填空",
          () => {
            setRightTab((tab) => {
              const next = tab === "cloze" ? "transcript" : "cloze";
              if (next === "cloze") setClozeChecked(false);
              return next;
            });
          },
          rightTab === "cloze",
        )}
        {toolChip(`字号 ${fontStyle.label}`, () => setFontIdx((i) => (i + 1) % READING_FONT_SIZES.length))}
        {toolChip(`${speed}×`, () => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length]), speed !== 1)}
        {toolChip("上一句", () => stepCue(-1), false, !cues.length)}
        {toolChip("重听本句", () => stepCue(0), false, !cues.length)}
        {toolChip("下一句", () => stepCue(1), false, !cues.length)}
        {toolChip(
          "单句循环",
          () => {
            const next = !loopSentence;
            setLoopSentence(next);
            if (next && activeCue) setLockedCue(activeCue);
          },
          loopSentence,
          !cues.length,
        )}
        {toolChip(recording ? "停止录音" : "跟读录音", () => void toggleShadowRecord(), recording, false, recording)}
        {myRecordingUrl && toolChip("原声对比", playShadowComparison, true)}
        {shows.length > 1 && toolChip("上一集", () => { if (prevShow) void selectShow(prevShow); }, false, !prevShow)}
        {shows.length > 1 && toolChip("下一集", () => { if (nextShow) void selectShow(nextShow); }, false, !nextShow)}
      </>
    );
  }

  return (
    <div
      className={
        videoSrc
          ? `zen-page-enter -mx-4 -my-5 px-1 pt-1.5 pb-1.5 sm:px-2 h-[calc(100dvh-3.5rem)] flex flex-col gap-1.5 overflow-hidden md:-mx-7 md:-my-6 md:px-2.5 md:pt-2 md:pb-2 ${
              !pcDockCollapsed ? "lg:pl-[6.25rem] lg:pr-1.5" : "lg:px-2"
            }`
          : "space-y-4 pb-8 zen-page-enter"
      }
    >
      {!videoSrc ? (
        <EnglishPageHeader
          c={c}
          eyebrow="TV SHOW STUDIO"
          title="美剧精听"
          description="片库来自 public/shows。点击任意剧集进入精听详情页。"
        />
      ) : null}

      {statusMessage && (
        <p
          className="shrink-0 rounded-xl px-3 py-1.5 text-xs lg:text-sm"
          style={{ background: c.accentDim, color: c.accent }}
        >
          {statusMessage}
        </p>
      )}

      {videoSrc ? (
        /* Main Player + Transcript Studio (with Novel-style collapsible dock) */
        <div className="relative flex-1 min-h-0 w-full max-w-[1680px] mx-auto flex flex-col gap-1.5 lg:grid lg:gap-4 lg:grid-cols-[1.45fr_1fr] lg:items-stretch">
        {/* Top (Mobile) / Left (Desktop): Pinned Video Player */}
        <div className="shrink-0 flex flex-col gap-2 min-w-0">
          {/* Ultra-slim 1-line episode title strip (no bulky card chrome) */}
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={backToLibrary}
                className="shrink-0 rounded-lg px-2 py-0.5 text-xs font-medium cursor-pointer"
                style={{ background: c.inputBg, color: c.fgSub }}
              >
                ← 片库
              </button>
              <h1 className="text-xs sm:text-sm font-semibold truncate min-w-0" style={{ color: c.fg }}>
                {activeTitle}
              </h1>
            </div>
            {cues.length > 0 && (
              <span className="shrink-0 text-[11px] font-medium zen-tnum" style={{ color: c.fgMuted }}>
                {activeCueIndex >= 0 ? `${activeCueIndex + 1}/${cues.length}` : `${cues.length} 句`}
              </span>
            )}
          </div>

          <Card c={c} className="overflow-hidden">
            <div
              className="relative w-full overflow-hidden flex items-center justify-center bg-black max-h-[32dvh] sm:max-h-[38dvh] lg:max-h-none"
              style={{ aspectRatio: videoAspect }}
            >
              <video
                ref={videoRef}
                preload="auto"
                playsInline
                src={videoSrc}
                controls
                onLoadedMetadata={(e) => {
                  const { videoWidth, videoHeight, duration } = e.currentTarget;
                  if (videoWidth > 0 && videoHeight > 0) {
                    const h = cropBottom > 0 ? videoHeight * (1 - cropBottom) : videoHeight;
                    setVideoAspect(`${videoWidth} / ${h}`);
                  }
                  const pendingSeek = pendingSeekSecRef.current;
                  if (pendingSeek !== null) {
                    pendingSeekSecRef.current = null;
                    e.currentTarget.currentTime = pendingSeek;
                    return;
                  }
                  const saved = loadPlaybackPosition(`show:${activeShowIdRef.current}`);
                  if (saved > 1 && (!Number.isFinite(duration) || saved < duration - 1)) {
                    e.currentTarget.currentTime = saved;
                  }
                }}
                onTimeUpdate={handleTimeUpdate}
                onError={() => setStatusMessage("视频加载失败，请确认本地视频文件还在。")}
                className="h-full w-full bg-black"
                style={{ objectFit: cropBottom > 0 ? "cover" : "contain", objectPosition: "center top" }}
              />
              {activeCue && subMode !== "hidden" && (
                <div className="pointer-events-none absolute inset-x-3 lg:inset-x-4 bottom-10 lg:bottom-12 flex flex-col items-center text-center gap-0.5 lg:gap-1">
                  <span className="rounded-lg bg-black/80 px-2.5 py-0.5 lg:px-3 lg:py-1 text-xs sm:text-sm md:text-base font-semibold text-white">
                    {activeCue.en}
                  </span>
                  {subMode === "bilingual" && activeCue.zh && (
                    <span className="rounded-md bg-black/75 px-2 py-0.5 text-[11px] lg:text-xs text-slate-200">
                      {activeCue.zh}
                    </span>
                  )}
                </div>
              )}
            </div>
          </Card>

          {/* Desktop Current Sentence Spotlight (compact, actions moved to collapsible dock) */}
          {cues.length > 0 && (
            <Card c={c} className="hidden lg:block p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[11px] font-medium" style={{ color: c.fgMuted }}>
                    <span className="zen-tnum">{activeCue ? formatTime(activeCue.startSec) : "00:00"}</span>
                    <span>·</span>
                    <span>{loopSentence ? "单句循环锁定中" : "当前精听句"}</span>
                  </div>
                  {subMode === "hidden" ? (
                    <p className="mt-1 text-sm italic" style={{ color: c.fgMuted }}>
                      无字幕盲听中 — 先听再对照右侧台词或切换字幕模式
                    </p>
                  ) : activeCue ? (
                    <p
                      className="mt-1"
                      style={{
                        color: c.fg,
                        fontFamily: READING_FONT_FAMILY,
                        fontSize: `${fontStyle.size}px`,
                        lineHeight: fontStyle.lineHeight,
                      }}
                      lang="en"
                    >
                      {activeCue.en}
                    </p>
                  ) : (
                    <p className="mt-1 text-sm" style={{ color: c.fgMuted }}>
                      播放视频或点击右侧任意一句开始精听
                    </p>
                  )}
                </div>
                {activeCue && (
                  <button
                    type="button"
                    onClick={() => saveCue(activeCue)}
                    className="grid size-8 shrink-0 place-items-center rounded-lg cursor-pointer"
                    style={{
                      background: savedCueIds.has(activeCue.id) ? c.successDim : c.inputBg,
                      color: savedCueIds.has(activeCue.id) ? c.success : c.accent,
                    }}
                    title={savedCueIds.has(activeCue.id) ? "已存语块本" : "收藏本句"}
                    aria-label="收藏本句"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill={savedCueIds.has(activeCue.id) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2">
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                    </svg>
                  </button>
                )}
              </div>
            </Card>
          )}
        </div>

        {/* Bottom (Mobile) / Right (Desktop): Full-Width Independent Scrolling Transcript / Cloze */}
        <Card c={c} className="flex flex-col flex-1 min-h-0 overflow-hidden">

          {rightTab === "cloze" ? (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {cues.length === 0 ? (
                <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>
                  从片库选择带字幕的一集后，这里会出现填空。
                </p>
              ) : (
                <>
                  {cues.slice(Math.max(0, activeCueIndex), Math.max(0, activeCueIndex) + 4).map((cue) => {
                    const tokens = cue.en.split(/\s+/).filter(Boolean);
                    const targetIdx = tokens.findIndex((t) => /^[a-zA-Z]{4,}$/.test(t.replace(/[.,!?;:'"]/g, "")));
                    return (
                      <div
                        key={cue.id}
                        className="rounded-xl p-3.5 space-y-2"
                        style={{ background: c.inputBg, border: `1px solid ${c.borderSub}` }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] zen-tnum" style={{ color: c.fgMuted }}>
                            {formatTime(cue.startSec)}
                          </span>
                          <button
                            type="button"
                            onClick={() => jumpToCue(cue)}
                            className="text-xs font-medium cursor-pointer"
                            style={{ color: c.accent }}
                          >
                            播放这句
                          </button>
                        </div>
                        <p className="text-sm leading-loose flex flex-wrap items-center gap-1.5" lang="en">
                          {tokens.map((tok, i) => {
                            if (i !== targetIdx) {
                              return (
                                <span key={i} style={{ color: c.fg }}>
                                  <VocabLinkedText
                                    text={tok}
                                    matcher={vocabMatcher}
                                    excludedIds={vocabMastered}
                                    onOpen={openVocabCard}
                                  />
                                </span>
                              );
                            }
                            const clean = tok.replace(/[.,!?;:'"]/g, "");
                            const key = `${cue.id}-${i}`;
                            const val = clozeInputs[key] ?? "";
                            const ok = val.trim().toLowerCase() === clean.toLowerCase();
                            return (
                              <input
                                key={i}
                                value={val}
                                onChange={(e) => {
                                  setClozeChecked(false);
                                  setClozeInputs((prev) => ({ ...prev, [key]: e.target.value }));
                                }}
                                placeholder={"_".repeat(Math.min(8, clean.length))}
                                className="w-24 rounded-md border-b-2 bg-transparent px-1.5 py-0.5 text-center text-sm font-semibold outline-none"
                                style={{
                                  borderColor: clozeChecked ? (ok ? c.success : c.danger) : c.accent,
                                  color: clozeChecked ? (ok ? c.success : c.danger) : c.fg,
                                }}
                              />
                            );
                          })}
                        </p>
                      </div>
                    );
                  })}
                  <div className="flex justify-end">
                    <Button c={c} variant="primary" onClick={() => setClozeChecked(true)}>
                      核对填空
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div ref={transcriptScrollRef} className="flex-1 min-h-0 overflow-y-auto px-1.5 py-2 sm:p-2.5 space-y-1">
            {cues.length === 0 ? (
              <div className="h-full grid place-items-center text-center px-4">
                <p className="text-sm" style={{ color: c.fgMuted }}>
                  这一集还没有同名字幕。
                </p>
              </div>
            ) : (
              cues.slice(0, cueShown).map((cue, idx) => (
                <TranscriptRow
                  key={cue.id}
                  cue={cue}
                  isActive={idx === activeCueIndex}
                  isSaved={savedCueIds.has(cue.id)}
                  subMode={subMode}
                  fontSize={fontStyle.size}
                  c={c}
                  activeLineRef={activeLineRef}
                  vocabMatcher={vocabMatcher}
                  vocabMastered={vocabMastered}
                  onJump={jumpToCue}
                  onSave={saveCue}
                  onOpenVocab={openVocabCard}
                />
              ))
            )}
            {cueShown < cues.length && (
              <button
                type="button"
                className="w-full rounded-xl py-2 text-xs font-semibold cursor-pointer"
                style={{ background: c.inputBg, color: c.accent }}
                onClick={() => setCueShown((count) => count + 80)}
              >
                继续显示后面 {cues.length - cueShown} 句
              </button>
            )}
          </div>
          )}
        </Card>

        {!pcDockCollapsed && (
          <div
            className="hidden lg:flex absolute right-full top-1/2 -translate-y-1/2 mr-3 z-40 w-[92px] flex-col gap-1.5 rounded-2xl p-1.5 zen-card zen-glass"
            style={{ borderColor: c.border }}
          >
            {renderShowsTools()}
            <button
              type="button"
              onClick={() => setPcDockCollapsed(true)}
              title="收起左侧工具栏"
              className="w-full rounded-lg py-0.5 text-[11px] opacity-65 hover:opacity-100 cursor-pointer"
              style={{ color: c.fgMuted }}
            >
              ‹ 收起
            </button>
          </div>
        )}
      </div>
      ) : (
        /* Cinema Poster Show Library (2-layer: Canvas -> Poster Cards) */
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>
              SHOW LIBRARY · {shows.length} 集
            </p>
          </div>

          {showsLoading ? (
            <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>正在读取片库…</p>
          ) : shows.length === 0 ? (
            <Card c={c} className="p-8 text-center">
              <p className="text-sm" style={{ color: c.fgMuted }}>
                public/shows 里还没有视频。把 .mp4 和同名 .srt 放进这个文件夹后刷新页面。
              </p>
            </Card>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {shows.map((item, idx) => (
                <Card
                  key={item.id}
                  c={c}
                  hover
                  className="group overflow-hidden cursor-pointer flex flex-col"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => void selectShow(item)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void selectShow(item);
                      }
                    }}
                    className="flex flex-col h-full text-left outline-none"
                  >
                    {/* 16:9 Video Cover */}
                    <div className="relative aspect-video w-full overflow-hidden bg-[#0F172A]">
                      {item.posterUrl ? (
                        <img
                          src={item.posterUrl}
                          alt={item.title}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                        />
                      ) : (
                        <div
                          className="h-full w-full flex items-center justify-center"
                          style={{
                            background: "linear-gradient(135deg, rgba(29,35,31,0.82), rgba(15,18,16,0.94))",
                          }}
                        >
                          <span className="font-mono text-lg font-bold tracking-wider text-white/75">
                            {item.id}
                          </span>
                        </div>
                      )}

                      {/* Subtle Bottom Gradient */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background: "linear-gradient(to top, rgba(0,0,0,0.58) 0%, rgba(0,0,0,0.08) 45%, transparent 100%)",
                        }}
                      />

                      {/* Top Badges */}
                      <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2">
                        <span className="rounded-md bg-black/55 px-2 py-0.5 font-mono text-[11px] font-semibold text-white backdrop-blur-sm">
                          EP {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span
                          className="rounded-md px-2 py-0.5 text-[10.5px] font-medium backdrop-blur-sm"
                          style={{
                            background: item.subtitleUrl ? "rgba(29, 35, 31, 0.78)" : "rgba(0, 0, 0, 0.55)",
                            color: "#fff",
                          }}
                        >
                          {item.subtitleUrl ? "英文字幕" : "纯视频"}
                        </span>
                      </div>

                      {/* Center Hover Play Button */}
                      <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                        <span className="grid size-11 place-items-center rounded-full bg-white/90 text-[#14171F] shadow-lg backdrop-blur-sm">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="ml-0.5">
                            <polygon points="6 4 20 12 6 20 6 4" />
                          </svg>
                        </span>
                      </div>
                    </div>

                    {/* Clean Card Footer */}
                    <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold truncate" style={{ color: c.fg }}>
                          {item.title}
                        </p>
                        <p className="mt-0.5 text-xs zen-tnum" style={{ color: c.fgMuted }}>
                          {formatBytes(item.size)} · {item.subtitleUrl ? "点击进入精听" : "无外挂字幕"}
                        </p>
                      </div>
                      <span
                        className="grid size-8 shrink-0 place-items-center rounded-full transition-colors"
                        style={{ background: c.accentDim, color: c.accent }}
                        aria-hidden="true"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 12h14M13 5l7 7-7 7" />
                        </svg>
                      </span>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      )}
      {videoSrc && typeof document !== "undefined" && createPortal(
        <div className={`fixed right-0 top-1/2 -translate-y-1/2 z-[45] ${!pcDockCollapsed ? "lg:hidden" : ""}`}>
          {toolsDrawerOpen ? (
            <div
              ref={toolsDrawerRef}
              className="relative z-50 mr-2 w-[96px] flex flex-col gap-1.5 rounded-2xl p-1.5 shadow-xl zen-card zen-glass"
              style={{ borderColor: c.border }}
            >
              {renderShowsTools()}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (pcDockCollapsed && window.innerWidth >= 1024) setPcDockCollapsed(false);
                else setToolsDrawerOpen(true);
              }}
              aria-label="展开操作栏"
              title="展开操作栏"
              className="w-2 sm:w-2.5 h-16 rounded-l-md flex items-center justify-center shadow-md cursor-pointer opacity-80 hover:opacity-100 hover:w-3 transition-all"
              style={{ background: c.accent, color: c.accentFg }}
            >
              <span className="w-0.5 h-7 rounded-full bg-white/85" />
            </button>
          )}
        </div>,
        document.body,
      )}
      <VocabCardPopover
        c={c}
        card={activeVocabCard}
        bookmarked={activeVocabCard ? vocabBookmarks.has(activeVocabCard.entry.id) : false}
        mastered={activeVocabCard ? vocabMastered.has(activeVocabCard.entry.id) : false}
        cdnBaseUrl={cdnBaseUrl}
        onClose={() => setActiveVocabCard(null)}
        onToggleBookmark={toggleVocabCardBookmark}
        onToggleMastered={toggleVocabCardMastered}
      />
    </div>
  );
}
