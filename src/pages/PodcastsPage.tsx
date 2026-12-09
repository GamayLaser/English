import { PlaybackRouteRequest } from "../features/native/playbackRouteRequest";
import { useSearchParams } from "react-router";
import { startNativePlaybackForSource, useBackgroundMedia, nativeSessionMatchesSource } from "../features/native/backgroundPlaybackMedia";
import { isNativePlaybackOwner, nativePlaybackAudible, nativePlaybackCommand, nativePlaybackSync } from "../features/native/nativePlaybackControl";
import { playbackController, stopPlayback } from "../features/native/backgroundPlayback";
import { isAndroidApp } from "../features/native/nativeApp";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { VocabEntry } from "@shared/schemas";
import { EnglishButton, EnglishPageHeader } from "../components/english/EnglishUi";
import { OfflineDownloadButton } from "../components/english/OfflineDownloadButton";
import { Card, SearchField } from "../components/ui";
import { CheckIcon } from "../components/ui/navigationIcons";
import { filterChipClassName, filterChipStyle } from "../components/ui/styles";
import { placeVocabCard, VocabCardPopover, type VocabCardAnchor } from "../components/english/VocabCardPopover";
import {
  dualPageLabel,
  ReaderBody,
  ReaderBook,
  ReaderCueLine,
  ReaderEnd,
  ReaderHeader,
  ReaderStage,
  ReaderToolButton,
  ReaderToolDock,
  spreadGeometry,
} from "../components/reading/ReaderLayout";
import { addUserChunk, loadUserChunks } from "../features/chunks/chunksStore";
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { isTypingTarget, nudgeMediaTime } from "../features/media/mediaKeys";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { PLAYBACK_RATES, nextPlaybackRate } from "../features/media/playbackRates";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import { SelectionPopup } from "../components/reading/SelectionPopup";
import { loadMediaAnnotations, type MediaAnnotation } from "../features/reading/mediaAnnotations";
import { useSelectionTranslate } from "../features/reading/useSelectionTranslate";
import { INITIAL_SPREAD_LAYOUT, loadDualPagePreference, saveDualPagePreference, useDualPageSpread, usePcLayout } from "../features/reading/dualPageSpread";
import { READING_FONT_SIZES } from "../features/reading/typography";
import { subscribePrivateWorkspaceChanges } from "../features/persistence/privateWorkspaceStore";
import {
  DEFAULT_PODCAST_ID,
  loadCompletedPodcastIds,
  loadLastPodcastId,
  loadPodcastEpisode,
  loadPodcastFontIdx,
  loadPodcastIndex,
  groupPodcastVolumes,
  loadPodcastRate,
  loadPodcastShowZh,
  podcastFileFromId,
  prefetchPodcastEpisode,
  readCachedLastEpisode,
  readCachedPodcastIndex,
  saveCachedLastEpisode,
  saveCompletedPodcastIds,
  saveLastPodcastId,
  savePodcastFontIdx,
  savePodcastRate,
  savePodcastShowZh,
  type PodcastCue,
  type PodcastEpisodeContent,
  type PodcastEpisodeMeta,
} from "../features/podcast/podcastStore";
import { groupPodcastCues, mergePodcastParagraphIndices } from "../features/podcast/podcastParagraphs";
import { loadVocabMatcher, tokenizeVocabMatches, type VocabMatcher, type VocabToken } from "../features/vocab/vocabMatcher";
import { loadVocabProgress, saveVocabBookmarks, saveVocabMastered } from "../features/vocab/vocabStore";
import { useCadenceBackStep } from "../features/navigation/cadenceBackStack";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";

const SPEEDS = PLAYBACK_RATES;

function formatAudioClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function PodcastsPage({ c }: { c: ThemeColors }) {
  const [playbackParams] = useSearchParams();
  const routeRequestRef = useRef(new PlaybackRouteRequest());
  const routeQuery = playbackParams.toString();
  const initialIndex = readCachedPodcastIndex();
  const initialEpId = loadLastPodcastId() || DEFAULT_PODCAST_ID;
  const initialEpisode = readCachedLastEpisode(initialEpId);
  const initialMeta =
    initialIndex?.episodes.find((ep) => ep.id === initialEpId) ??
    initialIndex?.episodes[0] ??
    (initialEpisode
      ? {
          id: initialEpisode.id,
          number: initialEpisode.number,
          title: initialEpisode.title,
          file: podcastFileFromId(initialEpisode.id),
          audioUrl: initialEpisode.audioUrl,
          size: 0,
          wordCount: initialEpisode.wordCount,
          estimatedMinutes: initialEpisode.estimatedMinutes,
        }
      : null);

  const [episodes, setEpisodes] = useState<PodcastEpisodeMeta[]>(() => initialIndex?.episodes ?? []);
  const [loading, setLoading] = useState(() => !initialIndex?.episodes.length);
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState<"hub" | "player">("hub");
  const [hubSeries, setHubSeries] = useState<"all" | "daily" | "englishpod">("all");
  const [hubStatus, setHubStatus] = useState<"all" | "pending" | "done">("all");
  const [hubQuery, setHubQuery] = useState("");
  const [hubLimit, setHubLimit] = useState(60);

  const [selectedMeta, setSelectedMeta] = useState<PodcastEpisodeMeta | null>(() => initialMeta);
  const [episode, setEpisode] = useState<PodcastEpisodeContent | null>(() => initialEpisode);
  const [epLoading, setEpLoading] = useState(() => !initialEpisode);

  const annotationKey = episode ? `podcast:${episode.id}` : "";
  const [annotations, setAnnotations] = useState<MediaAnnotation[]>(() => (
    initialEpisode ? loadMediaAnnotations(`podcast:${initialEpisode.id}`) : []
  ));
  useEffect(() => {
    setAnnotations(annotationKey ? loadMediaAnnotations(annotationKey) : []);
  }, [annotationKey]);
  const selection = useSelectionTranslate({
    contentKey: annotationKey,
    chunkContext: selectedMeta ? `EP ${String(selectedMeta.number).padStart(3, "0")} · ${selectedMeta.title}` : "",
    source: "podcast",
    onAnnotationsChange: setAnnotations,
  });
  const annotationsByLine = useMemo(() => {
    const map = new Map<string, MediaAnnotation[]>();
    for (const item of annotations) {
      const list = map.get(item.lineId);
      if (list) list.push(item);
      else map.set(item.lineId, [item]);
    }
    return map;
  }, [annotations]);

  const [completedIds, setCompletedIds] = useState<Set<string>>(() => loadCompletedPodcastIds());
  const [speed, setSpeed] = useState(loadPodcastRate);
  const [fontIdx, setFontIdx] = useState(loadPodcastFontIdx);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [spreadPage, setSpreadPage] = useState(0);
  const [extraGroups, setExtraGroups] = useState(0);
  const [spreadLayout, setSpreadLayout] = useState(INITIAL_SPREAD_LAYOUT);
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [showVocabHints, setShowVocabHints] = useState(true);
  const [showZh, setShowZh] = useState(loadPodcastShowZh);
  const [bookFlip, setBookFlip] = useState<{ dir: "next" | "prev"; key: number } | null>(null);
  const fontStyle = READING_FONT_SIZES[fontIdx] ?? READING_FONT_SIZES[0];
  const [savedLines, setSavedLines] = useState<Set<string>>(() => new Set());
  const [isPlaying, setIsPlaying] = useState(false);
  const [seekArmed, setSeekArmed] = useState(false);
  const seekArmedRef = useRef(false);
  const resumeAtRef = useRef(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [activeCueIndex, setActiveCueIndex] = useState(-1);
  const activeCueIndexRef = useRef(-1);
  const [loopSentence, setLoopSentence] = useState(false);
  const [lockedCue, setLockedCue] = useState<PodcastCue | null>(null);

  const [vocabMatcher, setVocabMatcher] = useState<VocabMatcher | null>(null);
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");
  const [vocabBookmarks, setVocabBookmarks] = useState<Set<string>>(() => loadVocabProgress().bookmarked);
  const [vocabMastered, setVocabMastered] = useState<Set<string>>(() => loadVocabProgress().mastered);
  const [activeVocabCard, setActiveVocabCard] = useState<VocabCardAnchor | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  useStudyActivity({
    module: "podcasts",
    contentId: selectedMeta?.id ?? "",
    title: selectedMeta?.title ?? "",
    background: true,
    media: isAndroidApp() ? undefined : () => audioRef.current,
    playbackSample: isAndroidApp()
      ? () => {
          const s = playbackController.state;
          if (!nativeSessionMatchesSource(episode?.audioUrl ?? "")) return null;
          return { time: s.position, rate: s.rate, playing: nativePlaybackAudible(s) };
        }
      : undefined,
  });
  const progressBarRef = useRef<HTMLInputElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  const accentRef = useRef(c.accent);
  const trackRef = useRef(c.inputBg);
  accentRef.current = c.accent;
  trackRef.current = c.inputBg;

  const paintProgress = useCallback((t: number) => {
    if (elapsedRef.current) elapsedRef.current.textContent = formatAudioClock(t);
    const bar = progressBarRef.current;
    const rawDuration = audioRef.current?.duration ?? audioDuration ?? 0;
    const safe = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
    if (!bar || safe <= 0) return;
    bar.max = String(safe);
    bar.value = String(Math.min(t, safe));
    const pct = Math.min(100, (Math.min(t, safe) / safe) * 100);
    bar.style.background = `linear-gradient(to right, ${accentRef.current} 0%, ${accentRef.current} ${pct}%, ${trackRef.current} ${pct}%, ${trackRef.current} 100%)`;
  }, [audioDuration]);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const spreadCardRef = useRef<HTMLDivElement | null>(null);
  const openedOnceRef = useRef(false);
  const autoPlayNextRef = useRef(false);
  const spreadViewportRef = useRef<HTMLDivElement | null>(null);
  const spreadTrackRef = useRef<HTMLDivElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const autoScrollResumeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    loadVocabMatcher().then(setVocabMatcher).catch(() => { });
    api.health().then((h) => setCdnBaseUrl(h.cardsCdnUrl || "")).catch(() => { });
    loadPodcastIndex()
      .then((data) => setEpisodes(data.episodes))
      .catch(() => setError("无法读取播客目录。"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    return subscribePrivateWorkspaceChanges((keys) => {
      if (keys.includes("english:podcast-font-idx-v1")) {
        setFontIdx(loadPodcastFontIdx());
      }
      if (keys.includes("english:podcast-rate-v1")) {
        setSpeed(loadPodcastRate());
      }
      if (keys.includes("english:podcast-show-zh-v1")) {
        setShowZh(loadPodcastShowZh());
      }
      if (keys.includes("english:completed-podcasts-v1")) {
        setCompletedIds(loadCompletedPodcastIds());
      }
      if (keys.includes("english:vocab-bookmarked-v1")) {
        setVocabBookmarks(loadVocabProgress().bookmarked);
      }
      if (keys.includes("english:vocab-mastered-v1")) {
        setVocabMastered(loadVocabProgress().mastered);
      }
    });
  }, []);

  useEffect(() => {
    if (isAndroidApp() && nativeSessionMatchesSource(episode?.audioUrl ?? "")) {
      void nativePlaybackSync({ rate: speed });
      return;
    }
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed, episode?.id, episode?.audioUrl]);

  const cues = episode?.cues ?? [];
  const activeCue = activeCueIndex >= 0 ? cues[activeCueIndex] ?? null : null;

  const groupedCues = useMemo(() => groupPodcastCues(episode, cues), [episode, cues]);
  useEffect(() => { setExtraGroups(0); }, [episode?.id]);

  const pcLayout = usePcLayout();
  const dualSpreadActive = pcLayout && dualPage && spreadLayout.cardWidth >= 960 && spreadLayout.height >= 180;

  const holdSpreadSave = useRef(false);
  useEffect(() => {
    if (!episode?.id) return;
    holdSpreadSave.current = true;
    const saved = Number(sessionStorage.getItem(`english:podcast-spread:${episode.id}`) ?? "0");
    setSpreadPage(Number.isFinite(saved) ? Math.max(0, Math.floor(saved)) : 0);
  }, [episode?.id]);
  useEffect(() => {
    if (!episode?.id) return;
    if (holdSpreadSave.current) {
      holdSpreadSave.current = false;
      return;
    }
    sessionStorage.setItem(`english:podcast-spread:${episode.id}`, String(spreadPage));
  }, [episode?.id, spreadPage]);

  const hasBilingual = useMemo(
    () => cues.some((cue) => Boolean(cue.zh)) || Boolean(episode?.zhParagraphs?.length),
    [cues, episode?.zhParagraphs],
  );

  useDualPageSpread(
    dualPage && Boolean(selectedMeta),
    spreadCardRef,
    spreadViewportRef,
    spreadTrackRef,
    setSpreadLayout,
    setSpreadPage,
    `${episode?.id ?? ""}:${fontIdx}:${immersive}:${showVocabHints}:${showZh && hasBilingual}:${groupedCues.length}:${selectedMeta?.id ?? ""}:${dualSpreadActive}`,
  );

  function turnSpread(dir: "next" | "prev") {
    if (dir === "next") {
      if (spreadPage >= spreadLayout.totalSpreads - 1) return;
      setSpreadPage((p) => Math.min(spreadLayout.totalSpreads - 1, p + 1));
    } else {
      if (spreadPage <= 0) return;
      setSpreadPage((p) => Math.max(0, p - 1));
    }
    setBookFlip({ dir, key: Date.now() });
  }

  useEffect(() => {
    if (!bookFlip) return;
    const timer = window.setTimeout(() => setBookFlip(null), 380);
    return () => window.clearTimeout(timer);
  }, [bookFlip]);

  useEffect(() => {
    document.documentElement.classList.toggle("novel-immersive", immersive);
    return () => document.documentElement.classList.remove("novel-immersive");
  }, [immersive]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && immersive && !activeVocabCard) {
        setImmersive(false);
        return;
      }
      if (activeVocabCard || isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        if (dualSpreadActive) {
          e.preventDefault();
          turnSpread(e.key === "ArrowRight" ? "next" : "prev");
        } else if (nudgeMediaTime(audioRef.current, e.key === "ArrowRight" ? 5 : -5)) {
          e.preventDefault();
        }
      } else if (e.key === "[") {
        e.preventDefault();
        stepCue(-1);
      } else if (e.key === "]") {
        e.preventDefault();
        stepCue(1);
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        setSpeed((current) => {
          const next = nextPlaybackRate(current);
          savePodcastRate(next);
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dualSpreadActive, spreadPage, spreadLayout.totalSpreads, activeVocabCard, immersive, selectedMeta, cues]);

  const dualStride = dualSpreadActive ? spreadGeometry(spreadLayout.width).stride : 0;

  /** 用户滚轮/触摸浏览时暂停自动居中，停止操作 4 秒后恢复。 */
  const pauseAutoScroll = useCallback(() => {
    autoScrollPausedRef.current = true;
    if (autoScrollResumeTimerRef.current !== null) {
      window.clearTimeout(autoScrollResumeTimerRef.current);
    }
    autoScrollResumeTimerRef.current = window.setTimeout(() => {
      autoScrollPausedRef.current = false;
      autoScrollResumeTimerRef.current = null;
      const el = activeLineRef.current;
      if (!el) return;
      if (dualStride > 0) {
        const page = Math.max(0, Math.floor(el.offsetLeft / dualStride));
        setSpreadPage((prev) => (prev === page ? prev : page));
        return;
      }
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 4000);
  }, [dualStride]);

  const resumeAutoScroll = useCallback(() => {
    autoScrollPausedRef.current = false;
    if (autoScrollResumeTimerRef.current !== null) {
      window.clearTimeout(autoScrollResumeTimerRef.current);
      autoScrollResumeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (autoScrollResumeTimerRef.current !== null) {
        window.clearTimeout(autoScrollResumeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (autoScrollPausedRef.current || activeCueIndex < 0) return;
    const el = activeLineRef.current;
    if (!el) return;
    if (dualSpreadActive && dualStride > 0) {
      const page = Math.max(0, Math.floor(el.offsetLeft / dualStride));
      setSpreadPage((prev) => (prev === page ? prev : page));
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeCueIndex, dualSpreadActive, dualStride]);

  const openEpisode = useCallback(async (meta: PodcastEpisodeMeta, preserveCurrent = true) => {
    flushPlaybackPosition();
    audioRef.current?.pause();
    const saved = loadPlaybackPosition(`podcast:${meta.id}`);
    resumeAtRef.current = saved;
    setSelectedMeta(meta);
    if (!preserveCurrent) {
      setEpisode(null);
      setEpLoading(true);
    }
    setActiveVocabCard(null);
    setSavedLines(new Set());
    setIsPlaying(false);
    seekArmedRef.current = false;
    setSeekArmed(false);
    setAudioDuration(0);
    paintProgress(0);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
    setLockedCue(null);
    setError("");
    saveLastPodcastId(meta.id);
    try {
      const content = await loadPodcastEpisode(meta.file);
      setEpisode(content);
      saveCachedLastEpisode(content);
      const savedText = new Set(loadUserChunks().filter((chunk) => chunk.source === "podcast").map((chunk) => chunk.en.trim().toLowerCase()));
      setSavedLines(new Set((content.cues ?? []).filter((cue) => savedText.has(cue.text.trim().toLowerCase())).map((cue) => cue.id)));
      const idx = episodes.findIndex((item) => item.id === meta.id);
      if (idx >= 0 && episodes[idx + 1]) {
        prefetchPodcastEpisode(episodes[idx + 1].file);
      }
    } catch {
      setError("加载播客文稿失败。");
    } finally {
      setEpLoading(false);
    }
  }, [paintProgress, episodes]);

  useEffect(() => {
    const startId = loadLastPodcastId() || DEFAULT_PODCAST_ID;
    const startFile = podcastFileFromId(startId);
    // Warm the initial episode transcript in parallel with the episode index.
    void loadPodcastEpisode(startFile)
      .then((content) => {
        if (!openedOnceRef.current) {
          setEpisode(content);
          saveCachedLastEpisode(content);
          setEpLoading(false);
          setSelectedMeta((prev) => prev ?? {
            id: content.id,
            number: content.number,
            title: content.title,
            file: startFile,
            audioUrl: content.audioUrl,
            size: 0,
            wordCount: content.wordCount,
            estimatedMinutes: content.estimatedMinutes,
          });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (openedOnceRef.current || loading || !episodes.length) return;
    openedOnceRef.current = true;
    const saved = loadLastPodcastId();
    const start = episodes.find((ep) => ep.id === saved) ?? episodes[0];
    setSelectedMeta(start);
    if (episode && episode.id === start.id) {
      const idx = episodes.findIndex((item) => item.id === start.id);
      if (idx >= 0 && episodes[idx + 1]) {
        prefetchPodcastEpisode(episodes[idx + 1].file);
      }
      return;
    }
    void openEpisode(start, false);
  }, [loading, episodes, openEpisode, episode]);

  useEffect(() => {
    const meta = routeRequestRef.current.take(routeQuery, episodes);
    if (meta) { setViewMode("player"); void openEpisode(meta, false); }
  }, [routeQuery, episodes, openEpisode]);

  function toggleCompleted(id: string) {
    const next = new Set(completedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCompletedIds(next);
    saveCompletedPodcastIds(next);
  }

  function seekBy(deltaSec: number) {
    const src = episode?.audioUrl ?? "";
    if (isAndroidApp() && nativeSessionMatchesSource(src)) {
      const s = playbackController.state;
      const maxTime = s.duration > 0 ? s.duration : audioDuration || 99999;
      const nextTime = Math.max(0, Math.min(maxTime, s.position + deltaSec));
      void nativePlaybackCommand("seek", nextTime);
      paintProgress(nextTime);
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    const maxTime = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : audioDuration || 99999;
    const nextTime = Math.max(0, Math.min(maxTime, el.currentTime + deltaSec));
    el.currentTime = nextTime;
    paintProgress(nextTime);
  }

  function toggleAudioPlayback() {
    const src = episode?.audioUrl ?? "";
    if (isAndroidApp() && src) {
      const s = playbackController.state;
      if (nativeSessionMatchesSource(src)) {
        void nativePlaybackCommand(nativePlaybackAudible(s) ? "pause" : "play");
      } else {
        const saved = selectedMeta ? loadPlaybackPosition(`podcast:${selectedMeta.id}`) : resumeAtRef.current;
        void startNativePlaybackForSource(src, {
          position: saved > 1 ? saved : 0,
          rate: speed,
          playing: true,
          autoAdvance: true,
          loop: loopSentence && lockedCue ? { start: lockedCue.startSec, end: lockedCue.endSec } : undefined,
        }).then(() => {
          seekArmedRef.current = true;
          setSeekArmed(true);
        }).catch(() => { });
      }
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    if (el.paused || el.ended) {
      void el.play().then(() => {
        seekArmedRef.current = true;
        setSeekArmed(true);
      }).catch(() => { });
    } else {
      el.pause();
    }
  }

  function closeAudioPlayback() {
    const pos = isAndroidApp() && nativeSessionMatchesSource(episode?.audioUrl ?? "")
      ? playbackController.state.position
      : audioRef.current?.currentTime ?? 0;
    void stopPlayback();
    const el = audioRef.current;
    if (selectedMeta && pos > 1) {
      rememberPlaybackPosition(`podcast:${selectedMeta.id}`, pos);
    }
    flushPlaybackPosition();
    el?.pause();
    autoPlayNextRef.current = false;
    seekArmedRef.current = false;
    setSeekArmed(false);
    setIsPlaying(false);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
    setLockedCue(null);
  }

  useCadenceBackStep(
    viewMode === "player",
    () => {
      if (toolsDrawerOpen) {
        setToolsDrawerOpen(false);
        return;
      }
      if (immersive) {
        setImmersive(false);
        return;
      }
      closeAudioPlayback();
      setToolsDrawerOpen(false);
      setViewMode("hub");
    },
    `${toolsDrawerOpen}:${immersive}`,
  );

  const jumpToCue = useCallback(
    (cue: PodcastCue) => {
      if (!seekArmedRef.current) return;
      resumeAutoScroll();
      setLockedCue(cue);
      const idx = cues.findIndex((item) => item.id === cue.id);
      if (idx >= 0) {
        activeCueIndexRef.current = idx;
        setActiveCueIndex(idx);
      }
      const nextTime = cue.startSec + 0.01;
      const src = episode?.audioUrl ?? "";
      if (isAndroidApp() && src) {
        if (!nativeSessionMatchesSource(src)) {
          void startNativePlaybackForSource(src, {
            position: nextTime,
            rate: speed,
            playing: true,
            autoAdvance: true,
            loop: loopSentence ? { start: cue.startSec, end: cue.endSec } : undefined,
          }).then(() => {
            seekArmedRef.current = true;
            setSeekArmed(true);
          });
        } else {
          void nativePlaybackCommand("seek", nextTime).then(() => {
            if (!playbackController.state.playing) return nativePlaybackCommand("play");
          });
        }
        paintProgress(nextTime);
        return;
      }
      const el = audioRef.current;
      if (!el) return;
      el.currentTime = nextTime;
      paintProgress(nextTime);
      void el.play().catch(() => { });
    },
    [cues, episode?.audioUrl, loopSentence, paintProgress, resumeAutoScroll, speed],
  );

  const saveCue = useCallback(
    (cue: PodcastCue) => {
      if (!selectedMeta) return;
      addUserChunk({
        en: cue.text,
        zh: cue.zh || "",
        context: `EP ${String(selectedMeta.number).padStart(3, "0")} · ${selectedMeta.title}`,
        source: "podcast",
        sourceRef: selectedMeta.title,
      });
      setSavedLines((prev) => {
        if (prev.has(cue.id)) return prev;
        const next = new Set(prev);
        next.add(cue.id);
        return next;
      });
    },
    [selectedMeta],
  );

  function stepCue(delta: -1 | 0 | 1) {
    if (!cues.length) return;
    const base = activeCueIndex >= 0 ? activeCueIndex : 0;
    const targetIdx = Math.max(0, Math.min(cues.length - 1, base + delta));
    jumpToCue(cues[targetIdx]);
  }

  useEffect(() => {
    if (!isPlaying || (isAndroidApp() && nativeSessionMatchesSource(episode?.audioUrl ?? ""))) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) handleTimeUpdate(el.currentTime);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, cues, episode?.audioUrl, loopSentence, lockedCue]);

  function handleTimeUpdate(t: number) {
    paintProgress(t);
    if (selectedMeta && seekArmedRef.current) rememberPlaybackPosition(`podcast:${selectedMeta.id}`, t);
    if (!seekArmedRef.current || !cues.length) return;
    if (loopSentence && lockedCue && t >= lockedCue.endSec && audioRef.current && !isNativePlaybackOwner()) {
      audioRef.current.currentTime = lockedCue.startSec + 0.01;
      void audioRef.current.play().catch(() => { });
      return;
    }
    const idx = findCueIndexAtTime(cues, t);
    if (idx !== activeCueIndexRef.current) {
      activeCueIndexRef.current = idx;
      setActiveCueIndex(idx);
    }
  }

  useBackgroundMedia({
    autoAdvance: true,
    source: episode?.audioUrl ?? "",
    media: () => audioRef.current,
    loop: loopSentence && lockedCue ? { start: lockedCue.startSec, end: lockedCue.endSec } : undefined,
    onState: state => {
      setSpeed(state.rate);
      if (state.duration > 0) setAudioDuration(state.duration);
      seekArmedRef.current = true;
      setSeekArmed(true);
      setIsPlaying(nativePlaybackAudible(state));
      handleTimeUpdate(state.position);
    },
  });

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
        source: "podcast",
        sourceRef: selectedMeta?.title,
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

  const currentSeriesIsEp = Boolean(selectedMeta?.id.startsWith("englishpod-"));
  const seriesEpisodes = useMemo(
    () =>
      episodes.filter((ep) =>
        currentSeriesIsEp ? ep.id.startsWith("englishpod-") : !ep.id.startsWith("englishpod-"),
      ),
    [episodes, currentSeriesIsEp],
  );
  const activeIdx = selectedMeta ? seriesEpisodes.findIndex((e) => e.id === selectedMeta.id) : -1;
  const nextEp = activeIdx >= 0 && activeIdx < seriesEpisodes.length - 1 ? seriesEpisodes[activeIdx + 1] : null;
  const volumes = useMemo(() => groupPodcastVolumes(seriesEpisodes), [seriesEpisodes]);

  const activeMatcher = showVocabHints ? vocabMatcher : null;

  const paragraphFallbackBlocks = useMemo(() => {
    if (groupedCues.length > 0 || !episode) return [];
    return mergePodcastParagraphIndices(episode.paragraphs).map((indices) => ({
      keyPrefix: indices.join("-"),
      lines: indices.flatMap((pIdx) => {
        const enLines = (episode.paragraphs[pIdx] ?? "")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        const zhLines = (episode.zhParagraphs?.[pIdx] ?? "")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        return enLines.map((en, i) => ({ en, zh: zhLines[i] || "" }));
      }),
    }));
  }, [groupedCues.length, episode]);

  const episodeTokensByKey = useMemo(() => {
    const map = new Map<string, VocabToken[]>();
    if (!activeMatcher) return map;
    const seenIds = new Set<string>();
    if (groupedCues.length > 0) {
      for (const group of groupedCues) {
        for (const { cue } of group.items) {
          map.set(cue.id, tokenizeVocabMatches(cue.text, activeMatcher, { seenIds, excludedIds: vocabMastered }));
        }
      }
      return map;
    }
    for (const block of paragraphFallbackBlocks) {
      block.lines.forEach(({ en }, lineIndex) => {
        const key = `${block.keyPrefix}-${lineIndex}`;
        map.set(key, tokenizeVocabMatches(en, activeMatcher, { seenIds, excludedIds: vocabMastered }));
      });
    }
    return map;
  }, [activeMatcher, groupedCues, paragraphFallbackBlocks, vocabMastered]);

  function renderTranscriptBody() {
    if (groupedCues.length > 0) {
      return groupedCues.flatMap((group) =>
        group.items.map(({ cue, index }) => {
          const active = (isPlaying || seekArmed) && index === activeCueIndex;
          return (
            <ReaderCueLine
              key={cue.id}
              cueId={cue.id}
              lineId={cue.id}
              text={cue.text}
              zhText={showZh ? cue.zh : undefined}
              active={active}
              clickable={seekArmed}
              fontSize={fontStyle.size}
              lineHeight={fontStyle.lineHeight}
              zhFontSize={fontStyle.zhSize}
              zhLineHeight={fontStyle.zhLineHeight}
              breakInside={dualSpreadActive}
              c={c}
              vocabMatcher={activeMatcher}
              vocabMastered={vocabMastered}
              tokens={episodeTokensByKey.get(cue.id)}
              annotations={annotationsByLine.get(cue.id)}
              activeLineRef={active ? activeLineRef : undefined}
              onActivate={() => jumpToCue(cue)}
              onOpenVocab={openVocabCard}
              onCaptureSelection={() => void selection.capture(cue.id, cue.text)}
              onRemoveAnnotation={(selectedText, startIndex) => selection.removeNote(cue.id, selectedText, startIndex)}
            />
          );
        }),
      );
    }
    return paragraphFallbackBlocks.flatMap((block) =>
      block.lines.map(({ en, zh }, lineIndex) => {
        const key = `${block.keyPrefix}-${lineIndex}`;
        return (
          <ReaderCueLine
            key={key}
            lineId={key}
            text={en}
            zhText={showZh && zh ? zh : undefined}
            active={false}
            clickable={false}
            fontSize={fontStyle.size}
            lineHeight={fontStyle.lineHeight}
            zhFontSize={fontStyle.zhSize}
            zhLineHeight={fontStyle.zhLineHeight}
            breakInside={dualSpreadActive}
            c={c}
            vocabMatcher={activeMatcher}
            vocabMastered={vocabMastered}
            tokens={episodeTokensByKey.get(key)}
            annotations={annotationsByLine.get(key)}
            onOpenVocab={openVocabCard}
            onCaptureSelection={() => void selection.capture(key, en)}
            onRemoveAnnotation={(selectedText, startIndex) => selection.removeNote(key, selectedText, startIndex)}
          />
        );
      }),
    );
  }

  if (viewMode === "hub") {
    const dailyPool = episodes.filter((ep) => !ep.id.startsWith("englishpod-"));
    const epPool = episodes.filter((ep) => ep.id.startsWith("englishpod-"));
    const seriesPool =
      hubSeries === "daily" ? dailyPool : hubSeries === "englishpod" ? epPool : episodes;
    const q = hubQuery.trim().toLowerCase();
    const filteredEpisodes = seriesPool.filter((ep) => {
      if (hubStatus === "done" && !completedIds.has(ep.id)) return false;
      if (hubStatus === "pending" && completedIds.has(ep.id)) return false;
      if (q) {
        const hay = `${String(ep.number).padStart(3, "0")} ${ep.title}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const visibleEpisodes = filteredEpisodes.slice(0, hubLimit);

    return (
      <div className="container-page space-y-5 pb-8 zen-page-enter">
        <EnglishPageHeader
          c={c}
          eyebrow="PODCAST LIBRARY"
          title="英语播客"
          description="选择一期播客开始双语精听、划词翻译与生词收藏。"
        />

        {selectedMeta && (
          <Card c={c} hover className="p-3.5 sm:p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: c.accent }}>
                  <span>上次收听</span>
                  <span className="zen-tnum opacity-80">
                    {selectedMeta.id.startsWith("englishpod-") ? "EnglishPod" : "日常英语"} · #{String(selectedMeta.number).padStart(3, "0")}
                  </span>
                </div>
                <p className="mt-0.5 text-sm sm:text-base font-semibold truncate" style={{ color: c.fg }} lang="en">
                  {selectedMeta.title}
                </p>
              </div>
              <EnglishButton
                c={c}
                variant="primary"
                className="shrink-0"
                onClick={() => setViewMode("player")}
              >
                继续收听 →
              </EnglishButton>
            </div>
          </Card>
        )}

        {loading && !episodes.length ? (
          <div className="py-16 text-center text-sm" style={{ color: c.fgMuted }}>
            {error || "正在加载播客集库…"}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="播客系列">
                  {(
                    [
                      { id: "all", label: `全部 (${episodes.length})` },
                      { id: "daily", label: `日常英语 (${dailyPool.length})` },
                      { id: "englishpod", label: `EnglishPod (${epPool.length})` },
                    ] as const
                  ).map((tab) => {
                    const active = hubSeries === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setHubSeries(tab.id);
                          setHubLimit(60);
                        }}
                        className={filterChipClassName(true)}
                        style={filterChipStyle(active, c)}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="收听进度">
                  {(
                    [
                      { id: "all", label: "全部状态" },
                      { id: "pending", label: "未完成" },
                      { id: "done", label: "已完成" },
                    ] as const
                  ).map((tab) => {
                    const active = hubStatus === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setHubStatus(tab.id);
                          setHubLimit(60);
                        }}
                        className={filterChipClassName(true)}
                        style={filterChipStyle(active, c)}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <SearchField
                c={c}
                value={hubQuery}
                onChange={(val) => {
                  setHubQuery(val);
                  setHubLimit(60);
                }}
                placeholder="搜索期号或英文标题…"
                label="搜索播客"
                className="w-full"
              />
            </div>

            {filteredEpisodes.length === 0 ? (
              <Card c={c} className="py-14 text-center">
                <p className="text-sm" style={{ color: c.fgMuted }}>
                  没有找到匹配的播客，换个关键词或筛选条件试试。
                </p>
              </Card>
            ) : (
              <>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleEpisodes.map((ep) => {
                    const isEp = ep.id.startsWith("englishpod-");
                    const isDone = completedIds.has(ep.id);
                    const isCurrent = selectedMeta?.id === ep.id;
                    return (
                      <Card
                        key={ep.id}
                        c={c}
                        hover
                        onClick={() => {
                          setViewMode("player");
                          void openEpisode(ep);
                        }}
                        className="p-3.5 cursor-pointer flex flex-col justify-between gap-2.5"
                        style={isCurrent ? { borderColor: c.accent } : undefined}
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold zen-tnum"
                              style={{ background: c.accentDim, color: c.accent }}
                            >
                              {isEp ? "EnglishPod" : "日常英语"} · #{String(ep.number).padStart(3, "0")}
                            </span>
                            {isDone && (
                              <span
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                style={{ background: c.successDim, color: c.success }}
                              >
                                <CheckIcon size={11} />已完成
                              </span>
                            )}
                          </div>
                          <h3 className="text-sm font-semibold leading-snug line-clamp-2" style={{ color: c.fg }} lang="en">
                            {ep.title}
                          </h3>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t text-xs" style={{ borderColor: c.borderSub, color: c.fgMuted }}>
                          <span className="zen-tnum">
                            约 {ep.estimatedMinutes} 分钟 · {ep.wordCount} 词
                          </span>
                          <span className="font-semibold" style={{ color: c.accent }} aria-hidden="true">→</span>
                        </div>
                      </Card>
                    );
                  })}
                </div>
                {hubLimit < filteredEpisodes.length && (
                  <div className="pt-2 text-center">
                    <EnglishButton
                      c={c}
                      variant="secondary"
                      onClick={() => setHubLimit((prev) => prev + 60)}
                    >
                      加载更多（还有 {filteredEpisodes.length - hubLimit} 期）
                    </EnglishButton>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!selectedMeta) {
    return (
      <div className="py-20 text-center text-sm" style={{ color: c.fgMuted }}>
        {error || (loading ? "正在打开播客目录…" : "正在打开这一集…")}
      </div>
    );
  }

  function renderReadingTools() {
    return (
      <>
        <ReaderToolButton
          c={c}
          label="返回集库"
          onClick={() => {
            closeAudioPlayback();
            setToolsDrawerOpen(false);
            setViewMode("hub");
          }}
        />
        <ReaderToolButton c={c} label="波浪线" active={showVocabHints} onClick={() => setShowVocabHints((value) => !value)} />
        {hasBilingual && (
          <ReaderToolButton
            c={c}
            label="双语"
            active={showZh}
            onClick={() => setShowZh((value) => {
              const next = !value;
              savePodcastShowZh(next);
              return next;
            })}
          />
        )}
        <ReaderToolButton
          c={c}
          label={`字号 ${fontStyle.label}`}
          onClick={() => setFontIdx((index) => {
            const next = (index + 1) % READING_FONT_SIZES.length;
            savePodcastFontIdx(next);
            return next;
          })}
        />
        {pcLayout && (
          <ReaderToolButton
            c={c}
            label={dualPageLabel(dualPage, spreadLayout.cardWidth)}
            active={dualPage}
            onClick={() => {
              setDualPage((value) => {
                saveDualPagePreference(!value);
                return !value;
              });
              setSpreadPage(0);
            }}
          />
        )}
        {episode?.audioUrl && (
          <ReaderToolButton
            c={c}
            label={isPlaying ? "暂停" : seekArmed ? "继续" : "播放音频"}
            active={isPlaying || seekArmed}
            onClick={toggleAudioPlayback}
          />
        )}
        {episode?.audioUrl && (isPlaying || seekArmed) && <ReaderToolButton c={c} label="关闭音频" onClick={closeAudioPlayback} />}
        {episode?.audioUrl && (
          <ReaderToolButton
            c={c}
            label={`${speed}×`}
            active={speed !== 1}
            onClick={() => setSpeed((value) => {
              const next = SPEEDS[(SPEEDS.indexOf(value) + 1) % SPEEDS.length];
              savePodcastRate(next);
              return next;
            })}
          />
        )}
        <ReaderToolButton
          c={c}
          label={immersive ? "退出沉浸" : "沉浸模式"}
          active={immersive}
          onClick={() => {
            setImmersive((value) => !value);
            setToolsDrawerOpen(false);
          }}
        />
        {episode?.audioUrl && (
          <OfflineDownloadButton
            c={c}
            id={episode.id}
            title={episode.title}
            module="podcasts"
            remoteUrl={episode.audioUrl}
          />
        )}
      </>
    );
  }

  const activeVolume = volumes.find((volume) => volume.chapters.some((chapter) => chapter.id === selectedMeta.id));
  const seriesLabel = `${selectedMeta.id.startsWith("englishpod-") ? "ENGLISHPOD PODCAST" : "DAILY ENGLISH TALK"} · ${activeVolume?.name ?? ""}`;
  return (
    <>
      <ReaderStage immersive={immersive}>
        <ReaderBook
          c={c}
          cardRef={spreadCardRef}
          viewportRef={spreadViewportRef}
          trackRef={spreadTrackRef}
          dualPage={dualPage}
          dualSpreadActive={dualSpreadActive}
          immersive={immersive}
          spreadLayout={spreadLayout}
          spreadPage={spreadPage}
          bookFlip={bookFlip}
          runningLeft={seriesLabel}
          runningRight={selectedMeta.title}
          onUserScroll={pauseAutoScroll}
          before={episode?.audioUrl && (
            <audio
              key={episode.id}
              ref={audioRef}
              preload={seekArmed || isPlaying ? "auto" : "metadata"}
              src={isAndroidApp() ? undefined : episode.audioUrl}
              onLoadedMetadata={(e) => {
                const duration = e.currentTarget.duration;
                if (Number.isFinite(duration)) setAudioDuration(duration);
                e.currentTarget.playbackRate = speed;
                if (autoPlayNextRef.current) {
                  autoPlayNextRef.current = false;
                  e.currentTarget.currentTime = 0;
                  paintProgress(0);
                  seekArmedRef.current = true;
                  setSeekArmed(true);
                  void e.currentTarget.play().catch(() => { });
                  return;
                }
                const saved = resumeAtRef.current;
                if (saved > 1 && (!Number.isFinite(duration) || saved < duration - 1)) {
                  e.currentTarget.currentTime = saved;
                  paintProgress(saved);
                }
              }}
              onDurationChange={(e) => {
                if (Number.isFinite(e.currentTarget.duration)) setAudioDuration(e.currentTarget.duration);
              }}
              onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget.currentTime)}
              onSeeked={(e) => handleTimeUpdate(e.currentTarget.currentTime)}
              onPlay={() => {
                seekArmedRef.current = true;
                setSeekArmed(true);
                setIsPlaying(true);
              }}
              onPause={() => setIsPlaying(false)}
              onEnded={() => {
                if (selectedMeta && !completedIds.has(selectedMeta.id)) toggleCompleted(selectedMeta.id);
                if (nextEp) {
                  autoPlayNextRef.current = true;
                  void openEpisode(nextEp);
                  return;
                }
                setIsPlaying(false);
              }}
              onError={() => setError("音频加载失败，请确认本集音频文件还在本地。")}
              className="hidden"
            />
          )}
          footer={!epLoading && (
            <BookSpreadFooter
              c={c}
              page={spreadPage}
              total={spreadLayout.totalSpreads}
              onPrev={() => turnSpread("prev")}
              onNext={() => (spreadPage < spreadLayout.totalSpreads - 1 ? turnSpread("next") : nextEp && void openEpisode(nextEp))}
              prevDisabled={spreadPage === 0}
              nextDisabled={spreadPage >= spreadLayout.totalSpreads - 1 && !nextEp}
              nextLabel={spreadPage < spreadLayout.totalSpreads - 1 ? "下一页 →" : "下一篇 →"}
              nextSolid={spreadPage >= spreadLayout.totalSpreads - 1}
              centerExtra="折页"
              leftMark={`— ${spreadPage * 2 + 1} —`}
              rightMark={spreadLayout.numCols > spreadPage * 2 + 1 ? `— ${spreadPage * 2 + 2} —` : undefined}
            />
          )}
          dock={
            <ReaderToolDock
              c={c}
              drawerOpen={toolsDrawerOpen}
              onDrawerOpenChange={setToolsDrawerOpen}
              drawerRef={toolsDrawerRef}
              boundsRef={spreadCardRef}
            >
              {renderReadingTools()}
            </ReaderToolDock>
          }
        >
          {epLoading ? (
            <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>正在打开这一篇…</p>
          ) : (
            <>
              {(!dualSpreadActive || spreadPage === 0) && (
                <ReaderHeader
                  c={c}
                  compact={dualSpreadActive}
                  immersive={immersive}
                  eyebrow={seriesLabel}
                  title={selectedMeta.title}
                  subtitle={showZh ? episode?.titleZh : undefined}
                  meta={`约 ${episode?.wordCount ?? selectedMeta.wordCount} 词 · ${activeIdx + 1}/${seriesEpisodes.length}`}
                />
              )}
              <ReaderBody immersive={immersive}>{renderTranscriptBody()}</ReaderBody>
              <ReaderEnd
                c={c}
                nextLabel={nextEp ? `下一篇 · ${nextEp.title}` : undefined}
                onNext={nextEp ? () => void openEpisode(nextEp) : undefined}
                doneText="已读完最后一篇"
              />
              {error && <p className="mt-6 text-sm" style={{ color: c.danger }}>{error}</p>}
            </>
          )}
        </ReaderBook>
      </ReaderStage>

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

      <VocabCardPopover
        card={activeVocabCard}
        c={c}
        cdnBaseUrl={cdnBaseUrl}
        bookmarked={activeVocabCard ? vocabBookmarks.has(activeVocabCard.entry.id) : false}
        mastered={activeVocabCard ? vocabMastered.has(activeVocabCard.entry.id) : false}
        onClose={() => setActiveVocabCard(null)}
        onToggleBookmark={toggleVocabCardBookmark}
        onToggleMastered={toggleVocabCardMastered}
      />
    </>
  );
}
