import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import type { VocabEntry } from "@shared/schemas";
import { EnglishButton, EnglishEmptyState } from "../components/english/EnglishUi";
import { addUserChunk } from "../features/chunks/chunksStore";
import { loadAiSettings } from "../features/english/aiSettings";
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { isTypingTarget, MEDIA_SHORTCUT_HINT, nudgeMediaTime } from "../features/media/mediaKeys";
import { nextPlaybackRate } from "../features/media/playbackRates";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import { DUAL_GAP_TARGET, loadDualPagePreference, saveDualPagePreference, useDualPageSpread, usePcLayout } from "../features/reading/dualPageSpread";
import { BILINGUAL_ZH_CLASS, READING_FONT_FAMILY, READING_FONT_SIZES } from "../features/reading/typography";
import {
  DEFAULT_NOVEL_CHAPTER_ID,
  getEnglishVolumeName,
  loadLastNovelChapterId,
  loadNovelChapter,
  loadNovelFontIdx,
  loadNovelIndex,
  loadNovelRate,
  loadNovelShowZh,
  novelChapterFileFromId,
  prefetchNovelChapter,
  readCachedLastChapter,
  readCachedNovelIndex,
  saveCachedLastChapter,
  saveLastNovelChapterId,
  saveNovelFontIdx,
  saveNovelRate,
  saveNovelShowZh,
  type NovelChapterContent,
  type NovelIndex,
} from "../features/novel/novelStore";
import { subscribePrivateWorkspaceChanges } from "../features/persistence/privateWorkspaceStore";
import { placeVocabCard, VocabCardPopover } from "../components/english/VocabCardPopover";
import { loadVocabMatcher, tokenizeVocabMatches, type VocabMatcher } from "../features/vocab/vocabMatcher";
import {
  loadVocabProgress,
  prefetchCardImage,
  saveVocabBookmarks,
  saveVocabMastered,
} from "../features/vocab/vocabStore";
import { api } from "../lib/api";
import {
  buildAnnotatedSegments,
  createReadingParagraphs,
  loadReadingProgress,
  removeAnnotation,
  upsertAnnotation,
  type ReadingParagraph,
  type ReadingAnnotation,
  type ReadingProgress,
} from "../features/reading/readingProgress";
import { buildSentenceAnnotatedSegments, createSentenceReadingParagraphs, type ReadingSelectionScope, type SentenceReadingParagraph } from "../features/reading/sentenceReadingAnnotations";
import { getLineSelection } from "../features/reading/readingSelection";
import { quickTranslate } from "../features/translator/quickTranslate";
import type { ThemeColors } from "../types";

interface PendingSelection {
  lineId: string;
  text: string;
  startIndex: number;
  translation: string;
  x: number;
  y: number;
}

type RenderedSegment = {
  text: string;
  translation?: string;
  originalAnnotation?: ReadingAnnotation;
  vocabTokens?: ReturnType<typeof tokenizeVocabMatches>;
};

const NovelParagraphItem = memo(function NovelParagraphItem({
  paragraph,
  paragraphIndex,
  matchingLineIds,
  segments,
  hasCue,
  seekArmed,
  isActiveCue,
  inline = false,
  selectionScope,
  fontSize,
  lineHeight,
  c,
  vocabMastered,
  activeLineRef,
  onCaptureSelection,
  onPlayCue,
  onVocabHitClick,
  onRemoveNote,
}: {
  paragraph: ReadingParagraph;
  paragraphIndex: number;
  matchingLineIds: string[];
  segments: RenderedSegment[];
  hasCue: boolean;
  seekArmed: boolean;
  isActiveCue: boolean;
  inline?: boolean;
  selectionScope?: ReadingSelectionScope;
  fontSize: number;
  lineHeight: number;
  c: ThemeColors;
  vocabMastered: Set<string>;
  activeLineRef?: RefObject<HTMLParagraphElement | null>;
  onCaptureSelection: (lineId: string, text: string) => void;
  onPlayCue: (index: number) => void;
  onVocabHitClick: (entry: VocabEntry, event: MouseEvent<HTMLSpanElement>, contextSentence: string) => void;
  onRemoveNote: (lineIds: string[], selectedText: string, startIndex: number, original?: ReadingAnnotation) => void;
}) {
  let sourceCursor = 0;
  return (
    <div
      data-reading-line={selectionScope ? undefined : paragraph.id}
      data-audio-cue={hasCue ? String(paragraphIndex) : undefined}
      onMouseUp={selectionScope ? undefined : (event) => {
        if (!(event.target instanceof HTMLElement && event.target.closest("button"))) {
          onCaptureSelection(paragraph.id, paragraph.text);
        }
      }}
      className={`select-text group relative ${inline ? "inline" : ""} ${isActiveCue ? "novel-cue-active" : ""}`}
    >
      <p
        ref={activeLineRef}
        onClick={hasCue && seekArmed ? (event) => {
          if (event.target instanceof HTMLElement && event.target.closest("button")) return;
          const selection = window.getSelection();
          if (selection && !selection.isCollapsed) return;
          onPlayCue(paragraphIndex);
        } : undefined}
        className={`${inline ? "inline" : ""} ${hasCue && seekArmed ? "cursor-pointer" : ""}`}
        style={{
          color: c.fg,
          fontFamily: READING_FONT_FAMILY,
          fontSize: `${fontSize}px`,
          lineHeight,
        }}
      >
        <span
          className="zen-cue-text"
          style={isActiveCue ? { background: c.accentDim } : undefined}
        >
        {segments.map((segment, index) => {
          const startIndex = paragraph.text.indexOf(segment.text, sourceCursor);
          sourceCursor = startIndex + segment.text.length;
          return segment.translation ? (
            <span
              key={`${segment.text}-${index}`}
              data-reading-segment
              data-reading-start={startIndex + (selectionScope?.startIndex ?? 0)}
              className="relative mx-0.5 inline-block align-baseline leading-none"
            >
              <span data-reading-original className="underline decoration-dotted underline-offset-4" style={{ textDecorationColor: c.accent }}>
                {segment.text}
              </span>
              <span
                className="group absolute left-1/2 top-[calc(100%+0.15rem)] inline-flex -translate-x-1/2 items-center whitespace-nowrap font-sans text-xs font-medium leading-none"
                style={{ color: c.accent }}
              >
                <span>{segment.translation}</span>
                <button
                  type="button"
                  onClick={() => onRemoveNote(matchingLineIds, segment.text, startIndex, segment.originalAnnotation)}
                  className="ml-1 grid size-3.5 place-items-center rounded-full text-[10px] opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                  style={{ background: c.card, border: `1px solid ${c.accent}`, color: c.accent }}
                  aria-label={`删除 ${segment.text} 的释义`}
                >
                  ×
                </button>
              </span>
            </span>
          ) : (
            <span key={`${segment.text}-${index}`} data-reading-segment data-reading-start={startIndex + (selectionScope?.startIndex ?? 0)}>
              {segment.vocabTokens
                ? segment.vocabTokens.map((tok, tokIdx) => {
                    const activeEntry = tok.entry && !vocabMastered.has(tok.entry.id) ? tok.entry : undefined;
                    return activeEntry ? (
                      <span
                        key={tokIdx}
                        className="novel-vocab-hit"
                        onPointerEnter={() => prefetchCardImage(activeEntry)}
                        onClick={(e) => onVocabHitClick(activeEntry, e, paragraph.text)}
                      >
                        {tok.text}
                      </span>
                    ) : (
                      tok.text
                    );
                  })
                : segment.text}
            </span>
          );
        })}
        </span>
      </p>
    </div>
  );
});

export default function ReadingPractice({ c }: { c: ThemeColors }) {
  const [novelIndex, setNovelIndex] = useState<NovelIndex | null>(() => readCachedNovelIndex());
  const [novelChapterId, setNovelChapterId] = useState<string>(() => loadLastNovelChapterId() || DEFAULT_NOVEL_CHAPTER_ID);
  const [chapter, setChapter] = useState<NovelChapterContent | null>(() =>
    readCachedLastChapter(loadLastNovelChapterId() || DEFAULT_NOVEL_CHAPTER_ID),
  );
  const [chapterState, setChapterState] = useState<"loading" | "ready" | "error">(() =>
    readCachedLastChapter(loadLastNovelChapterId() || DEFAULT_NOVEL_CHAPTER_ID) ? "ready" : "loading",
  );
  const [chapterRetry, setChapterRetry] = useState(0);
  useStudyActivity({ module: "novel", contentId: chapter?.id ?? "", title: chapter?.title ?? "", enabled: chapterState === "ready" });

  const [fontIdx, setFontIdx] = useState(loadNovelFontIdx);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [spreadPage, setSpreadPage] = useState(0);
  const [bookFlip, setBookFlip] = useState<{ dir: "next" | "prev"; key: number } | null>(null);
  const [spreadLayout, setSpreadLayout] = useState({ cardWidth: 0, width: 0, height: 0, numCols: 2, totalSpreads: 1 });
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [pcDockCollapsed, setPcDockCollapsed] = useState(false);
  const [openVolumes, setOpenVolumes] = useState<Set<string>>(() => new Set(["vol-1"]));
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const pcLayout = usePcLayout();

  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [chunkSaved, setChunkSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const [vocabMatcher, setVocabMatcher] = useState<VocabMatcher | null>(null);
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");
  const [showVocabHints, setShowVocabHints] = useState(true);
  const [showZh, setShowZh] = useState(loadNovelShowZh);
  const [activeVocabCard, setActiveVocabCard] = useState<{
    entry: VocabEntry;
    x: number;
    y: number;
    above: boolean;
    contextSentence: string;
  } | null>(null);
  const [vocabBookmarks, setVocabBookmarks] = useState<Set<string>>(() => loadVocabProgress().bookmarked);
  const [vocabMastered, setVocabMastered] = useState<Set<string>>(() => loadVocabProgress().mastered);

  const [audioBusy, setAudioBusy] = useState(false);
  const [playingAudio, setPlayingAudio] = useState(false);
  const [hasChapterAudio, setHasChapterAudio] = useState(false);
  const [audioMessage, setAudioMessage] = useState("");
  const [activeCueIndex, setActiveCueIndex] = useState(-1);
  const [seekArmed, setSeekArmed] = useState(false);
  const seekArmedRef = useRef(false);
  const [audioRate, setAudioRate] = useState(loadNovelRate);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cueAnimationFrameRef = useRef<number | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const chapterRef = useRef<NovelChapterContent | null>(null);
  chapterRef.current = chapter;
  const audioRateRef = useRef(audioRate);
  audioRateRef.current = audioRate;
  const hasChapterAudioRef = useRef(false);
  const autoPlayNextRef = useRef(false);
  const skipNextAutoScrollRef = useRef(false);
  const tocDrawerRef = useRef<HTMLElement | null>(null);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const articleScrollRef = useRef<HTMLDivElement | null>(null);
  const spreadCardRef = useRef<HTMLDivElement | null>(null);
  const spreadViewportRef = useRef<HTMLDivElement | null>(null);
  const spreadTrackRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const autoScrollResumeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    loadVocabMatcher().then(setVocabMatcher).catch(() => {});
    api.health().then((h) => setCdnBaseUrl(h.cardsCdnUrl || "")).catch(() => {});
    loadNovelIndex()
      .then((idx) => {
        setNovelIndex(idx);
        const all = idx.volumes.flatMap((v) => v.chapters);
        if (all.length && !all.some((ch) => ch.id === novelChapterId)) {
          setNovelChapterId(all[0].id);
        }
      })
      .catch(() => {});
  }, []);

  const allChapters = useMemo(
    () => novelIndex?.volumes.flatMap((v) => v.chapters.map((ch) => ({ ...ch, volumeId: v.id, volumeName: v.name }))) ?? [],
    [novelIndex],
  );

  const currentIdx = Math.max(0, allChapters.findIndex((ch) => ch.id === novelChapterId));
  const allChaptersRef = useRef(allChapters);
  allChaptersRef.current = allChapters;
  const currentIdxRef = useRef(currentIdx);
  currentIdxRef.current = currentIdx;
  const activeMeta = useMemo(() => {
    const found = allChapters.find((ch) => ch.id === novelChapterId);
    if (found) return found;
    if (novelChapterId) {
      return {
        id: novelChapterId,
        volumeId: chapter?.volumeId ?? (novelChapterId.split("/")[0] || "vol-1"),
        volumeName: "",
        file: novelChapterFileFromId(novelChapterId),
        title: chapter?.id === novelChapterId ? chapter.title : "",
        wordCount: chapter?.id === novelChapterId ? chapter.wordCount : 0,
      };
    }
    return allChapters[0] ?? null;
  }, [allChapters, novelChapterId, chapter]);

  useEffect(() => {
    if (!activeMeta) return;
    setOpenVolumes((prev) => {
      if (prev.has(activeMeta.volumeId)) return prev;
      const next = new Set(prev);
      next.add(activeMeta.volumeId);
      return next;
    });
  }, [activeMeta?.volumeId]);

  function scrollTocToCurrent(root: HTMLElement | null) {
    const el = root?.querySelector<HTMLElement>("[data-novel-current='true']");
    if (!root || !el) return;
    const rootRect = root.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    root.scrollTop += elRect.top - rootRect.top - root.clientHeight / 2 + elRect.height / 2;
  }

  useEffect(() => {
    if (!mobileTocOpen) return;
    const frame = requestAnimationFrame(() => scrollTocToCurrent(tocDrawerRef.current));
    return () => cancelAnimationFrame(frame);
  }, [mobileTocOpen, novelChapterId]);

  useEffect(() => {
    setToolsDrawerOpen(false);
    if (!immersive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending && !activeVocabCard && !mobileTocOpen) {
        setImmersive(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [immersive, pending, activeVocabCard, mobileTocOpen]);

  useEffect(() => {
    if (!toolsDrawerOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (toolsDrawerRef.current && !toolsDrawerRef.current.contains(e.target as Node)) {
        setToolsDrawerOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [toolsDrawerOpen]);

  const holdSpreadSave = useRef(false);
  useEffect(() => {
    if (!chapter?.id) return;
    holdSpreadSave.current = true;
    const saved = Number(sessionStorage.getItem(`english:novel-spread:${chapter.id}`) ?? "0");
    setSpreadPage(Number.isFinite(saved) ? Math.max(0, Math.floor(saved)) : 0);
  }, [chapter?.id]);
  useEffect(() => {
    if (!chapter?.id) return;
    if (holdSpreadSave.current) {
      holdSpreadSave.current = false;
      return;
    }
    sessionStorage.setItem(`english:novel-spread:${chapter.id}`, String(spreadPage));
  }, [chapter?.id, spreadPage]);

  const dualSpreadActive = pcLayout && dualPage && spreadLayout.cardWidth >= 960 && spreadLayout.height >= 180;

  useDualPageSpread(
    dualPage,
    spreadCardRef,
    spreadViewportRef,
    spreadTrackRef,
    setSpreadLayout,
    setSpreadPage,
    `${chapter?.id ?? ""}:${fontIdx}:${immersive}:${showVocabHints}:${dualSpreadActive}`,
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
    const t = window.setTimeout(() => setBookFlip(null), 380);
    return () => window.clearTimeout(t);
  }, [bookFlip]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pending || activeVocabCard || mobileTocOpen) return;
      if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        if (dualSpreadActive) {
          e.preventDefault();
          turnSpread(e.key === "ArrowRight" ? "next" : "prev");
        } else if (nudgeMediaTime(audioRef.current, e.key === "ArrowRight" ? 5 : -5)) {
          e.preventDefault();
        }
      } else if ((e.key === "[" || e.key === "]") && chapter?.cues?.length) {
        e.preventDefault();
        const base = activeCueIndex >= 0 ? activeCueIndex : 0;
        const next = Math.max(0, Math.min(chapter.cues.length - 1, base + (e.key === "]" ? 1 : -1)));
        playCue(next);
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        setAudioRate((current) => {
          const next = nextPlaybackRate(current);
          saveNovelRate(next);
          if (audioRef.current) audioRef.current.playbackRate = next;
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dualSpreadActive, spreadPage, spreadLayout.totalSpreads, pending, activeVocabCard, mobileTocOpen, chapter, activeCueIndex]);

  const progressKey = activeMeta ? `novel:${activeMeta.id}` : "";
  const [progress, setProgress] = useState<ReadingProgress>({ summary: "", annotations: [], lastOpenedAt: 0 });
  const progressKeyRef = useRef(progressKey);
  progressKeyRef.current = progressKey;
  const progressRef = useRef(progress);
  progressRef.current = progress;

  const stopCueAnimationFrame = useCallback(() => {
    if (cueAnimationFrameRef.current !== null) {
      window.cancelAnimationFrame(cueAnimationFrameRef.current);
      cueAnimationFrameRef.current = null;
    }
  }, []);

  const stopAudio = useCallback(() => {
    stopCueAnimationFrame();
    const player = audioRef.current;
    audioRef.current = null;
    if (player) {
      player.ontimeupdate = null;
      player.onseeked = null;
      player.onplay = null;
      player.onpause = null;
      player.onended = null;
      player.onerror = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    hasChapterAudioRef.current = false;
    setAudioBusy(false);
    setPlayingAudio(false);
    setHasChapterAudio(false);
    setActiveCueIndex(-1);
  }, [stopCueAnimationFrame]);

  const syncCueFromPlayer = useCallback((player: HTMLAudioElement) => {
    if (audioRef.current !== player || !hasChapterAudioRef.current || !seekArmedRef.current) return;
    const currentChapter = chapterRef.current;
    const cues = currentChapter?.cues;
    if (!cues?.length) return;
    const t = player.currentTime;
    if (!player.paused && currentChapter?.id) {
      rememberPlaybackPosition(`novel:${currentChapter.id}`, t);
    }
    const found = findCueIndexAtTime(cues, t, { inclusiveEnd: false });
    if (found >= 0) {
      setActiveCueIndex((prev) => (prev === found ? prev : found));
    }
  }, []);

  const prepareChapterAudio = useCallback((data: NovelChapterContent): HTMLAudioElement | null => {
    if (!data.audioUrl || !data.cues?.length) return null;
    const existing = audioRef.current;
    if (existing && audioUrlRef.current === data.audioUrl) return existing;
    if (existing) stopAudio();

    const player = new Audio(data.audioUrl);
    player.preload = "metadata";
    player.playbackRate = audioRateRef.current;
    player.ontimeupdate = () => syncCueFromPlayer(player);
    player.onseeked = () => syncCueFromPlayer(player);
    player.onplay = () => {
      if (audioRef.current !== player) return;
      setPlayingAudio(true);
      if (chapterRef.current?.cueGranularity !== "sentence") return;
      stopCueAnimationFrame();
      const tick = () => {
        // A queued callback from an old player must not clear a newer loop.
        if (audioRef.current !== player) return;
        cueAnimationFrameRef.current = null;
        if (player.paused || player.ended || chapterRef.current?.cueGranularity !== "sentence") return;
        syncCueFromPlayer(player);
        cueAnimationFrameRef.current = window.requestAnimationFrame(tick);
      };
      cueAnimationFrameRef.current = window.requestAnimationFrame(tick);
    };
    player.onpause = () => {
      if (audioRef.current !== player) return;
      stopCueAnimationFrame();
      setPlayingAudio(false);
    };
    player.onended = () => {
      if (audioRef.current !== player) return;
      stopCueAnimationFrame();
      const nextChapter = allChaptersRef.current[currentIdxRef.current + 1];
      if (nextChapter) {
        autoPlayNextRef.current = true;
        setNovelChapterId(nextChapter.id);
        return;
      }
      setPlayingAudio(false);
      setActiveCueIndex(-1);
    };
    player.onerror = () => {
      if (audioRef.current !== player) return;
      setAudioMessage("本地音频播放失败，请刷新重试。");
      stopAudio();
    };
    audioRef.current = player;
    audioUrlRef.current = data.audioUrl;
    player.load();
    return player;
  }, [stopAudio, stopCueAnimationFrame, syncCueFromPlayer]);

  /** Start (or jump within) the local chapter audio at a given cue index. */
  const playCue = useCallback((index: number, autoplay = true) => {
    const currentChapter = chapterRef.current;
    const cues = currentChapter?.cues;
    const audioUrl = currentChapter?.audioUrl;
    if (!seekArmedRef.current || !cues?.length || !audioUrl || index < 0 || index >= cues.length) return false;
    autoScrollPausedRef.current = false;
    if (autoScrollResumeTimerRef.current !== null) {
      window.clearTimeout(autoScrollResumeTimerRef.current);
      autoScrollResumeTimerRef.current = null;
    }
    const player = audioRef.current ?? prepareChapterAudio(currentChapter);
    if (!player) return false;
    skipNextAutoScrollRef.current = true;
    const targetSec = Math.max(0, cues[index].startSec);
    if (player.readyState >= 1) {
      player.currentTime = targetSec;
    } else {
      player.addEventListener("loadedmetadata", () => {
        if (audioRef.current !== player) return;
        player.currentTime = targetSec;
      }, { once: true });
    }
    setActiveCueIndex(index);
    hasChapterAudioRef.current = true;
    setHasChapterAudio(true);
    if (autoplay) {
      void player.play().then(() => {
        if (audioRef.current !== player || player.paused) return;
        setPlayingAudio(true);
      }).catch(() => {
        if (audioRef.current === player) setPlayingAudio(false);
      });
    }
    return true;
  }, [prepareChapterAudio]);

  const closeChapterAudio = useCallback(() => {
    const player = audioRef.current;
    const currentChapter = chapterRef.current;
    if (player && currentChapter?.id && player.currentTime > 1) {
      rememberPlaybackPosition(`novel:${currentChapter.id}`, player.currentTime);
    }
    flushPlaybackPosition();
    player?.pause();
    autoPlayNextRef.current = false;
    hasChapterAudioRef.current = false;
    seekArmedRef.current = false;
    setSeekArmed(false);
    setHasChapterAudio(false);
    setPlayingAudio(false);
    setActiveCueIndex(-1);
  }, []);

  useEffect(() => {
    return registerSpacebarMedia(() => {
      const player = audioRef.current;
      if (!player || !hasChapterAudioRef.current || player.ended) return false;
      if (player.paused) {
        void player.play().then(() => {
          if (audioRef.current !== player || player.paused) return;
          seekArmedRef.current = true;
          setSeekArmed(true);
          hasChapterAudioRef.current = true;
          setHasChapterAudio(true);
          setPlayingAudio(true);
        }).catch(() => {});
      } else {
        player.pause();
        setPlayingAudio(false);
      }
      return true;
    });
  }, []);

  useEffect(() => {
    if (!activeMeta) {
      setChapterState("error");
      return;
    }
    let active = true;
    const isInitialLoad = chapterRef.current?.id === activeMeta.id;
    if (!isInitialLoad) {
      flushPlaybackPosition();
      stopAudio();
      if (!chapterRef.current) setChapterState("loading");
      articleScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
    saveLastNovelChapterId(activeMeta.id);
    setProgress(loadReadingProgress(`novel:${activeMeta.id}`));
    setPending(null);
    setActiveVocabCard(null);
    setChunkSaved(false);
    setMessage("");
    if (!isInitialLoad) {
      seekArmedRef.current = false;
      setSeekArmed(false);
    }

    const hydrateChapter = (data: NovelChapterContent) => {
      if (!active) return;
      chapterRef.current = data;
      setChapter(data);
      setChapterState("ready");
      saveCachedLastChapter(data);
      const player = prepareChapterAudio(data);
      if (autoPlayNextRef.current && player && data.cues?.length) {
        autoPlayNextRef.current = false;
        const firstCueStart = data.cues[0].startSec;
        if (player.readyState >= 1) {
          player.currentTime = firstCueStart;
        } else {
          player.addEventListener("loadedmetadata", () => {
            if (audioRef.current !== player) return;
            player.currentTime = firstCueStart;
          }, { once: true });
        }
        hasChapterAudioRef.current = true;
        setHasChapterAudio(true);
        setActiveCueIndex(0);
        seekArmedRef.current = true;
        setSeekArmed(true);
        void player.play().then(() => {
          if (audioRef.current !== player || player.paused) return;
          setPlayingAudio(true);
        }).catch(() => {
          if (audioRef.current === player) setPlayingAudio(false);
        });
      } else {
        autoPlayNextRef.current = false;
      }
      const nextCh = allChapters[currentIdx + 1];
      const prevCh = allChapters[currentIdx - 1];
      if (nextCh) prefetchNovelChapter(nextCh.file);
      if (prevCh) prefetchNovelChapter(prevCh.file);
    };

    const cachedSameChapter = readCachedLastChapter(activeMeta.id);
    if (cachedSameChapter && !isInitialLoad) {
      hydrateChapter(cachedSameChapter);
    }

    loadNovelChapter(activeMeta.file)
      .then((data) => hydrateChapter(data))
      .catch(() => {
        if (active && !chapterRef.current) setChapterState("error");
      });
    return () => {
      active = false;
    };
  }, [activeMeta?.id, activeMeta?.file, chapterRetry, prepareChapterAudio, stopAudio, allChapters, currentIdx]);

  useEffect(() => {
    return subscribePrivateWorkspaceChanges((keys) => {
      if (activeMeta && keys.includes(`reading:${`novel:${activeMeta.id}`}`)) {
        setProgress(loadReadingProgress(`novel:${activeMeta.id}`));
      }
      if (keys.includes("english:vocab-bookmarked-v1")) {
        setVocabBookmarks(loadVocabProgress().bookmarked);
      }
      if (keys.includes("english:vocab-mastered-v1")) {
        setVocabMastered(loadVocabProgress().mastered);
      }
      if (keys.includes("english:novel-font-idx-v1")) {
        setFontIdx(loadNovelFontIdx());
      }
      if (keys.includes("english:novel-rate-v1")) {
        const rate = loadNovelRate();
        setAudioRate(rate);
        if (audioRef.current) audioRef.current.playbackRate = rate;
      }
      if (keys.includes("english:novel-show-zh-v1")) {
        setShowZh(loadNovelShowZh());
      }
    });
  }, [activeMeta?.id]);

  useEffect(() => {
    document.documentElement.classList.toggle("novel-immersive", immersive);
    return () => document.documentElement.classList.remove("novel-immersive");
  }, [immersive]);

  useEffect(() => () => stopAudio(), []);

  useEffect(() => {
    return () => {
      if (autoScrollResumeTimerRef.current !== null) window.clearTimeout(autoScrollResumeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (autoScrollPausedRef.current || activeCueIndex < 0) return;
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    const el = activeLineRef.current;
    if (!el) return;
    if (dualSpreadActive && spreadLayout.width > 0) {
      const columnWidth = Math.max(200, Math.floor((spreadLayout.width - DUAL_GAP_TARGET) / 2));
      const stride = spreadLayout.width + (spreadLayout.width - 2 * columnWidth);
      const page = Math.max(0, Math.min(spreadLayout.totalSpreads - 1, Math.floor(el.offsetLeft / stride)));
      setSpreadPage((prev) => (prev === page ? prev : page));
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      el.scrollIntoView({
        block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeCueIndex, dualSpreadActive, spreadLayout.width, spreadLayout.totalSpreads]);

  const paragraphs = useMemo<Array<ReadingParagraph | SentenceReadingParagraph>>(() => {
    if (chapter?.cueGranularity === "sentence" && chapter.cues?.length) {
      return createSentenceReadingParagraphs(chapter.story, chapter.cues);
    }
    return createReadingParagraphs(chapter?.story ?? "");
  }, [chapter]);

  const chapterRenderedParagraphs = useMemo(() => {
    const seenIds = new Set<string>();
    const map = new Map<string, { matchingLineIds: string[]; segments: RenderedSegment[] }>();
    for (const paragraph of paragraphs) {
      const matchingLineIds = [paragraph.id, ...paragraph.legacyLineIds];
      const notes = progress.annotations.filter((note) => matchingLineIds.includes(note.lineId));
      const segments = "annotationSources" in paragraph
        ? buildSentenceAnnotatedSegments(paragraph, progress.annotations)
        : buildAnnotatedSegments(paragraph.text, notes);
      map.set(paragraph.id, {
        matchingLineIds,
        segments: segments.map((seg) => ({
          ...seg,
          vocabTokens:
            !seg.translation && showVocabHints && vocabMatcher
              ? tokenizeVocabMatches(seg.text, vocabMatcher, { seenIds, excludedIds: vocabMastered })
              : undefined,
        })),
      });
    }
    return map;
  }, [paragraphs, progress.annotations, showVocabHints, vocabMatcher, vocabMastered]);

  const handleVocabHitClick = useCallback(
    (entry: VocabEntry, event: MouseEvent<HTMLSpanElement>, contextSentence: string) => {
      const card = placeVocabCard(entry, event, contextSentence);
      if (!card) return;
      setPending(null);
      setActiveVocabCard(card);
    },
    [],
  );

  const captureSelection = useCallback(async (lineId: string, sourceText: string) => {
    const selection = window.getSelection();
    const selectedRangeText = selection?.toString() ?? "";
    const lineIdFor = (node: Node | null) => {
      const element = node instanceof Element ? node : node?.parentElement;
      return element?.closest<HTMLElement>("[data-reading-line]")?.dataset.readingLine ?? null;
    };
    const selectedText = getLineSelection(
      { text: selectedRangeText, anchorLineId: lineIdFor(selection?.anchorNode ?? null), focusLineId: lineIdFor(selection?.focusNode ?? null) },
      lineId,
    );
    if (!selectedText) {
      setPending(null);
      return;
    }
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const startIndex = selectionStartIndex(range, selectedRangeText, selectedText, sourceText);
    const rect = range?.getBoundingClientRect();
    const x = rect ? Math.min(window.innerWidth - 170, Math.max(170, rect.left + rect.width / 2)) : window.innerWidth / 2;
    const y = rect ? rect.bottom + 12 : 120;
    setPending({ lineId, text: selectedText, startIndex, translation: "", x, y });
    setChunkSaved(false);
    setMessage("");
    const settings = loadAiSettings();
    setBusy(true);
    try {
      const translation = await quickTranslate({ settings, text: selectedText, mode: "en2zh" });
      setPending((current) => (current?.lineId === lineId && current.text === selectedText ? { ...current, translation } : current));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "翻译失败，请重试。");
    } finally {
      setBusy(false);
    }
  }, []);

  const removeNote = useCallback((lineIds: string[], selectedText: string, startIndex: number, original?: ReadingAnnotation) => {
    const key = progressKeyRef.current;
    const currentProgress = progressRef.current;
    const next = original
      ? removeAnnotation(key, original.lineId, original.selectedText, original.startIndex)
      : lineIds.reduce((current, lineId) => removeAnnotation(key, lineId, selectedText, startIndex), currentProgress);
    setProgress(next);
  }, []);

  if (!chapter && chapterState === "loading") {
    return (
      <div className="py-20 text-center text-sm" style={{ color: c.fgMuted }}>
        正在打开这一章…
      </div>
    );
  }

  if ((chapterState === "error" && !chapter) || !activeMeta || !chapter) {
    return (
      <EnglishEmptyState
        c={c}
        title="这一章没有打开"
        description="章节内容没有加载成功。"
        action={<EnglishButton c={c} variant="secondary" onClick={() => setChapterRetry((n) => n + 1)}>重试</EnglishButton>}
      />
    );
  }

  const activeVolume = novelIndex?.volumes.find((v) => v.id === activeMeta.volumeId) ?? novelIndex?.volumes[0];
  const volumeLabel = getEnglishVolumeName(chapter.volumeId || activeMeta.volumeId, activeVolume?.name || "Book");
  const nextChapter = allChapters[currentIdx + 1] ?? null;
  const fontStyle = READING_FONT_SIZES[fontIdx] ?? READING_FONT_SIZES[0];

  function toggleVolume(volumeId: string) {
    setOpenVolumes((prev) => {
      const next = new Set(prev);
      if (next.has(volumeId)) next.delete(volumeId);
      else next.add(volumeId);
      return next;
    });
  }

  function renderToc(onSelect: () => void) {
    if (!novelIndex) return null;
    return (
      <nav aria-label="小说章节目录">
        <p className="px-1 pb-2 text-xs font-semibold tracking-[0.16em] uppercase" style={{ color: c.accent }}>
          目录
        </p>
        <div className="space-y-1">
          {novelIndex.volumes.map((volume) => {
            const open = openVolumes.has(volume.id);
            const containsCurrent = volume.id === activeMeta.volumeId;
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
                  <span className="shrink-0 text-[11px] zen-tnum" style={{ color: c.fgMuted }}>{volume.chapters.length}</span>
                </button>
                {open && (
                  <ul className="ml-3 border-l py-1" style={{ borderColor: c.borderSub }}>
                    {volume.chapters.map((ch) => {
                      const isCurrent = ch.id === activeMeta.id;
                      return (
                        <li key={ch.id}>
                          <button
                            type="button"
                            data-novel-current={isCurrent ? "true" : undefined}
                            title={ch.title}
                            onClick={() => {
                              setNovelChapterId(ch.id);
                              onSelect();
                            }}
                            className="w-full truncate rounded-md px-2.5 py-1.5 text-left text-xs cursor-pointer"
                            style={{
                              color: isCurrent ? c.accent : c.fgSub,
                              background: isCurrent ? c.accentDim : "transparent",
                              fontWeight: isCurrent ? 600 : 400,
                            }}
                          >
                            {ch.title}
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
    );
  }

  function renderParagraphList(list: typeof paragraphs) {
    const items = list.map((paragraph, paragraphIndex) => {
      const rendered = chapterRenderedParagraphs.get(paragraph.id);
      const cue = chapter?.cues?.[paragraphIndex];
      const hasCue = Boolean(chapter?.audioUrl && cue);
      const isActiveCue = hasCue && (playingAudio || hasChapterAudio || seekArmed) && activeCueIndex === paragraphIndex;
      return (
        <NovelParagraphItem
          key={paragraph.id}
          paragraph={paragraph}
          paragraphIndex={paragraphIndex}
          matchingLineIds={rendered?.matchingLineIds ?? [paragraph.id, ...paragraph.legacyLineIds]}
          segments={rendered?.segments ?? []}
          hasCue={hasCue}
          seekArmed={seekArmed}
          isActiveCue={isActiveCue}
          inline={chapter?.cueGranularity === "sentence"}
          selectionScope={"selectionScope" in paragraph ? paragraph.selectionScope : undefined}
          fontSize={fontStyle.size}
          lineHeight={fontStyle.lineHeight}
          c={c}
          vocabMastered={vocabMastered}
          activeLineRef={isActiveCue ? activeLineRef : undefined}
          onCaptureSelection={captureSelection}
          onPlayCue={playCue}
          onVocabHitClick={handleVocabHitClick}
          onRemoveNote={removeNote}
        />
      );
    });
    if (chapter?.cueGranularity !== "sentence") {
      return items.map((item, paragraphIndex) => {
        const paragraph = list[paragraphIndex];
        const zh = showZh ? chapter?.zhParagraphs?.[paragraphIndex] : undefined;
        return (
          <div key={paragraph.id} style={dualSpreadActive ? { breakInside: "avoid" } : undefined}>
            {item}
            {zh && (
              <p
                data-reading-zh
                className={BILINGUAL_ZH_CLASS}
                style={{ color: c.fgMuted, fontSize: `${fontStyle.zhSize}px`, lineHeight: fontStyle.zhLineHeight }}
              >
                {zh}
              </p>
            )}
          </div>
        );
      });
    }
    const groups = new Map<string, { scope: ReadingSelectionScope; pIdx?: number; children: ReactNode[] }>();
    items.forEach((item, index) => {
      const paragraph = list[index];
      const scope = "selectionScope" in paragraph
        ? paragraph.selectionScope : { id: paragraph.id, text: paragraph.text, startIndex: 0 };
      const existing = groups.get(scope.id);
      const children = existing?.children ?? [];
      if (children.length) children.push(" ");
      children.push(item);
      const cueParaIdx = chapter?.cues?.[index]?.paragraphIndex;
      const pIdx = existing?.pIdx ?? (typeof cueParaIdx === "number" ? cueParaIdx : undefined);
      groups.set(scope.id, { scope, pIdx, children });
    });
    return [...groups].map(([id, { scope, pIdx, children }]) => {
      const zh = showZh && typeof pIdx === "number" ? chapter?.zhParagraphs?.[pIdx] : undefined;
      return (
        <div
          key={id}
          data-reading-line={id}
          style={dualSpreadActive ? { breakInside: "avoid" } : undefined}
          onMouseUp={(event) => {
            const target = event.target as HTMLElement | null;
            if (target?.closest("button") || target?.closest("[data-reading-zh]")) return;
            void captureSelection(scope.id, scope.text);
          }}
        >
          <div>{children}</div>
          {zh && (
            <p
              data-reading-zh
              className={BILINGUAL_ZH_CLASS}
              style={{ color: c.fgMuted, fontSize: `${fontStyle.zhSize}px`, lineHeight: fontStyle.zhLineHeight }}
            >
              {zh}
            </p>
          )}
        </div>
      );
    });
  }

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
        source: "novel",
        sourceRef: activeMeta?.id,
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

  function stepChapter(delta: -1 | 1) {
    const next = allChapters[currentIdx + delta];
    if (next) setNovelChapterId(next.id);
  }

  function addAnnotation() {
    if (!pending?.translation) return;
    setProgress(
      upsertAnnotation({
        articleId: progressKey,
        lineId: pending.lineId,
        selectedText: pending.text,
        startIndex: pending.startIndex,
        translation: pending.translation,
      }),
    );
    setPending(null);
    window.getSelection()?.removeAllRanges();
  }

  function saveSelectionAsChunk() {
    if (!pending?.translation || !chapter) return;
    addUserChunk({
      en: pending.text,
      zh: pending.translation,
      context: chapter.title,
      source: "novel",
    });
    setChunkSaved(true);
  }

  function playChapter() {
    if (!chapter) return;
    const current = audioRef.current ?? prepareChapterAudio(chapter);
    if (!current || !chapter.cues?.length) {
      setAudioMessage("本章暂无本地音频。");
      return;
    }

    if (hasChapterAudioRef.current && !current.ended) {
      if (!current.paused) {
        current.pause();
        setPlayingAudio(false);
      } else {
        void current.play().then(() => {
          if (audioRef.current !== current || current.paused) return;
          seekArmedRef.current = true;
          setSeekArmed(true);
          setPlayingAudio(true);
        }).catch(() => {});
      }
      return;
    }

    setAudioMessage("");
    current.playbackRate = audioRate;
    const resumeAt = loadPlaybackPosition(`novel:${chapter.id}`);
    const duration = Number.isFinite(current.duration) ? current.duration : 0;
    const startAt = resumeAt > 1 && (duration === 0 || resumeAt < duration - 1) ? resumeAt : chapter.cues[0].startSec;
    const applyStartTime = () => {
      if (audioRef.current !== current) return;
      const liveDuration = Number.isFinite(current.duration) ? current.duration : 0;
      const target = resumeAt > 1 && (liveDuration === 0 || resumeAt < liveDuration - 1) ? resumeAt : chapter.cues![0].startSec;
      current.currentTime = target;
    };
    if (current.readyState >= 1) {
      current.currentTime = startAt;
    } else {
      current.addEventListener("loadedmetadata", applyStartTime, { once: true });
    }
    const foundCue = findCueIndexAtTime(chapter.cues, startAt, { inclusiveEnd: false });
    const cueIndex = foundCue >= 0 ? foundCue : 0;
    hasChapterAudioRef.current = true;
    setHasChapterAudio(true);
    setActiveCueIndex(cueIndex);
    seekArmedRef.current = true;
    setSeekArmed(true);
    void current.play().then(() => {
      if (audioRef.current !== current || current.paused) return;
      setPlayingAudio(true);
    }).catch(() => {
      if (audioRef.current === current) setPlayingAudio(false);
    });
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
        {chip("目录", () => { setMobileTocOpen((v) => !v); setToolsDrawerOpen(false); }, mobileTocOpen)}
        {chapter?.zhParagraphs?.length ? chip("双语", () => {
          setShowZh((v) => {
            saveNovelShowZh(!v);
            return !v;
          });
        }, showZh) : null}
        {chip("波浪线", () => setShowVocabHints((v) => !v), showVocabHints)}
        {chip(`字号 ${fontStyle.label}`, () => {
          setFontIdx((i) => {
            const next = (i + 1) % READING_FONT_SIZES.length;
            saveNovelFontIdx(next);
            return next;
          });
        })}
        {pcLayout && chip(
          dualPage ? (spreadLayout.cardWidth > 0 && spreadLayout.cardWidth < 960 ? "双页（需宽屏）" : "双页 ✓") : "双页",
          () => {
            setDualPage((v) => {
              saveDualPagePreference(!v);
              return !v;
            });
            setSpreadPage(0);
          },
          dualPage,
        )}
        {chapter?.audioUrl && chip(
          audioBusy ? "准备中…" : playingAudio ? "暂停" : hasChapterAudio ? "继续" : "播放音频",
          () => void playChapter(),
          playingAudio || hasChapterAudio,
          audioBusy,
        )}
        {chapter?.audioUrl && (playingAudio || hasChapterAudio || seekArmed) && chip(
          "关闭音频",
          closeChapterAudio,
        )}
        {chapter?.audioUrl && chip(
          `${audioRate}×`,
          () => {
            const next = nextPlaybackRate(audioRate);
            setAudioRate(next);
            saveNovelRate(next);
            if (audioRef.current) audioRef.current.playbackRate = next;
          },
          audioRate !== 1,
        )}
        {chip(
          immersive ? "退出沉浸" : "沉浸模式",
          () => {
            setImmersive((v) => !v);
            setMobileTocOpen(false);
            setToolsDrawerOpen(false);
          },
          immersive,
        )}
      </>
    );
  }

  function renderChapterEndFooter() {
    return (
      <div
        className="mt-8 pt-6 border-t flex items-center justify-center"
        style={{ borderColor: c.borderSub, breakInside: "avoid" }}
      >
        {nextChapter ? (
          <EnglishButton
            variant="primary"
            c={c}
            onClick={() => stepChapter(1)}
          >
            <span className="truncate max-w-[260px]" lang="en">
              下一章 · {nextChapter.title} →
            </span>
          </EnglishButton>
        ) : (
          <span className="text-xs" style={{ color: c.fgMuted }}>
            已读完最后一章
          </span>
        )}
      </div>
    );
  }

  function pauseAutoScroll() {
    autoScrollPausedRef.current = true;
    if (autoScrollResumeTimerRef.current !== null) window.clearTimeout(autoScrollResumeTimerRef.current);
    autoScrollResumeTimerRef.current = window.setTimeout(() => {
      autoScrollPausedRef.current = false;
      autoScrollResumeTimerRef.current = null;
      const el = activeLineRef.current;
      if (!el) return;
      if (dualSpreadActive && spreadLayout.width > 0) {
        const columnWidth = Math.max(200, Math.floor((spreadLayout.width - DUAL_GAP_TARGET) / 2));
        const stride = spreadLayout.width + (spreadLayout.width - 2 * columnWidth);
        const page = Math.max(0, Math.min(spreadLayout.totalSpreads - 1, Math.floor(el.offsetLeft / stride)));
        setSpreadPage((prev) => (prev === page ? prev : page));
        return;
      }
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 4000);
  }

  const dualColW = dualSpreadActive
    ? Math.max(200, Math.floor((spreadLayout.width - DUAL_GAP_TARGET) / 2))
    : 0;
  const dualExactGap = dualSpreadActive ? spreadLayout.width - 2 * dualColW : DUAL_GAP_TARGET;
  const dualStride = dualSpreadActive ? spreadLayout.width + dualExactGap : 0;

  const chapterHeader = (
    <header
      className={`text-center ${immersive ? "mb-4" : "border-b pb-5 mb-6"}`}
      style={{ borderColor: c.borderSub, breakAfter: "avoid" }}
    >
      {!immersive && (
        <p className="text-[11px] font-semibold tracking-[0.2em] uppercase" style={{ color: c.accent }}>
          RIVER STREET · {volumeLabel}
        </p>
      )}
      <h1
        className={`${immersive ? "text-xl sm:text-2xl" : "mt-2 text-2xl"} font-bold tracking-tight`}
        style={{ color: c.fg, fontFamily: READING_FONT_FAMILY }}
      >
        {chapter.title}
      </h1>
      {showZh && chapter.titleZh && (
        <p className="mt-1 text-sm font-medium" style={{ color: c.fgSub }}>
          {chapter.titleZh}
        </p>
      )}
      {!immersive && (
        <p className="mt-1.5 text-xs zen-tnum" style={{ color: c.fgMuted }}>
          约 {chapter.wordCount} 词 · {currentIdx + 1}/{allChapters.length}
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
                  {/* Center book spine shading & crease */}
                  <div className="pointer-events-none absolute inset-0 z-10 zen-book-spine" aria-hidden="true" />
                  {/* Subtle 3D leaf turn sweep */}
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
                  {/* Book top running headers */}
                  <div
                    className="relative z-10 shrink-0 grid grid-cols-2 gap-12 px-3 lg:px-5 pt-3 pb-0.5 text-[10px] tracking-[0.14em] uppercase opacity-50 select-none"
                    style={{ color: c.fgMuted }}
                  >
                    <span className="truncate">RIVER STREET · {volumeLabel}</span>
                    <span className="truncate text-right italic normal-case tracking-normal" style={{ fontFamily: READING_FONT_FAMILY }}>
                      {chapter.title}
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
                  {(!dualSpreadActive || spreadPage === 0) && (
                    <header
                      className={`text-center ${dualSpreadActive ? "border-b pb-3.5 mb-4" : immersive ? "mb-4" : "border-b pb-5 mb-6"}`}
                      style={{ borderColor: c.borderSub, breakAfter: "avoid" }}
                    >
                      {!dualSpreadActive && !immersive && (
                        <p className="text-[11px] font-semibold tracking-[0.2em] uppercase" style={{ color: c.accent }}>
                          RIVER STREET · {volumeLabel}
                        </p>
                      )}
                      <h1
                        className={`${dualSpreadActive ? "text-xl" : immersive ? "text-xl sm:text-2xl" : "mt-2 text-2xl"} font-bold tracking-tight`}
                        style={{ color: c.fg, fontFamily: READING_FONT_FAMILY }}
                      >
                        {chapter.title}
                      </h1>
                      {showZh && chapter.titleZh && (
                        <p className="mt-1 text-sm font-medium" style={{ color: c.fgSub }}>
                          {chapter.titleZh}
                        </p>
                      )}
                      {!immersive && (
                        <p className="mt-1 text-[11px] zen-tnum" style={{ color: c.fgMuted }}>
                          约 {chapter.wordCount} 词 · {currentIdx + 1}/{allChapters.length}
                        </p>
                      )}
                    </header>
                  )}
                  <div className={immersive ? "space-y-3" : "space-y-3.5"}>{renderParagraphList(paragraphs)}</div>
                  {renderChapterEndFooter()}
                  {audioMessage && <p className="mt-6 text-sm" style={{ color: c.danger }}>{audioMessage}</p>}
                  {message && <p className="mt-4 text-sm" style={{ color: c.danger }}>{message}</p>}
                </div>
              </div>

              {dualSpreadActive && (
                <BookSpreadFooter
                  c={c}
                  page={spreadPage}
                  total={spreadLayout.totalSpreads}
                  onPrev={() => turnSpread("prev")}
                  onNext={() => (spreadPage < spreadLayout.totalSpreads - 1 ? turnSpread("next") : stepChapter(1))}
                  prevDisabled={spreadPage === 0}
                  nextDisabled={spreadPage >= spreadLayout.totalSpreads - 1 && currentIdx >= allChapters.length - 1}
                  nextLabel={spreadPage < spreadLayout.totalSpreads - 1 ? "下一页 →" : "下一章 →"}
                  nextSolid={spreadPage >= spreadLayout.totalSpreads - 1}
                  centerExtra="折页"
                  leftMark={`— ${spreadPage * 2 + 1} —`}
                  rightMark={spreadLayout.numCols > spreadPage * 2 + 1 ? `— ${spreadPage * 2 + 2} —` : undefined}
                />
              )}
            </div>
          ) : (
            <div ref={articleScrollRef} onWheel={pauseAutoScroll} onTouchMove={pauseAutoScroll} className="min-h-0 flex-1 overflow-y-auto">
              <article className={immersive ? "px-1.5 py-3.5 sm:px-4 sm:py-4" : "px-1.5 py-4 sm:px-4 sm:py-5"}>
                {chapterHeader}
                <div className={immersive ? "space-y-3" : "space-y-3.5"}>{renderParagraphList(paragraphs)}</div>
                {renderChapterEndFooter()}
                {audioMessage && <p className="mt-6 text-sm" style={{ color: c.danger }}>{audioMessage}</p>}
                {message && <p className="mt-4 text-sm" style={{ color: c.danger }}>{message}</p>}
              </article>
            </div>
          )}
        </div>

        {/* PC wide screen (both normal & immersive): vertical tool dock right beside the book card */}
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
              className="w-full rounded-lg py-0.5 text-[11px] opacity-65 hover:opacity-100 cursor-pointer"
              style={{ color: c.fgMuted }}
            >
              收起 ›
            </button>
          </div>
        )}
      </div>
      </div>

      {/* Selection Popup (portaled to body so zen-page-enter transform never offsets fixed coords) */}
      {pending &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed z-[60] w-80 -translate-x-1/2 rounded-2xl p-4 zen-card zen-modal"
            style={{ left: pending.x, top: pending.y }}
          >
            <p className="text-xs" style={{ color: c.fgMuted }}>“{pending.text}”</p>
            <input
              value={pending.translation}
              onChange={(e) => setPending((current) => (current ? { ...current, translation: e.target.value } : current))}
              placeholder={busy ? "正在翻译…" : "译文，也可以自己填写"}
              className="mt-2 w-full rounded-lg border px-2.5 py-1.5 text-sm outline-none"
              style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg }}
            />
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <EnglishButton variant="primary" c={c} disabled={busy || !pending.translation} onClick={addAnnotation}>
                标注在文中
              </EnglishButton>
              <EnglishButton variant="secondary" c={c} disabled={busy || !pending.translation || chunkSaved} onClick={saveSelectionAsChunk}>
                {chunkSaved ? "已存语块 ✓" : "收藏语块"}
              </EnglishButton>
              <EnglishButton variant="ghost" c={c} onClick={() => setPending(null)}>
                关闭
              </EnglishButton>
            </div>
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
      {mobileTocOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-50">
          <button type="button" className="absolute inset-0 cursor-pointer" style={{ background: "rgba(0,0,0,0.45)" }} aria-label="关闭目录" onClick={() => setMobileTocOpen(false)} />
          <aside
            ref={tocDrawerRef}
            className="absolute inset-y-0 left-0 w-[min(86vw,340px)] overflow-y-auto p-4"
            style={{ background: c.card, borderRight: `1px solid ${c.border}` }}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold" style={{ color: c.fg }}>章节目录</span>
              <button type="button" className="rounded-lg px-2 py-1 text-xs cursor-pointer" style={{ color: c.fgMuted }} onClick={() => setMobileTocOpen(false)}>关闭</button>
            </div>
            {renderToc(() => setMobileTocOpen(false))}
          </aside>
        </div>,
        document.body,
      )}
      {typeof document !== "undefined" && createPortal(
        <div
          className={`fixed right-0 top-1/2 -translate-y-1/2 z-[45] ${
            !pcDockCollapsed ? "lg:hidden" : ""
          }`}
        >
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
                if (pcDockCollapsed && window.innerWidth >= 1024) {
                  setPcDockCollapsed(false);
                } else {
                  setToolsDrawerOpen(true);
                }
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
    </>
  );
}

function selectionStartIndex(range: Range | null, selectedRangeText: string, selectedText: string, sourceText: string) {
  if (range) {
    const element = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const segment = element?.closest<HTMLElement>("[data-reading-segment]");
    const segmentStart = Number(segment?.dataset.readingStart);
    if (Number.isInteger(segmentStart) && range.startContainer.nodeType === Node.TEXT_NODE) {
      const trimmedPrefixLength = Math.max(0, selectedRangeText.indexOf(selectedText));
      return segmentStart + range.startOffset + trimmedPrefixLength;
    }
  }
  return sourceText.toLocaleLowerCase().indexOf(selectedText.toLocaleLowerCase());
}
