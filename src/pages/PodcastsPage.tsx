import { useStudyActivity } from "../features/learning/useStudyActivity";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { VocabEntry } from "@shared/schemas";
import { EnglishButton, EnglishPageHeader } from "../components/english/EnglishUi";
import { Card } from "../components/ui";
import { placeVocabCard, VocabCardPopover, VocabLinkedText, type VocabCardAnchor } from "../components/english/VocabCardPopover";
import { addUserChunk, loadUserChunks } from "../features/chunks/chunksStore";
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { isTypingTarget, MEDIA_SHORTCUT_HINT, nudgeMediaTime } from "../features/media/mediaKeys";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { PLAYBACK_RATES, nextPlaybackRate } from "../features/media/playbackRates";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import { DUAL_GAP_TARGET, INITIAL_SPREAD_LAYOUT, loadDualPagePreference, saveDualPagePreference, useDualPageSpread, usePcLayout } from "../features/reading/dualPageSpread";
import { BILINGUAL_ZH_CLASS, READING_FONT_FAMILY, READING_FONT_SIZES } from "../features/reading/typography";
import { subscribePrivateWorkspaceChanges } from "../features/persistence/privateWorkspaceStore";
import {
  DEFAULT_PODCAST_ID,
  loadCompletedPodcastIds,
  loadLastPodcastId,
  loadPodcastEpisode,
  loadPodcastFontIdx,
  loadPodcastIndex,
  podcastVolumeId,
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

const PodcastCueRow = memo(function PodcastCueRow({
  text,
  zhText,
  cue,
  active,
  seekArmed,
  fontSize,
  lineHeight,
  zhFontSize,
  zhLineHeight,
  breakInside,
  c,
  vocabMatcher,
  vocabMastered,
  tokens,
  activeLineRef,
  onJumpCue,
  onOpenVocab,
}: {
  text: string;
  zhText?: string;
  cue: PodcastCue | null;
  active: boolean;
  seekArmed: boolean;
  fontSize: number;
  lineHeight: number;
  zhFontSize: number;
  zhLineHeight: number;
  breakInside?: boolean;
  c: ThemeColors;
  vocabMatcher: VocabMatcher | null;
  vocabMastered: Set<string>;
  tokens?: VocabToken[];
  activeLineRef?: RefObject<HTMLParagraphElement | null>;
  onJumpCue: (cue: PodcastCue) => void;
  onOpenVocab: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
}) {
  return (
    <div
      data-audio-cue={cue ? cue.id : undefined}
      className={`select-text group relative ${active ? "novel-cue-active" : ""}`}
      style={breakInside ? { breakInside: "avoid" } : undefined}
    >
      <p
        ref={activeLineRef}
        lang="en"
        onClick={cue && seekArmed ? (event) => {
          if (event.target instanceof HTMLElement && event.target.closest("button")) return;
          const selection = window.getSelection();
          if (selection && !selection.isCollapsed) return;
          onJumpCue(cue);
        } : undefined}
        className={cue && seekArmed ? "cursor-pointer" : undefined}
        style={{
          color: c.fg,
          fontFamily: READING_FONT_FAMILY,
          fontSize: `${fontSize}px`,
          lineHeight,
        }}
      >
        <span
          className="zen-cue-text"
          style={active ? { background: c.accentDim } : undefined}
        >
          <VocabLinkedText
            text={text}
            matcher={vocabMatcher}
            excludedIds={vocabMastered}
            tokens={tokens}
            onOpen={onOpenVocab}
          />
        </span>
      </p>
      {zhText ? (
        <p
          data-podcast-zh
          className={BILINGUAL_ZH_CLASS}
          style={{
            color: c.fgMuted,
            fontSize: `${zhFontSize}px`,
            lineHeight: zhLineHeight,
          }}
        >
          {zhText}
        </p>
      ) : null}
    </div>
  );
});

export default function PodcastsPage({ c }: { c: ThemeColors }) {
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
  const [activeSeries, setActiveSeries] = useState<"daily" | "englishpod">(() =>
    initialEpId.startsWith("englishpod-") ? "englishpod" : "daily",
  );
  const [tocOpen, setTocOpen] = useState(false);
  const [openVolumes, setOpenVolumes] = useState<Set<string>>(() => new Set());

  const [selectedMeta, setSelectedMeta] = useState<PodcastEpisodeMeta | null>(() => initialMeta);
  const [episode, setEpisode] = useState<PodcastEpisodeContent | null>(() => initialEpisode);
  const [epLoading, setEpLoading] = useState(() => !initialEpisode);

  const [completedIds, setCompletedIds] = useState<Set<string>>(() => loadCompletedPodcastIds());
  const [speed, setSpeed] = useState(loadPodcastRate);
  const [fontIdx, setFontIdx] = useState(loadPodcastFontIdx);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [spreadPage, setSpreadPage] = useState(0);
  const [extraGroups, setExtraGroups] = useState(0);
  const [spreadLayout, setSpreadLayout] = useState(INITIAL_SPREAD_LAYOUT);
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [pcDockCollapsed, setPcDockCollapsed] = useState(false);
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
  useStudyActivity({ module: "podcasts", contentId: selectedMeta?.id ?? "", title: selectedMeta?.title ?? "", background: true, media: () => audioRef.current });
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
  const tocDrawerRef = useRef<HTMLElement | null>(null);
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
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed, episode?.id]);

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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && immersive && !activeVocabCard && !tocOpen) {
        setImmersive(false);
        return;
      }
      if (activeVocabCard || tocOpen || isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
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
  }, [dualSpreadActive, spreadPage, spreadLayout.totalSpreads, activeVocabCard, tocOpen, immersive, selectedMeta, cues]);

  const dualColW = dualSpreadActive
    ? Math.max(200, Math.floor((spreadLayout.width - DUAL_GAP_TARGET) / 2))
    : 0;
  const dualExactGap = dualSpreadActive ? spreadLayout.width - 2 * dualColW : DUAL_GAP_TARGET;
  const dualStride = dualSpreadActive ? spreadLayout.width + dualExactGap : 0;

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
      if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 4000);
  }, []);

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
    if (!selectedMeta) return;
    const id = podcastVolumeId(selectedMeta);
    setOpenVolumes((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, [selectedMeta]);

  useEffect(() => {
    if (!tocOpen) return;
    const frame = requestAnimationFrame(() => {
      const root = tocDrawerRef.current;
      const el = root?.querySelector<HTMLElement>("[data-podcast-current='true']");
      if (!root || !el) return;
      const rootRect = root.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      root.scrollTop += elRect.top - rootRect.top - root.clientHeight / 2 + elRect.height / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [tocOpen, selectedMeta?.id]);

  useEffect(() => {
    if (!tocOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTocOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tocOpen]);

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

  function closeAudioPlayback() {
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
    if (loopSentence && lockedCue && t >= lockedCue.endSec && audioRef.current) {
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

  const seriesEpisodes = useMemo(
    () =>
      episodes.filter((ep) =>
        activeSeries === "englishpod" ? ep.id.startsWith("englishpod-") : !ep.id.startsWith("englishpod-"),
      ),
    [episodes, activeSeries],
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
            <PodcastCueRow
              key={cue.id}
              text={cue.text}
              zhText={showZh ? cue.zh : undefined}
              cue={cue}
              active={active}
              seekArmed={seekArmed}
              fontSize={fontStyle.size}
              lineHeight={fontStyle.lineHeight}
              zhFontSize={fontStyle.zhSize}
              zhLineHeight={fontStyle.zhLineHeight}
              breakInside={dualSpreadActive}
              c={c}
              vocabMatcher={activeMatcher}
              vocabMastered={vocabMastered}
              tokens={episodeTokensByKey.get(cue.id)}
              activeLineRef={active ? activeLineRef : undefined}
              onJumpCue={jumpToCue}
              onOpenVocab={openVocabCard}
            />
          );
        }),
      );
    }
    return paragraphFallbackBlocks.flatMap((block) =>
      block.lines.map(({ en, zh }, lineIndex) => {
        const key = `${block.keyPrefix}-${lineIndex}`;
        return (
          <PodcastCueRow
            key={key}
            text={en}
            zhText={showZh && zh ? zh : undefined}
            cue={null}
            active={false}
            seekArmed={seekArmed}
            fontSize={fontStyle.size}
            lineHeight={fontStyle.lineHeight}
            zhFontSize={fontStyle.zhSize}
            zhLineHeight={fontStyle.zhLineHeight}
            breakInside={dualSpreadActive}
            c={c}
            vocabMatcher={activeMatcher}
            vocabMastered={vocabMastered}
            tokens={episodeTokensByKey.get(key)}
            onJumpCue={jumpToCue}
            onOpenVocab={openVocabCard}
          />
        );
      }),
    );
  }

  function toggleVolume(volumeId: string) {
    setOpenVolumes((prev) => {
      const next = new Set(prev);
      if (next.has(volumeId)) next.delete(volumeId);
      else next.add(volumeId);
      return next;
    });
  }

  function enterSeries(series: "daily" | "englishpod", openToc = false) {
    setActiveSeries(series);
    setViewMode("player");
    setTocOpen(openToc);
    const pool = episodes.filter((ep) =>
      series === "englishpod" ? ep.id.startsWith("englishpod-") : !ep.id.startsWith("englishpod-"),
    );
    if (!pool.length) return;
    const currentInPool = selectedMeta && pool.some((ep) => ep.id === selectedMeta.id) ? selectedMeta : pool[0];
    if (!selectedMeta || selectedMeta.id !== currentInPool.id || !episode || episode.id !== currentInPool.id) {
      void openEpisode(currentInPool);
    }
  }

  if (viewMode === "hub") {
    const dailyPool = episodes.filter((ep) => !ep.id.startsWith("englishpod-"));
    const epPool = episodes.filter((ep) => ep.id.startsWith("englishpod-"));
    const dailyDone = dailyPool.filter((ep) => completedIds.has(ep.id)).length;
    const epDone = epPool.filter((ep) => completedIds.has(ep.id)).length;
    const seriesCards = [
      {
        id: "daily" as const,
        eyebrow: "DAILY ENGLISH TALK",
        title: "日常英语播客",
        desc: "120 期双语精讲，涵盖生活会话、地道表达与文化背景，支持中英对照与逐句精听。",
        count: dailyPool.length || 120,
        done: dailyDone,
        preview: dailyPool[0]?.title ?? "EP 001",
      },
      {
        id: "englishpod" as const,
        eyebrow: "ENGLISHPOD PODCASTS",
        title: "EnglishPod 讲解",
        desc: "365 期经典情景播客，外教深入拆解核心词汇、实用句型与地道用法。",
        count: epPool.length || 365,
        done: epDone,
        preview: epPool[0]?.title ?? "EnglishPod 001",
      },
    ];
    return (
      <div className="container-focus space-y-6 pb-8 zen-page-enter">
        <EnglishPageHeader
          c={c}
          eyebrow="PODCAST LIBRARY"
          title="英语播客"
          description="选择你要收听的播客系列，支持逐句点读、倍速精听与生词收藏。"
        />
        {loading && !episodes.length ? (
          <div className="py-16 text-center text-sm" style={{ color: c.fgMuted }}>
            {error || "正在加载播客目录…"}
          </div>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {seriesCards.map((item) => (
              <Card key={item.id} c={c} hover className="p-6 flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold tracking-[0.16em] uppercase" style={{ color: c.accent }}>
                      {item.eyebrow}
                    </span>
                    <span className="rounded-full px-2.5 py-0.5 text-xs font-medium zen-tnum" style={{ background: c.accentDim, color: c.accent }}>
                      已完成 {item.done} / {item.count} 期
                    </span>
                  </div>
                  <h2 className="text-xl font-bold tracking-tight" style={{ color: c.fg }}>
                    {item.title}
                  </h2>
                  <p className="text-sm leading-relaxed" style={{ color: c.fgMuted }}>
                    {item.desc}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <EnglishButton c={c} variant="primary" onClick={() => enterSeries(item.id, false)}>
                    进入收听 →
                  </EnglishButton>
                  <EnglishButton c={c} variant="secondary" onClick={() => enterSeries(item.id, true)}>
                    浏览目录
                  </EnglishButton>
                </div>
              </Card>
            ))}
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

  function chip(label: string, onClick: () => void, active = false, disabled = false, extraClass = "") {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        title={label.includes("×") ? MEDIA_SHORTCUT_HINT : undefined}
        className={`w-full shrink-0 whitespace-nowrap min-h-8 rounded-xl px-2.5 text-xs font-medium text-center cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${extraClass}`}
        style={active ? { background: c.accentDim, color: c.accent } : { background: c.inputBg, color: c.fgSub }}
      >
        {label}
      </button>
    );
  }

  function renderReadingTools() {
    return (
      <>
        {chip("切换播客", () => {
          closeAudioPlayback();
          setTocOpen(false);
          setToolsDrawerOpen(false);
          setViewMode("hub");
        })}
        {chip("目录", () => { setTocOpen((open) => !open); setToolsDrawerOpen(false); }, tocOpen)}
        {chip("波浪线", () => setShowVocabHints((value) => !value), showVocabHints)}
        {hasBilingual
          ? chip(
              "双语",
              () => {
                setShowZh((value) => {
                  const next = !value;
                  savePodcastShowZh(next);
                  return next;
                });
              },
              showZh,
            )
          : null}
        {chip(`字号 ${fontStyle.label}`, () => {
          setFontIdx((index) => {
            const next = (index + 1) % READING_FONT_SIZES.length;
            savePodcastFontIdx(next);
            return next;
          });
        })}
        {pcLayout && chip(
          dualPage ? (spreadLayout.cardWidth > 0 && spreadLayout.cardWidth < 960 ? "双页（需宽屏）" : "双页 ✓") : "双页",
          () => {
            setDualPage((value) => {
              saveDualPagePreference(!value);
              return !value;
            });
            setSpreadPage(0);
          },
          dualPage,
        )}
        {episode?.audioUrl && chip(
          isPlaying ? "暂停" : seekArmed ? "继续" : "播放音频",
          () => toggleAudioPlayback(),
          isPlaying || seekArmed,
        )}
        {episode?.audioUrl && (isPlaying || seekArmed) && chip(
          "关闭音频",
          closeAudioPlayback,
        )}
        {episode?.audioUrl && chip(
          `${speed}×`,
          () => {
            setSpeed((value) => {
              const next = SPEEDS[(SPEEDS.indexOf(value) + 1) % SPEEDS.length];
              savePodcastRate(next);
              return next;
            });
          },
          speed !== 1,
        )}
        {chip(
          immersive ? "退出沉浸" : "沉浸模式",
          () => {
            setImmersive((value) => !value);
            setTocOpen(false);
            setToolsDrawerOpen(false);
          },
          immersive,
        )}
      </>
    );
  }

  function renderEpisodeEndFooter() {
    return (
      <div
        className="mt-8 pt-6 border-t flex items-center justify-center"
        style={{ borderColor: c.borderSub, breakInside: "avoid" }}
      >
        {nextEp ? (
          <button
            type="button"
            onClick={() => void openEpisode(nextEp)}
            className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold cursor-pointer transition-opacity hover:opacity-90"
            style={{ background: c.accent, color: c.accentFg }}
          >
            <span className="truncate max-w-[260px]" lang="en">
              下一篇 · {nextEp.title} →
            </span>
          </button>
        ) : (
          <span className="text-xs" style={{ color: c.fgMuted }}>
            已读完最后一篇
          </span>
        )}
      </div>
    );
  }

  const activeVolume = volumes.find((volume) => volume.chapters.some((chapter) => chapter.id === selectedMeta.id));
  const chapterHeader = (
    <header
      className={`text-center ${immersive ? "mb-4" : "border-b pb-5 mb-6"}`}
      style={{ borderColor: c.borderSub, breakAfter: "avoid" }}
    >
      {!immersive && (
        <p className="text-xs font-semibold tracking-[0.2em] uppercase" style={{ color: c.accent }}>
          {selectedMeta.id.startsWith("englishpod-") ? "ENGLISHPOD PODCAST" : "DAILY ENGLISH TALK"} · {activeVolume?.name}
        </p>
      )}
      <h1
        className={`${immersive ? "text-xl sm:text-2xl" : "mt-2 text-2xl"} font-bold tracking-tight`}
        style={{ color: c.fg, fontFamily: READING_FONT_FAMILY }}
        lang="en"
      >
        {selectedMeta.title}
      </h1>
      {showZh && episode?.titleZh && (
        <p className="mt-1 text-sm font-medium" style={{ color: c.fgMuted }}>
          {episode.titleZh}
        </p>
      )}
      {!immersive && (
        <p className="mt-1.5 text-xs zen-tnum" style={{ color: c.fgMuted }}>
          约 {episode?.wordCount ?? selectedMeta.wordCount} 词 · {activeIdx + 1}/{seriesEpisodes.length}
        </p>
      )}
    </header>
  );

  return (
    <>
      <div
        className={
          immersive
            ? `fixed inset-0 z-40 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 py-1.5 sm:px-2 sm:py-2.5 lg:py-3 ${
                !pcDockCollapsed ? "lg:pr-[6.75rem] lg:pl-1.5" : "lg:px-2"
              }`
            : `zen-page-enter -mx-3 -my-3 sm:-mx-4 sm:-my-4 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 sm:px-2 md:-mx-7 md:-my-6 md:px-2.5 h-[calc(100dvh-3.5rem)] py-1.5 sm:py-2.5 ${
                !pcDockCollapsed ? "lg:pr-[6.75rem] lg:pl-1.5" : "lg:px-2"
              }`
        }
        style={immersive ? { background: "var(--bg-canvas)" } : undefined}
      >
        <div
          ref={spreadCardRef}
          className={`relative min-h-0 w-full self-stretch ${
            dualPage
              ? "max-w-5xl lg:max-w-[1720px]"
              : immersive
                ? "max-w-5xl lg:max-w-[min(74rem,calc(100%-7.5rem))]"
                : "max-w-5xl"
          }`}
        >
          {episode?.audioUrl && (
            <audio
              key={episode.id}
              ref={audioRef}
              preload={seekArmed || isPlaying ? "auto" : "metadata"}
              src={episode.audioUrl}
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
          <div
            className={
              dualSpreadActive
                ? "h-full flex flex-col zen-book-cover"
                : "h-full flex flex-col overflow-hidden rounded-2xl zen-paper"
            }
            style={dualSpreadActive ? undefined : { boxShadow: "var(--shadow-book)", background: c.card, border: `1px solid ${c.border}` }}
          >
            {dualPage ? (
              <div className={dualSpreadActive ? "h-full flex flex-col overflow-hidden zen-book-pages" : "h-full flex flex-col overflow-hidden"}>
                {dualSpreadActive && (
                  <>
                    <div className="pointer-events-none absolute inset-0 z-10 zen-book-spine" aria-hidden="true" />
                    {bookFlip && (
                      <div
                        key={bookFlip.key}
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-y-0 z-20 w-1/2 ${
                          bookFlip.dir === "next" ? "left-1/2 zen-book-leaf-next" : "left-0 zen-book-leaf-prev"
                        }`}
                        style={{
                          background: "var(--bg-paper)",
                          boxShadow: bookFlip.dir === "next" ? "-8px 0 20px rgba(0,0,0,0.08)" : "8px 0 20px rgba(0,0,0,0.08)",
                        }}
                      />
                    )}
                    <div
                      className="relative z-10 shrink-0 grid grid-cols-2 gap-12 px-3 lg:px-5 pt-3 pb-0.5 text-xs tracking-[0.14em] uppercase opacity-50 select-none"
                      style={{ color: c.fgMuted }}
                    >
                      <span className="truncate">{selectedMeta.id.startsWith("englishpod-") ? "ENGLISHPOD PODCAST" : "DAILY ENGLISH TALK"} · {activeVolume?.name}</span>
                      <span className="truncate text-right italic normal-case tracking-normal" style={{ fontFamily: READING_FONT_FAMILY }} lang="en">
                        {selectedMeta.title}
                      </span>
                    </div>
                  </>
                )}
                <div
                  ref={spreadViewportRef}
                  className={`relative z-10 min-h-0 flex-1 ${
                    dualSpreadActive ? "overflow-hidden mx-2 my-1.5 lg:mx-3 lg:my-2" : "overflow-y-auto px-1.5 py-4 sm:px-4 sm:py-5"
                  }`}
                >
                  <div
                    ref={spreadTrackRef}
                    className={dualSpreadActive ? "transition-transform duration-300 ease-out" : undefined}
                    onWheel={pauseAutoScroll}
                    onTouchMove={pauseAutoScroll}
                    style={
                      dualSpreadActive
                        ? {
                            width: `${spreadLayout.width}px`,
                            height: `${spreadLayout.height}px`,
                            columnWidth: `${dualColW}px`,
                            columnGap: `${dualExactGap}px`,
                            columnFill: "auto",
                            transform: `translateX(-${spreadPage * dualStride}px)`,
                          }
                        : undefined
                    }
                  >
                    {epLoading ? (
                      <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>正在打开这一篇…</p>
                    ) : (
                      <>
                        {(!dualSpreadActive || spreadPage === 0) && (
                          <header
                            className={`text-center ${dualSpreadActive ? "border-b pb-3.5 mb-4" : immersive ? "mb-4" : "border-b pb-5 mb-6"}`}
                            style={{ borderColor: c.borderSub, breakAfter: "avoid" }}
                          >
                            {!dualSpreadActive && !immersive && (
                              <p className="text-xs font-semibold tracking-[0.2em] uppercase" style={{ color: c.accent }}>
                                DAILY ENGLISH TALK · {activeVolume?.name}
                              </p>
                            )}
                            <h1
                              className={`${dualSpreadActive ? "text-xl" : immersive ? "text-xl sm:text-2xl" : "mt-2 text-2xl"} font-bold tracking-tight`}
                              style={{ color: c.fg, fontFamily: READING_FONT_FAMILY }}
                              lang="en"
                            >
                              {selectedMeta.title}
                            </h1>
                            {showZh && episode?.titleZh && (
                              <p className="mt-1 text-sm font-medium" style={{ color: c.fgMuted }}>
                                {episode.titleZh}
                              </p>
                            )}
                            {!immersive && (
                              <p className="mt-1 text-xs zen-tnum" style={{ color: c.fgMuted }}>
                                约 {episode?.wordCount ?? selectedMeta.wordCount} 词 · {activeIdx + 1}/{episodes.length}
                              </p>
                            )}
                          </header>
                        )}
                        <div className={immersive ? "space-y-3" : "space-y-3.5"}>{renderTranscriptBody()}</div>
                        {renderEpisodeEndFooter()}
                        {error && <p className="mt-6 text-sm" style={{ color: c.danger }}>{error}</p>}
                      </>
                    )}
                  </div>
                </div>
                {dualSpreadActive && !epLoading && (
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
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <article className={immersive ? "px-1.5 py-3.5 sm:px-4 sm:py-4" : "px-1.5 py-4 sm:px-4 sm:py-5"}>
                  {epLoading ? (
                    <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>正在打开这一篇…</p>
                  ) : (
                    <>
                      {chapterHeader}
                      <div className={immersive ? "space-y-3" : "space-y-3.5"}>{renderTranscriptBody()}</div>
                      {renderEpisodeEndFooter()}
                      {error && <p className="mt-6 text-sm" style={{ color: c.danger }}>{error}</p>}
                    </>
                  )}
                </article>
              </div>
            )}
          </div>
          {!pcDockCollapsed && (
            <div
              className="hidden lg:flex absolute left-full top-1/2 -translate-y-1/2 ml-3 z-40 w-[92px] flex-col gap-1.5 rounded-2xl p-1.5 zen-card zen-glass"
              style={{ borderColor: c.border }}
            >
              {renderReadingTools()}
              <button
                type="button"
                onClick={() => setPcDockCollapsed(true)}
                title="收起右侧工具栏"
                className="w-full rounded-lg py-0.5 text-xs opacity-65 hover:opacity-100 cursor-pointer"
                style={{ color: c.fgMuted }}
              >
                收起 ›
              </button>
            </div>
          )}
        </div>
      </div>

      {typeof document !== "undefined" && createPortal(
        <div className={`fixed right-0 top-1/2 -translate-y-1/2 z-[45] ${!pcDockCollapsed ? "lg:hidden" : ""}`}>
          {toolsDrawerOpen ? (
            <div
              ref={toolsDrawerRef}
              className="relative z-50 mr-2 w-[96px] flex flex-col gap-1.5 rounded-2xl p-1.5 shadow-xl zen-card zen-glass"
              style={{ borderColor: c.border }}
            >
              {renderReadingTools()}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (pcDockCollapsed && window.innerWidth >= 1024) setPcDockCollapsed(false);
                else setToolsDrawerOpen(true);
              }}
              aria-label="展开阅读工具栏"
              title="展开阅读工具栏"
              className="w-2 sm:w-2.5 h-16 rounded-l-md flex items-center justify-center shadow-md cursor-pointer opacity-80 hover:opacity-100 hover:w-3 transition-all"
              style={{ background: c.accent, color: c.accentFg }}
            >
              <span className="w-0.5 h-7 rounded-full bg-white/85" />
            </button>
          )}
        </div>,
        document.body,
      )}

      {tocOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-50">
          <button type="button" className="absolute inset-0 cursor-pointer" style={{ background: "rgba(0,0,0,0.45)" }} aria-label="关闭目录" onClick={() => setTocOpen(false)} />
          <aside
            ref={tocDrawerRef}
            className="absolute inset-y-0 left-0 w-[min(86vw,340px)] overflow-y-auto p-4"
            style={{ background: c.card, borderRight: `1px solid ${c.border}` }}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold" style={{ color: c.fg }}>章节目录</span>
              <button type="button" className="rounded-lg px-2 py-1 text-xs cursor-pointer" style={{ color: c.fgMuted }} onClick={() => setTocOpen(false)}>关闭</button>
            </div>
            <nav aria-label="播客章节目录">
              <div className="mb-3 flex items-center justify-between gap-2 px-1">
                <p className="text-xs font-semibold tracking-[0.16em] uppercase" style={{ color: c.accent }}>
                  {activeSeries === "englishpod" ? "EnglishPod 讲解" : "日常英语播客"}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    closeAudioPlayback();
                    setTocOpen(false);
                    setViewMode("hub");
                  }}
                  className="rounded-lg px-2 py-1 text-xs font-medium cursor-pointer"
                  style={{ background: c.inputBg, color: c.fgSub }}
                >
                  切换播客
                </button>
              </div>
              <div className="space-y-1">
                {volumes.map((volume) => {
                  const open = openVolumes.has(volume.id);
                  const containsCurrent = volume.chapters.some((chapter) => chapter.id === selectedMeta.id);
                  return (
                    <div key={volume.id}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => toggleVolume(volume.id)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-semibold cursor-pointer"
                        style={{ color: containsCurrent ? c.accent : c.fg }}
                      >
                        <span className="w-3 shrink-0 text-xs" style={{ color: c.fgMuted }}>{open ? "▾" : "▸"}</span>
                        <span className="min-w-0 flex-1 truncate">{volume.name}</span>
                        <span className="shrink-0 text-xs zen-tnum" style={{ color: c.fgMuted }}>{volume.chapters.length}</span>
                      </button>
                      {open && (
                        <ul className="ml-3 border-l py-1" style={{ borderColor: c.borderSub }}>
                          {volume.chapters.map((chapter) => {
                            const isCurrent = chapter.id === selectedMeta.id;
                            const isDone = completedIds.has(chapter.id);
                            return (
                              <li key={chapter.id}>
                                <button
                                  type="button"
                                  data-podcast-current={isCurrent ? "true" : undefined}
                                  title={chapter.title}
                                  onClick={() => {
                                    void openEpisode(chapter);
                                    setTocOpen(false);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs cursor-pointer"
                                  style={{
                                    color: isCurrent ? c.accent : c.fgSub,
                                    background: isCurrent ? c.accentDim : "transparent",
                                    fontWeight: isCurrent ? 600 : 400,
                                  }}
                                >
                                  <span className="w-7 shrink-0 zen-tnum">{String(chapter.number).padStart(3, "0")}</span>
                                  <span className="min-w-0 flex-1 truncate" lang="en">{chapter.title}</span>
                                  {isDone && <span className="shrink-0" style={{ color: c.success }}>✓</span>}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </nav>
          </aside>
        </div>,
        document.body,
      )}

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
