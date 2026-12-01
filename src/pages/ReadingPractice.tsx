import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { VocabEntry } from "@shared/schemas";
import { EnglishButton, EnglishEmptyState } from "../components/english/EnglishUi";
import { Card, Modal } from "../components/ui";
import { addUserChunk } from "../features/chunks/chunksStore";
import { loadAiSettings } from "../features/english/aiSettings";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { READING_FONT_FAMILY, READING_FONT_SIZES } from "../features/reading/typography";
import {
  loadLastNovelChapterId,
  loadNovelChapter,
  loadNovelIndex,
  saveLastNovelChapterId,
  type NovelChapterContent,
  type NovelIndex,
} from "../features/novel/novelStore";
import { placeVocabCard, VocabCardPopover } from "../components/english/VocabCardPopover";
import { loadVocabMatcher, tokenizeVocabMatches, type VocabMatcher } from "../features/vocab/vocabMatcher";
import {
  loadVocabProgress,
  saveVocabBookmarks,
  saveVocabMastered,
  speakVocabText,
} from "../features/vocab/vocabStore";
import { api } from "../lib/api";
import {
  buildAnnotatedSegments,
  createReadingParagraphs,
  loadReadingProgress,
  removeAnnotation,
  upsertAnnotation,
  type ReadingProgress,
} from "../features/reading/readingProgress";
import { getLineSelection } from "../features/reading/readingSelection";
import { evaluateReadingSummary, type ReadingSummaryEvaluation } from "../features/reading/summaryEvaluator";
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

const DUAL_GAP_TARGET = 68;

export default function ReadingPractice({ c }: { c: ThemeColors; workspaceUpdate?: unknown }) {
  const [novelIndex, setNovelIndex] = useState<NovelIndex | null>(null);
  const [novelChapterId, setNovelChapterId] = useState<string>(() => loadLastNovelChapterId() ?? "");
  const [chapter, setChapter] = useState<NovelChapterContent | null>(null);
  const [loading, setLoading] = useState(true);

  const [fontIdx, setFontIdx] = useState(0);
  const [dualPage, setDualPage] = useState(false);
  const [spreadPage, setSpreadPage] = useState(0);
  const [bookFlip, setBookFlip] = useState<{ dir: "next" | "prev"; key: number } | null>(null);
  const [spreadLayout, setSpreadLayout] = useState({ cardWidth: 0, width: 0, height: 0, numCols: 2, totalSpreads: 1 });
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [pcDockCollapsed, setPcDockCollapsed] = useState(false);
  const [openVolumes, setOpenVolumes] = useState<Set<string>>(() => new Set(["vol-1"]));
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [showStudyGuide, setShowStudyGuide] = useState(false);
  const [showRetell, setShowRetell] = useState(false);

  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [chunkSaved, setChunkSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const [vocabMatcher, setVocabMatcher] = useState<VocabMatcher | null>(null);
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");
  const [showVocabHints, setShowVocabHints] = useState(true);
  const [activeVocabCard, setActiveVocabCard] = useState<{
    entry: VocabEntry;
    x: number;
    y: number;
    above: boolean;
    contextSentence: string;
  } | null>(null);
  const [vocabBookmarks, setVocabBookmarks] = useState<Set<string>>(() => loadVocabProgress().bookmarked);
  const [vocabMastered, setVocabMastered] = useState<Set<string>>(() => loadVocabProgress().mastered);

  const [summaryText, setSummaryText] = useState("");
  const [summaryResult, setSummaryResult] = useState<ReadingSummaryEvaluation | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  const [summaryMic, setSummaryMic] = useState(false);

  const [audioBusy, setAudioBusy] = useState(false);
  const [playingAudio, setPlayingAudio] = useState(false);
  const [hasChapterAudio, setHasChapterAudio] = useState(false);
  const [audioMessage, setAudioMessage] = useState("");
  const [activeCueIndex, setActiveCueIndex] = useState(-1);
  const [audioRate, setAudioRate] = useState(1);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioStopRef = useRef<(() => void) | null>(null);
  const cueTickRef = useRef<number | null>(null);
  const summaryMicRef = useRef<{ stop: () => void } | null>(null);
  const tocDrawerRef = useRef<HTMLElement | null>(null);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const articleScrollRef = useRef<HTMLDivElement | null>(null);
  const spreadCardRef = useRef<HTMLDivElement | null>(null);
  const spreadViewportRef = useRef<HTMLDivElement | null>(null);
  const spreadTrackRef = useRef<HTMLDivElement | null>(null);
  const sidePanelsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    loadVocabMatcher().then(setVocabMatcher).catch(() => {});
    api.health().then((h) => setCdnBaseUrl(h.cardsCdnUrl || "")).catch(() => {});
    loadNovelIndex()
      .then((idx) => {
        setNovelIndex(idx);
        const all = idx.volumes.flatMap((v) => v.chapters);
        if (!novelChapterId || !all.some((ch) => ch.id === novelChapterId)) {
          if (all[0]) setNovelChapterId(all[0].id);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const allChapters = useMemo(
    () => novelIndex?.volumes.flatMap((v) => v.chapters.map((ch) => ({ ...ch, volumeId: v.id, volumeName: v.name }))) ?? [],
    [novelIndex],
  );

  const currentIdx = Math.max(0, allChapters.findIndex((ch) => ch.id === novelChapterId));
  const activeMeta = allChapters[currentIdx] ?? null;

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

  useEffect(() => {
    setSpreadPage(0);
  }, [chapter?.id]);

  const dualSpreadActive = dualPage && spreadLayout.cardWidth >= 960 && spreadLayout.height >= 180;

  useEffect(() => {
    if (!dualPage) return;
    const cardEl = spreadCardRef.current;
    const viewport = spreadViewportRef.current;
    const track = spreadTrackRef.current;
    if (!cardEl || !viewport || !track) return;

    let rafId = 0;
    const measure = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const cardWidth = Math.floor(cardEl.clientWidth);
        const w = Math.floor(viewport.clientWidth);
        const h = Math.floor(viewport.clientHeight);
        if (cardWidth < 960 || h < 180 || w <= 0) {
          setSpreadLayout((prev) =>
            prev.cardWidth === cardWidth && prev.width === w && prev.height === h && prev.totalSpreads === 1
              ? prev
              : { cardWidth, width: w, height: h, numCols: 1, totalSpreads: 1 },
          );
          return;
        }
        const colW = Math.max(200, Math.floor((w - DUAL_GAP_TARGET) / 2));
        const exactGap = w - 2 * colW;
        const colSpan = colW + exactGap;
        const numCols = Math.max(1, Math.round((track.scrollWidth + exactGap) / colSpan));
        const totalSpreads = Math.max(1, Math.ceil(numCols / 2));
        setSpreadLayout((prev) =>
          prev.cardWidth === cardWidth &&
          prev.width === w &&
          prev.height === h &&
          prev.numCols === numCols &&
          prev.totalSpreads === totalSpreads
            ? prev
            : { cardWidth, width: w, height: h, numCols, totalSpreads },
        );
        setSpreadPage((p) => Math.max(0, Math.min(totalSpreads - 1, p)));
      });
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(cardEl);
    ro.observe(viewport);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [dualPage, dualSpreadActive, chapter?.id, fontIdx, immersive, showVocabHints]);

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
    if (!dualSpreadActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (pending || activeVocabCard || mobileTocOpen || showStudyGuide || showRetell) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        turnSpread("next");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        turnSpread("prev");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dualSpreadActive, spreadPage, spreadLayout.totalSpreads, pending, activeVocabCard, mobileTocOpen, showStudyGuide, showRetell]);

  const progressKey = activeMeta ? `novel:${activeMeta.id}` : "";
  const [progress, setProgress] = useState<ReadingProgress>({ summary: "", annotations: [], lastOpenedAt: 0 });

  function stopAudio() {
    audioStopRef.current?.();
    audioStopRef.current = null;
    if (cueTickRef.current !== null) {
      window.clearInterval(cueTickRef.current);
      cueTickRef.current = null;
    }
    audioRef.current?.pause();
    audioRef.current = null;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setPlayingAudio(false);
    setHasChapterAudio(false);
    setActiveCueIndex(-1);
  }

  /** Start (or jump within) the local chapter audio at a given cue index. */
  function playCue(index: number, autoplay = true) {
    const cues = chapter?.cues;
    const audioUrl = chapter?.audioUrl;
    if (!cues?.length || !audioUrl || index < 0 || index >= cues.length) return false;
    let player = audioRef.current;
    if (!player) {
      player = new Audio(audioUrl);
      player.playbackRate = audioRate;
      player.onended = () => {
        setPlayingAudio(false);
        setActiveCueIndex(-1);
      };
      player.onerror = () => {
        setAudioMessage("本地音频播放失败，请刷新重试。");
        stopAudio();
      };
      audioRef.current = player;
    }
    player.currentTime = Math.max(0, cues[index].startSec);
    setActiveCueIndex(index);
    setHasChapterAudio(true);
    if (autoplay) {
      void player.play().then(() => {
        setPlayingAudio(true);
        startCueTracking();
      }).catch(() => setPlayingAudio(false));
    }
    return true;
  }

  /** Keep the highlighted cue in sync with playback position. */
  function startCueTracking() {
    if (cueTickRef.current !== null) return;
    cueTickRef.current = window.setInterval(() => {
      const player = audioRef.current;
      const cues = chapter?.cues;
      if (!player || player.paused || !cues?.length) return;
      const t = player.currentTime;
      let found = -1;
      for (let i = 0; i < cues.length; i += 1) {
        if (t >= cues[i].startSec && t < cues[i].endSec) { found = i; break; }
      }
      if (found >= 0) setActiveCueIndex((prev) => (prev === found ? prev : found));
    }, 200);
  }

  useEffect(() => {
    return registerSpacebarMedia(() => {
      const player = audioRef.current;
      if (!player || player.ended) return false;
      if (player.paused) {
        void player.play().then(() => setPlayingAudio(true)).catch(() => {});
      } else {
        player.pause();
        setPlayingAudio(false);
      }
      return true;
    });
  }, []);

  useEffect(() => {
    if (!activeMeta) return;
    let active = true;
    stopAudio();
    saveLastNovelChapterId(activeMeta.id);
    setProgress(loadReadingProgress(`novel:${activeMeta.id}`));
    setPending(null);
    setActiveVocabCard(null);
    setChunkSaved(false);
    setMessage("");
    setShowStudyGuide(false);
    setShowRetell(false);
    setSummaryText("");
    setSummaryResult(null);
    setSummaryError("");
    loadNovelChapter(activeMeta.file)
      .then((data) => {
        if (active) {
          setChapter(data);
          articleScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
        }
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [activeMeta?.id]);

  useEffect(() => {
    document.documentElement.classList.toggle("novel-immersive", immersive);
    return () => document.documentElement.classList.remove("novel-immersive");
  }, [immersive]);

  useEffect(() => () => stopAudio(), []);

  const paragraphs = useMemo(() => createReadingParagraphs(chapter?.story ?? ""), [chapter?.story]);

  const chapterRenderedParagraphs = useMemo(() => {
    const seenIds = new Set<string>();
    const map = new Map<
      string,
      Array<{
        text: string;
        translation?: string;
        vocabTokens?: ReturnType<typeof tokenizeVocabMatches>;
      }>
    >();
    for (const paragraph of paragraphs) {
      const matchingLineIds = [paragraph.id, ...paragraph.legacyLineIds];
      const notes = progress.annotations.filter((note) => matchingLineIds.includes(note.lineId));
      const segments = buildAnnotatedSegments(paragraph.text, notes);
      map.set(
        paragraph.id,
        segments.map((seg) => ({
          ...seg,
          vocabTokens:
            !seg.translation && showVocabHints && vocabMatcher
              ? tokenizeVocabMatches(seg.text, vocabMatcher, {
                  seenIds,
                  excludedIds: vocabMastered,
                })
              : undefined,
        })),
      );
    }
    return map;
  }, [paragraphs, progress.annotations, showVocabHints, vocabMatcher, vocabMastered]);

  if (loading) {
    return <div className="py-20 text-center text-sm" style={{ color: c.fgMuted }}>正在打开小说目录…</div>;
  }

  if (!activeMeta || !chapter) {
    return <EnglishEmptyState c={c} title="未找到小说章节" description="请确认 public/novel-data 已生成。" />;
  }

  const activeVolume = novelIndex?.volumes.find((v) => v.id === activeMeta.volumeId) ?? novelIndex?.volumes[0];
  const fontStyle = READING_FONT_SIZES[fontIdx] ?? READING_FONT_SIZES[0];
  const chapterContent = chapter;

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
    return list.map((paragraph, paragraphIndex) => {
      const matchingLineIds = [paragraph.id, ...paragraph.legacyLineIds];
      const segments = chapterRenderedParagraphs.get(paragraph.id) ?? [];
      let sourceCursor = 0;
      const cue = chapter?.cues?.[paragraphIndex];
      const hasCue = Boolean(chapter?.audioUrl && cue);
      const isActiveCue = hasCue && activeCueIndex === paragraphIndex;

      return (
        <div
          key={paragraph.id}
          data-reading-line={paragraph.id}
          data-audio-cue={hasCue ? String(paragraphIndex) : undefined}
          onMouseUp={(event) => {
            if (!(event.target instanceof HTMLElement && event.target.closest("button"))) {
              void captureSelection(paragraph.id, paragraph.text);
            }
          }}
          className={`select-text group relative ${isActiveCue ? "novel-cue-active" : ""}`}
          style={isActiveCue ? { background: c.accentDim, borderRadius: 6 } : undefined}
        >
          {hasCue && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                playCue(paragraphIndex);
              }}
              className="absolute -left-7 top-1 hidden size-5 place-items-center rounded-full text-[11px] opacity-60 transition-opacity hover:opacity-100 lg:grid"
              style={{ border: `1px solid ${c.accent}`, color: c.accent, background: c.card }}
              title={isActiveCue ? "暂停" : "从这句开始播放"}
              aria-label={`播放第 ${paragraphIndex + 1} 句`}
            >
              {isActiveCue && playingAudio ? "Ⅱ" : "▶"}
            </button>
          )}
          <p
            onClick={hasCue ? (event) => {
              if (event.target instanceof HTMLElement && event.target.closest("button")) return;
              const selection = window.getSelection();
              if (selection && !selection.isCollapsed) return;
              playCue(paragraphIndex);
            } : undefined}
            className={hasCue ? "cursor-pointer" : undefined}
            style={{
              color: c.fg,
              fontFamily: READING_FONT_FAMILY,
              fontSize: `${fontStyle.size}px`,
              lineHeight: fontStyle.lineHeight,
            }}
          >
            {segments.map((segment, index) => {
              const startIndex = paragraph.text.indexOf(segment.text, sourceCursor);
              sourceCursor = startIndex + segment.text.length;
              return segment.translation ? (
                <span
                  key={`${segment.text}-${index}`}
                  data-reading-segment
                  data-reading-start={startIndex}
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
                      onClick={() => removeNote(matchingLineIds, segment.text, startIndex)}
                      className="ml-1 grid size-3.5 place-items-center rounded-full text-[10px] opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                      style={{ background: c.card, border: `1px solid ${c.accent}`, color: c.accent }}
                      aria-label={`删除 ${segment.text} 的释义`}
                    >
                      ×
                    </button>
                  </span>
                </span>
              ) : (
                <span key={`${segment.text}-${index}`} data-reading-segment data-reading-start={startIndex}>
                  {segment.vocabTokens
                    ? segment.vocabTokens.map((tok, tokIdx) =>
                        tok.entry ? (
                          <span
                            key={`${tokIdx}-${tok.text}`}
                            className="novel-vocab-hit"
                            onClick={(e) => handleVocabHitClick(tok.entry!, e, paragraph.text)}
                          >
                            {tok.text}
                          </span>
                        ) : (
                          tok.text
                        ),
                      )
                    : segment.text}
                </span>
              );
            })}
          </p>
        </div>
      );
    });
  }

  function handleVocabHitClick(
    entry: VocabEntry,
    event: React.MouseEvent<HTMLSpanElement>,
    contextSentence: string,
  ) {
    const card = placeVocabCard(entry, event, contextSentence);
    if (!card) return;
    setPending(null);
    setActiveVocabCard(card);
    speakVocabText(entry.audioText || entry.word, 0.95);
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

  async function captureSelection(lineId: string, sourceText: string) {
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

  function removeNote(lineIds: string[], selectedText: string, startIndex: number) {
    const next = lineIds.reduce((current, lineId) => removeAnnotation(progressKey, lineId, selectedText, startIndex), progress);
    setProgress(next);
  }

  async function playChapter() {
    if (!chapter) return;
    const current = audioRef.current;
    if (current && !current.ended) {
      if (!current.paused) {
        current.pause();
        setPlayingAudio(false);
      } else {
        void current.play().then(() => {
          setPlayingAudio(true);
          startCueTracking();
        }).catch(() => {});
      }
      return;
    }
    stopAudio();
    setAudioMessage("");

    if (!chapter.audioUrl || !chapter.cues?.length) {
      setAudioMessage("本章暂无本地音频。");
      return;
    }

    setAudioBusy(true);
    const probe = new Audio(chapter.audioUrl);
    probe.preload = "metadata";
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      probe.addEventListener("canplay", done, { once: true });
      probe.addEventListener("error", done, { once: true });
      window.setTimeout(done, 3500);
    });
    setAudioBusy(false);
    if (probe.error) {
      setAudioMessage("本地音频播放失败，请检查音频文件。");
      return;
    }
    audioRef.current = probe;
    probe.playbackRate = audioRate;
    probe.onended = () => {
      setPlayingAudio(false);
      setActiveCueIndex(-1);
    };
    probe.onerror = () => setAudioMessage("本地音频播放失败，请重试。");
    probe.currentTime = chapter.cues[0].startSec;
    setHasChapterAudio(true);
    setActiveCueIndex(0);
    void probe.play().then(() => {
      setPlayingAudio(true);
      startCueTracking();
    }).catch(() => setPlayingAudio(false));
  }

  function toggleSummaryVoice() {
    if (summaryMic) {
      summaryMicRef.current?.stop();
      setSummaryMic(false);
      return;
    }
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as (new () => {
      lang: string;
      interimResults: boolean;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    }) | undefined;
    if (!Ctor) {
      setSummaryError("当前浏览器不支持语音识别，请直接打字复述。");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const text = e.results?.[0]?.[0]?.transcript?.trim();
      if (text) setSummaryText((prev) => (prev ? `${prev} ${text}` : text));
    };
    rec.onerror = () => setSummaryMic(false);
    rec.onend = () => setSummaryMic(false);
    summaryMicRef.current = rec;
    setSummaryMic(true);
    rec.start();
  }

  async function submitSummary() {
    if (!chapter || !summaryText.trim()) return;
    const settings = loadAiSettings();
    setSummaryBusy(true);
    setSummaryError("");
    try {
      setSummaryResult(
        await evaluateReadingSummary({
          settings,
          article: { id: progressKey, title: chapter.title, content: chapter.story, source: "built-in" },
          summary: summaryText,
        }),
      );
    } catch (error) {
      setSummaryError(error instanceof Error ? error.message : "复述评分失败，请重试。");
    } finally {
      setSummaryBusy(false);
    }
  }

  function chip(label: string, onClick: () => void, active = false, disabled = false, extraClass = "") {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        className={`w-full shrink-0 whitespace-nowrap min-h-8 rounded-xl px-2.5 text-xs font-medium text-center cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${extraClass}`}
        style={active ? { background: c.accentDim, color: c.accent } : { background: c.inputBg, color: c.fgSub }}
      >
        {label}
      </button>
    );
  }

  function toggleSidePanel(which: "guide" | "retell") {
    const opening = which === "guide" ? !showStudyGuide : !showRetell;
    if (which === "guide") setShowStudyGuide((v) => !v);
    else setShowRetell((v) => !v);
    if (opening && !dualPage) {
      requestAnimationFrame(() => sidePanelsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    }
  }

  function renderReadingTools() {
    return (
      <>
        {chip("目录", () => { setMobileTocOpen((v) => !v); setToolsDrawerOpen(false); }, mobileTocOpen)}
        {chip(showVocabHints ? "波浪线 ✓" : "波浪线", () => setShowVocabHints((v) => !v), showVocabHints)}
        {chip(`字号 ${fontStyle.label}`, () => setFontIdx((i) => (i + 1) % READING_FONT_SIZES.length))}
        {chip(
          dualPage ? "双页 ✓" : "双页",
          () => {
            setDualPage((v) => !v);
            setSpreadPage(0);
          },
          dualPage,
          false,
          "hidden lg:block",
        )}
        {chapter?.audioUrl && chip(
          audioBusy ? "准备中…" : playingAudio ? "暂停" : hasChapterAudio ? "继续" : "听本章",
          () => void playChapter(),
          playingAudio || hasChapterAudio,
          audioBusy,
        )}
        {chapter?.audioUrl && chip(
          `${audioRate}×`,
          () => {
            const next = audioRate >= 1.5 ? 0.75 : audioRate >= 1.15 ? 1.5 : audioRate >= 1 ? 1.15 : 1;
            setAudioRate(next);
            if (audioRef.current) audioRef.current.playbackRate = next;
          },
          audioRate !== 1,
        )}
        {chapterContent.studyGuide && chip("重点讲解", () => toggleSidePanel("guide"), showStudyGuide)}
        {chip("复述卡", () => toggleSidePanel("retell"), showRetell)}
        {chip("上一章", () => stepChapter(-1), false, currentIdx === 0)}
        {chip("下一章", () => stepChapter(1), false, currentIdx >= allChapters.length - 1)}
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

  function renderSidePanels() {
    return (
      <>
        {showStudyGuide && chapterContent.studyGuide && (
          <Card c={c}>
            <div className="p-4 whitespace-pre-line text-sm leading-relaxed" style={{ color: c.fgSub }}>
              {chapterContent.studyGuide}
            </div>
          </Card>
        )}
        {showRetell && (
          <Card c={c}>
            <div className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold" style={{ color: c.fg }}>用 2~3 句英文复述本章</h3>
                  <p className="mt-1 text-xs" style={{ color: c.fgMuted }}>合上书自己讲一遍，AI 帮你改得更地道</p>
                </div>
                <EnglishButton variant={summaryMic ? "danger" : "secondary"} c={c} onClick={toggleSummaryVoice}>
                  {summaryMic ? "停止录音" : "语音复述"}
                </EnglishButton>
              </div>
              <textarea
                value={summaryText}
                onChange={(e) => setSummaryText(e.target.value)}
                rows={4}
                placeholder="用简单的英文说说这一章发生了什么…"
                className="w-full resize-y rounded-xl border px-3 py-2 text-sm leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/35"
                style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg }}
              />
              {summaryError && <p className="text-xs" style={{ color: c.danger }}>{summaryError}</p>}
              <div className="flex justify-end">
                <EnglishButton variant="primary" c={c} disabled={summaryBusy || !summaryText.trim()} onClick={() => void submitSummary()}>
                  {summaryBusy ? "正在点评…" : "提交点评"}
                </EnglishButton>
              </div>
              {summaryResult && (
                <div className="rounded-xl p-3 space-y-2" style={{ background: c.inputBg, border: `1px solid ${c.borderSub}` }}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold" style={{ color: c.fg }}>复述点评</span>
                    <span className="type-title" style={{ color: c.accent }}>{summaryResult.score} 分</span>
                  </div>
                  <p className="text-sm leading-relaxed" style={{ color: c.fgSub }}>{summaryResult.feedback}</p>
                  {summaryResult.modelSummary && (
                    <div className="mt-2 rounded-lg p-3 space-y-1.5" style={{ background: "var(--accent-soft)" }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold" style={{ color: c.accent }}>母语者复述示范</span>
                        <button
                          type="button"
                          onClick={() => speakVocabText(summaryResult.modelSummary!, 0.9)}
                          className="rounded px-2 py-0.5 text-xs font-medium cursor-pointer"
                          style={{ background: c.card, color: c.accent }}
                        >
                          朗读示范
                        </button>
                      </div>
                      <p className="text-sm leading-relaxed" style={{ color: c.fg }} lang="en">{summaryResult.modelSummary}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>
        )}
      </>
    );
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
          RIVER STREET · {activeVolume?.name}
        </p>
      )}
      <h1
        className={`${immersive ? "text-xl sm:text-2xl" : "mt-2 text-2xl"} font-bold tracking-tight`}
        style={{ color: c.fg, fontFamily: 'Georgia, "Times New Roman", serif' }}
      >
        {chapter.title}
      </h1>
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
          ? `fixed inset-0 z-40 flex min-h-0 items-stretch justify-center overflow-hidden px-2.5 py-2.5 sm:px-6 sm:py-3.5 lg:py-4 ${
              dualPage && !pcDockCollapsed ? "lg:pl-[7.5rem] lg:pr-5" : "lg:px-8"
            }`
          : `zen-page-enter -mx-4 -my-5 flex min-h-0 items-stretch justify-center overflow-hidden px-3 md:-mx-7 md:-my-6 md:px-6 h-[calc(100dvh-3.5rem)] py-3 md:py-4 ${
              dualPage && !pcDockCollapsed ? "lg:pl-[7.5rem] lg:pr-5" : ""
            }`
      }
      style={immersive ? { background: "var(--bg-canvas)" } : undefined}
    >
      <div
        ref={spreadCardRef}
        className={`relative min-h-0 w-full self-stretch ${
          dualPage
            ? "max-w-3xl lg:max-w-[1576px]"
            : immersive
              ? "lg:max-w-[min(64rem,calc(100%-14rem))]"
              : "max-w-3xl"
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
                    className="relative z-10 shrink-0 grid grid-cols-2 gap-16 px-8 lg:px-11 pt-3 pb-0.5 text-[10px] tracking-[0.14em] uppercase opacity-50 select-none"
                    style={{ color: c.fgMuted }}
                  >
                    <span className="truncate">RIVER STREET · {activeVolume?.name}</span>
                    <span className="truncate text-right italic normal-case tracking-normal" style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}>
                      {chapter.title}
                    </span>
                  </div>
                </>
              )}

              <div
                ref={spreadViewportRef}
                className={`relative z-10 min-h-0 flex-1 ${
                  dualSpreadActive ? "overflow-hidden mx-6 my-2 lg:mx-9 lg:my-2.5" : "overflow-y-auto px-6 py-8 sm:px-10"
                }`}
              >
                <div
                  ref={spreadTrackRef}
                  className={dualSpreadActive ? "transition-transform duration-300 ease-out" : undefined}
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
                          RIVER STREET · {activeVolume?.name}
                        </p>
                      )}
                      <h1
                        className={`${dualSpreadActive ? "text-xl" : immersive ? "text-xl sm:text-2xl" : "mt-2 text-2xl"} font-bold tracking-tight`}
                        style={{ color: c.fg, fontFamily: 'Georgia, "Times New Roman", serif' }}
                      >
                        {chapter.title}
                      </h1>
                      {!immersive && (
                        <p className="mt-1 text-[11px] zen-tnum" style={{ color: c.fgMuted }}>
                          约 {chapter.wordCount} 词 · {currentIdx + 1}/{allChapters.length}
                        </p>
                      )}
                    </header>
                  )}
                  <div className={immersive ? "space-y-3" : "space-y-3.5"}>{renderParagraphList(paragraphs)}</div>
                  {audioMessage && <p className="mt-6 text-sm" style={{ color: c.danger }}>{audioMessage}</p>}
                  {message && <p className="mt-4 text-sm" style={{ color: c.danger }}>{message}</p>}
                </div>
              </div>

              {dualSpreadActive && (
                <div
                  className="relative z-10 shrink-0 grid grid-cols-3 items-center px-8 lg:px-12 py-2.5 text-xs border-t"
                  style={{ borderColor: c.borderSub }}
                >
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={spreadPage === 0}
                      onClick={() => turnSpread("prev")}
                      className="rounded-lg px-2.5 py-1 font-medium cursor-pointer transition-opacity disabled:opacity-30 disabled:cursor-not-allowed hover:opacity-80"
                      style={{ color: c.fgSub }}
                    >
                      ← 上一页
                    </button>
                    <span className="zen-tnum text-[11px] opacity-60 hidden sm:inline" style={{ color: c.fgMuted, fontFamily: 'Georgia, "Times New Roman", serif' }}>
                      — {spreadPage * 2 + 1} —
                    </span>
                  </div>

                  <span className="text-center text-[11px] zen-tnum opacity-65" style={{ color: c.fgMuted }}>
                    {spreadPage + 1} / {spreadLayout.totalSpreads} 折页
                  </span>

                  <div className="flex items-center justify-end gap-3">
                    {spreadLayout.numCols > spreadPage * 2 + 1 && (
                      <span className="zen-tnum text-[11px] opacity-60 hidden sm:inline" style={{ color: c.fgMuted, fontFamily: 'Georgia, "Times New Roman", serif' }}>
                        — {spreadPage * 2 + 2} —
                      </span>
                    )}
                    {spreadPage < spreadLayout.totalSpreads - 1 ? (
                      <button
                        type="button"
                        onClick={() => turnSpread("next")}
                        className="rounded-lg px-2.5 py-1 font-semibold cursor-pointer hover:opacity-80"
                        style={{ color: c.accent }}
                      >
                        下一页 →
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={currentIdx >= allChapters.length - 1}
                        onClick={() => stepChapter(1)}
                        className="rounded-lg px-3 py-1 font-semibold cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                        style={{ background: c.accent, color: c.accentFg }}
                      >
                        下一章 →
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div ref={articleScrollRef} className="min-h-0 flex-1 overflow-y-auto">
              <article className={immersive ? "px-5 py-5 sm:px-9 sm:py-6" : "px-6 py-8 sm:px-12 sm:py-10"}>
                {chapterHeader}
                <div className={immersive ? "space-y-3" : "space-y-3.5"}>{renderParagraphList(paragraphs)}</div>
                {audioMessage && <p className="mt-6 text-sm" style={{ color: c.danger }}>{audioMessage}</p>}
                {message && <p className="mt-4 text-sm" style={{ color: c.danger }}>{message}</p>}
              </article>
              {(showStudyGuide || showRetell) && (
                <div ref={sidePanelsRef} className="px-6 pb-8 sm:px-12 space-y-4">
                  {renderSidePanels()}
                </div>
              )}
            </div>
          )}
        </div>

        {/* PC wide screen (both normal & immersive): vertical tool dock right beside the book card */}
        {!pcDockCollapsed && (
          <div
            className="hidden lg:flex absolute right-full top-1/2 -translate-y-1/2 mr-3 z-40 w-[92px] flex-col gap-1.5 rounded-2xl p-1.5 zen-card zen-glass"
            style={{ borderColor: c.border }}
          >
            {renderReadingTools()}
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
            <p className="mt-2 text-base font-semibold" style={{ color: c.fg }}>
              {busy ? "正在翻译…" : pending.translation || "暂未获得译文"}
            </p>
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
      {dualPage && (showStudyGuide || showRetell) && (
        <Modal
          c={c}
          open
          onClose={() => {
            setShowStudyGuide(false);
            setShowRetell(false);
          }}
          label={showStudyGuide && showRetell ? "重点讲解与复述" : showStudyGuide ? "重点讲解" : "复述卡"}
          maxWidthClassName="max-w-2xl"
        >
          <div className="space-y-4">{renderSidePanels()}</div>
        </Modal>
      )}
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
          className={`fixed left-0 top-1/2 -translate-y-1/2 z-[45] ${
            !pcDockCollapsed ? "lg:hidden" : ""
          }`}
        >
          {toolsDrawerOpen ? (
            <div
              ref={toolsDrawerRef}
              className="relative z-50 ml-2 w-[96px] flex flex-col gap-1.5 rounded-2xl p-1.5 shadow-xl zen-card zen-glass"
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
              className="w-2 sm:w-2.5 h-16 rounded-r-md flex items-center justify-center shadow-md cursor-pointer opacity-80 hover:opacity-100 hover:w-3 transition-all"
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
