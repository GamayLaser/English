import { matchesTerms, searchText } from "../components/ui/searchText";
import { nextInQueue } from "../features/media/mobilePlayback";
import SearchField from "../components/ui/SearchField";
import { sleepAfterTrack, setSleepTimer } from "../features/media/sleepTimer";
import { useReadingStyle, useReaderPosition } from "../features/reading/readingOptions";
import { useVisit, useListPosition, useSavedView, savedView, recentVisits } from "../features/navigation/studyHistory";
import { useBackgroundMedia } from "../features/native/backgroundPlaybackMedia";
import { shouldRestartSentenceLoop } from "../features/media/sentenceLoop";
import { stopPlayback } from "../features/native/backgroundPlayback";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router";
import { OfflineDownloadButton } from "../components/english/OfflineDownloadButton";
import { CheckIcon } from "../components/ui/navigationIcons";
import type { VocabEntry } from "@shared/schemas";
import { placeVocabCard, VocabCardPopover, type VocabCardAnchor } from "../components/english/VocabCardPopover";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import { SelectionPopup } from "../components/reading/SelectionPopup";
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
import { addUserChunk } from "../features/chunks/chunksStore";
import {
  CATEGORIES,
  COURSE_CATALOGUE,
  ENGLISHPOD_CATALOGUE,
  loadCourseIndex,
  STATUS_LABELS,
  type CourseEntry,
} from "../features/americanEnglish/course";
import { BackButton } from "../components/ui/BackButton";
import { prepareLesson, useCourseLesson } from "../features/americanEnglish/useCourse";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { isTypingTarget, nudgeMediaTime } from "../features/media/mediaKeys";
import { resolveMediaUrl } from "../features/media/mediaUrl";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { loadStoredPlaybackRate, nextPlaybackRate, useApplyPlaybackRate } from "../features/media/playbackRates";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { useCadenceBackStep } from "../features/navigation/cadenceBackStack";
import { workspaceStorage } from "../features/persistence/privateWorkspaceStore";
import { INITIAL_SPREAD_LAYOUT, loadDualPagePreference, saveDualPagePreference, useDualPageSpread, usePcLayout } from "../features/reading/dualPageSpread";
import { loadLiaisonEnabled, saveLiaisonEnabled } from "../features/reading/liaison";
import { loadMediaAnnotations, type MediaAnnotation } from "../features/reading/mediaAnnotations";
import { useSelectionTranslate } from "../features/reading/useSelectionTranslate";
import { READING_FONT_SIZES } from "../features/reading/typography";
import { loadVocabMatcher, tokenizeVocabMatches, type VocabMatcher, type VocabToken } from "../features/vocab/vocabMatcher";
import { loadVocabProgress, saveVocabBookmarks, saveVocabMastered } from "../features/vocab/vocabStore";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";

const COMPLETED_KEY_PREFIX = "english:course-completed-v1:";
const RATE_KEY = "english:course-rate-v1";
const FONT_KEY = "english:course-font-idx-v1";
const SHOW_ZH_KEY = "english:englishpod-show-zh-v1";

function loadCompletedSet(key: string): Set<string> {
  try {
    const raw = workspaceStorage.getItem(COMPLETED_KEY_PREFIX + key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as string[];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function loadCourseRate(): number {
  return loadStoredPlaybackRate(workspaceStorage, RATE_KEY);
}

function loadCourseFontIdx(): number {
  const raw = Number(workspaceStorage.getItem(FONT_KEY));
  return Number.isInteger(raw) && raw >= 0 && raw < READING_FONT_SIZES.length ? raw : 0;
}

export default function AmericanEnglishPage({ c, englishPod = false }: { c: ThemeColors; englishPod?: boolean }) {
  const navigate = useNavigate();
  const catalogue = englishPod ? ENGLISHPOD_CATALOGUE : COURSE_CATALOGUE;
  const storageScope = englishPod ? "englishpod" : "american-english";
  const seriesEyebrow = englishPod ? "ENGLISHPOD" : "赖世雄美语";

  const [lastLesson] = useState(() => recentVisits().find(row => row.path === "/" + storageScope)?.id);
  const [params, setParams] = useSearchParams();
  const [entries, setEntries] = useState<CourseEntry[]>(catalogue);
  const [indexError, setIndexError] = useState("");
  const [tocOpen, setTocOpen] = useState(false);
  const [tocQuery, setTocQuery] = useState("");
  const [openCategories, setOpenCategories] = useState<Set<string>>(() =>
    new Set(englishPod ? ["ep-1"] : ["starter", "beginner", "intermediate", "advanced"]),
  );

  const selected = useMemo(
    () => entries.find((item) => item.id === (params.get("lesson") || lastLesson)) ?? entries[0],
    [entries, params, lastLesson],
  );
  const { lesson, loading, error, retry } = useCourseLesson(selected.id);

  const [completedIds, setCompletedIds] = useState<Set<string>>(() => loadCompletedSet(storageScope));
  const [speed, setSpeed] = useState(loadCourseRate);
  const { fontIdx, setFontIdx, fontStyle } = useReadingStyle(loadCourseFontIdx);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [spreadPage, setSpreadPage] = useState(0);
  const [spreadLayout, setSpreadLayout] = useState(INITIAL_SPREAD_LAYOUT);
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [showVocabHints, setShowVocabHints] = useSavedView("hints",true);
  const [showLiaison, setShowLiaison] = useState(loadLiaisonEnabled);
  const [showZh, setShowZh] = useState(() => workspaceStorage.getItem(SHOW_ZH_KEY) === "1");
  const [bookFlip, setBookFlip] = useState<{ dir: "next" | "prev"; key: number } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [seekArmed, setSeekArmed] = useState(false);
  const [activeCueIndex, setActiveCueIndex] = useState(-1);
  const [loopSentence, setLoopSentence] = useState(false);
  const [lockedCueId, setLockedCueId] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState("");

  const annotationKey = selected.id ? `course:${storageScope}:${selected.id}` : "";
  const [annotations, setAnnotations] = useState<MediaAnnotation[]>(() => (
    selected.id ? loadMediaAnnotations(`course:${storageScope}:${selected.id}`) : []
  ));
  useEffect(() => {
    setAnnotations(annotationKey ? loadMediaAnnotations(annotationKey) : []);
  }, [annotationKey]);
  const selection = useSelectionTranslate({
    contentKey: annotationKey,
    chunkContext: selected.title,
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

  const [vocabMatcher, setVocabMatcher] = useState<VocabMatcher | null>(null);
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");
  const [vocabBookmarks, setVocabBookmarks] = useState<Set<string>>(() => loadVocabProgress().bookmarked);
  const [vocabMastered, setVocabMastered] = useState<Set<string>>(() => loadVocabProgress().mastered);
  const [activeVocabCard, setActiveVocabCard] = useState<VocabCardAnchor | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const spreadCardRef = useRef<HTMLDivElement | null>(null);
  const tocDrawerRef = useRef<HTMLElement | null>(null);
  const spreadViewportRef = useRef<HTMLDivElement | null>(null);
  const spreadTrackRef = useRef<HTMLDivElement | null>(null);
  const autoPlayNextRef = useRef(false);
  const seekArmedRef = useRef(false);
  const activeCueIndexRef = useRef(-1);
  const autoScrollPausedRef = useRef(false);
  const [manualScroll, setManualScroll] = useState(false);
  useEffect(() => {
    autoScrollPausedRef.current = false;
    setManualScroll(false);
  }, [selected.id]);

  const pcLayout = usePcLayout();
  const dualSpreadActive = dualPage && pcLayout && spreadLayout.width >= 960;

  useStudyActivity({
    module: "listening",
    contentId: selected.id,
    title: selected.title,
    background: true,
    media: () => audioRef.current,
  });

  useEffect(() => {
    setCompletedIds(loadCompletedSet(storageScope));
  }, [storageScope]);

  useEffect(() => {
    loadVocabMatcher().then(setVocabMatcher).catch(() => {});
    api.health().then((h) => setCdnBaseUrl(h.cardsCdnUrl || "")).catch(() => {});
    const controller = new AbortController();
    loadCourseIndex(controller.signal, englishPod)
      .then((data) => {
        setEntries(data);
        setIndexError("");
      })
      .catch((e) => {
        if (!controller.signal.aborted) setIndexError(e.message);
      });
    return () => controller.abort();
  }, [englishPod]);

  const cues = lesson?.cues ?? [];
  const activeIdx = entries.findIndex((item) => item.id === selected.id);
  const nextEntry = activeIdx >= 0 && activeIdx < entries.length - 1 ? entries[activeIdx + 1] : null;
  useEffect(() => {
    if (isPlaying && nextEntry) return prepareLesson(nextEntry.id);
  }, [nextEntry?.id, isPlaying]);
  const audioSrc = lesson ? resolveMediaUrl(lesson.audioUrl) : "";
  const hasZh = cues.some((cue) => cue.zh);
  const backgroundLockedCue = loopSentence ? cues.find(cue => cue.id === lockedCueId) : undefined;
  useVisit("/" + storageScope, selected.title, selected.id);
  useReaderPosition(storageScope + selected.id, spreadViewportRef, Boolean(lesson) && !dualSpreadActive);
  useBackgroundMedia({ autoAdvance: true, source: audioSrc,
    track: { title: selected.title, route: `/${storageScope}?lesson=${encodeURIComponent(selected.id)}`, progressKey: `course:${selected.id}`,
      next:nextInQueue(entries,activeIdx,`/${storageScope}?lesson=`,"course:",async item=>resolveMediaUrl(item.audioUrl)) },
    onComplete: () => markCompleted(selected.id), media: () => audioRef.current,
    loop: backgroundLockedCue ? {start: backgroundLockedCue.startSec, end: backgroundLockedCue.endSec} : undefined,
    onRestore: state => { setSpeed(state.rate); seekArmedRef.current = true; setSeekArmed(true); setIsPlaying(state.playing); } });


  const categoryGroups = useMemo(() => {
    const q = searchText(tocQuery);
    if (englishPod) {
      const groups: Array<{ value: string; label: string; items: CourseEntry[] }> = [];
      for (let start = 1; start <= entries.length; start += 20) {
        const end = Math.min(entries.length, start + 19);
        const slice = entries.slice(start - 1, end);
        const filtered = q ? slice.filter((item) => matchesTerms(searchText(item.title + " " + String(item.lesson).padStart(3,"0")), q)) : slice;
        if (filtered.length > 0) {
          groups.push({
            value: `ep-${start}`,
            label: `第 ${String(start).padStart(3, "0")}–${String(end).padStart(3, "0")} 课`,
            items: filtered,
          });
        }
      }
      return groups;
    }
    return CATEGORIES.map((cat) => ({
      ...cat,
      items: entries.filter(
        (item) => item.category === cat.value && (!q || matchesTerms(searchText(item.title + " " + String(item.lesson).padStart(3,"0")), q)),
      ),
    })).filter((g) => g.items.length > 0);
  }, [entries, tocQuery, englishPod]);

  const activeCategoryLabel = useMemo(() => {
    if (englishPod) {
      const n = selected.lesson;
      const start = Math.floor((n - 1) / 20) * 20 + 1;
      const end = Math.min(entries.length || 365, start + 19);
      return `第 ${String(start).padStart(3, "0")}–${String(end).padStart(3, "0")} 课`;
    }
    return CATEGORIES.find((cat) => cat.value === selected.category)?.label ?? "";
  }, [englishPod, selected.lesson, selected.category, entries.length]);

  useDualPageSpread(
    dualPage && Boolean(lesson),
    spreadCardRef,
    spreadViewportRef,
    spreadTrackRef,
    setSpreadLayout,
    setSpreadPage,
    `${lesson?.id ?? ""}:${fontIdx}:${immersive}:${showVocabHints}:${showZh}:${cues.length}:${dualSpreadActive}`,
  );

  const turnSpread = useCallback(
    (dir: "next" | "prev") => {
      if (!dualSpreadActive) return;
      const next = dir === "next" ? Math.min(spreadLayout.totalSpreads - 1, spreadPage + 1) : Math.max(0, spreadPage - 1);
      if (next === spreadPage) return;
      setSpreadPage(next);
      setBookFlip((prev) => ({ dir, key: (prev?.key ?? 0) + 1 }));
    },
    [dualSpreadActive, spreadLayout.totalSpreads, spreadPage],
  );

  useEffect(() => {
    if (!bookFlip) return;
    const timer = window.setTimeout(() => setBookFlip(null), 460);
    return () => window.clearTimeout(timer);
  }, [bookFlip]);

  useEffect(() => {
    document.documentElement.classList.toggle("novel-immersive", immersive);
    return () => document.documentElement.classList.remove("novel-immersive");
  }, [immersive]);

  const resetPlayback = useCallback(() => {
    seekArmedRef.current = false;
    setSeekArmed(false);
    setIsPlaying(false);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
    setLockedCueId(null);
  }, []);

  const selectLesson = useCallback(
    (entry: CourseEntry) => {
      flushPlaybackPosition();
      audioRef.current?.pause();
      resetPlayback();
      setSpreadPage(0);
      setParams({ lesson: entry.id });
    },
    [resetPlayback, setParams],
  );

  const jumpToCue = useCallback(
    (idx: number) => {
      const el = audioRef.current;
      const cue = cues[idx];
      if (!el || !cue || !seekArmedRef.current) return;
      setLockedCueId(cue.id);
      activeCueIndexRef.current = idx;
      setActiveCueIndex(idx);
      el.currentTime = cue.startSec + 0.01;
      void el.play().catch(() => {});
    },
    [cues],
  );

  const stepCue = useCallback(
    (delta: -1 | 1) => {
      if (!cues.length || !seekArmedRef.current) return;
      const current = activeCueIndexRef.current;
      const next = current < 0 ? 0 : Math.max(0, Math.min(cues.length - 1, current + delta));
      jumpToCue(next);
    },
    [cues.length, jumpToCue],
  );

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !audioSrc) return;
    if (el.paused) {
      el.playbackRate = speed;
      seekArmedRef.current = true;
      setSeekArmed(true);
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [audioSrc, speed]);

  const closeAudio = useCallback(() => {
    setSleepTimer(0);
    void stopPlayback();
    flushPlaybackPosition();
    audioRef.current?.pause();
    resetPlayback();
  }, [resetPlayback]);

  const cycleSpeed = useCallback(() => {
    setSpeed((cur) => {
      const next = nextPlaybackRate(cur);
      workspaceStorage.setItem(RATE_KEY, String(next));
      return next;
    });
  }, []);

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
        cycleSpeed();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeVocabCard, tocOpen, immersive, dualSpreadActive, turnSpread, stepCue, cycleSpeed]);

  useEffect(() => {
    return registerSpacebarMedia(() => {
      if (!audioSrc) return false;
      togglePlay();
      return true;
    });
  }, [audioSrc, togglePlay]);

  useApplyPlaybackRate(audioRef, speed, audioSrc);

  const handleTimeUpdate = useCallback(
    (t: number) => {
      if (selected.id && t > 1) rememberPlaybackPosition(`course:${selected.id}`, t);
      if (!seekArmedRef.current) return;
      if (loopSentence && lockedCueId) {
        const locked = cues.find((item) => item.id === lockedCueId);
        if (locked && audioRef.current && !audioRef.current.hasAttribute("data-native-clock") && !audioRef.current.paused && shouldRestartSentenceLoop(t, locked.startSec, locked.endSec, audioRef.current.playbackRate)) {
          audioRef.current.currentTime = locked.startSec + 0.01;
          return;
        }
      }
      const next = findCueIndexAtTime(cues, t, { inclusiveEnd: false });
      if (next !== activeCueIndexRef.current) {
        activeCueIndexRef.current = next;
        setActiveCueIndex(next);
      }
    },
    [cues, lockedCueId, loopSentence, selected.id],
  );

  // timeupdate 每 150–250ms 才触发一次；播放时逐帧检查，单句循环才能在句末准时回跳。
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el && !el.paused) handleTimeUpdate(el.currentTime);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, handleTimeUpdate]);

  const dualStride = dualSpreadActive ? spreadGeometry(spreadLayout.width).stride : 0;

  const followActiveLine = useCallback(() => {
    const el = activeLineRef.current;
    if (!el) return;
    if (dualSpreadActive && dualStride > 0) {
      const page = Math.max(0, Math.min(spreadLayout.totalSpreads - 1, Math.floor(el.offsetLeft / dualStride)));
      setSpreadPage((prev) => (prev === page ? prev : page));
      return;
    }
    el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [dualSpreadActive, dualStride, spreadLayout.totalSpreads]);

  function pauseAutoScroll() {
    if (activeCueIndex < 0) return;
    autoScrollPausedRef.current = true;
    setManualScroll(true);
  }

  useEffect(() => {
    if (autoScrollPausedRef.current || activeCueIndex < 0) return;
    const frame = window.requestAnimationFrame(followActiveLine);
    return () => window.cancelAnimationFrame(frame);
  }, [activeCueIndex, followActiveLine]);

  const activeMatcher = showVocabHints ? vocabMatcher : null;
  const episodeTokensByKey = useMemo(() => {
    const map = new Map<string, VocabToken[]>();
    if (!activeMatcher || !cues.length) return map;
    const seenIds = new Set<string>();
    for (const cue of cues) {
      map.set(cue.id, tokenizeVocabMatches(cue.text, activeMatcher, { seenIds, excludedIds: vocabMastered }));
    }
    return map;
  }, [activeMatcher, cues, vocabMastered]);

  const openVocabCard = useCallback((entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => {
    const card = placeVocabCard(entry, event, sentence);
    if (card) setActiveVocabCard(card);
  }, []);

  const toggleVocabCardBookmark = useCallback((entry: VocabEntry, contextSentence: string) => {
    setVocabBookmarks((prev) => {
      const next = new Set(prev);
      if (next.has(entry.id)) {
        next.delete(entry.id);
      } else {
        next.add(entry.id);
        addUserChunk({
          en: entry.word,
          zh: entry.definition,
          context: contextSentence.slice(0, 120),
          source: "podcast",
          sourceRef: selected.title,
          route: `/${storageScope}?lesson=${encodeURIComponent(selected.id)}`,
        });
      }
      saveVocabBookmarks(next);
      return next;
    });
  }, [selected.title, selected.id, storageScope]);

  const toggleVocabCardMastered = useCallback((id: string) => {
    setVocabMastered((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveVocabMastered(next);
      return next;
    });
  }, []);

  const saveCue = useCallback(
    (text: string, zh = "") => {
      addUserChunk({
        en: text,
        zh,
        context: selected.title,
        source: "podcast",
        sourceRef: selected.title,
        route: `/${storageScope}?lesson=${encodeURIComponent(selected.id)}`,
      });
      setSavedNotice("已保存到我的收藏");
      window.setTimeout(() => setSavedNotice(""), 1800);
    },
    [selected.title, selected.id, storageScope],
  );

  const courseOverlayOpen = tocOpen || toolsDrawerOpen || immersive;
  useCadenceBackStep(
    courseOverlayOpen,
    () => {
      if (tocOpen) {
        setTocOpen(false);
        return;
      }
      if (toolsDrawerOpen) {
        setToolsDrawerOpen(false);
        return;
      }
      if (immersive) setImmersive(false);
    },
  );

  function markCompleted(id: string) {
    setCompletedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev).add(id);
      workspaceStorage.setItem(COMPLETED_KEY_PREFIX + storageScope, JSON.stringify([...next]));
      return next;
    });
  }

  function renderReadingTools() {
    return (
      <>
        <ReaderToolButton c={c} label="目录" active={tocOpen} onClick={() => { setTocOpen((o) => !o); setToolsDrawerOpen(false); }} />
        <ReaderToolButton c={c} label="词汇提示" active={showVocabHints} onClick={() => setShowVocabHints((v) => !v)} />
        <ReaderToolButton
          c={c}
          label="连读"
          active={showLiaison}
          onClick={() => setShowLiaison((v) => {
            const next = !v;
            saveLiaisonEnabled(next);
            return next;
          })}
        />
        {hasZh && (
          <ReaderToolButton
            c={c}
            label="双语"
            active={showZh}
            onClick={() => setShowZh((value) => {
              workspaceStorage.setItem(SHOW_ZH_KEY, value ? "0" : "1");
              return !value;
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
              setDualPage((v) => {
                saveDualPagePreference(!v);
                return !v;
              });
              setSpreadPage(0);
            }}
          />
        )}
        {audioSrc && (
          <ReaderToolButton
            c={c}
            label={isPlaying ? "暂停" : seekArmed ? "继续" : "播放"}
            active={isPlaying || seekArmed}
            onClick={togglePlay}
          />
        )}
        {audioSrc && (isPlaying || seekArmed) && <ReaderToolButton c={c} label="停止" onClick={closeAudio} />}
        {audioSrc && <ReaderToolButton c={c} label={`${speed === 1 ? "1.0" : speed}×`} active={speed !== 1} onClick={cycleSpeed} />}
        {audioSrc && (isPlaying || seekArmed) && (
          <ReaderToolButton c={c} label="单句循环" active={loopSentence} disabled={!seekArmed} onClick={() => setLoopSentence((v) => !v)} />
        )}
        <ReaderToolButton c={c} label="练听写" onClick={() => navigate(`/listening?lesson=${selected.id}`)} />
        <ReaderToolButton
          c={c}
          label={immersive ? "退出沉浸" : "沉浸"}
          active={immersive}
          onClick={() => {
            setImmersive((v) => !v);
            setTocOpen(false);
            setToolsDrawerOpen(false);
          }}
        />
        {audioSrc && (
          <OfflineDownloadButton
            c={c}
            id={selected.id}
            title={selected.title}
            module="courses"
            remoteUrl={audioSrc}
          />
        )}
      </>
    );
  }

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
          runningLeft={`${seriesEyebrow} · ${activeCategoryLabel}`}
          runningRight={selected.title}
          onUserScroll={pauseAutoScroll}
          before={audioSrc && (
            <audio
              ref={audioRef}
              src={audioSrc}
              preload={seekArmed || isPlaying ? "auto" : "metadata"}
              onLoadedMetadata={(e) => {
                if (e.currentTarget.hasAttribute("data-native-clock") && !e.currentTarget.paused) return;
                e.currentTarget.playbackRate = speed;
                if (autoPlayNextRef.current) {
                  autoPlayNextRef.current = false;
                  void e.currentTarget.play().catch(() => {});
                  return;
                }
                const savedPos = loadPlaybackPosition(`course:${selected.id}`);
                if (savedPos > 1 && savedPos < e.currentTarget.duration - 1) e.currentTarget.currentTime = savedPos;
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
                markCompleted(selected.id);
                if (sleepAfterTrack(e.currentTarget)) { setIsPlaying(false); return; }
                if (nextEntry) {
                  autoPlayNextRef.current = true;
                  selectLesson(nextEntry);
                } else {
                  setIsPlaying(false);
                }
              }}
              className="hidden"
            />
          )}
          footer={
            <BookSpreadFooter
              c={c}
              page={spreadPage}
              total={spreadLayout.totalSpreads}
              onPrev={() => turnSpread("prev")}
              onNext={() => (spreadPage < spreadLayout.totalSpreads - 1 ? turnSpread("next") : nextEntry && selectLesson(nextEntry))}
              prevDisabled={spreadPage === 0}
              nextDisabled={spreadPage >= spreadLayout.totalSpreads - 1 && !nextEntry}
              nextLabel={spreadPage < spreadLayout.totalSpreads - 1 ? "下一页 →" : "下一课 →"}
              nextSolid={spreadPage >= spreadLayout.totalSpreads - 1}
              centerExtra="折页"
              leftMark={`— ${spreadPage * 2 + 1} —`}
              rightMark={spreadLayout.numCols > spreadPage * 2 + 1 ? `— ${spreadPage * 2 + 2} —` : undefined}
            />
          }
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
          {loading ? (
            <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>正在加载课程…</p>
          ) : error ? (
            <div className="relative py-12 text-center space-y-3">
              <BackButton reader/>
              <p className="text-sm" style={{ color: c.fgMuted }}>
                {selected.status === "needs-review" ? "这课有待复核的文本或时间边界，通过检查后开放学习。" : error}
              </p>
              <button
                type="button"
                onClick={retry}
                className="rounded-xl px-4 py-2 text-xs font-medium cursor-pointer"
                style={{ background: c.inputBg, color: c.fg }}
              >
                重试加载
              </button>
            </div>
          ) : (
            <>
              {(!dualSpreadActive || spreadPage === 0) && (
                <ReaderHeader
                  c={c}
                  compact={dualSpreadActive}
                  immersive={immersive}
                  eyebrow={`${seriesEyebrow} · ${activeCategoryLabel}`}
                  title={selected.title}
                  subtitle={hasZh && showZh ? lesson?.titleZh : undefined}
                  meta={`${cues.length} 句 · ${activeIdx + 1}/${entries.length}`}
                />
              )}
              {indexError && <p className="mb-4 text-center text-xs" style={{ color: c.danger }}>{indexError}</p>}
              <ReaderBody immersive={immersive}>
                {cues.map((cue, idx) => {
                  const active = seekArmed && idx === activeCueIndex;
                  return (
                    <ReaderCueLine
                      key={cue.id}
                      cueId={cue.id}
                      lineId={cue.id}
                      text={cue.text}
                      zhText={hasZh && showZh ? cue.zh : undefined}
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
                      onActivate={() => jumpToCue(idx)}
                      onDoubleClick={() => saveCue(cue.text, cue.zh)}
                      onOpenVocab={openVocabCard}
                      onCaptureSelection={() => void selection.capture(cue.id, cue.text)}
                      onRemoveAnnotation={(selectedText, startIndex) => selection.removeNote(cue.id, selectedText, startIndex)}
                    />
                  );
                })}
              </ReaderBody>
              <ReaderEnd
                c={c}
                nextLabel={nextEntry ? `下一课 · ${nextEntry.title}` : undefined}
                onNext={nextEntry ? () => selectLesson(nextEntry) : undefined}
                doneText="已学完最后一课"
              />
            </>
          )}
        </ReaderBook>
      </ReaderStage>

      {savedNotice && typeof document !== "undefined" && createPortal(
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-full px-4 py-2 text-xs font-medium shadow-lg zen-card"
          style={{ color: c.accent }}
        >
          {savedNotice}
        </div>,
        document.body,
      )}

      {tocOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-50 flex">
            <button
              type="button"
              className="absolute inset-0 cursor-pointer"
              style={{ background: "rgba(0,0,0,0.45)" }}
              aria-label="关闭目录"
              onClick={() => setTocOpen(false)}
            />
            <aside
              ref={tocDrawerRef}
              className="relative z-10 h-full w-[min(86vw,340px)] overflow-y-auto p-4"
              style={{ background: c.card, borderRight: `1px solid ${c.border}` }}
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-semibold" style={{ color: c.fg }}>{seriesEyebrow} · 课程目录</span>
                <button type="button" className="rounded-lg px-2 py-1 text-xs cursor-pointer" style={{ color: c.fgMuted }} onClick={() => setTocOpen(false)}>
                  关闭
                </button>
              </div>
              <SearchField c={c} value={tocQuery} onChange={setTocQuery} label="搜索课程" placeholder="搜索课号或标题" className="mb-3" />
              <nav aria-label="课程目录" className="space-y-1">
                {tocQuery && !categoryGroups.length && <p role="status" className="py-6 text-center text-sm text-muted-fg">没有匹配的课程</p>}
                {categoryGroups.map((group) => {
                  const open = tocQuery.trim() ? true : openCategories.has(group.value);
                  return (
                    <div key={group.value}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() =>
                          setOpenCategories((prev) => {
                            const next = new Set(prev);
                            if (next.has(group.value)) next.delete(group.value);
                            else next.add(group.value);
                            return next;
                          })
                        }
                        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-semibold cursor-pointer"
                        style={{ color: selected.category === group.value ? c.accent : c.fg }}
                      >
                        <span className="w-3 shrink-0 text-xs" style={{ color: c.fgMuted }}>{open ? "▾" : "▸"}</span>
                        <span className="min-w-0 flex-1 truncate">{group.label}</span>
                        <span className="shrink-0 text-xs zen-tnum" style={{ color: c.fgMuted }}>{group.items.length}</span>
                      </button>
                      {open && (
                        <ul className="ml-3 border-l py-1" style={{ borderColor: c.borderSub }}>
                          {group.items.map((item) => {
                            const isCurrent = item.id === selected.id;
                            const isDone = completedIds.has(item.id);
                            return (
                              <li key={item.id}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTocQuery("");
                                    selectLesson(item);
                                    setTocOpen(false);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-r-lg px-3 py-1.5 text-left text-xs cursor-pointer transition-colors"
                                  style={{
                                    background: isCurrent ? c.accentDim : "transparent",
                                    color: isCurrent ? c.accent : c.fgSub,
                                    fontWeight: isCurrent ? 600 : 400,
                                  }}
                                >
                                  <span className="min-w-0 flex-1 truncate" lang="en">{item.title}</span>
                                  {item.status && item.status !== "ready" ? (
                                    <span className="shrink-0 text-xs opacity-60">{STATUS_LABELS[item.status]}</span>
                                  ) : isDone ? (
                                    <span className="shrink-0 inline-flex" style={{ color: c.success }}><CheckIcon size={12} /></span>
                                  ) : null}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </nav>
            </aside>
          </div>,
          document.body,
        )}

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
        contextRoute={`${englishPod ? "/englishpod" : "/american-english"}?lesson=${encodeURIComponent(selected.id)}`}
        sourceLabel={`${englishPod ? "EnglishPod" : "赖世雄"} · ${selected.title}`}
        c={c}
        card={activeVocabCard}
        bookmarked={activeVocabCard ? vocabBookmarks.has(activeVocabCard.entry.id) : false}
        mastered={activeVocabCard ? vocabMastered.has(activeVocabCard.entry.id) : false}
        cdnBaseUrl={cdnBaseUrl}
        onClose={() => setActiveVocabCard(null)}
        onToggleBookmark={toggleVocabCardBookmark}
        onToggleMastered={toggleVocabCardMastered}
      />
    </>
  );
}
