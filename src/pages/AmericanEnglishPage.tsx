import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router";
import type { VocabEntry } from "@shared/schemas";
import { placeVocabCard, VocabCardPopover, VocabLinkedText, type VocabCardAnchor } from "../components/english/VocabCardPopover";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import { addUserChunk } from "../features/chunks/chunksStore";
import {
  CATEGORIES,
  COURSE_CATALOGUE,
  ENGLISHPOD_CATALOGUE,
  loadCourseIndex,
  STATUS_LABELS,
  type CourseEntry,
} from "../features/americanEnglish/course";
import { useCourseLesson } from "../features/americanEnglish/useCourse";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { isTypingTarget, MEDIA_SHORTCUT_HINT, nudgeMediaTime } from "../features/media/mediaKeys";
import { resolveMediaUrl } from "../features/media/mediaUrl";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { nextPlaybackRate, PLAYBACK_RATES } from "../features/media/playbackRates";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { workspaceStorage } from "../features/persistence/privateWorkspaceStore";
import { DUAL_GAP_TARGET, INITIAL_SPREAD_LAYOUT, loadDualPagePreference, saveDualPagePreference, useDualPageSpread, usePcLayout } from "../features/reading/dualPageSpread";
import { READING_FONT_FAMILY, READING_FONT_SIZES } from "../features/reading/typography";
import { loadVocabMatcher, tokenizeVocabMatches, type VocabMatcher, type VocabToken } from "../features/vocab/vocabMatcher";
import { loadVocabProgress, saveVocabBookmarks, saveVocabMastered } from "../features/vocab/vocabStore";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";

const COMPLETED_KEY_PREFIX = "english:course-completed-v1:";
const RATE_KEY = "english:course-rate-v1";
const FONT_KEY = "english:course-font-idx-v1";

function formatAudioClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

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
  const raw = Number(workspaceStorage.getItem(RATE_KEY));
  return PLAYBACK_RATES.some((r) => Math.abs(r - raw) < 0.02) ? raw : 1;
}

function loadCourseFontIdx(): number {
  const raw = Number(workspaceStorage.getItem(FONT_KEY));
  return Number.isInteger(raw) && raw >= 0 && raw < READING_FONT_SIZES.length ? raw : 0;
}

type CourseCueRowProps = {
  id: string;
  text: string;
  zh?: string;
  active: boolean;
  fontSize: number;
  lineHeight: number;
  breakInside: boolean;
  c: ThemeColors;
  vocabMatcher: VocabMatcher | null;
  vocabMastered: Set<string>;
  tokens?: VocabToken[];
  activeLineRef?: RefObject<HTMLParagraphElement | null>;
  onJump: () => void;
  onSave: () => void;
  onOpenVocab: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
};

const CourseCueRow = memo(function CourseCueRow({
  text,
  zh,
  active,
  fontSize,
  lineHeight,
  breakInside,
  c,
  vocabMatcher,
  vocabMastered,
  tokens,
  activeLineRef,
  onJump,
  onSave,
  onOpenVocab,
}: CourseCueRowProps) {
  return (
    <div
      className="group relative rounded-lg px-2 py-1.5 sm:px-2.5 transition-colors"
      style={{
        breakInside: breakInside ? "avoid" : undefined,
        background: active ? c.accentDim : "transparent",
      }}
    >
      <p
        ref={active ? activeLineRef : undefined}
        role="button"
        tabIndex={0}
        onClick={onJump}
        onDoubleClick={onSave}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onJump();
          }
        }}
        className="cursor-pointer pr-7 outline-none select-text"
        style={{
          color: active ? c.accent : c.fg,
          fontFamily: READING_FONT_FAMILY,
          fontSize: `${fontSize}px`,
          lineHeight,
          fontWeight: active ? 600 : 400,
        }}
        lang="en"
      >
        <VocabLinkedText
          text={text}
          matcher={vocabMatcher}
          excludedIds={vocabMastered}
          tokens={tokens}
          onOpen={(entry, event) => onOpenVocab(entry, event, text)}
        />
      </p>
      {zh && <p lang="zh-CN" className="mt-1 pr-7 select-text" style={{ color: c.fgMuted, fontSize: `${Math.max(14, fontSize - 3)}px`, lineHeight: 1.8 }}>{zh}</p>}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSave();
        }}
        aria-label="收藏到语块本"
        title="收藏到语块本"
        className="absolute right-1.5 top-2 opacity-0 group-hover:opacity-100 focus:opacity-100 rounded p-1 text-xs transition-opacity cursor-pointer"
        style={{ color: c.fgMuted }}
      >
        +
      </button>
    </div>
  );
});

export default function AmericanEnglishPage({ c, englishPod = false }: { c: ThemeColors; englishPod?: boolean }) {
  const navigate = useNavigate();
  const catalogue = englishPod ? ENGLISHPOD_CATALOGUE : COURSE_CATALOGUE;
  const storageScope = englishPod ? "englishpod" : "american-english";
  const seriesEyebrow = englishPod ? "ENGLISHPOD" : "赖世雄美语";

  const [params, setParams] = useSearchParams();
  const [entries, setEntries] = useState<CourseEntry[]>(catalogue);
  const [indexError, setIndexError] = useState("");
  const [tocOpen, setTocOpen] = useState(false);
  const [tocQuery, setTocQuery] = useState("");
  const [openCategories, setOpenCategories] = useState<Set<string>>(() => new Set(["starter", "beginner", "intermediate", "advanced"]));

  const selected = useMemo(
    () => entries.find((item) => item.id === params.get("lesson")) ?? entries[0],
    [entries, params],
  );
  const { lesson, loading, error, retry } = useCourseLesson(selected.id);

  const [completedIds, setCompletedIds] = useState<Set<string>>(() => loadCompletedSet(storageScope));
  const [speed, setSpeed] = useState(loadCourseRate);
  const [fontIdx, setFontIdx] = useState(loadCourseFontIdx);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [spreadPage, setSpreadPage] = useState(0);
  const [spreadLayout, setSpreadLayout] = useState(INITIAL_SPREAD_LAYOUT);
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [pcDockCollapsed, setPcDockCollapsed] = useState(false);
  const [showVocabHints, setShowVocabHints] = useState(true);
  const [showZh, setShowZh] = useState(() => workspaceStorage.getItem("english:englishpod-show-zh-v1") === "1");
  const [bookFlip, setBookFlip] = useState<{ dir: "next" | "prev"; key: number } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [seekArmed, setSeekArmed] = useState(false);
  const [audioDuration, setAudioDuration] = useState(0);
  const [activeCueIndex, setActiveCueIndex] = useState(-1);
  const [loopSentence, setLoopSentence] = useState(false);
  const [lockedCueId, setLockedCueId] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState("");

  const [vocabMatcher, setVocabMatcher] = useState<VocabMatcher | null>(null);
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");
  const [vocabBookmarks, setVocabBookmarks] = useState<Set<string>>(() => loadVocabProgress().bookmarked);
  const [vocabMastered, setVocabMastered] = useState<Set<string>>(() => loadVocabProgress().mastered);
  const [activeVocabCard, setActiveVocabCard] = useState<VocabCardAnchor | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const progressBarRef = useRef<HTMLInputElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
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
  const autoScrollResumeTimerRef = useRef<number | null>(null);
  const accentRef = useRef(c.accent);
  const trackRef = useRef(c.inputBg);
  accentRef.current = c.accent;
  trackRef.current = c.inputBg;

  const fontStyle = READING_FONT_SIZES[fontIdx] ?? READING_FONT_SIZES[0];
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

  const paintProgress = useCallback((t: number) => {
    if (elapsedRef.current) elapsedRef.current.textContent = formatAudioClock(t);
    const bar = progressBarRef.current;
    const rawDuration = audioRef.current?.duration ?? lesson?.duration ?? 0;
    const safe = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
    if (!bar || safe <= 0) return;
    bar.max = String(safe);
    bar.value = String(Math.min(t, safe));
    const pct = Math.min(100, (Math.min(t, safe) / safe) * 100);
    bar.style.background = `linear-gradient(to right, ${accentRef.current} 0%, ${accentRef.current} ${pct}%, ${trackRef.current} ${pct}%, ${trackRef.current} 100%)`;
  }, [lesson?.duration]);

  const cues = lesson?.cues ?? [];
  const activeIdx = entries.findIndex((item) => item.id === selected.id);
  const nextEntry = activeIdx >= 0 && activeIdx < entries.length - 1 ? entries[activeIdx + 1] : null;
  const audioSrc = lesson ? resolveMediaUrl(lesson.audioUrl) : "";

  const categoryGroups = useMemo(() => {
    const q = tocQuery.trim().toLowerCase();
    return CATEGORIES.map((cat) => ({
      ...cat,
      items: entries.filter(
        (item) => item.category === cat.value && (!q || item.title.toLowerCase().includes(q)),
      ),
    })).filter((g) => g.items.length > 0);
  }, [entries, tocQuery]);

  const activeCategoryLabel = CATEGORIES.find((cat) => cat.value === selected.category)?.label ?? "";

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

  const selectLesson = useCallback(
    (entry: CourseEntry) => {
      flushPlaybackPosition();
      audioRef.current?.pause();
      setIsPlaying(false);
      seekArmedRef.current = false;
      setSeekArmed(false);
      setAudioDuration(0);
      paintProgress(0);
      activeCueIndexRef.current = -1;
      setActiveCueIndex(-1);
      setLockedCueId(null);
      setSpreadPage(0);
      setParams({ lesson: entry.id });
    },
    [paintProgress, setParams],
  );

  const jumpToCue = useCallback(
    (idx: number) => {
      const el = audioRef.current;
      const cue = cues[idx];
      if (!el || !cue) return;
      seekArmedRef.current = true;
      setSeekArmed(true);
      setLockedCueId(cue.id);
      activeCueIndexRef.current = idx;
      setActiveCueIndex(idx);
      const t = cue.startSec + 0.01;
      el.currentTime = t;
      paintProgress(t);
      void el.play().catch(() => {});
    },
    [cues, paintProgress],
  );

  const stepCue = useCallback(
    (delta: -1 | 1) => {
      if (!cues.length) return;
      const current = activeCueIndexRef.current;
      const next = current < 0 ? 0 : Math.max(0, Math.min(cues.length - 1, current + delta));
      jumpToCue(next);
    },
    [cues.length, jumpToCue],
  );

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
        setSpeed((cur) => {
          const next = nextPlaybackRate(cur);
          workspaceStorage.setItem(RATE_KEY, String(next));
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeVocabCard, tocOpen, immersive, dualSpreadActive, turnSpread, stepCue]);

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

  useEffect(() => {
    return registerSpacebarMedia(() => {
      if (!audioSrc) return false;
      togglePlay();
      return true;
    });
  }, [audioSrc, togglePlay]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed, audioSrc]);

  const handleTimeUpdate = useCallback(
    (t: number) => {
      paintProgress(t);
      if (selected.id && t > 1) rememberPlaybackPosition(`course:${selected.id}`, t);
      if (loopSentence && lockedCueId) {
        const locked = cues.find((item) => item.id === lockedCueId);
        if (locked && t >= locked.endSec - 0.05 && audioRef.current && !audioRef.current.paused) {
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
    [cues, lockedCueId, loopSentence, paintProgress, selected.id],
  );

  const dualColW = dualSpreadActive ? Math.max(200, Math.floor((spreadLayout.width - DUAL_GAP_TARGET) / 2)) : 0;
  const dualExactGap = dualSpreadActive ? spreadLayout.width - 2 * dualColW : DUAL_GAP_TARGET;
  const dualStride = dualSpreadActive ? spreadLayout.width + dualExactGap : 0;

  const pauseAutoScroll = useCallback(() => {
    autoScrollPausedRef.current = true;
    if (autoScrollResumeTimerRef.current !== null) window.clearTimeout(autoScrollResumeTimerRef.current);
    autoScrollResumeTimerRef.current = window.setTimeout(() => {
      autoScrollPausedRef.current = false;
      autoScrollResumeTimerRef.current = null;
      activeLineRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 4000);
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
    const frame = window.requestAnimationFrame(() => el.scrollIntoView({ block: "center", behavior: "smooth" }));
    return () => window.cancelAnimationFrame(frame);
  }, [activeCueIndex, dualSpreadActive, dualStride]);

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
        });
      }
      saveVocabBookmarks(next);
      return next;
    });
  }, [selected.title]);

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
      });
      setSavedNotice("已保存到语块本");
      window.setTimeout(() => setSavedNotice(""), 1800);
    },
    [englishPod, selected.title],
  );

  function markCompleted(id: string) {
    setCompletedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev).add(id);
      workspaceStorage.setItem(COMPLETED_KEY_PREFIX + storageScope, JSON.stringify([...next]));
      return next;
    });
  }

  function chip(label: string, onClick: () => void, active = false, disabled = false) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        title={label.includes("×") ? MEDIA_SHORTCUT_HINT : undefined}
        className="w-full shrink-0 whitespace-nowrap min-h-8 rounded-xl px-2.5 text-xs font-medium text-center cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
        style={active ? { background: c.accentDim, color: c.accent } : { background: c.inputBg, color: c.fgSub }}
      >
        {label}
      </button>
    );
  }

  function renderReadingTools() {
    return (
      <>
        {chip("目录", () => { setTocOpen((o) => !o); setToolsDrawerOpen(false); }, tocOpen)}
        {chip("波浪线", () => setShowVocabHints((v) => !v), showVocabHints)}
        {englishPod && cues.some((cue) => cue.zh) && chip(showZh ? "隐藏中文" : "显示中文", () => {
          setShowZh((value) => {
            workspaceStorage.setItem("english:englishpod-show-zh-v1", value ? "0" : "1");
            return !value;
          });
        }, showZh)}
        {chip(`字号 ${fontStyle.label}`, () => {
          setFontIdx((idx) => {
            const next = (idx + 1) % READING_FONT_SIZES.length;
            workspaceStorage.setItem(FONT_KEY, String(next));
            return next;
          });
        })}
        {pcLayout &&
          chip(dualPage ? "双页 ✓" : "双页", () => {
            setDualPage((v) => {
              saveDualPagePreference(!v);
              return !v;
            });
          }, dualPage)}
        {chip("单句循环", () => setLoopSentence((v) => !v), loopSentence, !audioSrc)}
        {chip(`${speed}×`, () => {
          setSpeed((cur) => {
            const next = nextPlaybackRate(cur);
            workspaceStorage.setItem(RATE_KEY, String(next));
            return next;
          });
        }, speed !== 1, !audioSrc)}
        {chip("练听写", () => navigate(`/listening?lesson=${selected.id}`))}
        {chip(immersive ? "退出沉浸" : "沉浸模式", () => {
          setImmersive((v) => !v);
          setTocOpen(false);
          setToolsDrawerOpen(false);
        }, immersive)}
      </>
    );
  }

  const chapterHeader = (
    <header
      className={`text-center ${dualSpreadActive ? "border-b pb-3.5 mb-4" : immersive ? "mb-4" : "border-b pb-5 mb-6"}`}
      style={{ borderColor: c.borderSub, breakAfter: "avoid" }}
    >
      {!dualSpreadActive && !immersive && (
        <p className="text-xs font-semibold tracking-[0.2em] uppercase" style={{ color: c.accent }}>
          {seriesEyebrow} · {activeCategoryLabel}
        </p>
      )}
      <h1
        className={`${dualSpreadActive ? "text-xl" : immersive ? "text-xl sm:text-2xl" : "mt-2 text-2xl"} font-bold tracking-tight`}
        style={{ color: c.fg, fontFamily: READING_FONT_FAMILY }}
        lang="en"
      >
        {selected.title}
      </h1>
      {englishPod && showZh && lesson?.titleZh && <p lang="zh-CN" className="mt-1.5 text-sm" style={{ color: c.fgMuted }}>{lesson.titleZh}</p>}
      {!immersive && (
        <p className="mt-1.5 text-xs zen-tnum" style={{ color: c.fgMuted }}>
          {cues.length} 句 · {activeIdx + 1}/{entries.length}
        </p>
      )}
      {indexError && <p className="mt-1 text-xs" style={{ color: c.danger }}>{indexError}</p>}
    </header>
  );

  const playerDuration = audioDuration || lesson?.duration || 100;

  return (
    <>
      <div
        className={
          immersive
            ? `fixed inset-0 z-40 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 py-1.5 sm:px-2 sm:py-2.5 lg:py-3 ${!pcDockCollapsed ? "lg:pr-[6.75rem] lg:pl-1.5" : "lg:px-2"}`
            : `zen-page-enter -mx-3 -my-3 sm:-mx-4 sm:-my-4 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 sm:px-2 md:-mx-7 md:-my-6 md:px-2.5 h-[calc(100dvh-3.5rem)] py-1.5 sm:py-2.5 ${!pcDockCollapsed ? "lg:pr-[6.75rem] lg:pl-1.5" : "lg:px-2"}`
        }
        style={immersive ? { background: "var(--bg-canvas)" } : undefined}
      >
        <div
          ref={spreadCardRef}
          className={`relative min-h-0 w-full self-stretch ${
            dualPage ? "max-w-5xl lg:max-w-[1720px]" : immersive ? "max-w-4xl lg:max-w-5xl" : "max-w-4xl"
          }`}
        >
          {audioSrc && (
            <audio
              ref={audioRef}
              src={audioSrc}
              preload={seekArmed || isPlaying ? "auto" : "metadata"}
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration)) setAudioDuration(e.currentTarget.duration);
                e.currentTarget.playbackRate = speed;
                if (autoPlayNextRef.current) {
                  autoPlayNextRef.current = false;
                  void e.currentTarget.play().catch(() => {});
                  return;
                }
                const savedPos = loadPlaybackPosition(`course:${selected.id}`);
                if (savedPos > 1 && savedPos < e.currentTarget.duration - 1) {
                  e.currentTarget.currentTime = savedPos;
                  paintProgress(savedPos);
                }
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
                markCompleted(selected.id);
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

          <div
            className={dualSpreadActive ? "h-full flex flex-col zen-book-cover" : "h-full flex flex-col overflow-hidden rounded-2xl zen-paper"}
            style={dualSpreadActive ? undefined : { boxShadow: "var(--shadow-book)", background: c.card, border: `1px solid ${c.border}` }}
          >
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
                  <span className="truncate">{seriesEyebrow} · {activeCategoryLabel}</span>
                  <span className="truncate text-right italic normal-case tracking-normal" style={{ fontFamily: READING_FONT_FAMILY }} lang="en">
                    {selected.title}
                  </span>
                </div>
              </>
            )}

            <div
              ref={spreadViewportRef}
              className={`relative z-10 min-h-0 flex-1 ${
                dualSpreadActive ? "overflow-hidden mx-2 my-1.5 lg:mx-3 lg:my-2" : "overflow-y-auto px-3 py-4 sm:px-6 sm:py-5"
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
                {loading ? (
                  <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>正在加载课程…</p>
                ) : error ? (
                  <div className="py-12 text-center space-y-3">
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
                    {(!dualSpreadActive || spreadPage === 0) && chapterHeader}
                    <div className={dualSpreadActive ? "space-y-1.5" : "mx-auto max-w-2xl space-y-2"}>
                      {cues.map((cue, idx) => (
                        <CourseCueRow
                          key={cue.id}
                          id={cue.id}
                          text={cue.text}
                          zh={englishPod && showZh ? cue.zh : undefined}
                          active={(isPlaying || seekArmed) && idx === activeCueIndex}
                          fontSize={fontStyle.size}
                          lineHeight={fontStyle.lineHeight}
                          breakInside={dualSpreadActive}
                          c={c}
                          vocabMatcher={activeMatcher}
                          vocabMastered={vocabMastered}
                          tokens={episodeTokensByKey.get(cue.id)}
                          activeLineRef={idx === activeCueIndex ? activeLineRef : undefined}
                          onJump={() => jumpToCue(idx)}
                          onSave={() => saveCue(cue.text, cue.zh)}
                          onOpenVocab={openVocabCard}
                        />
                      ))}
                    </div>
                    {(!dualSpreadActive || spreadPage >= spreadLayout.totalSpreads - 1) && (
                      <div className="mt-8 pt-6 border-t flex items-center justify-center" style={{ borderColor: c.borderSub, breakInside: "avoid" }}>
                        {nextEntry ? (
                          <button
                            type="button"
                            onClick={() => selectLesson(nextEntry)}
                            className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold cursor-pointer transition-opacity hover:opacity-90"
                            style={{ background: c.accent, color: c.accentFg }}
                          >
                            <span className="truncate max-w-[260px]" lang="en">下一课 · {nextEntry.title} →</span>
                          </button>
                        ) : (
                          <span className="text-xs" style={{ color: c.fgMuted }}>已学完最后一课</span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {dualSpreadActive && (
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
                leftMark={`— ${spreadPage * 2 + 1} —`}
                rightMark={spreadLayout.numCols > spreadPage * 2 + 1 ? `— ${spreadPage * 2 + 2} —` : savedNotice || undefined}
              />
            )}

            {/* Bottom Audio Player Bar */}
            {audioSrc && (
              <div
                className="relative z-10 shrink-0 border-t px-3 sm:px-5 py-2.5 flex items-center gap-3"
                style={{ borderColor: c.borderSub, background: c.card }}
              >
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? "暂停" : "播放"}
                  className="grid size-9 shrink-0 place-items-center rounded-full cursor-pointer transition-opacity hover:opacity-90"
                  style={{ background: c.accent, color: c.accentFg }}
                >
                  {isPlaying ? (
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
                <span ref={elapsedRef} className="shrink-0 text-xs font-medium zen-tnum" style={{ color: c.fgSub }}>
                  00:00
                </span>
                <input
                  ref={progressBarRef}
                  type="range"
                  min={0}
                  max={playerDuration}
                  step={0.1}
                  defaultValue={0}
                  aria-label="播放进度"
                  onChange={(e) => {
                    const next = Number(e.currentTarget.value);
                    if (audioRef.current) {
                      seekArmedRef.current = true;
                      setSeekArmed(true);
                      audioRef.current.currentTime = next;
                    }
                    paintProgress(next);
                  }}
                  className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full"
                  style={{ background: c.inputBg }}
                />
                <span className="shrink-0 text-xs zen-tnum" style={{ color: c.fgMuted }}>
                  {formatAudioClock(playerDuration)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* PC Right Floating Dock */}
      {typeof document !== "undefined" &&
        createPortal(
          <>
            {!pcDockCollapsed && (
              <div
                className="hidden lg:flex fixed right-3 top-1/2 -translate-y-1/2 z-[45] w-[96px] flex-col gap-1.5 rounded-2xl p-1.5 shadow-xl zen-card zen-glass"
                style={{ borderColor: c.border }}
              >
                {renderReadingTools()}
                <button
                  type="button"
                  onClick={() => setPcDockCollapsed(true)}
                  className="mt-0.5 w-full rounded-lg py-1 text-center text-[11px] opacity-60 hover:opacity-100 cursor-pointer"
                  style={{ color: c.fgMuted }}
                >
                  收起 ›
                </button>
              </div>
            )}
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
                  aria-label="展开操作栏"
                  title="展开操作栏"
                  className="w-2 sm:w-2.5 h-16 rounded-l-md flex items-center justify-center shadow-md cursor-pointer opacity-80 hover:opacity-100 hover:w-3 transition-all"
                  style={{ background: c.accent, color: c.accentFg }}
                >
                  <span className="w-0.5 h-7 rounded-full bg-white/85" />
                </button>
              )}
            </div>
          </>,
          document.body,
        )}

      {/* Left TOC Drawer */}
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
              <input
                type="search"
                value={tocQuery}
                onChange={(e) => setTocQuery(e.target.value)}
                placeholder="搜索课程标题…"
                className="mb-3 w-full rounded-xl px-3 py-2 text-xs outline-none"
                style={{ background: c.inputBg, color: c.fg, border: `1px solid ${c.borderSub}` }}
              />
              <nav aria-label="课程目录" className="space-y-1">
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
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-semibold cursor-pointer"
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
                                    <span className="shrink-0 text-[10px] opacity-60">{STATUS_LABELS[item.status]}</span>
                                  ) : isDone ? (
                                    <span className="shrink-0 text-[11px]" style={{ color: c.success }}>✓</span>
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
    </>
  );
}
