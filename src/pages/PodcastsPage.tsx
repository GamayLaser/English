import { useCadenceDismiss } from "../features/navigation/cadenceBackStack";
import { matchesTerms, searchText } from "../components/ui/searchText";
import { nextInQueue } from "../features/media/mobilePlayback";
import { LibraryHubChrome } from "../components/english/LibraryHubChrome";
import {
  PodcastActiveFilterChips,
  PodcastDesktopStatusChips,
  PodcastMobileFilterSheet,
} from "../components/podcasts/PodcastHubFilters";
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
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { VocabEntry } from "@shared/schemas";
import { EnglishButton, EnglishLoadMore, EnglishPageHeader } from "../components/english/EnglishUi";
import { OfflineDownloadButton } from "../components/english/OfflineDownloadButton";
import { Card } from "../components/ui";
import { CheckIcon } from "../components/ui/navigationIcons";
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
import { nextPlaybackRate, useApplyPlaybackRate } from "../features/media/playbackRates";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import { SelectionPopup } from "../components/reading/SelectionPopup";
import { loadMediaAnnotations, type MediaAnnotation } from "../features/reading/mediaAnnotations";
import { useSelectionTranslate } from "../features/reading/useSelectionTranslate";
import { INITIAL_SPREAD_LAYOUT, loadDualPagePreference, saveDualPagePreference, useDualPageSpread, usePcLayout } from "../features/reading/dualPageSpread";
import { loadLiaisonEnabled, saveLiaisonEnabled } from "../features/reading/liaison";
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
  const [playbackParams, setPlaybackParams] = useSearchParams();
  const { key: routeKey } = useLocation();
  const routeRequest = useMemo(() => new PlaybackRouteRequest(), [routeKey]);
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
  const [showLiaison, setShowLiaison] = useState(loadLiaisonEnabled);
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState<"hub" | "player">("hub");
  const [hubSeries, setHubSeries] = useSavedView<"all" | "daily" | "englishpod">("hubSeries", "all");
  const [hubStatus, setHubStatus] = useSavedView<"all" | "pending" | "done">("hubStatus", "all");
  const [hubQuery, setHubQuery] = useSavedView("hubQuery", "");
  const [hubLimit, setHubLimit] = useSavedView("hubLimit", 60);
  const [podcastMobileFilterOpen, setPodcastMobileFilterOpen] = useState(false);
  useCadenceDismiss(podcastMobileFilterOpen, () => setPodcastMobileFilterOpen(false));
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
  const { fontIdx, setFontIdx, fontStyle } = useReadingStyle(loadPodcastFontIdx);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [spreadPage, setSpreadPage] = useState(0);
  const [extraGroups, setExtraGroups] = useState(0);
  const [spreadLayout, setSpreadLayout] = useState(INITIAL_SPREAD_LAYOUT);
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [showVocabHints, setShowVocabHints] = useSavedView("hints",true);
  const [showZh, setShowZh] = useState(loadPodcastShowZh);
  const [bookFlip, setBookFlip] = useState<{ dir: "next" | "prev"; key: number } | null>(null);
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
  useStudyActivity({ module: "podcasts", contentId: viewMode === "player" ? selectedMeta?.id ?? "" : "", title: selectedMeta?.title ?? "", background: true, enabled: viewMode === "player", media: () => audioRef.current });
  const progressBarRef = useRef<HTMLInputElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  const accentRef = useRef(c.accent);
  const trackRef = useRef(c.inputBg);
  accentRef.current = c.accent;
  trackRef.current = c.inputBg;

  const paintProgress = useCallback((t: number) => {
    if (elapsedRef.current) elapsedRef.current.textContent = formatAudioClock(t);
    const bar = progressBarRef.current;
    const rawDuration = audioRef.current?.duration ?? 0;
    const safe = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
    if (!bar || safe <= 0) return;
    bar.max = String(safe);
    bar.value = String(Math.min(t, safe));
    const pct = Math.min(100, (Math.min(t, safe) / safe) * 100);
    bar.style.background = `linear-gradient(to right, ${accentRef.current} 0%, ${accentRef.current} ${pct}%, ${trackRef.current} ${pct}%, ${trackRef.current} 100%)`;
  }, []);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const spreadCardRef = useRef<HTMLDivElement | null>(null);
  const openedOnceRef = useRef(false);
  const autoPlayNextRef = useRef(false);
  const spreadViewportRef = useRef<HTMLDivElement | null>(null);
  const spreadTrackRef = useRef<HTMLDivElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const [manualScroll, setManualScroll] = useState(false);
  useEffect(() => {
    autoScrollPausedRef.current = false;
    setManualScroll(false);
  }, [episode?.id]);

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

  useApplyPlaybackRate(audioRef, speed, episode?.id);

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

  function pauseAutoScroll() {
    if (activeCueIndex < 0) return;
    autoScrollPausedRef.current = true;
    setManualScroll(true);
  }

  const resumeAutoScroll = useCallback(() => {
    autoScrollPausedRef.current = false;
    setManualScroll(false);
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
    if (preserveCurrent) audioRef.current?.pause();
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
    const meta = routeRequest.take(routeQuery, episodes);
    if (meta) { setViewMode("player"); void openEpisode(meta, false); return; }
    const epParam = playbackParams.get("ep");
    if (epParam && episodes.length > 0 && viewMode === "hub") {
      const target = episodes.find((e) => e.id === epParam);
      if (target) {
        setViewMode("player");
        void openEpisode(target, false);
      }
    }
  }, [routeRequest, routeQuery, episodes, openEpisode, playbackParams, viewMode]);
  useMobileDetail(viewMode === "player");
  useVisit("/podcasts", viewMode === "player" ? episode?.title ?? "" : "", episode?.id);
  useListPosition("podcasts", viewMode === "hub" && !loading);
  useReaderPosition("podcast:" + episode?.id, spreadViewportRef, viewMode === "player" && Boolean(episode) && !dualSpreadActive);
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
  useBackgroundMedia({ autoAdvance: true, source: viewMode === "player" ? episode?.audioUrl ?? "" : "", media: () => audioRef.current,
    track: episode ? { title: episode.title, route: `/podcasts?item=${encodeURIComponent(episode.id)}`, progressKey: `podcast:${episode.id}`,
      next:nextInQueue(seriesEpisodes,activeIdx,"/podcasts?item=","podcast:",async item=>(await loadPodcastEpisode(item.file)).audioUrl) } : undefined,
    loop: loopSentence && lockedCue ? { start: lockedCue.startSec, end: lockedCue.endSec } : undefined,
    onComplete: () => { if (selectedMeta && !completedIds.has(selectedMeta.id)) toggleCompleted(selectedMeta.id); },
    onRestore: state => { setSpeed(state.rate); seekArmedRef.current = true; setSeekArmed(true); setIsPlaying(state.playing); } });

  function toggleCompleted(id: string) {
    const next = new Set(completedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCompletedIds(next);
    saveCompletedPodcastIds(next);
  }

  function seekBy(deltaSec: number) {
    const el = audioRef.current;
    if (!el) return;
    const maxTime = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : audioDuration || 99999;
    const nextTime = Math.max(0, Math.min(maxTime, el.currentTime + deltaSec));
    el.currentTime = nextTime;
    paintProgress(nextTime);
  }

  function toggleAudioPlayback() {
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

  function backToLibrary() {
    if (!isMobileViewport()) closeAudioPlayback();
    else {
      setIsPlaying(false);
      seekArmedRef.current = false;
      setSeekArmed(false);
      setLockedCue(null);
      activeCueIndexRef.current = -1;
      setActiveCueIndex(-1);
    }
    setToolsDrawerOpen(false);
    setImmersive(false);
    setViewMode("hub");
    if (playbackParams.has("ep")) {
      const next = new URLSearchParams(playbackParams);
      next.delete("ep");
      setPlaybackParams(next, { replace: true });
    }
  }

  function closeAudioPlayback() {
    setSleepTimer(0);
    void stopPlayback();
    const el = audioRef.current;
    if (el && selectedMeta && el.currentTime > 1) {
      rememberPlaybackPosition(`podcast:${selectedMeta.id}`, el.currentTime);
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
      backToLibrary();
    },
  );

  const jumpToCue = useCallback(
    (cue: PodcastCue) => {
      const el = audioRef.current;
      if (!el || !seekArmedRef.current) return;
      resumeAutoScroll();
      setLockedCue(cue);
      const idx = cues.findIndex((item) => item.id === cue.id);
      if (idx >= 0) {
        activeCueIndexRef.current = idx;
        setActiveCueIndex(idx);
      }
      const nextTime = cue.startSec + 0.01;
      el.currentTime = nextTime;
      paintProgress(nextTime);
      void el.play().catch(() => { });
    },
    [cues, paintProgress, resumeAutoScroll],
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
        route: `/podcasts?item=${encodeURIComponent(selectedMeta.id)}`,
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
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) handleTimeUpdate(el.currentTime);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, cues, loopSentence, lockedCue]);

  function handleTimeUpdate(t: number) {
    paintProgress(t);
    if (selectedMeta && seekArmedRef.current) rememberPlaybackPosition(`podcast:${selectedMeta.id}`, t);
    if (!seekArmedRef.current || !cues.length) return;
    if (loopSentence && lockedCue && audioRef.current && !audioRef.current.hasAttribute("data-native-clock") && shouldRestartSentenceLoop(t, lockedCue.startSec, lockedCue.endSec, audioRef.current.playbackRate)) {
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
        route: selectedMeta ? `/podcasts?item=${encodeURIComponent(selectedMeta.id)}` : undefined,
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
              showLiaison={showLiaison}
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
            showLiaison={showLiaison}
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
    const seriesPool = dailyPool;
    const q = searchText(hubQuery).replace(/^#/, "");
    const filteredEpisodes = seriesPool.filter((ep) => {
      if (hubStatus === "done" && !completedIds.has(ep.id)) return false;
      if (hubStatus === "pending" && completedIds.has(ep.id)) return false;
      if (q) {
        const hay = searchText(`${String(ep.number).padStart(3, "0")} ${ep.title}`);
        if (!matchesTerms(hay, q)) return false;
      }
      return true;
    });
    const visibleEpisodes = filteredEpisodes.slice(0, hubLimit);
    const resetPodcastHubFilters = () => {
      setHubQuery("");
      setHubSeries("daily");
      setHubStatus("all");
      setHubLimit(60);
      setPodcastMobileFilterOpen(false);
    };
    const bumpPodcastHubLimit = () => setHubLimit(60);
    const resumeMeta = selectedMeta && !selectedMeta.id.startsWith("englishpod-") ? selectedMeta : dailyPool[0] ?? null;

    return (
      <div className="container-page space-y-3 pb-8 zen-page-enter">
        <EnglishPageHeader
          c={c}
          title="英语播客" aside={<span className="text-sm text-muted-fg">{dailyPool.length} 期</span>}
        />

        {resumeMeta && (
          <Card c={c} hover className="p-3.5 sm:p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: c.accent }}>
                  <span>上次收听</span>
                  <span className="zen-tnum opacity-80">
                    日常英语 · #{String(resumeMeta.number).padStart(3, "0")}
                  </span>
                </div>
                <p className="mt-0.5 text-sm sm:text-base font-semibold truncate" style={{ color: c.fg }} lang="en">
                  {resumeMeta.title}
                </p>
              </div>
              <EnglishButton
                c={c}
                variant="primary"
                className="shrink-0"
                onClick={() => {
                  resumeAtRef.current = loadPlaybackPosition(`podcast:${resumeMeta.id}`);
                  setPlaybackParams({ ep: resumeMeta.id }, { replace: true });
                  setViewMode("player");
                  void openEpisode(resumeMeta, false);
                }}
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
          <div className="space-y-3.5 sm:space-y-4">
            <LibraryHubChrome
              reset={resetPodcastHubFilters}
              c={c}
              searchLabel="搜索播客"
              searchPlaceholder="搜索期号或标题"
              query={hubQuery}
              onQueryChange={(val) => { setHubQuery(val); bumpPodcastHubLimit(); }}
              count={filteredEpisodes.length}
              countUnit="期"
              desktopFilters={(
                <PodcastDesktopStatusChips
                  c={c}
                  status={hubStatus}
                  onStatus={(id) => { setHubStatus(id); bumpPodcastHubLimit(); }}
                />
              )}
              onMobileFilterOpen={setPodcastMobileFilterOpen}
              mobileFilterOpen={podcastMobileFilterOpen}
              mobileFilterDialog={(
                <PodcastMobileFilterSheet
                  c={c}
                  open={podcastMobileFilterOpen}
                  onClose={() => setPodcastMobileFilterOpen(false)}
                  series={hubSeries}
                  status={hubStatus}
                  resultCount={filteredEpisodes.length}
                  onSeries={(id) => { setHubSeries(id); bumpPodcastHubLimit(); }}
                  onStatus={(id) => { setHubStatus(id); bumpPodcastHubLimit(); }}
                  onReset={resetPodcastHubFilters}
                />
              )}
              activeChips={
                (hubSeries !== "all" || hubStatus !== "all") ? (
                  <PodcastActiveFilterChips
                    c={c}
                    series={hubSeries}
                    status={hubStatus}
                    onSeries={(id) => { setHubSeries(id); bumpPodcastHubLimit(); }}
                    onStatus={(id) => { setHubStatus(id); bumpPodcastHubLimit(); }}
                  />
                ) : undefined
              }
            />

            {filteredEpisodes.length === 0 ? (
              <Card c={c} className="py-14 text-center">
                <p className="text-sm" style={{ color: c.fgMuted }}>
                  没有匹配的播客
                </p>
              </Card>
            ) : (
              <>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {visibleEpisodes.map(ep => {
                    const isCurrent = selectedMeta?.id === ep.id;
                    const done = completedIds.has(ep.id);
                    return <button key={ep.id} type="button"
                      onClick={() => { setPlaybackParams({ ep: ep.id }, { replace: true }); setViewMode("player"); void openEpisode(ep, false); }}
                      className="flex w-full items-center gap-3 px-1 py-3 text-left hover:bg-info-dim">
                      <span className={`grid size-10 shrink-0 place-items-center rounded-xl text-[13px] font-medium tabular-nums ${isCurrent ? "bg-accent text-[var(--accent-on-primary)]" : "bg-info-dim text-accent"}`}>
                        {done ? <CheckIcon size={16}/> : String(ep.number).padStart(3,"0")}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm font-medium" lang="en">{ep.title}</span>
                        <span className="mt-1 block text-xs text-muted-fg">{ep.id.startsWith("englishpod-") ? "EnglishPod" : "日常英语"} · {ep.estimatedMinutes} 分钟 · {ep.wordCount} 词{done ? " · 已完成" : ""}</span>
                      </span>
                      <span className="text-muted-fg" aria-hidden>›</span>
                    </button>;
                  })}
                </div>
                <EnglishLoadMore c={c} shown={visibleEpisodes.length} total={filteredEpisodes.length} onMore={() => setHubLimit((prev) => prev + 60)} />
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
          onClick={backToLibrary}
        />
        <ReaderToolButton c={c} label="词汇提示" active={showVocabHints} onClick={() => setShowVocabHints((value) => !value)} />
        <ReaderToolButton
          c={c}
          label="连读"
          active={showLiaison}
          onClick={() => setShowLiaison((value) => {
            const next = !value;
            saveLiaisonEnabled(next);
            return next;
          })}
        />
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
          label="字号"
          onClick={() => setFontIdx(i => (i + 1) % READING_FONT_SIZES.length)}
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
            label={isPlaying ? "暂停" : seekArmed ? "继续" : "播放"}
            active={isPlaying || seekArmed}
            onClick={toggleAudioPlayback}
          />
        )}
        {episode?.audioUrl && (isPlaying || seekArmed) && <ReaderToolButton c={c} label="停止" onClick={closeAudioPlayback} />}
        {episode?.audioUrl && (
          <ReaderToolButton
            c={c}
            label={`${speed === 1 ? "1.0" : speed}×`}
            active={speed !== 1}
            onClick={() => setSpeed((value) => {
              const next = nextPlaybackRate(value);
              savePodcastRate(next);
              return next;
            })}
          />
        )}
        {episode?.audioUrl && (isPlaying || seekArmed) && (
          <ReaderToolButton
            c={c}
            label="单句循环"
            active={loopSentence}
            disabled={!seekArmed}
            onClick={() => {
              setLoopSentence((value) => {
                const next = !value;
                if (next) {
                  const cue = lockedCue ?? (activeCueIndex >= 0 ? cues[activeCueIndex] ?? null : null);
                  if (cue) setLockedCue(cue);
                }
                return next;
              });
            }}
          />
        )}

        <ReaderToolButton
          c={c}
          label={immersive ? "退出沉浸" : "沉浸"}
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
              src={episode.audioUrl}
              onLoadedMetadata={(e) => {
                const duration = e.currentTarget.duration;
                if (Number.isFinite(duration)) setAudioDuration(duration);
                if (e.currentTarget.hasAttribute("data-native-clock") && !e.currentTarget.paused) return;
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
              onEnded={e => {
                if (selectedMeta && !completedIds.has(selectedMeta.id)) toggleCompleted(selectedMeta.id);
                if (sleepAfterTrack(e.currentTarget)) { setIsPlaying(false); return; }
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
              playbackActive={isPlaying || seekArmed}
              resumeFollow={manualScroll && activeCueIndex >= 0 ? () => {
                autoScrollPausedRef.current = false;
                setManualScroll(false);
                activeLineRef.current?.scrollIntoView({block:"center", behavior:"smooth"});
              } : undefined}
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
        contextRoute={selectedMeta ? `/podcasts?item=${encodeURIComponent(selectedMeta.id)}` : undefined}
        sourceLabel={selectedMeta ? `播客 · ${selectedMeta.title}` : undefined}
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
