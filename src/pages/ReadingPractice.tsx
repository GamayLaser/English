import { matchesTerms, searchText } from "../components/ui/searchText";
import { nextInQueue } from "../features/media/mobilePlayback";
import SearchField from "../components/ui/SearchField";
import { watchSleepMedia, releaseSleepMedia, sleepAfterTrack, setSleepTimer } from "../features/media/sleepTimer";
import { BackButton } from "../components/ui/BackButton";
import { useReadingStyle, useReaderPosition } from "../features/reading/readingOptions";
import { useVisit, useListPosition, useSavedView, savedView, recentVisits } from "../features/navigation/studyHistory";
import { useSearchParams } from "react-router";
import { isMiniMedia, stopOtherMiniMedia } from "../features/media/mobilePlayback";
import { useBackgroundMedia } from "../features/native/backgroundPlaybackMedia";
import { stopPlayback } from "../features/native/backgroundPlayback";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "../components/ui/navigationIcons";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import type { VocabEntry } from "@shared/schemas";
import { EnglishButton, EnglishEmptyState } from "../components/english/EnglishUi";
import { addUserChunk } from "../features/chunks/chunksStore";
import { loadAiSettings } from "../features/english/aiSettings";
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { isTypingTarget, nudgeMediaTime } from "../features/media/mediaKeys";
import { bindPlaybackRate, nextPlaybackRate } from "../features/media/playbackRates";
import { shouldRestartSentenceLoop } from "../features/media/sentenceLoop";
import { loadLiaisonEnabled, saveLiaisonEnabled } from "../features/reading/liaison";
import { LiaisonText } from "../components/reading/LiaisonText";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import {
  dualPageLabel,
  ReaderBody,
  ReaderBook,
  ReaderEnd,
  ReaderHeader,
  ReaderStage,
  ReaderToolButton,
  ReaderToolDock,
  spreadGeometry,
} from "../components/reading/ReaderLayout";
import { loadDualPagePreference, saveDualPagePreference, useDualPageSpread, usePcLayout } from "../features/reading/dualPageSpread";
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
import { useCadenceBackStep, useCadenceDismiss } from "../features/navigation/cadenceBackStack";
import { subscribePrivateWorkspaceChanges } from "../features/persistence/privateWorkspaceStore";
import { placeVocabCard, VocabCardPopover } from "../components/english/VocabCardPopover";
import { loadVocabMatcher, tokenizeVocabMatches, type VocabMatcher } from "../features/vocab/vocabMatcher";
import {
  loadVocabProgress,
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
  above?: boolean;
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
  showLiaison = false,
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
  showLiaison?: boolean;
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
      data-reading-text={selectionScope ? undefined : paragraph.text}
      data-audio-cue={hasCue ? String(paragraphIndex) : undefined}
      onMouseUp={selectionScope ? undefined : (event) => {
        if (!(event.target instanceof HTMLElement && event.target.closest("button"))) {
          onCaptureSelection(paragraph.id, paragraph.text);
        }
      }}
      className={`select-text group relative ${inline ? "inline" : ""} ${isActiveCue ? "novel-cue-active" : ""}`}
    >
      <p
        data-cue-en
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
                className="group absolute left-1/2 top-[calc(100%+0.15rem)] z-10 inline-flex -translate-x-1/2 items-center whitespace-nowrap font-sans text-xs font-medium leading-none"
                style={{ color: c.accent }}
              >
                <span>{segment.translation}</span>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseUp={(e) => e.stopPropagation()}
                  onTouchEnd={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveNote(matchingLineIds, segment.text, startIndex, segment.originalAnnotation);
                  }}
                  className="ml-1 inline-flex items-center justify-center px-1.5 py-1 text-[11px] leading-none opacity-80 hover:opacity-100 cursor-pointer"
                  style={{ color: c.accent }}
                  aria-label={`删除 ${segment.text} 的释义`}
                >
                  <CloseIcon size={11} />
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
                        onClick={(e) => onVocabHitClick(activeEntry, e, paragraph.text)}
                      >
                        {showLiaison ? <LiaisonText text={tok.text} /> : tok.text}
                      </span>
                    ) : (
                      showLiaison ? <LiaisonText key={tokIdx} text={tok.text} /> : tok.text
                    );
                  })
                : showLiaison ? <LiaisonText text={segment.text} /> : segment.text}
            </span>
          );
        })}
        </span>
      </p>
    </div>
  );
});

export default function ReadingPractice({ c }: { c: ThemeColors }) {
  const [playbackParams] = useSearchParams();
  useEffect(() => { const id = playbackParams.get("chapter"); if (id) setNovelChapterId(id); }, [playbackParams]);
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

  const { fontIdx, setFontIdx, fontStyle } = useReadingStyle(loadNovelFontIdx);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [showLiaison, setShowLiaison] = useState(loadLiaisonEnabled);
  const [spreadPage, setSpreadPage] = useState(0);
  const [bookFlip, setBookFlip] = useState<{ dir: "next" | "prev"; key: number } | null>(null);
  const [spreadLayout, setSpreadLayout] = useState({ cardWidth: 0, width: 0, height: 0, numCols: 2, totalSpreads: 1 });
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [openVolumes, setOpenVolumes] = useState<Set<string>>(() => new Set(["vol-1"]));
  const [tocQuery, setTocQuery] = useState("");
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const pcLayout = usePcLayout();

  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [chunkSaved, setChunkSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const [vocabMatcher, setVocabMatcher] = useState<VocabMatcher | null>(null);
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");
  const [showVocabHints, setShowVocabHints] = useSavedView("hints",true);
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
  const [loopSentence, setLoopSentence] = useState(false);
  const loopSentenceRef = useRef(false);
  loopSentenceRef.current = loopSentence;
  const activeCueIndexRef = useRef(-1);
  activeCueIndexRef.current = activeCueIndex;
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
  const spreadCardRef = useRef<HTMLDivElement | null>(null);
  const spreadViewportRef = useRef<HTMLDivElement | null>(null);
  const spreadTrackRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const autoScrollPausedRef = useRef(false);
  const [manualScroll, setManualScroll] = useState(false);
  useEffect(() => {
    autoScrollPausedRef.current = false;
    setManualScroll(false);
  }, [chapter?.id]);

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
      if (!isMiniMedia(player)) {
        releaseSleepMedia(player);
        player.pause();
        player.removeAttribute("src");
        player.load();
      }
    }
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    hasChapterAudioRef.current = false;
    setAudioBusy(false);
    setPlayingAudio(false);
    setHasChapterAudio(false);
    setActiveCueIndex(-1);
    setLoopSentence(false);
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
    if (loopSentenceRef.current && !player.paused) {
      const lockedIdx = activeCueIndexRef.current;
      const locked = lockedIdx >= 0 ? cues[lockedIdx] : undefined;
      if (locked && player.hasAttribute("data-native-clock") && t >= locked.endSec) return;
      if (!player.hasAttribute("data-native-clock") && locked && shouldRestartSentenceLoop(t, locked.startSec, locked.endSec, player.playbackRate)) {
        player.currentTime = locked.startSec + 0.01;
        return;
      }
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
    bindPlaybackRate(player, () => audioRateRef.current);
    player.ontimeupdate = () => syncCueFromPlayer(player);
    player.onseeked = () => syncCueFromPlayer(player);
    player.onplay = () => {
      if (audioRef.current !== player) return;
      stopOtherMiniMedia(player);
      watchSleepMedia(player, `novel:${data.id}`);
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
      if (sleepAfterTrack(player)) { setPlayingAudio(false); return; }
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

  const loopCue = loopSentence ? chapter?.cues?.[activeCueIndex] : undefined;
  useVisit("/reading", chapter?.title ?? "", chapter?.id);
  useReaderPosition("novel:" + chapter?.id, spreadViewportRef, Boolean(chapter) && !dualSpreadActive);
  useBackgroundMedia({ autoAdvance: true,
    existingMedia: () => audioRef.current,
    track: chapter ? { title: chapter.title, route: `/reading?chapter=${encodeURIComponent(chapter.id)}`, progressKey: `novel:${chapter.id}`,
      next:nextInQueue(allChapters,currentIdx,"/reading?chapter=","novel:",async item=>(await loadNovelChapter(item.file)).audioUrl) } : undefined,
    loop: loopCue ? { start: loopCue.startSec, end: loopCue.endSec } : undefined, source: chapter?.audioUrl ?? "", media: () => audioRef.current ?? (chapterRef.current ? prepareChapterAudio(chapterRef.current) : null), onRestore: (state) => {
    hasChapterAudioRef.current = true; setHasChapterAudio(true); seekArmedRef.current = true; setSeekArmed(true); setAudioRate(state.rate); setPlayingAudio(state.playing);
  } });

  /** Start (or jump within) the local chapter audio at a given cue index. */
  const playCue = useCallback((index: number, autoplay = true) => {
    const currentChapter = chapterRef.current;
    const cues = currentChapter?.cues;
    const audioUrl = currentChapter?.audioUrl;
    if (!seekArmedRef.current || !cues?.length || !audioUrl || index < 0 || index >= cues.length) return false;
    autoScrollPausedRef.current = false;
    setManualScroll(false);
    const player = audioRef.current ?? prepareChapterAudio(currentChapter);
    if (!player) return false;
    skipNextAutoScrollRef.current = true;
    const targetSec = Math.max(0, cues[index].startSec);
    if (player.hasAttribute("data-native-clock") || player.readyState >= 1) {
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
    setSleepTimer(0);
    void stopPlayback();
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

  useCadenceDismiss(Boolean(pending), () => {
    lastCapturedSelectionRef.current = "";
    setPending(null);
    window.getSelection()?.removeAllRanges();
  });

  const readerOverlayOpen = mobileTocOpen || toolsDrawerOpen || immersive;
  useCadenceBackStep(
    readerOverlayOpen,
    () => {
      if (mobileTocOpen) {
        setMobileTocOpen(false);
        return;
      }
      if (toolsDrawerOpen) {
        setToolsDrawerOpen(false);
        return;
      }
      if (immersive) setImmersive(false);
    },
  );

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
      if (autoPlayNextRef.current && data.audioUrl && data.cues?.length) {
        autoPlayNextRef.current = false;
        const player = prepareChapterAudio(data);
        if (player) {
          const firstCueStart = data.cues[0].startSec;
          if (player.hasAttribute("data-native-clock") || player.readyState >= 1) {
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
        }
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
    if (autoScrollPausedRef.current || activeCueIndex < 0) return;
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    const el = activeLineRef.current;
    if (!el) return;
    if (dualSpreadActive && spreadLayout.width > 0) {
      const { stride } = spreadGeometry(spreadLayout.width);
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

  const lastCapturedSelectionRef = useRef("");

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
      lastCapturedSelectionRef.current = "";
      setPending(null);
      return;
    }
    const sig = `${lineId}:${selectedText}`;
    if (sig === lastCapturedSelectionRef.current) return;
    lastCapturedSelectionRef.current = sig;

    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const startIndex = selectionStartIndex(range, selectedRangeText, selectedText, sourceText);
    const rawRect = range?.getBoundingClientRect();
    const clientRects = range?.getClientRects();
    const rect =
      rawRect && rawRect.width === 0 && rawRect.height === 0 && clientRects && clientRects.length > 0
        ? clientRects[0]
        : rawRect;
    const width = Math.min(320, window.innerWidth - 24);
    const half = width / 2 + 12;
    const x = rect ? Math.min(window.innerWidth - half, Math.max(half, rect.left + rect.width / 2)) : window.innerWidth / 2;
    const spaceBelow = rect ? window.innerHeight - rect.bottom : 300;
    const above = Boolean(rect && spaceBelow < 216 && rect.top > spaceBelow);
    const y = rect
      ? above
        ? Math.max(12, rect.top - 12)
        : Math.min(window.innerHeight - 12, rect.bottom + 14)
      : 120;
    setPending({ lineId, text: selectedText, startIndex, translation: "", x, y, above });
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

  useEffect(() => {
    let timer: number | null = null;
    let isPointerDown = false;
    // 安卓长按选词会取消触摸序列，随后拖动的是原生手柄，网页收不到松手事件。
    let nativeSelecting = false;

    const tryCaptureFromSelection = () => {
      if (document.activeElement?.closest("[data-selection-popup]")) return;
      const sel = window.getSelection();
      const text = (sel?.toString() ?? "").replace(/\s+/g, " ").trim();
      if (!text || !sel?.rangeCount) return;
      const node = sel.anchorNode;
      const el = node instanceof Element ? node : node?.parentElement ?? null;
      if (el?.closest("[data-reading-zh]")) return;
      const lineEl = el?.closest<HTMLElement>("[data-reading-line]");
      if (!lineEl) return;
      const lineId = lineEl.dataset.readingLine;
      const sourceText = lineEl.dataset.readingText ?? (lineEl.textContent ?? "");
      if (lineId && sourceText) void captureSelection(lineId, sourceText);
    };

    const scheduleCapture = (delayMs: number) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        tryCaptureFromSelection();
      }, delayMs);
    };

    const onPointerDown = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-selection-popup]")) return;
      isPointerDown = true;
      nativeSelecting = false;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const onPointerUp = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-selection-popup]")) return;
      isPointerDown = false;
      scheduleCapture(24);
    };

    const onPointerCancel = () => {
      if (!isPointerDown) return;
      isPointerDown = false;
      nativeSelecting = true;
      scheduleCapture(450);
    };

    const onSelectionChange = () => {
      if (isPointerDown) return;
      scheduleCapture(nativeSelecting ? 450 : 180);
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("touchstart", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("touchend", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerCancel, true);
    document.addEventListener("touchcancel", onPointerCancel, true);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("touchstart", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("touchend", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerCancel, true);
      document.removeEventListener("touchcancel", onPointerCancel, true);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [captureSelection]);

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
      <div className="relative"><BackButton reader/><EnglishEmptyState
        c={c}
        title="这一章没有打开"
        description="章节内容没有加载成功。"
        action={<EnglishButton c={c} variant="secondary" onClick={() => setChapterRetry((n) => n + 1)}>重试</EnglishButton>}
      /></div>
    );
  }

  const activeVolume = novelIndex?.volumes.find((v) => v.id === activeMeta.volumeId) ?? novelIndex?.volumes[0];
  const volumeLabel = getEnglishVolumeName(chapter.volumeId || activeMeta.volumeId, activeVolume?.name || "Book");
  const nextChapter = allChapters[currentIdx + 1] ?? null;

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
    const q = searchText(tocQuery);
    const volumes = q ? novelIndex.volumes.map(volume => ({...volume,
      chapters:volume.chapters.filter(ch => matchesTerms(searchText(ch.title + " " + ch.id), q)),
    })).filter(volume => volume.chapters.length) : novelIndex.volumes;
    return (
      <nav aria-label="小说章节目录">
        <SearchField c={c} value={tocQuery} onChange={setTocQuery} label="搜索章节" placeholder="搜索章号或标题" className="mb-3"/>
        {!volumes.length && <p role="status" className="py-6 text-center text-sm text-muted-fg">没有匹配的章节</p>}
        <div className="space-y-1">
          {volumes.map((volume) => {
            const open = !!q || openVolumes.has(volume.id);
            const containsCurrent = volume.id === activeMeta.volumeId;
            return (
              <div key={volume.id}>
                <button
                  type="button"
                  aria-expanded={open}
                  disabled={!!q}
                  onClick={() => toggleVolume(volume.id)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-semibold cursor-pointer"
                  style={{ color: containsCurrent ? c.accent : c.fg }}
                >
                  <span className="w-3 shrink-0 text-xs" style={{ color: c.fgMuted }}>{open ? "▾" : "▸"}</span>
                  <span className="min-w-0 flex-1 truncate">{volume.name}</span>
                  {volume.id === "vol-4" && (
                    <span className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium" style={{ background: c.inputBg, color: c.fgMuted }}>
                      纯文本
                    </span>
                  )}
                  <span className="shrink-0 text-xs zen-tnum" style={{ color: c.fgMuted }}>{volume.chapters.length}</span>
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
                              setTocQuery("");
                              setNovelChapterId(ch.id);
                              onSelect();
                            }}
                            className="min-h-11 w-full truncate rounded-lg px-2.5 py-1.5 text-left text-[13px] cursor-pointer"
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
          showLiaison={showLiaison}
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
          data-reading-text={scope.text}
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
        route: `/reading?chapter=${encodeURIComponent(novelChapterId)}`,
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
      route: `/reading?chapter=${encodeURIComponent(novelChapterId)}`,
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
    if (current.hasAttribute("data-native-clock") || current.readyState >= 1) {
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

  function renderReadingTools() {
    return (
      <>
        <ReaderToolButton c={c} label="目录" active={mobileTocOpen} onClick={() => { setMobileTocOpen((v) => !v); setToolsDrawerOpen(false); }} />
        {chapter?.zhParagraphs?.length ? (
          <ReaderToolButton
            c={c}
            label="双语"
            active={showZh}
            onClick={() => setShowZh((v) => {
              saveNovelShowZh(!v);
              return !v;
            })}
          />
        ) : null}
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
        {chapter?.audioUrl && (
          <ReaderToolButton
            c={c}
            label={audioBusy ? "准备中…" : playingAudio ? "暂停" : hasChapterAudio ? "继续" : "播放"}
            active={playingAudio || hasChapterAudio}
            disabled={audioBusy}
            onClick={() => void playChapter()}
          />
        )}
        {chapter?.audioUrl && (playingAudio || hasChapterAudio || seekArmed) && (
          <ReaderToolButton c={c} label="停止" onClick={closeChapterAudio} />
        )}
        {chapter?.audioUrl && (
          <ReaderToolButton
            c={c}
            label={`${audioRate === 1 ? "1.0" : audioRate}×`}
            active={audioRate !== 1}
            onClick={() => {
              const next = nextPlaybackRate(audioRate);
              setAudioRate(next);
              saveNovelRate(next);
              if (audioRef.current) audioRef.current.playbackRate = next;
            }}
          />
        )}
        {chapter?.audioUrl && (playingAudio || seekArmed) && (
          <ReaderToolButton
            c={c}
            label="单句循环"
            active={loopSentence}
            disabled={!seekArmed || !(chapter?.cues?.length)}
            onClick={() => setLoopSentence((v) => !v)}
          />
        )}

        <ReaderToolButton
          c={c}
          label={immersive ? "退出沉浸" : "沉浸"}
          active={immersive}
          onClick={() => {
            setImmersive((v) => !v);
            setMobileTocOpen(false);
            setToolsDrawerOpen(false);
          }}
        />
      </>
    );
  }

  function pauseAutoScroll() {
    if (activeCueIndex < 0) return;
    autoScrollPausedRef.current = true;
    setManualScroll(true);
  }

  const runningLeft = `RIVER STREET · ${volumeLabel}`;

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
        runningLeft={runningLeft}
        runningRight={chapter.title}
        onUserScroll={pauseAutoScroll}
        footer={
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
        }
        dock={
          <ReaderToolDock
              playbackActive={playingAudio || seekArmed}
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
        {(!dualSpreadActive || spreadPage === 0) && (
          <ReaderHeader
            c={c}
            compact={dualSpreadActive}
            immersive={immersive}
            eyebrow={runningLeft}
            title={chapter.title}
            subtitle={showZh ? chapter.titleZh : undefined}
            meta={`约 ${chapter.wordCount} 词 · ${currentIdx + 1}/${allChapters.length}`}
          />
        )}
        <ReaderBody immersive={immersive}>{renderParagraphList(paragraphs)}</ReaderBody>
        <ReaderEnd
          c={c}
          nextLabel={nextChapter ? `下一章 · ${nextChapter.title}` : undefined}
          onNext={nextChapter ? () => stepChapter(1) : undefined}
          doneText="已读完最后一章"
        />
        {audioMessage && <p className="mt-6 text-sm" style={{ color: c.danger }}>{audioMessage}</p>}
        {message && <p className="mt-4 text-sm" style={{ color: c.danger }}>{message}</p>}
      </ReaderBook>
    </ReaderStage>

      {/* Selection Popup (portaled to body so zen-page-enter transform never offsets fixed coords) */}
      {pending &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-selection-popup
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            className={`fixed z-[60] w-80 max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-2xl p-3.5 sm:p-4 shadow-xl zen-card zen-modal ${
              pending.above ? "-translate-y-full" : ""
            }`}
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
                {chunkSaved ? "已收藏 ✓" : "加入收藏"}
              </EnglishButton>
              <EnglishButton variant="ghost" c={c} onClick={() => { lastCapturedSelectionRef.current = ""; setPending(null); }}>
                关闭
              </EnglishButton>
            </div>
          </div>,
          document.body,
        )}

      <VocabCardPopover
        contextRoute={`/reading?chapter=${encodeURIComponent(novelChapterId)}`}
        sourceLabel="小说"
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
