import { matchesTerms, searchText } from "../components/ui/searchText";
import { ActiveFilterChip, LibraryHubChrome } from "../components/english/LibraryHubChrome";
import SelectDropdown from "../components/ui/SelectDropdown";
import { sleepAfterTrack, setSleepTimer } from "../features/media/sleepTimer";
import { useReadingStyle, useReaderPosition } from "../features/reading/readingOptions";
import { useVisit, useListPosition, useSavedView, savedView, recentVisits } from "../features/navigation/studyHistory";
import { PlaybackRouteRequest } from "../features/native/playbackRouteRequest";
import { shouldRestartSentenceLoop } from "../features/media/sentenceLoop";
import { useLocation, useSearchParams } from "react-router";
import { isMobileViewport, useMobileDetail } from "../features/navigation/mobileDetail";
import { useBackgroundMedia } from "../features/native/backgroundPlaybackMedia";
import { stopPlayback } from "../features/native/backgroundPlayback";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import type { VocabEntry } from "@shared/schemas";
import { EnglishLoadMore, EnglishPageHeader } from "../components/english/EnglishUi";
import { OfflineDownloadButton } from "../components/english/OfflineDownloadButton";
import { placeVocabCard, VocabCardPopover, VocabLinkedText, type VocabCardAnchor } from "../components/english/VocabCardPopover";
import { BackButton } from "../components/ui/BackButton";
import { ReaderHeader, ReaderToolDock } from "../components/reading/ReaderLayout";
import { SelectionPopup } from "../components/reading/SelectionPopup";
import { buildAnnotatedSegments, loadMediaAnnotations, type MediaAnnotation } from "../features/reading/mediaAnnotations";
import { useSelectionTranslate } from "../features/reading/useSelectionTranslate";
import { Card } from "../components/ui";
import { ChoiceTabs } from "../components/ui/ChoiceTabs";
import { addUserChunk } from "../features/chunks/chunksStore";
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { resolveMediaUrl } from "../features/media/mediaUrl";
import { contentFetch } from "../features/data/contentFetch";
import { resolveApiUrl } from "../features/native/nativeApp";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { isTypingTarget, nudgeMediaTime } from "../features/media/mediaKeys";
import { loadStoredPlaybackRate, nextPlaybackRate, useApplyPlaybackRate } from "../features/media/playbackRates";
import { workspaceStorage } from "../features/persistence/privateWorkspaceStore";
import { BILINGUAL_ZH_CLASS, READING_FONT_FAMILY, READING_FONT_SIZES } from "../features/reading/typography";
import { formatTime, parseSubtitles, type SubtitleCue } from "../features/video/srtParser";
import { loadLiaisonEnabled, saveLiaisonEnabled } from "../features/reading/liaison";
import { loadVocabMatcher, tokenizeVocabMatches, type VocabMatcher, type VocabToken } from "../features/vocab/vocabMatcher";
import { loadVocabProgress, saveVocabBookmarks, saveVocabMastered } from "../features/vocab/vocabStore";
import { useCadenceBackStep } from "../features/navigation/cadenceBackStack";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";

const SHOWS_SUB_KEY = "english:shows-subtitle-mode-v1";
const SHOWS_RATE_KEY = "english:shows-rate-v1";

type ShowItem = {
  id: string;
  title: string;
  videoUrl: string;
  subtitleUrl: string | null;
  subtitleLanguages?: string[];
  cueGranularity?: "aligned";
  subtitleRevision?: string;
  posterUrl?: string | null;
  size: number;
  cropBottom: number;
};

type SubtitleMode = "bilingual" | "en" | "hidden";

function loadShowSubMode(): SubtitleMode {
  const raw = workspaceStorage.getItem(SHOWS_SUB_KEY);
  return raw === "bilingual" || raw === "hidden" || raw === "en" ? raw : "en";
}


function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type TranscriptRowProps = {
  cue: SubtitleCue;
  isActive: boolean;
  subMode: SubtitleMode;
  fontSize: number;
  lineHeight: number;
  zhFontSize: number;
  zhLineHeight: number;
  c: ThemeColors;
  activeLineRef: RefObject<HTMLDivElement | null>;
  vocabMatcher: VocabMatcher | null;
  vocabMastered: Set<string>;
  tokens?: VocabToken[];
  annotations?: MediaAnnotation[];
  showLiaison?: boolean;
  onJump: (cue: SubtitleCue) => void;
  onOpenVocab: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
  onCaptureSelection?: () => void;
  onRemoveAnnotation?: (selectedText: string, startIndex?: number) => void;
};

const TranscriptRow = memo(function TranscriptRow({
  cue,
  isActive,
  subMode,
  fontSize,
  lineHeight,
  zhFontSize,
  zhLineHeight,
  c,
  activeLineRef,
  vocabMatcher,
  vocabMastered,
  tokens,
  annotations,
  showLiaison = false,
  onJump,
  onOpenVocab,
  onCaptureSelection,
  onRemoveAnnotation,
}: TranscriptRowProps) {
  const segments = annotations?.length ? buildAnnotatedSegments(cue.en, annotations) : null;
  return (
    <div
      ref={isActive ? activeLineRef : undefined}
      data-transcript-line={cue.id}
      onMouseUp={onCaptureSelection}
      className="rounded-xl px-1.5 py-1.5 sm:px-2.5 sm:py-2 transition-colors"
      style={{
        background: isActive ? c.accentDim : "transparent",
        border: `1px solid ${isActive ? `${c.accent}44` : "transparent"}`,
      }}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          if ((window.getSelection()?.toString() ?? "").trim()) return;
          onJump(cue);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onJump(cue);
          }
        }}
        className="w-full text-left cursor-pointer min-w-0 outline-none"
      >
        {subMode !== "hidden" ? (
          <p
            data-cue-en
            className="select-text"
            style={{
              color: isActive ? c.accent : c.fg,
              fontFamily: READING_FONT_FAMILY,
              fontSize: `${fontSize}px`,
              lineHeight,
            }}
            lang="en"
          >
            {segments ? (
              segments.map((seg, i) =>
                seg.translation ? (
                  <span
                    key={i}
                    className="group/ann relative inline rounded px-0.5"
                    style={{ background: c.accentDim }}
                  >
                    <VocabLinkedText text={seg.text} matcher={vocabMatcher} excludedIds={vocabMastered} onOpen={onOpenVocab} />
                    <span className="ml-1 align-baseline font-sans text-[0.72em] font-medium" style={{ color: c.accent }}>
                      {seg.translation}
                    </span>
                    {onRemoveAnnotation && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveAnnotation(seg.text, seg.startIndex);
                        }}
                        className="absolute -top-2 -right-1 grid size-3.5 cursor-pointer place-items-center rounded-full text-[11px] leading-none opacity-0 transition-opacity group-hover/ann:opacity-100 focus:opacity-100"
                        style={{ background: c.card, border: `1px solid ${c.accent}`, color: c.accent }}
                        aria-label={`删除 ${seg.text} 的释义`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ) : (
                  <VocabLinkedText key={i} text={seg.text} matcher={vocabMatcher} excludedIds={vocabMastered} showLiaison={showLiaison} onOpen={onOpenVocab} />
                ),
              )
            ) : (
              <VocabLinkedText
                text={cue.en}
                matcher={vocabMatcher}
                excludedIds={vocabMastered}
                tokens={tokens}
                showLiaison={showLiaison}
                onOpen={onOpenVocab}
              />
            )}
          </p>
        ) : (
          <p className="text-[13px] italic" style={{ color: c.fgMuted }}>
            （盲听隐藏 · 点击可跳播）
          </p>
        )}
        {subMode === "bilingual" && cue.zh && (
          <p
            className={BILINGUAL_ZH_CLASS}
            style={{ color: c.fgMuted, fontSize: `${zhFontSize}px`, lineHeight: zhLineHeight }}
          >
            {cue.zh}
          </p>
        )}
      </div>
    </div>
  );
});

type ShowCategory = "all" | "series" | "movie";

/** VOA "Let's Learn English" lessons (L1E01…, L2E01…) sit in the series group but are not 美剧. */
function isVoaLessonItem(item: ShowItem): boolean {
  return /\bL[12]E\d{2}\b/i.test(item.title) || /\bL[12]E\d{2}\b/i.test(item.id);
}

function isSeriesItem(item: ShowItem): boolean {
  return /\b(?:S\d{1,2}E\d{1,2}|L[12]E\d{2})\b/i.test(item.title) || /\b(?:S\d{1,2}E\d{1,2}|L[12]E\d{2})\b/i.test(item.id);
}

export default function ShowsPage({ c, libraryScope = "shows" }: { c: ThemeColors; libraryScope?: "shows" | "voa" }) {
  const libraryPath = libraryScope === "voa" ? "/voa" : "/shows";
  const [statusMessage, setStatusMessage] = useState("");
  const [shows, setShows] = useState<ShowItem[]>([]);
  const [showQuery,setShowQuery] = useSavedView("showQuery","");
  const [showCategory, setShowCategory] = useSavedView<ShowCategory | "voa">("showCategory", "all");
  const resolvedCategory: ShowCategory = showCategory === "voa" ? "all" : showCategory;
  const [libraryLimit, setLibraryLimit] = useSavedView("libraryLimit", 24);
  const [showsLoading, setShowsLoading] = useState(true);

  const [activeTitle, setActiveTitle] = useState("未选择视频");
  const activeShowIdRef = useRef("");
  const [playbackParams] = useSearchParams();
  const { key: routeKey } = useLocation();
  const routeRequest = useMemo(() => new PlaybackRouteRequest(), [routeKey]);
  const routeQuery = playbackParams.toString();
  const [videoSrc, setVideoSrc] = useState("");
  const [cropBottom, setCropBottom] = useState(0);
  const [videoAspect, setVideoAspect] = useState("16 / 9");
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [activeCueIndex, setActiveCueIndex] = useState(-1);
  const activeCueIndexRef = useRef(-1);
  const [subMode, setSubMode] = useState<SubtitleMode>(loadShowSubMode);
  const [showLiaison, setShowLiaison] = useState(loadLiaisonEnabled);
  const [speed, setSpeed] = useState(() => loadStoredPlaybackRate(workspaceStorage, SHOWS_RATE_KEY));
  const { fontIdx, setFontIdx, fontStyle } = useReadingStyle();
  const [loopSentence, setLoopSentence] = useState(false);
  const [lockedCue, setLockedCue] = useState<SubtitleCue | null>(null);
  const [viewMode, setViewMode] = useState<"video" | "audio">("video");
  const [audioArmed, setAudioArmed] = useState(false);
  const [mediaPlaying, setMediaPlaying] = useState(false);
  const [mediaTime, setMediaTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cssLandscapeFs, setCssLandscapeFs] = useState(false);
  const [portraitViewport, setPortraitViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerHeight > window.innerWidth : false,
  );
  const [controlsVisible, setControlsVisible] = useState(true);
  const [vocabMatcher, setVocabMatcher] = useState<VocabMatcher | null>(null);
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");
  const [vocabBookmarks, setVocabBookmarks] = useState<Set<string>>(() => loadVocabProgress().bookmarked);
  const [vocabMastered, setVocabMastered] = useState<Set<string>>(() => loadVocabProgress().mastered);
  const [activeVocabCard, setActiveVocabCard] = useState<VocabCardAnchor | null>(null);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [activeShowId, setActiveShowId] = useState("");
  const [annotations, setAnnotations] = useState<MediaAnnotation[]>([]);
  const selection = useSelectionTranslate({
    contentKey: `shows:${activeShowId}`,
    chunkContext: activeTitle,
    source: "shows",
    onAnnotationsChange: setAnnotations,
  });

  const videoStageRef = useRef<HTMLDivElement | null>(null);
  const playerBoundsRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useStudyActivity({ module: "shows", contentId: activeShowIdRef.current || videoSrc, title: activeTitle, enabled: Boolean(videoSrc), background: viewMode === "audio", media: () => videoRef.current });
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const pendingSeekSecRef = useRef<number | null>(null);
  const skipNextAutoScrollRef = useRef(false);
  const autoScrollPausedRef = useRef(false);
  const [manualScroll, setManualScroll] = useState(false);
  useEffect(() => {
    autoScrollPausedRef.current = false;
    setManualScroll(false);
  }, [videoSrc]);

  useEffect(() => {
    const updateOrientation = () => setPortraitViewport(window.innerHeight > window.innerWidth);
    window.addEventListener("resize", updateOrientation);
    return () => {
      window.removeEventListener("resize", updateOrientation);
      if (controlsTimerRef.current !== null) window.clearTimeout(controlsTimerRef.current);
    };
  }, []);

  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimerRef.current !== null) window.clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = window.setTimeout(() => {
      const vid = videoRef.current;
      if (vid && !vid.paused && !vid.ended) setControlsVisible(false);
    }, 2800);
  }, []);

  useEffect(() => {
    if (!mediaPlaying) {
      setControlsVisible(true);
      if (controlsTimerRef.current !== null) window.clearTimeout(controlsTimerRef.current);
    } else {
      bumpControls();
    }
  }, [mediaPlaying, bumpControls]);

  useEffect(() => {
    const onFsChange = () => {
      const fsEl = document.fullscreenElement || (document as unknown as { webkitFullscreenElement?: Element }).webkitFullscreenElement;
      const active = Boolean(fsEl && videoStageRef.current && fsEl === videoStageRef.current);
      setIsFullscreen(active);
      if (!active) {
        try {
          (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
        } catch {}
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange);
    };
  }, [videoSrc]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && cssLandscapeFs) {
        setCssLandscapeFs(false);
    setActiveShowId("");
    setAnnotations([]);
        return;
      }
      if (activeVocabCard || isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        if (nudgeMediaTime(videoRef.current, event.key === "ArrowRight" ? 5 : -5)) event.preventDefault();
      } else if (event.key === "s" || event.key === "S") {
        event.preventDefault();
        setSpeed((current) => nextPlaybackRate(current));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeVocabCard, cssLandscapeFs]);

  useEffect(() => {
    return registerSpacebarMedia(() => {
      const vid = videoRef.current;
      if (vid && videoSrc) {
        if (vid.paused || vid.ended) void vid.play().catch(() => {});
        else vid.pause();
        return true;
      }
      return false;
    });
  }, [videoSrc]);

  useEffect(() => {
    loadVocabMatcher().then(setVocabMatcher).catch(() => {});
    api.health().then((health) => setCdnBaseUrl(health.cardsCdnUrl || "")).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    contentFetch("/shows/index.json?v=20261208-voa", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : fetch(resolveApiUrl("/api/shows")).then((live) => (live.ok ? live.json() : Promise.reject(new Error("无法读取片库"))))))
      .then((data: { videos?: ShowItem[] }) => {
        if (!active) return;
        setShows((data.videos ?? []).map((item) => ({ ...item, videoUrl: resolveMediaUrl(item.videoUrl) })));
      })
      .catch(() => {
        if (active) setStatusMessage("无法读取片库，请稍后重试。");
      })
      .finally(() => {
        if (active) setShowsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeCue = activeCueIndex >= 0 ? cues[activeCueIndex] : null;
  const anyFullscreen = isFullscreen || cssLandscapeFs;
  const audioFollowPlayback = viewMode === "audio" && mediaPlaying;
  const videoFollowPlayback = viewMode === "video" && mediaPlaying;
  const transcriptCueActive = (idx: number) =>
    (audioFollowPlayback || videoFollowPlayback) && idx === activeCueIndex;

  const annotationsByLine = useMemo(() => {
    const map = new Map<string, MediaAnnotation[]>();
    for (const ann of annotations) {
      const bucket = map.get(ann.lineId) ?? [];
      bucket.push(ann);
      map.set(ann.lineId, bucket);
    }
    return map;
  }, [annotations]);

  const cueTokensById = useMemo(() => {
    const map = new Map<string, VocabToken[]>();
    if (!vocabMatcher || cues.length === 0) return map;
    const seenIds = new Set<string>();
    for (const cue of cues) {
      map.set(cue.id, tokenizeVocabMatches(cue.en, vocabMatcher, { seenIds, excludedIds: vocabMastered }));
    }
    return map;
  }, [cues, vocabMatcher, vocabMastered]);

  useApplyPlaybackRate(videoRef, speed, videoSrc);

  const scrollActiveCueToCenter = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = transcriptScrollRef.current;
    const el = activeLineRef.current;
    if (!container || !el) return;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const targetTop = container.scrollTop + (eRect.top - cRect.top) - (cRect.height - eRect.height) / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : behavior,
    });
  }, []);

  function pauseAutoScroll() {
    if (activeCueIndex < 0) return;
    autoScrollPausedRef.current = true;
    setManualScroll(true);
  }

  useEffect(() => {
    if (!mediaPlaying || autoScrollPausedRef.current || activeCueIndex < 0) return;
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      scrollActiveCueToCenter("smooth");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeCueIndex, mediaPlaying, scrollActiveCueToCenter]);

  useEffect(() => {
    if (!mediaPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = videoRef.current;
      if (el) {
        const t = el.currentTime;
        setMediaTime(t);
        const idx = findCueIndexAtTime(cues, t);
        if (idx !== activeCueIndexRef.current) {
          activeCueIndexRef.current = idx;
          setActiveCueIndex(idx);
        }
        if (!el.hasAttribute("data-native-clock") && loopSentence && lockedCue && shouldRestartSentenceLoop(t, lockedCue.startSec, lockedCue.endSec, el.playbackRate)) {
          el.currentTime = lockedCue.startSec;
          void el.play().catch(() => {});
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [mediaPlaying, cues, loopSentence, lockedCue]);

  function handleTimeUpdate() {
    const el = videoRef.current;
    if (!el) return;
    const t = el.currentTime;
    setMediaTime(t);
    if (Number.isFinite(el.duration) && el.duration > 0) setMediaDuration(el.duration);
    if (activeShowIdRef.current) rememberPlaybackPosition(`show:${activeShowIdRef.current}`, t);
    if (viewMode === "audio" && el.paused) return;
    const idx = findCueIndexAtTime(cues, t);
    if (idx !== activeCueIndexRef.current) {
      activeCueIndexRef.current = idx;
      setActiveCueIndex(idx);
    }
    if (!el.hasAttribute("data-native-clock") && loopSentence && lockedCue && shouldRestartSentenceLoop(t, lockedCue.startSec, lockedCue.endSec, el.playbackRate)) {
      el.currentTime = lockedCue.startSec;
      void el.play().catch(() => {});
    }
  }

  const jumpToCue = useCallback(
    (cue: SubtitleCue) => {
      if (viewMode === "audio" && !audioArmed) return;
      const el = videoRef.current;
      if (!el) return;
      autoScrollPausedRef.current = false;
      setManualScroll(false);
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
    [cues, viewMode, audioArmed],
  );

  function closeAudio() {
    setSleepTimer(0);
    void stopPlayback();
    const el = videoRef.current;
    if (el) el.pause();
    setMediaPlaying(false);
    setAudioArmed(false);
    setLoopSentence(false);
    setLockedCue(null);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
  }

  async function toggleStageFullscreen() {
    if (cssLandscapeFs) {
      setCssLandscapeFs(false);
    setActiveShowId("");
    setAnnotations([]);
      return;
    }
    const fsDoc = document as Document & {
      webkitFullscreenElement?: Element;
      webkitExitFullscreen?: () => Promise<void>;
    };
    if (fsDoc.fullscreenElement || fsDoc.webkitFullscreenElement) {
      try {
        (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
      } catch {}
      if (fsDoc.exitFullscreen) await fsDoc.exitFullscreen().catch(() => {});
      else if (fsDoc.webkitExitFullscreen) await fsDoc.webkitExitFullscreen().catch(() => {});
      return;
    }
    const stage = videoStageRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (stage?.requestFullscreen) {
      try {
        await stage.requestFullscreen();
        try {
          await (screen.orientation as { lock?: (mode: string) => Promise<void> } | undefined)?.lock?.("landscape");
        } catch {}
        return;
      } catch {
        // Fall back to CSS landscape fullscreen below.
      }
    }
    setCssLandscapeFs(true);
    try {
      await (screen.orientation as { lock?: (mode: string) => Promise<void> } | undefined)?.lock?.("landscape");
    } catch {}
  }

  function togglePlayPause() {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused || el.ended) void el.play().catch(() => {});
    else el.pause();
    bumpControls();
  }

  const openVocabCard = useCallback((entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => {
    const card = placeVocabCard(entry, event, sentence);
    if (!card) return;
    setActiveVocabCard(card);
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
        route: `/shows?item=${encodeURIComponent(activeShowId)}`,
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
    setActiveShowId(item.id);
    setAudioArmed(false);
    setAnnotations(loadMediaAnnotations(`shows:${item.id}`));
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
      const sep = item.subtitleUrl.includes("?") ? "&" : "?";
      const res = await contentFetch(`${item.subtitleUrl}${sep}v=${item.subtitleRevision ?? "20261204-bilingual-1"}`);
      if (!res.ok) return;
      setCues(parseSubtitles(await res.text(), { aligned: item.cueGranularity === "aligned" }));
    } catch {
      setStatusMessage("字幕读取失败。");
    }
  }

  useEffect(() => {
    const item = routeRequest.take(routeQuery, shows);
    if (item) void selectShow(item);
  }, [routeRequest, routeQuery, shows]);
  useMobileDetail(Boolean(videoSrc));
  useVisit(libraryPath, videoSrc ? activeTitle : "", activeShowId);
  useListPosition("shows", !videoSrc && !showsLoading);
  useBackgroundMedia({ source: videoSrc,
    track: activeShowId ? { title: activeTitle, route: `/shows?item=${encodeURIComponent(activeShowId)}`, progressKey: `show:${activeShowId}` } : undefined,
    showVideo: viewMode === "video" || anyFullscreen, media: () => videoRef.current,
    loop: loopSentence && lockedCue ? { start: lockedCue.startSec, end: lockedCue.endSec } : undefined,
    onRestore: state => { setSpeed(state.rate); setAudioArmed(true); setMediaPlaying(state.playing); } });

  function backToLibrary() {
    if (!isMobileViewport()) {
      setSleepTimer(0);
      void stopPlayback();
      const el = videoRef.current;
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
    }
    setCssLandscapeFs(false);
    setActiveShowId("");
    setAnnotations([]);
    setVideoSrc("");
    setActiveTitle("未选择视频");
    setCropBottom(0);
    setVideoAspect("16 / 9");
    setCues([]);
    setLockedCue(null);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
    setActiveVocabCard(null);
    setViewMode("video");
    setAudioArmed(false);
    setMediaPlaying(false);
    setMediaTime(0);
    setMediaDuration(0);
  }

  useCadenceBackStep(
    Boolean(activeShowId),
    () => {
      if (toolsDrawerOpen) {
        setToolsDrawerOpen(false);
        return;
      }
      backToLibrary();
    },
  );

  const cycleSubMode = () => {
    setSubMode((curr) => {
      const next = cues.some(cue => cue.zh)
        ? (curr === "bilingual" ? "en" : curr === "en" ? "hidden" : "bilingual")
        : (curr === "hidden" ? "en" : "hidden");
      workspaceStorage.setItem(SHOWS_SUB_KEY, next);
      return next;
    });
  };
  const subModeLabel = subMode === "hidden" ? "盲听" : subMode === "bilingual" && cues.some(cue => cue.zh) ? "双语" : "英文";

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
        className="zen-tool-chip reader-tool-action w-full shrink-0 whitespace-nowrap rounded-xl px-2.5 text-xs font-medium text-center cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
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
        <ChoiceTabs segmented vertical ariaLabel="播放模式" value={viewMode}
          tabs={[{id:"video",label:"视频"},{id:"audio",label:"音频"}]}
          onChange={mode=>{
            setViewMode(mode as typeof viewMode);
            setToolsDrawerOpen(false);
            if (mode==="audio" && !mediaPlaying) {
              activeCueIndexRef.current = -1;
              setActiveCueIndex(-1);
            }
          }} />
        {viewMode === "audio" && (
          <>
            {toolChip(
              mediaPlaying ? "暂停" : audioArmed ? "继续" : "播放",
              () => {
                setAudioArmed(true);
                togglePlayPause();
              },
              mediaPlaying || audioArmed,
            )}
            {(mediaPlaying || audioArmed) && toolChip("停止", () => { closeAudio(); setToolsDrawerOpen(false); })}
          </>
        )}
        {toolChip(`字幕 ${subModeLabel}`, cycleSubMode, subMode !== "bilingual")}
        {toolChip("连读", () => setShowLiaison((v) => {
          const next = !v;
          saveLiaisonEnabled(next);
          return next;
        }), showLiaison)}
        {toolChip("字号", () => setFontIdx((i) => (i + 1) % READING_FONT_SIZES.length))}
        {toolChip(`${speed === 1 ? "1.0" : speed}×`, () => setSpeed((s) => {
          const next = nextPlaybackRate(s);
          workspaceStorage.setItem(SHOWS_RATE_KEY, String(next));
          return next;
        }), speed !== 1)}
        {(mediaPlaying || audioArmed) && toolChip(
          "单句循环",
          () => {
            const next = !loopSentence;
            setLoopSentence(next);
            if (next && activeCue) setLockedCue(activeCue);
          },
          loopSentence,
          !cues.length,
        )}
        <OfflineDownloadButton
          c={c}
          id={activeShowId || activeTitle}
          title={activeTitle}
          module="shows"
          remoteUrl={videoSrc}
        />
      </>
    );
  }

  return (
    <div
      className={
        videoSrc
          ? `${cssLandscapeFs ? "" : "zen-page-enter "}reader-screen -mx-3 -my-3 sm:-mx-4 sm:-my-4 px-1 pt-1.5 pb-1.5 sm:px-2 h-[calc(100dvh-3.5rem)] flex flex-col gap-1.5 overflow-hidden md:-mx-7 md:-my-6 md:px-2.5 md:pt-2 md:pb-2 lg:px-2`
          : "space-y-4 pb-8 zen-page-enter"
      }
    >
      {!videoSrc ? (
        <div className="container-page">
          <EnglishPageHeader
            c={c}
            title={libraryScope === "voa" ? "VOA 美语" : "影视精听"}
            aside={
              <span className="text-sm text-muted-fg">
                {libraryScope === "voa"
                  ? `${shows.filter(isVoaLessonItem).length} 集`
                  : `${shows.filter((item) => !isVoaLessonItem(item)).length} 部`}
              </span>
            }
          />
        </div>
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
        <div
          ref={playerBoundsRef}
          className={
            viewMode === "audio" && !anyFullscreen
              ? "relative flex-1 min-h-0 w-full max-w-5xl mx-auto flex flex-col gap-2"
              : "relative flex-1 min-h-0 w-full max-w-[1680px] mx-auto flex flex-col gap-1.5 lg:grid lg:gap-4 lg:grid-cols-[1.45fr_1fr] lg:items-stretch"
          }
        >
        {/* Top (Mobile) / Left (Desktop): Pinned Video Player */}
        <div className="shrink-0 flex flex-col gap-2 min-w-0">
          {viewMode === "video" && (
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="relative size-11 shrink-0 lg:hidden"><BackButton reader /></div>
              <h1 className="flex-1 text-xs sm:text-sm font-semibold truncate min-w-0" style={{ color: c.fg }}>
                {activeTitle}
              </h1>
              {cues.length > 0 && (
                <span className="shrink-0 text-xs font-medium zen-tnum" style={{ color: c.fgMuted }}>
                  {activeCueIndex >= 0 ? `${activeCueIndex + 1}/${cues.length}` : `${cues.length} 句`}
                </span>
              )}
            </div>
          )}

          <Card c={c} className={viewMode === "audio" && !anyFullscreen ? "sr-only w-px h-px overflow-hidden pointer-events-none" : "overflow-hidden"}>
            <div
              ref={videoStageRef}
              onMouseMove={bumpControls}
              onClick={bumpControls}
              className={
                viewMode === "audio" && !anyFullscreen
                  ? "sr-only w-px h-px overflow-hidden pointer-events-none"
                  : cssLandscapeFs
                    ? "fixed z-[90] overflow-hidden flex items-center justify-center bg-black"
                    : isFullscreen
                      ? "relative w-full h-full overflow-hidden flex items-center justify-center bg-black"
                      : "relative w-full overflow-hidden flex items-center justify-center bg-black max-h-[32dvh] sm:max-h-[38dvh] lg:max-h-none"
              }
              style={
                cssLandscapeFs
                  ? portraitViewport
                    ? {
                        top: "50%",
                        left: "50%",
                        width: "100dvh",
                        height: "100dvw",
                        transform: "translate(-50%, -50%) rotate(90deg)",
                      }
                    : { inset: 0, width: "100dvw", height: "100dvh" }
                  : viewMode === "video" && !isFullscreen
                    ? { aspectRatio: videoAspect }
                    : undefined
              }
            >
              <video
                ref={videoRef}
                preload={mediaPlaying ? "auto" : "metadata"}
                playsInline
                src={videoSrc}
                onPlay={() => { setMediaPlaying(true); setAudioArmed(true); }}
                onPause={() => {
                  setMediaPlaying(false);
                  if (viewMode === "audio") {
                    activeCueIndexRef.current = -1;
                    setActiveCueIndex(-1);
                  }
                }}
                onEnded={e => { sleepAfterTrack(e.currentTarget); setMediaPlaying(false); }}
                onLoadedMetadata={(e) => {
                  const { videoWidth, videoHeight, duration } = e.currentTarget;
                  if (Number.isFinite(duration) && duration > 0) setMediaDuration(duration);
                  if (videoWidth > 0 && videoHeight > 0) {
                    const h = cropBottom > 0 ? videoHeight * (1 - cropBottom) : videoHeight;
                    setVideoAspect(`${videoWidth} / ${h}`);
                  }
                  if (e.currentTarget.hasAttribute("data-native-clock") && !e.currentTarget.paused) return;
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
                <div
                  className={`pointer-events-none absolute inset-x-3 lg:inset-x-4 flex flex-col items-center text-center gap-0.5 transition-all duration-200 ${
                    controlsVisible
                      ? anyFullscreen
                        ? "bottom-12 sm:bottom-14"
                        : "bottom-10 sm:bottom-11"
                      : anyFullscreen
                        ? "bottom-4 sm:bottom-6"
                        : "bottom-2 sm:bottom-3"
                  }`}
                >
                  <span
                    className={`px-1.5 font-semibold text-white leading-snug ${
                      anyFullscreen ? "text-base sm:text-xl md:text-2xl" : "text-xs sm:text-sm md:text-base"
                    }`}
                    style={{ textShadow: "0 1px 3px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.85)" }}
                  >
                    {activeCue.en}
                  </span>
                  {subMode === "bilingual" && activeCue.zh && (
                    <span
                      className={`px-1 text-slate-100 leading-snug ${
                        anyFullscreen ? "text-xs sm:text-sm" : "text-xs lg:text-xs"
                      }`}
                      style={{ textShadow: "0 1px 3px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.85)" }}
                    >
                      {activeCue.zh}
                    </span>
                  )}
                </div>
              )}

              {/* Unified Single Player Bar with ONE Landscape-Fullscreen Button */}
              <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute inset-x-0 bottom-0 z-20 flex items-center gap-2 px-2.5 py-1.5 bg-gradient-to-t from-black/80 via-black/45 to-transparent text-white transition-opacity duration-200 ${
                  controlsVisible ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
              >
                <button
                  type="button"
                  onClick={togglePlayPause}
                  aria-label={mediaPlaying ? "暂停" : "播放"}
                  className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-white/15 cursor-pointer"
                >
                  {mediaPlaying ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                      <rect x="6" y="4" width="4" height="16" rx="1" />
                      <rect x="14" y="4" width="4" height="16" rx="1" />
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5">
                      <polygon points="6 4 20 12 6 20 6 4" />
                    </svg>
                  )}
                </button>
                <span className="shrink-0 text-xs font-medium zen-tnum text-white/90">
                  {formatTime(mediaTime)} / {formatTime(mediaDuration)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={mediaDuration || 100}
                  step={0.5}
                  value={Math.min(mediaTime, mediaDuration || 100)}
                  onChange={(e) => {
                    const sec = Number(e.target.value);
                    setMediaTime(sec);
                    if (videoRef.current) videoRef.current.currentTime = sec;
                    bumpControls();
                  }}
                  aria-label="视频进度"
                  className="flex-1 min-w-0 h-1 cursor-pointer accent-white"
                />
                <button
                  type="button"
                  onClick={() => void toggleStageFullscreen()}
                  aria-label={anyFullscreen ? "退出横屏全屏" : "横屏全屏"}
                  title={anyFullscreen ? "退出全屏" : "横屏全屏（含字幕）"}
                  className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-white/15 cursor-pointer"
                >
                  {anyFullscreen ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

          </Card>

          {/* Desktop Current Sentence Spotlight (compact, actions moved to collapsible dock) */}
          {viewMode === "video" && activeCue && cues.length > 0 && (
            <Card c={c} className="hidden lg:block p-3.5">
              <div className="min-w-0">
                <p className="text-xs font-medium" style={{ color: c.fgMuted }}>
                  {loopSentence ? "单句循环锁定中" : "当前精听句"}
                </p>
                {subMode === "hidden" ? (
                  <p className="mt-1 text-sm italic" style={{ color: c.fgMuted }}>
                    盲听中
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
                ) : null}
              </div>
            </Card>
          )}
        </div>

        {/* Bottom (Mobile) / Right (Desktop): Full-Width Independent Scrolling Transcript */}
        <div
          className="flex flex-col flex-1 min-h-0 overflow-hidden rounded-2xl zen-paper"
          style={{ boxShadow: "var(--shadow-book)", background: c.card, border: `1px solid ${c.border}` }}
        >
          <div
            ref={transcriptScrollRef}
            onWheel={pauseAutoScroll}
            onTouchStart={pauseAutoScroll}
            className={
              viewMode === "audio"
                ? "flex-1 min-h-0 overflow-y-auto px-1.5 py-6 sm:px-2.5 sm:py-9"
                : "flex-1 min-h-0 overflow-y-auto px-1.5 py-2 sm:p-2.5 space-y-1"
            }
          >
            {viewMode === "audio" && (
              <ReaderHeader
                c={c}
                compact={false}
                immersive={false}
                eyebrow="AUDIO SCRIPT"
                title={activeTitle}
                meta={cues.length > 0 ? `${cues.length} 句` : undefined}
              />
            )}
            {cues.length === 0 ? (
              <div className="h-full grid place-items-center text-center px-4">
                <p className="text-sm" style={{ color: c.fgMuted }}>
                  这一集还没有同名字幕。
                </p>
              </div>
            ) : (
              <div className={viewMode === "audio" ? "space-y-1.5" : "space-y-1"}>
                {cues.map((cue, idx) => (
                  <TranscriptRow
                    key={cue.id}
                    cue={cue}
                    isActive={transcriptCueActive(idx)}
                    subMode={subMode}
                    fontSize={fontStyle.size}
                    lineHeight={fontStyle.lineHeight}
                    zhFontSize={fontStyle.zhSize}
                    zhLineHeight={fontStyle.zhLineHeight}
                    c={c}
                    activeLineRef={activeLineRef}
                    vocabMatcher={vocabMatcher}
                    vocabMastered={vocabMastered}
                    tokens={cueTokensById.get(cue.id)}
                    annotations={annotationsByLine.get(cue.id)}
                    showLiaison={showLiaison}
                    onJump={jumpToCue}
                    onOpenVocab={openVocabCard}
                    onCaptureSelection={() => void selection.capture(cue.id, cue.en)}
                    onRemoveAnnotation={(selectedText, startIndex) => selection.removeNote(cue.id, selectedText, startIndex)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <ReaderToolDock
              playbackActive={mediaPlaying || audioArmed}
              resumeFollow={manualScroll && activeCueIndex >= 0 ? () => {
                autoScrollPausedRef.current = false;
                setManualScroll(false);
                scrollActiveCueToCenter("smooth");
              } : undefined}
          c={c}
          drawerOpen={toolsDrawerOpen}
          onDrawerOpenChange={setToolsDrawerOpen}
          drawerRef={toolsDrawerRef}
          boundsRef={playerBoundsRef}
        >
          {renderShowsTools()}
        </ReaderToolDock>
      </div>
      ) : (() => {
        /* Cinema Poster Show Library (2-layer: Canvas -> Poster Cards) */
          const q = searchText(showQuery);
          const scopedShows = libraryScope === "voa"
            ? shows.filter(isVoaLessonItem)
            : shows.filter((item) => !isVoaLessonItem(item));
          const results = q
            ? scopedShows.filter(item => matchesTerms(searchText(item.title + " " + item.id), q))
            : scopedShows;
          const voaItems = libraryScope === "voa" ? results : [];
          const dramaItems = results.filter((item) => isSeriesItem(item) && !isVoaLessonItem(item));
          const movieItems = results.filter((item) => !isSeriesItem(item));
          const dramaCount = dramaItems.length;
          const movieCount = movieItems.length;
          const filteredCount =
            libraryScope === "voa"
              ? results.length
              : resolvedCategory === "all"
                ? results.length
                : resolvedCategory === "series"
                  ? dramaCount
                  : movieCount;

          const renderShowCard = (item: ShowItem, idx: number) => {
            const isSeries = isSeriesItem(item);
            const isVoa = isSeries && isVoaLessonItem(item);
            return (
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
                        src={item.posterUrl} onError={e => {
                          const url = resolveApiUrl(item.posterUrl!);
                          if (url.startsWith("https://") && e.currentTarget.src !== url) e.currentTarget.src = url;
                        }}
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
                    <div className="absolute top-2 inset-x-2 flex items-center justify-between gap-1.5">
                      <span className="rounded-md bg-black/55 px-1.5 py-0.5 font-mono text-xs font-semibold text-white backdrop-blur-sm">
                        {isSeries ? `${isVoa ? "VOA" : "美剧"} · ${String(idx + 1).padStart(2, "0")}` : "电影"}
                      </span>
                      <span
                        className="rounded-md px-1.5 py-0.5 text-xs font-medium backdrop-blur-sm"
                        style={{
                          background: item.subtitleUrl ? "rgba(29, 35, 31, 0.78)" : "rgba(0, 0, 0, 0.55)",
                          color: "#fff",
                        }}
                      >
                        {item.subtitleUrl ? (item.subtitleLanguages?.length === 1 && item.subtitleLanguages[0] === "en" ? "英文字幕" : "双语字幕") : "纯视频"}
                      </span>
                    </div>

                    {/* Center Hover Play Button */}
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                      <span className="grid size-9 place-items-center rounded-full bg-white/90 text-[#14171F] shadow-lg backdrop-blur-sm">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="ml-0.5">
                          <polygon points="6 4 20 12 6 20 6 4" />
                        </svg>
                      </span>
                    </div>
                  </div>

                  {/* Clean Card Footer */}
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold leading-snug sm:text-sm" style={{ color: c.fg }} title={item.title}>
                        {isVoa ? item.title.replace(/^Let's Learn English\s+/i, "").replace(/\s*-\s*/, " · ") : item.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs" style={{ color: c.fgMuted }}>
                        {isSeries ? (isVoa ? "VOA 美语课程" : "美剧剧集") : "完整电影"}{!item.subtitleUrl && " · 无字幕"}
                      </p>
                    </div>
                    <span
                      className="hidden size-6 shrink-0 place-items-center rounded-full transition-colors sm:grid"
                      style={{ background: c.accentDim, color: c.accent }}
                      aria-hidden="true"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12h14M13 5l7 7-7 7" />
                      </svg>
                    </span>
                  </div>
                </div>
              </Card>
            );
          };

          const sections =
            libraryScope === "voa"
              ? [{ key: "voa", title: "Let's Learn English", subtitle: `${results.length} 集 VOA 课程（约 5 分钟/集）`, items: voaItems }]
              : resolvedCategory === "all"
                ? [
                    { key: "movie", title: "电影", subtitle: `${movieCount} 部完整电影`, items: movieItems },
                    { key: "series", title: "美剧", subtitle: `${dramaCount} 集美剧剧集`, items: dramaItems },
                  ].filter((sec) => sec.items.length > 0)
                : resolvedCategory === "movie"
                  ? [{ key: "movie", title: "电影", subtitle: `${movieCount} 部完整电影`, items: movieItems }]
                  : [{ key: "series", title: "美剧", subtitle: `${dramaCount} 集美剧剧集`, items: dramaItems }];

          const showCategoryLabel = resolvedCategory === "series" ? "美剧" : resolvedCategory === "movie" ? "电影" : "";
          const bumpShowLimit = () => setLibraryLimit(24);

          return (
        <section className="container-page space-y-3.5 sm:space-y-4">
          <LibraryHubChrome
            c={c}
            reset={() => { setShowQuery(""); setShowCategory("all"); bumpShowLimit(); }}
            searchLabel={libraryScope === "voa" ? "搜索课程" : "搜索影视"}
            searchPlaceholder={libraryScope === "voa" ? "搜索课程名或集号" : "搜索片名或集号"}
            query={showQuery}
            onQueryChange={(v) => { setShowQuery(v); bumpShowLimit(); }}
            searchAside={libraryScope === "shows" ? (
              <SelectDropdown
                c={c}
                value={resolvedCategory}
                onChange={(id) => { setShowCategory(id as ShowCategory); bumpShowLimit(); }}
                ariaLabel="选择影视分类"
                align="right"
                className="w-full sm:w-[228px]"
                options={[
                  { value: "all", label: `全部分类 (${results.length})` },
                  { value: "series", label: `美剧 (${dramaCount})`, hint: String(dramaCount) },
                  { value: "movie", label: `电影 (${movieCount})`, hint: String(movieCount) },
                ]}
              />
            ) : undefined}
            count={filteredCount}
            countUnit="项"
            activeChips={
              libraryScope === "shows" && resolvedCategory !== "all" ? (
                <ActiveFilterChip c={c} label={showCategoryLabel} onRemove={() => setShowCategory("all")} />
              ) : undefined
            }
          />
          {showsLoading ? (
            <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>正在读取片库…</p>
          ) : filteredCount === 0 ? (
            <Card c={c} className="p-8 text-center">
              <p className="text-sm" style={{ color: c.fgMuted }}>
                没有匹配的影视
              </p>
            </Card>
          ) : (
            <>
            <div className="space-y-8">
              {(() => {
                let remaining = libraryLimit;
                return sections.map((sec) => {
                  const items = sec.items.slice(0, Math.max(0, remaining));
                  remaining -= items.length;
                  if (!items.length) return null;
                  return (
                <div key={sec.key} className="space-y-3.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-b pb-2" style={{ borderColor: c.borderSub }}>
                    <h2 className="text-[15px] font-semibold tracking-tight" style={{ color: c.fg }}>
                      {sec.title}
                    </h2>
                    <span className="text-xs font-medium" style={{ color: c.fgMuted }}>
                      {sec.subtitle}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-3 lg:grid-cols-4">
                    {items.map((item, idx) => renderShowCard(item, idx))}
                  </div>
                </div>
                  );
                });
              })()}
            </div>
            <EnglishLoadMore
              c={c}
              shown={Math.min(libraryLimit, sections.reduce((sum, sec) => sum + sec.items.length, 0))}
              total={sections.reduce((sum, sec) => sum + sec.items.length, 0)}
              onMore={() => setLibraryLimit((value) => value + 24)}
            />
            </>
          )}
        </section>
          );
        })()}
      <VocabCardPopover
        contextRoute={activeShowId ? `/shows?item=${encodeURIComponent(activeShowId)}` : undefined}
        sourceLabel={`影视 · ${activeTitle}`}
        c={c}
        card={activeVocabCard}
        bookmarked={activeVocabCard ? vocabBookmarks.has(activeVocabCard.entry.id) : false}
        mastered={activeVocabCard ? vocabMastered.has(activeVocabCard.entry.id) : false}
        cdnBaseUrl={cdnBaseUrl}
        onClose={() => setActiveVocabCard(null)}
        onToggleBookmark={toggleVocabCardBookmark}
        onToggleMastered={toggleVocabCardMastered}
      />
      <SelectionPopup
        c={c}
        pending={selection.pending}
        busy={selection.busy}
        chunkSaved={selection.chunkSaved}
        message={selection.message}
        onChangeTranslation={selection.setTranslation}
        onAnnotate={selection.addAnnotation}
        onSaveChunk={selection.saveAsChunk}
        onClose={selection.close}
      />
    </div>
  );
}
