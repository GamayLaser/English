import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import type { VocabEntry } from "@shared/schemas";
import { EnglishPageHeader } from "../components/english/EnglishUi";
import { placeVocabCard, VocabCardPopover, VocabLinkedText, type VocabCardAnchor } from "../components/english/VocabCardPopover";
import { Button, Card, FilterChip, SearchField } from "../components/ui";
import { addUserChunk, loadUserChunks } from "../features/chunks/chunksStore";
import { isTypingTarget, MEDIA_SHORTCUT_HINT, nudgeMediaTime } from "../features/media/mediaKeys";
import { flushPlaybackPosition, formatPlaybackClock, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { PLAYBACK_RATES, nextPlaybackRate } from "../features/media/playbackRates";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import { DUAL_GAP_TARGET, INITIAL_SPREAD_LAYOUT, loadDualPagePreference, saveDualPagePreference, useDualPageSpread } from "../features/reading/dualPageSpread";
import { READING_FONT_FAMILY, READING_FONT_SIZES } from "../features/reading/typography";
import {
  loadCompletedPodcastIds,
  loadLastPodcastId,
  loadPodcastEpisode,
  loadPodcastIndex,
  saveCompletedPodcastIds,
  saveLastPodcastId,
  type PodcastCue,
  type PodcastEpisodeContent,
  type PodcastEpisodeMeta,
} from "../features/podcast/podcastStore";
import { groupPodcastCues, mergePodcastParagraphIndices } from "../features/podcast/podcastParagraphs";
import { loadVocabMatcher, type VocabMatcher } from "../features/vocab/vocabMatcher";
import { loadVocabProgress, saveVocabBookmarks, saveVocabMastered, speakVocabText } from "../features/vocab/vocabStore";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";

const SPEEDS = PLAYBACK_RATES;

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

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

type PodcastCueSentenceProps = {
  cue: PodcastCue;
  isActive: boolean;
  isSaved: boolean;
  c: ThemeColors;
  activeLineRef: RefObject<HTMLSpanElement | null>;
  vocabMatcher: VocabMatcher | null;
  vocabMastered: Set<string>;
  onJump: (cue: PodcastCue) => void;
  onSave: (cue: PodcastCue) => void;
  onOpenVocab: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
};

/** 小说式正文中的一句：无边框、无时间戳，点句跳播，点词查卡。 */
const PodcastCueSentence = memo(function PodcastCueSentence({
  cue,
  isActive,
  isSaved,
  c,
  activeLineRef,
  vocabMatcher,
  vocabMastered,
  onJump,
  onSave,
  onOpenVocab,
}: PodcastCueSentenceProps) {
  return (
    <span className="podcast-cue">
      <span
        ref={isActive ? activeLineRef : null}
        role="button"
        tabIndex={0}
        lang="en"
        title={`${formatAudioClock(cue.startSec)} · 点击播放本句`}
        onClick={() => onJump(cue)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onJump(cue);
          }
        }}
        className="podcast-cue-text"
        data-active={isActive || undefined}
        style={{
          color: isActive ? c.accent : undefined,
          background: isActive ? c.accentDim : undefined,
        }}
      >
        <VocabLinkedText
          text={cue.text}
          matcher={vocabMatcher}
          excludedIds={vocabMastered}
          onOpen={onOpenVocab}
        />
      </span>
      <button
        type="button"
        data-podcast-save="true"
        onClick={() => onSave(cue)}
        className="podcast-cue-save"
        style={{ color: isSaved ? c.success : c.fgMuted }}
        title="收藏本句到个人语块本"
        aria-label="收藏本句"
      >
        {isSaved ? "✓" : "+"}
      </button>{" "}
    </span>
  );
});

export default function PodcastsPage({ c }: { c: ThemeColors }) {
  const [episodes, setEpisodes] = useState<PodcastEpisodeMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "unheard" | "done">("all");

  const [selectedMeta, setSelectedMeta] = useState<PodcastEpisodeMeta | null>(null);
  const [episode, setEpisode] = useState<PodcastEpisodeContent | null>(null);
  const [epLoading, setEpLoading] = useState(false);

  const [lastId, setLastId] = useState<string | null>(() => loadLastPodcastId());
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => loadCompletedPodcastIds());
  const [speed, setSpeed] = useState(1.0);
  const [fontIdx, setFontIdx] = useState(0);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [spreadPage, setSpreadPage] = useState(0);
  const [extraGroups, setExtraGroups] = useState(0);
  const [spreadLayout, setSpreadLayout] = useState(INITIAL_SPREAD_LAYOUT);
  const [blindMode, setBlindMode] = useState(false);
  const fontStyle = READING_FONT_SIZES[fontIdx] ?? READING_FONT_SIZES[0];
  const [savedLines, setSavedLines] = useState<Set<string>>(() => new Set());
  const [isPlaying, setIsPlaying] = useState(false);
  const [resumeNote, setResumeNote] = useState("");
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
  const activeLineRef = useRef<HTMLSpanElement | null>(null);
  const spreadCardRef = useRef<HTMLDivElement | null>(null);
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
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed, episode?.id]);

  const cues = episode?.cues ?? [];
  const activeCue = activeCueIndex >= 0 ? cues[activeCueIndex] ?? null : null;

  const groupedCues = useMemo(() => groupPodcastCues(episode, cues), [episode, cues]);
  useEffect(() => { setExtraGroups(0); }, [episode?.id]);

  const dualSpreadActive = dualPage && spreadLayout.cardWidth >= 960 && spreadLayout.height >= 180;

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

  useDualPageSpread(
    dualPage && Boolean(selectedMeta),
    spreadCardRef,
    spreadViewportRef,
    spreadTrackRef,
    setSpreadLayout,
    setSpreadPage,
    `${episode?.id ?? ""}:${fontIdx}:${blindMode}:${groupedCues.length}:${selectedMeta?.id ?? ""}:${dualSpreadActive}`,
  );

  function turnSpread(dir: "next" | "prev") {
    if (dir === "next") {
      if (spreadPage >= spreadLayout.totalSpreads - 1) return;
      setSpreadPage((p) => Math.min(spreadLayout.totalSpreads - 1, p + 1));
    } else {
      if (spreadPage <= 0) return;
      setSpreadPage((p) => Math.max(0, p - 1));
    }
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
        setSpeed((current) => nextPlaybackRate(current));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dualSpreadActive, spreadPage, spreadLayout.totalSpreads, activeVocabCard, selectedMeta, cues]);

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
    if (blindMode || autoScrollPausedRef.current || activeCueIndex < 0) return;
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
  }, [activeCueIndex, blindMode, dualSpreadActive, dualStride]);

  const filteredEpisodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return episodes.filter((ep) => {
      if (filter === "done" && !completedIds.has(ep.id)) return false;
      if (filter === "unheard" && completedIds.has(ep.id)) return false;
      if (!q) return true;
      return (
        ep.title.toLowerCase().includes(q) ||
        String(ep.number).padStart(3, "0").includes(q)
      );
    });
  }, [episodes, search, filter, completedIds]);

  const openEpisode = useCallback(async (meta: PodcastEpisodeMeta) => {
    flushPlaybackPosition();
    audioRef.current?.pause();
    const saved = loadPlaybackPosition(`podcast:${meta.id}`);
    resumeAtRef.current = saved;
    setResumeNote(saved > 1 ? `从 ${formatPlaybackClock(saved)} 继续` : "");
    setSelectedMeta(meta);
    setEpisode(null);
    setEpLoading(true);
    setActiveVocabCard(null);
    setSavedLines(new Set());
    setIsPlaying(false);
    setAudioDuration(0);
    paintProgress(0);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
    setLockedCue(null);
    setError("");
    setLastId(meta.id);
    saveLastPodcastId(meta.id);
    try {
      const content = await loadPodcastEpisode(meta.file);
      setEpisode(content);
      const savedText = new Set(loadUserChunks().filter((chunk) => chunk.source === "podcast").map((chunk) => chunk.en.trim().toLowerCase()));
      setSavedLines(new Set((content.cues ?? []).filter((cue) => savedText.has(cue.text.trim().toLowerCase())).map((cue) => cue.id)));
    } catch {
      setError("加载播客文稿失败。");
    } finally {
      setEpLoading(false);
    }
  }, [paintProgress]);

  function backToLibrary() {
    audioRef.current?.pause();
    setSelectedMeta(null);
    setEpisode(null);
    setIsPlaying(false);
    setAudioDuration(0);
    paintProgress(0);
    activeCueIndexRef.current = -1;
    setActiveCueIndex(-1);
    setLockedCue(null);
    setActiveVocabCard(null);
  }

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
      void el.play().catch(() => { });
    } else {
      el.pause();
    }
  }

  const jumpToCue = useCallback(
    (cue: PodcastCue) => {
      const el = audioRef.current;
      if (!el) return;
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
        zh: "",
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

  function handleTimeUpdate(t: number) {
    paintProgress(t);
    if (selectedMeta) rememberPlaybackPosition(`podcast:${selectedMeta.id}`, t);
    if (!cues.length) return;
    if (loopSentence && lockedCue && t >= lockedCue.endSec && audioRef.current) {
      audioRef.current.currentTime = lockedCue.startSec + 0.01;
      void audioRef.current.play().catch(() => { });
      return;
    }
    const idx = cues.findIndex((cue) => t >= cue.startSec && t <= cue.endSec);
    if (idx !== activeCueIndexRef.current) {
      activeCueIndexRef.current = idx;
      setActiveCueIndex(idx);
    }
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

  const activeIdx = selectedMeta ? episodes.findIndex((e) => e.id === selectedMeta.id) : -1;
  const prevEp = activeIdx > 0 ? episodes[activeIdx - 1] : null;
  const nextEp = activeIdx >= 0 && activeIdx < episodes.length - 1 ? episodes[activeIdx + 1] : null;

  const transcriptTypography = {
    color: c.fg,
    fontFamily: READING_FONT_FAMILY,
    fontSize: `${fontStyle.size}px`,
    lineHeight: fontStyle.lineHeight,
  } as const;

  function renderTranscriptBody() {
    if (groupedCues.length > 0) {
      const activeGroup = Math.max(0, groupedCues.findIndex((group) => group.items.some((item) => item.index === activeCueIndex)));
      const visibleCount = dualSpreadActive
        ? groupedCues.length
        : Math.min(groupedCues.length, Math.max(40, activeGroup + 12) + extraGroups);
      const groups = groupedCues.slice(0, visibleCount);
      return (
        <>
          {groups.map((group) => (
            <div key={group.key} className="podcast-para-group" lang="en">
              {group.items.map(({ cue, index }) => (
                <PodcastCueSentence
                  key={cue.id}
                  cue={cue}
                  isActive={index === activeCueIndex}
                  isSaved={savedLines.has(cue.id)}
                  c={c}
                  activeLineRef={activeLineRef}
                  vocabMatcher={vocabMatcher}
                  vocabMastered={vocabMastered}
                  onJump={jumpToCue}
                  onSave={saveCue}
                  onOpenVocab={openVocabCard}
                />
              ))}
            </div>
          ))}
          {!dualSpreadActive && visibleCount < groupedCues.length && (
            <button
              type="button"
              className="mt-4 rounded-lg px-3 py-2 text-sm font-medium"
              style={{ color: c.accent }}
              onClick={() => setExtraGroups((count) => count + 40)}
            >
              继续显示后面 {groupedCues.length - visibleCount} 段
            </button>
          )}
        </>
      );
    }
    const blocks = episode ? mergePodcastParagraphIndices(episode.paragraphs) : [];
    return blocks.map((indices) => {
      const lines = indices.flatMap((pIdx) =>
        (episode?.paragraphs[pIdx] ?? "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => ({ pIdx, line })),
      );
      const key = indices.join("-");
      return (
        <div key={key} className="podcast-para-group" lang="en">
          {lines.map(({ pIdx, line }, lIdx) => {
            const lineKey = `${pIdx}-${lIdx}`;
            const isSaved = savedLines.has(lineKey);
            return (
              <span key={`${key}-${lineKey}`} className="podcast-cue">
                <VocabLinkedText
                  text={line}
                  matcher={vocabMatcher}
                  excludedIds={vocabMastered}
                  onOpen={openVocabCard}
                />
                <button
                  type="button"
                  onClick={() => {
                    addUserChunk({
                      en: line,
                      zh: "",
                      context: `EP ${String(selectedMeta?.number ?? 0).padStart(3, "0")} · ${selectedMeta?.title ?? ""}`,
                      source: "podcast",
                      sourceRef: selectedMeta?.title,
                    });
                    setSavedLines((prev) => new Set(prev).add(lineKey));
                  }}
                  className="podcast-cue-save"
                  style={{ color: isSaved ? c.success : c.fgMuted }}
                  title="收藏本句到个人语块本"
                  aria-label="收藏本句"
                >
                  {isSaved ? "✓" : "+"}
                </button>{" "}
              </span>
            );
          })}
        </div>
      );
    });
  }

  return (
    <div className="space-y-5">
      {!selectedMeta ? (
        <EnglishPageHeader
          c={c}
          eyebrow="Podcast Immersion · Daily English Talk"
          title="播客精听"
          description="双人真实日常英语对话播客，支持倍速听力、盲听训练、点词查卡与句段收藏。"
          aside={
            <div
              className="rounded-xl px-3.5 py-2 text-xs font-medium zen-tnum"
              style={{ background: c.card, border: `1px solid ${c.border}`, color: c.fgMuted }}
            >
              已听完 <strong style={{ color: c.accent }}>{completedIds.size}</strong> / {episodes.length} 集
            </div>
          }
        />
      ) : (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5"
          style={{ background: c.card, border: `1px solid ${c.border}` }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <Button c={c} variant="secondary" className="px-3 py-1.5 text-xs" onClick={backToLibrary}>
              ← 返回播客库
            </Button>
            <div className="min-w-0 flex items-center gap-2">
              <span
                className="rounded-md px-2 py-0.5 text-[11px] font-bold zen-tnum shrink-0"
                style={{ background: c.accentDim, color: c.accent }}
              >
                EP {String(selectedMeta.number).padStart(3, "0")}
              </span>
              <h1 className="text-sm md:text-base font-semibold truncate" style={{ color: c.fg }}>
                {selectedMeta.title}
              </h1>
              <span className="hidden sm:inline text-xs zen-tnum shrink-0" style={{ color: c.fgDim }}>
                · 约 {selectedMeta.estimatedMinutes} 分钟 · {selectedMeta.wordCount} 词
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => toggleCompleted(selectedMeta.id)}
              className="rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors"
              style={{
                background: completedIds.has(selectedMeta.id) ? c.successDim : c.inputBg,
                color: completedIds.has(selectedMeta.id) ? c.success : c.fgMuted,
                border: `1px solid ${c.border}`,
              }}
            >
              {completedIds.has(selectedMeta.id) ? "✓ 已听完" : "标记听完"}
            </button>
            {prevEp && (
              <Button c={c} variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => void openEpisode(prevEp)}>
                上一集
              </Button>
            )}
            {nextEp && (
              <Button c={c} variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => void openEpisode(nextEp)}>
                下一集
              </Button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="text-xs px-3 py-2 rounded-xl" style={{ background: c.dangerDim, color: c.danger }}>
          {error}
        </p>
      )}

      {!selectedMeta ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="w-full sm:w-80">
              <SearchField
                c={c}
                label="搜索播客分集"
                value={search}
                onChange={setSearch}
                placeholder="搜索集数或话题，如 weekend, hotel..."
              />
            </div>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: "all", label: `全部 (${episodes.length})` },
                  { id: "unheard", label: "未听" },
                  { id: "done", label: `已听完 (${completedIds.size})` },
                ] as const
              ).map((tab) => (
                <FilterChip
                  key={tab.id}
                  c={c}
                  active={filter === tab.id}
                  onClick={() => setFilter(tab.id)}
                >
                  {tab.label}
                </FilterChip>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="h-28 rounded-2xl animate-pulse"
                  style={{ background: c.card, border: `1px solid ${c.border}` }}
                />
              ))}
            </div>
          ) : filteredEpisodes.length === 0 ? (
            <Card c={c} className="p-10 text-center">
              <p className="text-sm" style={{ color: c.fgMuted }}>
                没有找到匹配的播客分集。
              </p>
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredEpisodes.map((ep) => {
                const isDone = completedIds.has(ep.id);
                const isLast = lastId === ep.id;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => void openEpisode(ep)}
                    className="group text-left rounded-2xl p-4 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer flex flex-col justify-between gap-3"
                    style={{
                      background: c.card,
                      border: `1px solid ${isLast ? c.accent : c.border}`,
                      boxShadow: "var(--shadow-card)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="rounded-md px-2 py-0.5 text-[11px] font-bold zen-tnum"
                        style={{ background: c.accentDim, color: c.accent }}
                      >
                        EP {String(ep.number).padStart(3, "0")}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {isLast && (
                          <span
                            className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={{ background: c.inputBg, color: c.accent }}
                          >
                            上次收听
                          </span>
                        )}
                        {isDone && (
                          <span
                            className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={{ background: c.successDim, color: c.success }}
                          >
                            ✓ 已听完
                          </span>
                        )}
                      </div>
                    </div>

                    <p
                      className="text-sm font-semibold leading-snug line-clamp-2"
                      style={{ color: c.fg }}
                      lang="en"
                    >
                      {ep.title}
                    </p>

                    <div className="flex items-center justify-between text-xs zen-tnum" style={{ color: c.fgDim }}>
                      <span>
                        约 {ep.estimatedMinutes} 分钟 · {ep.wordCount} 词
                        {ep.size > 0 ? ` · ${formatMB(ep.size)}` : ""}
                      </span>
                      <span className="group-hover:translate-x-0.5 transition-transform" style={{ color: c.accent }}>
                        收听 →
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="zen-page-enter -mx-4 -my-5 flex h-[calc(100dvh-3.5rem)] min-h-0 items-stretch justify-center overflow-hidden px-3 py-3 md:-mx-7 md:-my-6 md:px-6 md:py-4 lg:px-8">
          <div
            ref={spreadCardRef}
            className="relative flex min-h-0 w-full max-w-3xl flex-col gap-3 self-stretch lg:max-w-[1576px]"
          >
          <Card c={c} className="podcast-player-sticky shrink-0 p-3 md:p-4 space-y-3">
            {episode?.audioUrl ? (
              <>
                <audio
                  key={episode.id}
                  ref={audioRef}
                  preload="metadata"
                  src={episode.audioUrl}
                  onLoadedMetadata={(e) => {
                    const duration = e.currentTarget.duration;
                    if (Number.isFinite(duration)) setAudioDuration(duration);
                    e.currentTarget.playbackRate = speed;
                    const saved = resumeAtRef.current;
                    if (saved > 1 && (!Number.isFinite(duration) || saved < duration - 1)) {
                      e.currentTarget.currentTime = saved;
                      paintProgress(saved);
                    }
                  }}
                  onDurationChange={(e) => {
                    if (Number.isFinite(e.currentTarget.duration)) {
                      setAudioDuration(e.currentTarget.duration);
                    }
                  }}
                  onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget.currentTime)}
                  onSeeked={(e) => handleTimeUpdate(e.currentTarget.currentTime)}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => {
                    setIsPlaying(false);
                    if (selectedMeta && !completedIds.has(selectedMeta.id)) {
                      toggleCompleted(selectedMeta.id);
                    }
                  }}
                  onError={() => setError("音频加载失败，请确认本集音频文件还在本地。")}
                  className="hidden"
                />
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={toggleAudioPlayback}
                    aria-label={isPlaying ? "暂停播放" : "开始播放"}
                    className="shrink-0 h-10 w-10 rounded-full grid place-items-center cursor-pointer transition-transform hover:scale-105"
                    style={{ background: c.accent, color: c.accentFg }}
                  >
                    {isPlaying ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="6" y="4" width="4" height="16" rx="1" />
                        <rect x="14" y="4" width="4" height="16" rx="1" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="translate-x-0.5">
                        <polygon points="6 4 20 12 6 20 6 4" />
                      </svg>
                    )}
                  </button>

                  <div className="flex-1 min-w-0 space-y-1">
                    <input
                      ref={progressBarRef}
                      type="range"
                      min={0}
                      max={audioDuration || 1}
                      step={0.1}
                      disabled={!audioDuration}
                      defaultValue={0}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (audioRef.current) audioRef.current.currentTime = val;
                        paintProgress(val);
                      }}
                      aria-label="播客音频进度条"
                      className="w-full h-2 rounded-full appearance-none cursor-pointer accent-current"
                      style={{ color: c.accent }}
                    />
                    <div className="flex items-center justify-between text-[11px] zen-tnum" style={{ color: c.fgDim }}>
                      <span ref={elapsedRef}>00:00</span>
                      <span>{resumeNote || (audioDuration > 0 ? formatAudioClock(audioDuration) : "--:--")}</span>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs" style={{ color: c.fgMuted }}>
                {epLoading ? "正在加载音频…" : "本集暂无音频文件。"}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                {cues.length > 0 ? (
                  <>
                    <Button c={c} variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => stepCue(-1)}>
                      ← 上一句
                    </Button>
                    <Button c={c} variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => stepCue(0)}>
                      重听本句
                    </Button>
                    <Button c={c} variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => stepCue(1)}>
                      下一句 →
                    </Button>
                    <Button
                      c={c}
                      variant={loopSentence ? "primary" : "secondary"}
                      className="px-2.5 py-1 text-xs"
                      onClick={() => {
                        const next = !loopSentence;
                        setLoopSentence(next);
                        if (next && activeCue) setLockedCue(activeCue);
                      }}
                    >
                      {loopSentence ? "单句循环 ✓" : "单句循环"}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button c={c} variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => seekBy(-10)}>
                      ↺ -10s
                    </Button>
                    <Button c={c} variant="secondary" className="px-2.5 py-1 text-xs" onClick={() => seekBy(10)}>
                      +10s ↻
                    </Button>
                  </>
                )}
                <Button
                  c={c}
                  variant="ghost"
                  className="px-2.5 py-1 text-xs zen-tnum"
                  onClick={() =>
                    setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])
                  }
                  title="点击切换播放倍速"
                >
                  {speed}x
                </Button>
                <span className="hidden xl:inline text-[11px]" style={{ color: c.fgDim }}>{MEDIA_SHORTCUT_HINT}</span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div
                  className="inline-flex items-center rounded-lg p-0.5"
                  style={{ background: c.inputBg, border: `1px solid ${c.border}` }}
                  title="正文字号"
                >
                  {READING_FONT_SIZES.map((fs, idx) => (
                    <button
                      key={fs.label}
                      type="button"
                      onClick={() => setFontIdx(idx)}
                      className="rounded-md px-2 py-1 text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        background: fontIdx === idx ? c.card : "transparent",
                        color: fontIdx === idx ? c.accent : c.fgMuted,
                      }}
                    >
                      {fs.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setDualPage((v) => {
                      saveDualPagePreference(!v);
                      return !v;
                    });
                    setSpreadPage(0);
                  }}
                  className="rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer"
                  style={{
                    background: dualPage ? c.accentDim : c.inputBg,
                    color: dualPage ? c.accent : c.fgMuted,
                    border: `1px solid ${c.border}`,
                  }}
                >
                  {dualPage ? (spreadLayout.cardWidth > 0 && spreadLayout.cardWidth < 960 ? "双页（需宽屏）" : "双页 ✓") : "双页"}
                </button>
                <div
                  className="inline-flex items-center rounded-lg p-0.5"
                  style={{ background: c.inputBg, border: `1px solid ${c.border}` }}
                >
                  <button
                    type="button"
                    onClick={() => setBlindMode(false)}
                    className="rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer"
                    style={{
                      background: !blindMode ? c.card : "transparent",
                      color: !blindMode ? c.fg : c.fgMuted,
                    }}
                  >
                    显示文稿
                  </button>
                  <button
                    type="button"
                    onClick={() => setBlindMode(true)}
                    className="rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer"
                    style={{
                      background: blindMode ? c.card : "transparent",
                      color: blindMode ? c.fg : c.fgMuted,
                    }}
                  >
                    盲听模式
                  </button>
                </div>
              </div>
            </div>
          </Card>

          <div
            className={
              dualSpreadActive
                ? "podcast-read-book relative flex min-h-0 flex-1 flex-col zen-book-cover"
                : "podcast-read-book flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl zen-paper"
            }
            style={
              dualSpreadActive
                ? undefined
                : {
                    boxShadow: "var(--shadow-book)",
                    background: "var(--bg-paper)",
                    border: `1px solid ${c.border}`,
                  }
            }
          >
            <div
              className={
                dualSpreadActive
                  ? "relative flex min-h-0 flex-1 flex-col overflow-hidden zen-book-pages"
                  : "flex min-h-0 flex-1 flex-col min-h-0"
              }
            >
            {dualSpreadActive && <div className="pointer-events-none absolute inset-0 z-10 zen-book-spine" aria-hidden="true" />}
            {dualSpreadActive && selectedMeta && (
              <div
                className="relative z-10 grid shrink-0 grid-cols-2 gap-16 border-b px-8 pb-1 pt-3 text-[10px] uppercase tracking-[0.14em] opacity-50 lg:px-11"
                style={{ color: c.fgMuted, borderColor: c.borderSub }}
              >
                <span className="truncate">DAILY ENGLISH TALK</span>
                <span
                  className="truncate text-right italic normal-case tracking-normal"
                  style={{ fontFamily: READING_FONT_FAMILY }}
                  lang="en"
                >
                  {selectedMeta.title}
                </span>
              </div>
            )}

            <div
              ref={spreadViewportRef}
              className={
                dualSpreadActive
                  ? "podcast-read-pane relative z-10 mx-6 my-2 min-h-0 flex-1 overflow-hidden lg:mx-9 lg:my-2.5"
                  : "podcast-read-pane min-h-0 flex-1 overflow-y-auto px-6 py-8 sm:px-10"
              }
            >
              {epLoading ? (
                <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>
                  正在加载播客文稿…
                </p>
              ) : blindMode ? (
                <div className="py-14 text-center space-y-3">
                  <p className="text-sm font-medium" style={{ color: c.fg }}>
                    盲听模式已开启
                  </p>
                  <p className="text-xs" style={{ color: c.fgMuted }}>
                    专注听音频理解大意，需要核对细节时可随时切回「显示文稿」。
                  </p>
                  <Button c={c} variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => setBlindMode(false)}>
                    显示文稿对照
                  </Button>
                </div>
              ) : (
                <div
                  ref={spreadTrackRef}
                  className={`podcast-transcript podcast-transcript-in-book ${dualSpreadActive ? "transition-transform duration-300 ease-out" : ""}`}
                  onWheel={pauseAutoScroll}
                  onTouchMove={pauseAutoScroll}
                  style={{
                    ...transcriptTypography,
                    ...(dualSpreadActive
                      ? {
                          width: `${spreadLayout.width}px`,
                          height: `${spreadLayout.height}px`,
                          columnWidth: `${dualColW}px`,
                          columnGap: `${dualExactGap}px`,
                          columnFill: "auto",
                          transform: `translateX(-${spreadPage * dualStride}px)`,
                        }
                      : undefined),
                  }}
                >
                  {renderTranscriptBody()}
                </div>
              )}
            </div>

            {dualSpreadActive && !blindMode && !epLoading && (
              <BookSpreadFooter
                c={c}
                page={spreadPage}
                total={spreadLayout.totalSpreads}
                onPrev={() => turnSpread("prev")}
                onNext={() => turnSpread("next")}
                prevDisabled={spreadPage === 0}
                nextDisabled={spreadPage >= spreadLayout.totalSpreads - 1}
              />
            )}
            </div>
          </div>
        </div>
        </div>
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
    </div>
  );
}
