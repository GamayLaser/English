import { useCadenceDismiss } from "../features/navigation/cadenceBackStack";
import { SortControl } from "../components/ui/SortControl";
import { ActiveFilterChip } from "../components/english/LibraryHubChrome";
import { matchesTerms, searchText } from "../components/ui/searchText";
import { nextInQueue } from "../features/media/mobilePlayback";
import { sleepAfterTrack } from "../features/media/sleepTimer";
import { useReadingStyle, useReaderPosition } from "../features/reading/readingOptions";
import { useVisit, useListPosition, useSavedView } from "../features/navigation/studyHistory";
import { useSearchParams } from "react-router";
import { useMobileDetail } from "../features/navigation/mobileDetail";
import { useBackgroundMedia } from "../features/native/backgroundPlaybackMedia";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { VocabEntry } from "@shared/schemas";
import { EnglishButton, EnglishLoadMore, EnglishPageHeader } from "../components/english/EnglishUi";
import { Card } from "../components/ui";
import {
  ArticleActiveFilterChips,
  ArticleCategoryDropdown,
  ArticleDesktopLevelChips,
  ArticleDesktopStatusChips,
  ArticleMobileFilterSheet,
  type ArticleHubStatus,
} from "../components/articles/ArticleFilters";
import { LibraryHubChrome } from "../components/english/LibraryHubChrome";
import { CheckIcon } from "../components/ui/navigationIcons";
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
import { findCueIndexAtTime } from "../features/media/cueLookup";
import { isTypingTarget, nudgeMediaTime } from "../features/media/mediaKeys";
import { flushPlaybackPosition, loadPlaybackPosition, rememberPlaybackPosition } from "../features/media/playbackProgress";
import { nextPlaybackRate, useApplyPlaybackRate } from "../features/media/playbackRates";
import { BookSpreadFooter } from "../components/reading/BookSpreadFooter";
import { shouldRestartSentenceLoop } from "../features/media/sentenceLoop";
import { INITIAL_SPREAD_LAYOUT, loadDualPagePreference, saveDualPagePreference, useDualPageSpread, usePcLayout } from "../features/reading/dualPageSpread";
import { READING_FONT_SIZES } from "../features/reading/typography";
import {
  ARTICLE_REFRESH_MS,
  articlePlaylist,
  formatArticleLength,
  loadArticle,
  loadArticleIndex,
  loadArticleRate,
  loadArticleShowZh,
  loadCompletedArticleIds,
  loadLastArticleId,
  saveArticleRate,
  saveArticleShowZh,
  saveCompletedArticleIds,
  saveLastArticleId,
  type ArticleContent,
  type ArticleCue,
  type ArticleMeta,
} from "../features/articles/articleStore";
import type { ThemeColors } from "../types";

const articleSorts = [
  { id: "latest", label: "最新发布" }, { id: "level", label: "由易到难" },
  { id: "short", label: "短文优先" }, { id: "number", label: "编号顺序" },
] as const;

export default function ArticlesPage({ c }: { c: ThemeColors }) {
  const [params, setParams] = useSearchParams();
  const itemId = params.get("item") ?? "";
  const [articles, setArticles] = useState<ArticleMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [article, setArticle] = useState<ArticleContent | null>(null);
  const [epLoading, setEpLoading] = useState(false);
  const [hubQuery, setHubQuery] = useSavedView("articleQuery", "");
  const [sort, setSort] = useSavedView<typeof articleSorts[number]["id"]>("articleSort", "latest");
  const [genre, setGenre] = useSavedView("articleGenre", "all");
  const [length, setLength] = useSavedView("articleLength", "all");
  const [refreshing, setRefreshing] = useState(false);
  const [hubLevel, setHubLevel] = useSavedView<string>("articleLevel", "all");
  const [hubCategory, setHubCategory] = useSavedView<string>("articleCategory", "all");
  const [hubStatus, setHubStatus] = useSavedView<ArticleHubStatus>("articleStatus", "all");
  const [hubLimit, setHubLimit] = useSavedView("articleLimit", 60);
  const [articleMobileFilterOpen, setArticleMobileFilterOpen] = useState(false);
  useCadenceDismiss(articleMobileFilterOpen, () => setArticleMobileFilterOpen(false));
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => loadCompletedArticleIds());
  const [lastId, setLastId] = useState(() => loadLastArticleId() ?? "");
  const [showZh, setShowZh] = useState(loadArticleShowZh);
  const [speed, setSpeed] = useState(loadArticleRate);
  const [isPlaying, setIsPlaying] = useState(false);
  const [seekArmed, setSeekArmed] = useState(false);
  const [activeCueIndex, setActiveCueIndex] = useState(-1);
  const [loopSentence, setLoopSentence] = useState(false);
  const [lockedCue, setLockedCue] = useState<ArticleCue | null>(null);
  const [immersive, setImmersive] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [dualPage, setDualPage] = useState(loadDualPagePreference);
  const [spreadLayout, setSpreadLayout] = useState(INITIAL_SPREAD_LAYOUT);
  const [spreadPage, setSpreadPage] = useState(0);
  const [bookFlip, setBookFlip] = useState<{ dir: "next" | "prev"; key: number } | null>(null);
  const [manualScroll, setManualScroll] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const spreadCardRef = useRef<HTMLDivElement | null>(null);
  const spreadViewportRef = useRef<HTMLDivElement | null>(null);
  const spreadTrackRef = useRef<HTMLDivElement | null>(null);
  const toolsDrawerRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const resumeAtRef = useRef(0);
  const autoPlayNextRef = useRef(false);
  const seekArmedRef = useRef(false);
  const activeCueIndexRef = useRef(-1);
  const autoScrollPausedRef = useRef(false);
  const onTimeRef = useRef<(time: number) => void>(() => {});

  const { fontIdx, setFontIdx, fontStyle } = useReadingStyle();
  const pcLayout = usePcLayout();
  const vocabMastered = useMemo(() => new Set<string>(), []);
  const openVocab = useCallback((_entry: VocabEntry, _event: MouseEvent<HTMLElement>, _sentence: string) => {}, []);

  const selected = articles.find((item) => item.id === itemId) ?? null;
  const viewMode = itemId ? "player" : "hub";
  useMobileDetail(viewMode === "player");
  useVisit("/articles", viewMode === "player" ? article?.title ?? selected?.title ?? "" : "", article?.id ?? selected?.id ?? "");
  useListPosition("articles", viewMode === "hub" && articles.length > 0);
  useApplyPlaybackRate(audioRef, speed, article?.id);
  useReaderPosition("article:" + (article?.id ?? ""), spreadViewportRef, viewMode === "player" && Boolean(article) && !(pcLayout && dualPage && spreadLayout.cardWidth >= 960));

  const readingRef = useRef(itemId);
  readingRef.current = itemId;
  const refresh = useCallback(async (force = false) => {
    setRefreshing(true);
    try {
      const index = await loadArticleIndex(force);
      if (readingRef.current && !loading) return;
      setArticles(index.articles);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法加载文章目录");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [loading]);
  useEffect(() => { if (loading) void refresh(); }, [refresh, loading]);
  useEffect(() => {
    if (itemId) return; // never replace the active reader or interrupt its audio
    const check = () => { if (!document.hidden) void refresh(); };
    const reconnect = () => { void refresh(true); };
    if (!loading) check();
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", check);
    const interval = window.setInterval(check, ARTICLE_REFRESH_MS);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", check);
    };
  }, [itemId, refresh, loading]);

  useEffect(() => {
    if (!itemId) {
      setArticle(null);
      setEpLoading(false);
      setIsPlaying(false);
      setSeekArmed(false);
      seekArmedRef.current = false;
      setActiveCueIndex(-1);
      activeCueIndexRef.current = -1;
      setLoopSentence(false);
      setLockedCue(null);
      return;
    }
    const meta = articles.find((item) => item.id === itemId);
    if (!meta) {
      if (!loading) setError("找不到这篇文章");
      return;
    }
    let cancel = false;
    setError("");
    setEpLoading(true);
    setArticle(null);
    setIsPlaying(false);
    setSeekArmed(false);
    seekArmedRef.current = false;
    setActiveCueIndex(-1);
    activeCueIndexRef.current = -1;
    setLoopSentence(false);
    setLockedCue(null);
    autoScrollPausedRef.current = false;
    setManualScroll(false);
    resumeAtRef.current = autoPlayNextRef.current ? 0 : loadPlaybackPosition(`article:${meta.id}`);
    saveLastArticleId(meta.id);
    setLastId(meta.id);
    loadArticle(meta.file)
      .then((data) => {
        if (!cancel) setArticle(data);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(err instanceof Error ? err.message : "无法打开这篇文章");
      })
      .finally(() => {
        if (!cancel) setEpLoading(false);
      });
    return () => { cancel = true; };
  }, [itemId, articles, loading]);

  const cues = article?.cues ?? [];

  const filtered = useMemo(() => {
    const query = searchText(hubQuery).replace(/^#/, "");
    return articles.filter(item => {
      if (hubLevel !== "all" && item.level !== hubLevel) return false;
      if (hubCategory !== "all" && item.category !== hubCategory) return false;
      if (genre !== "all" && genre !== item.genre) return false;
      if (length !== "all" && length !== item.wordRange) return false;
      if (hubStatus !== "all" && completedIds.has(item.id) !== (hubStatus === "done")) return false;
      return !query || matchesTerms(searchText([item.id, item.title, item.titleZh, item.category, item.level, item.genre].join(" ")), query);
    }).sort((a,b) => {
      if (sort === "number") return a.number - b.number;
      const order = sort === "level" ? parseInt(a.level) - parseInt(b.level)
        : sort === "short" ? a.wordCount - b.wordCount : 0;
      return order || (b.publishedAt || "").localeCompare(a.publishedAt || "") || b.number - a.number;
    });
  }, [articles, hubLevel, hubCategory, genre, length, hubStatus, completedIds, hubQuery, sort]);
  const queue = selected && !filtered.includes(selected) ? articles : filtered;
  const activeIdx = selected ? queue.findIndex((item) => item.id === selected.id) : -1;
  const nextArticle = activeIdx >= 0 ? queue[activeIdx + 1] : undefined;
  const dualSpreadActive = pcLayout && dualPage && spreadLayout.cardWidth >= 960 && spreadLayout.height >= 180;

  const holdSpreadSave = useRef(false);
  useEffect(() => {
    if (!article?.id) return;
    holdSpreadSave.current = true;
    const saved = Number(sessionStorage.getItem(`english:article-spread:${article.id}`) ?? "0");
    setSpreadPage(Number.isFinite(saved) ? Math.max(0, Math.floor(saved)) : 0);
  }, [article?.id]);
  useEffect(() => {
    if (!article?.id) return;
    if (holdSpreadSave.current) {
      holdSpreadSave.current = false;
      return;
    }
    sessionStorage.setItem(`english:article-spread:${article.id}`, String(spreadPage));
  }, [article?.id, spreadPage]);

  useDualPageSpread(
    dualPage && Boolean(selected),
    spreadCardRef,
    spreadViewportRef,
    spreadTrackRef,
    setSpreadLayout,
    setSpreadPage,
    `${article?.id ?? ""}:${fontIdx}:${immersive}:${showZh}:${cues.length}:${dualSpreadActive}`,
  );

  const turnSpread = useCallback((dir: "next" | "prev") => {
    setSpreadPage((page) => {
      if (dir === "next") return Math.min(spreadLayout.totalSpreads - 1, page + 1);
      return Math.max(0, page - 1);
    });
    setBookFlip({ dir, key: Date.now() });
  }, [spreadLayout.totalSpreads]);

  useEffect(() => {
    if (!bookFlip) return;
    const timer = window.setTimeout(() => setBookFlip(null), 380);
    return () => window.clearTimeout(timer);
  }, [bookFlip]);

  useEffect(() => {
    document.documentElement.classList.toggle("novel-immersive", immersive && viewMode === "player");
    return () => document.documentElement.classList.remove("novel-immersive");
  }, [immersive, viewMode]);

  const jumpToCue = useCallback((cue: ArticleCue) => {
    const el = audioRef.current;
    const index = cues.findIndex((item) => item.id === cue.id);
    if (index >= 0) {
      activeCueIndexRef.current = index;
      setActiveCueIndex(index);
    }
    autoScrollPausedRef.current = false;
    setManualScroll(false);
    if (!el) return;
    const nextTime = cue.startSec + 0.01;
    el.currentTime = nextTime;
    seekArmedRef.current = true;
    setSeekArmed(true);
    void el.play().catch(() => {});
  }, [cues]);

  const stepCue = useCallback((delta: -1 | 1) => {
    if (!cues.length) return;
    const base = activeCueIndexRef.current >= 0 ? activeCueIndexRef.current : 0;
    const target = cues[Math.max(0, Math.min(cues.length - 1, base + delta))];
    if (target) jumpToCue(target);
  }, [cues, jumpToCue]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (viewMode !== "player") return;
      if (event.key === "Escape" && immersive) {
        setImmersive(false);
        return;
      }
      if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        if (dualSpreadActive) {
          event.preventDefault();
          turnSpread(event.key === "ArrowRight" ? "next" : "prev");
        } else if (nudgeMediaTime(audioRef.current, event.key === "ArrowRight" ? 5 : -5)) {
          event.preventDefault();
        }
      } else if (event.key === "[") {
        event.preventDefault();
        stepCue(-1);
      } else if (event.key === "]") {
        event.preventDefault();
        stepCue(1);
      } else if (event.key === "s" || event.key === "S") {
        event.preventDefault();
        setSpeed((current) => {
          const next = nextPlaybackRate(current);
          saveArticleRate(next);
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewMode, dualSpreadActive, immersive, turnSpread, stepCue]);

  const dualStride = dualSpreadActive ? spreadGeometry(spreadLayout.width).stride : 0;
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

  function toggleCompleted(id: string) {
    const next = new Set(completedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCompletedIds(next);
    saveCompletedArticleIds(next);
  }

  function openArticle(meta: ArticleMeta) {
    flushPlaybackPosition();
    audioRef.current?.pause();
    setParams({ item: meta.id });
  }

  function backToLibrary() {
    flushPlaybackPosition();
    audioRef.current?.pause();
    setImmersive(false);
    setParams({});
  }

  onTimeRef.current = (time: number) => {
    if (selected && seekArmedRef.current) rememberPlaybackPosition(`article:${selected.id}`, time);
    if (!seekArmedRef.current || !cues.length) return;
    const loop = loopSentence ? lockedCue : null;
    const el = audioRef.current;
    if (loop && el && !el.hasAttribute("data-native-clock") && shouldRestartSentenceLoop(time, loop.startSec, loop.endSec, el.playbackRate)) {
      el.currentTime = loop.startSec + 0.01;
      void el.play().catch(() => {});
      return;
    }
    const index = findCueIndexAtTime(cues, time);
    if (index !== activeCueIndexRef.current) {
      activeCueIndexRef.current = index;
      setActiveCueIndex(index);
    }
  };

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      const el = audioRef.current;
      if (el && !document.hidden) onTimeRef.current(el.currentTime);
    }, loopSentence ? 40 : 100);
    return () => window.clearInterval(timer);
  }, [isPlaying, cues, loopSentence, lockedCue]);

  useBackgroundMedia({
    autoAdvance: true,
    nativePlaylist: () => articlePlaylist(queue, activeIdx),
    source: viewMode === "player" ? article?.audioUrl ?? "" : "",
    media: () => audioRef.current,
    track: article ? {
      title: article.title,
      route: `/articles?item=${encodeURIComponent(article.id)}`,
      progressKey: `article:${article.id}`,
      next: nextInQueue(queue, activeIdx, "/articles?item=", "article:", async (item) => (await loadArticle(item.file)).audioUrl),
    } : undefined,
    loop: loopSentence && lockedCue ? { start: lockedCue.startSec, end: lockedCue.endSec } : undefined,
    onComplete: () => { if (selected && !completedIds.has(selected.id)) toggleCompleted(selected.id); },
    onRestore: (state) => {
      setSpeed(state.rate);
      seekArmedRef.current = true;
      setSeekArmed(true);
      setIsPlaying(state.playing);
    },
  });

  function saveCue(cue: ArticleCue) {
    if (!selected) return;
    addUserChunk({
      en: cue.text,
      zh: cue.zh || "",
      context: `${selected.category} · ${selected.level} · ${selected.title}`,
      source: "article",
      sourceRef: selected.id,
      route: `/articles?item=${encodeURIComponent(selected.id)}`,
    });
  }

  if (viewMode === "hub") {
    const hasFilter = [hubLevel, hubCategory, hubStatus, genre, length].some(v => v !== "all");
    const visible = filtered.slice(0, hubLimit);
    const last = articles.find((item) => item.id === lastId) ?? null;
    const resetHubFilters = () => {
      setHubQuery("");
      setGenre("all");
      setLength("all");
      setHubLevel("all");
      setHubCategory("all");
      setHubStatus("all");
      setHubLimit(60);
      setArticleMobileFilterOpen(false);
    };
    const bumpHubLimit = () => setHubLimit(60);
    const extraFilters = ([
      ["体裁", genre, setGenre, articles.map(a => a.genre)],
      ["词数", length, setLength, articles.map(a => a.wordRange)],
    ] as const).map(([label, value, set, values]) => {
      const choices = [...new Set(values.filter(Boolean))].sort((a, b) => a!.localeCompare(b!, "zh-CN", { numeric: true }));
      return choices.length || value !== "all" ? <select key={label} aria-label={label} value={value}
        className="min-h-11 rounded-xl border border-border-sub bg-card px-2 text-sm md:min-h-9"
        onChange={e => { set(e.target.value); bumpHubLimit(); }}>
        <option value="all">全部{label}</option>
        {choices.map(v => <option key={v} value={v}>{v}</option>)}
      </select> : null;
    });

    return (
      <div className="container-page space-y-3 pb-8 zen-page-enter">
        <EnglishPageHeader
          c={c}
          title="每日文章"
          aside={<button className="min-h-11 px-2 text-sm font-medium text-accent" disabled={refreshing} onClick={() => void refresh(true)}>{refreshing ? "刷新中…" : "↻ 刷新"}</button>}
        />
        {last && (
          <Card c={c} hover className="p-3.5 sm:p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: c.accent }}>
                  <span>上次收听</span>
                  <span className="zen-tnum opacity-80">{last.category} · {last.level}</span>
                </div>
                <p className="mt-0.5 text-sm sm:text-base font-semibold truncate" style={{ color: c.fg }} lang="en">{last.title}</p>
              </div>
              <EnglishButton c={c} variant="primary" className="shrink-0" onClick={() => openArticle(last)}>
                继续收听 →
              </EnglishButton>
            </div>
          </Card>
        )}
        {loading && !articles.length ? (
          <div className="py-16 text-center text-sm" style={{ color: c.fgMuted }}>{error || "正在加载文章…"}</div>
        ) : (
          <div className="space-y-3.5 sm:space-y-4">
            <LibraryHubChrome
              c={c}
              searchLabel="搜索文章"
              reset={resetHubFilters}
              sort={<SortControl value={sort} options={articleSorts} onChange={id => { setSort(id); bumpHubLimit(); }} />}
              searchPlaceholder="搜索中英文标题、编号、类别或体裁"
              query={hubQuery}
              onQueryChange={(value) => { setHubQuery(value); bumpHubLimit(); }}
              searchAside={(
                <ArticleCategoryDropdown
                  c={c}
                  articles={articles}
                  category={hubCategory}
                  onCategory={(id) => { setHubCategory(id); bumpHubLimit(); }}
                />
              )}
              count={filtered.length}
              countUnit="篇"
              desktopFilters={(
                <>
                  {extraFilters}
                  <ArticleDesktopStatusChips
                    c={c}
                    status={hubStatus}
                    onStatus={(id) => { setHubStatus(id); bumpHubLimit(); }}
                  />
                  <span className="mx-0.5 h-4 w-px opacity-30" style={{ background: c.fgMuted }} aria-hidden="true" />
                  <ArticleDesktopLevelChips
                    c={c}
                    level={hubLevel}
                    onLevel={(id) => { setHubLevel(id); bumpHubLimit(); }}
                  />
                </>
              )}
              onMobileFilterOpen={setArticleMobileFilterOpen}
              mobileFilterOpen={articleMobileFilterOpen}
              mobileFilterDialog={(
                <ArticleMobileFilterSheet
                  c={c}
                  extraFilters={extraFilters}
                  open={articleMobileFilterOpen}
                  onClose={() => setArticleMobileFilterOpen(false)}
                  articles={articles}
                  level={hubLevel}
                  category={hubCategory}
                  status={hubStatus}
                  resultCount={filtered.length}
                  onLevel={(id) => { setHubLevel(id); bumpHubLimit(); }}
                  onCategory={(id) => { setHubCategory(id); bumpHubLimit(); }}
                  onStatus={(id) => { setHubStatus(id); bumpHubLimit(); }}
                  onReset={resetHubFilters}
                />
              )}
              activeChips={
                hasFilter ? (<>
                  {genre !== "all" && <ActiveFilterChip c={c} label={genre} onRemove={() => setGenre("all")} />}
                  {length !== "all" && <ActiveFilterChip c={c} label={length+" 词"} onRemove={() => setLength("all")} />}
                  <ArticleActiveFilterChips
                    c={c}
                    level={hubLevel}
                    category={hubCategory}
                    status={hubStatus}
                    onLevel={(id) => { setHubLevel(id); bumpHubLimit(); }}
                    onCategory={(id) => { setHubCategory(id); bumpHubLimit(); }}
                    onStatus={(id) => { setHubStatus(id); bumpHubLimit(); }}
                  />
                </>) : undefined
              }
            />
            {filtered.length === 0 ? (
              <Card c={c} className="py-14 text-center">
                <p className="text-sm" style={{ color: c.fgMuted }}>{error || (articles.length ? "没有匹配的文章" : "暂无已发布文章")}</p>
              </Card>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {visible.map((item) => {
                    const current = lastId === item.id;
                    const done = completedIds.has(item.id);
                    return (
                      <Card
                        key={item.id}
                        c={c}
                        hover
                        className={current ? "ring-2 ring-[var(--accent-primary)]/45" : ""}
                      >
                        <button
                          type="button"
                          onClick={() => openArticle(item)}
                          className="flex w-full items-center gap-2.5 p-3 text-left outline-none sm:gap-3 sm:p-3.5"
                        >
                          <span
                            className={`grid size-9 shrink-0 place-items-center rounded-lg text-xs font-medium tabular-nums sm:size-10 sm:rounded-xl sm:text-[13px] ${current ? "bg-accent text-[var(--accent-on-primary)]" : "bg-info-dim text-accent"}`}
                          >
                            {done ? <CheckIcon size={15} /> : String(item.number).padStart(3, "0")}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 text-sm font-medium leading-snug" lang="en" style={{ color: c.fg }}>
                              {item.title}
                            </span>
                            <span className="mt-1 block text-xs text-muted-fg">
                              {item.category}{item.genre && " · " + item.genre} · {item.level} · {formatArticleLength(item.durationSec)} · {item.wordCount} 词
                              {done ? " · 已完成" : ""}
                            </span>
                          </span>
                        </button>
                      </Card>
                    );
                  })}
                </div>
                <EnglishLoadMore c={c} shown={visible.length} total={filtered.length} onMore={() => setHubLimit((prev) => prev + 60)} />
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!selected) {
    return (
      <div className="py-20 text-center text-sm" style={{ color: c.fgMuted }}>
        {error || (loading ? "正在打开文章目录…" : "正在打开这一篇…")}
      </div>
    );
  }

  const seriesLabel = `${selected.category} · 难度 ${selected.level}`;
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
          runningRight={selected.title}
          onUserScroll={() => {
            if (activeCueIndex < 0) return;
            autoScrollPausedRef.current = true;
            setManualScroll(true);
          }}
          before={article?.audioUrl && (
            <audio
              key={article.id}
              ref={audioRef}
              preload={seekArmed || isPlaying ? "auto" : "metadata"}
              src={article.audioUrl}
              onLoadedMetadata={(event) => {
                const media = event.currentTarget;
                if (media.hasAttribute("data-native-clock") && !media.paused) return;
                media.playbackRate = speed;
                if (autoPlayNextRef.current) {
                  autoPlayNextRef.current = false;
                  media.currentTime = 0;
                  seekArmedRef.current = true;
                  setSeekArmed(true);
                  void media.play().catch(() => {});
                  return;
                }
                const saved = resumeAtRef.current;
                const duration = media.duration;
                if (saved > 1 && (!Number.isFinite(duration) || saved < duration - 1)) media.currentTime = saved;
              }}
              onTimeUpdate={(event) => onTimeRef.current(event.currentTarget.currentTime)}
              onSeeked={(event) => onTimeRef.current(event.currentTarget.currentTime)}
              onPlay={() => {
                seekArmedRef.current = true;
                setSeekArmed(true);
                setIsPlaying(true);
              }}
              onPause={() => setIsPlaying(false)}
              onEnded={(event) => {
                if (!completedIds.has(selected.id)) toggleCompleted(selected.id);
                if (sleepAfterTrack(event.currentTarget)) {
                  setIsPlaying(false);
                  return;
                }
                if (nextArticle) {
                  autoPlayNextRef.current = true;
                  openArticle(nextArticle);
                  return;
                }
                setIsPlaying(false);
              }}
              onError={() => setError("音频加载失败，请确认这篇文章的音频还在。")}
              className="hidden"
            />
          )}
          footer={!epLoading && (
            <BookSpreadFooter
              c={c}
              page={spreadPage}
              total={spreadLayout.totalSpreads}
              onPrev={() => turnSpread("prev")}
              onNext={() => (spreadPage < spreadLayout.totalSpreads - 1 ? turnSpread("next") : nextArticle && openArticle(nextArticle))}
              prevDisabled={spreadPage === 0}
              nextDisabled={spreadPage >= spreadLayout.totalSpreads - 1 && !nextArticle}
              nextLabel={spreadPage < spreadLayout.totalSpreads - 1 ? "下一页 →" : "下一篇 →"}
              nextSolid={spreadPage >= spreadLayout.totalSpreads - 1}
              centerExtra="折页"
              leftMark={`— ${spreadPage * 2 + 1} —`}
              rightMark={spreadLayout.numCols > spreadPage * 2 + 1 ? `— ${spreadPage * 2 + 2} —` : undefined}
            />
          )}
          dock={(
            <ReaderToolDock
              playbackActive={isPlaying || seekArmed}
              resumeFollow={manualScroll && activeCueIndex >= 0 ? () => {
                autoScrollPausedRef.current = false;
                setManualScroll(false);
                activeLineRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
              } : undefined}
              c={c}
              drawerOpen={toolsDrawerOpen}
              onDrawerOpenChange={setToolsDrawerOpen}
              drawerRef={toolsDrawerRef}
              boundsRef={spreadCardRef}
            >
              <ReaderToolButton c={c} label="返回文库" onClick={backToLibrary} />
              <ReaderToolButton
                c={c}
                label="双语"
                active={showZh}
                onClick={() => setShowZh((value) => {
                  const next = !value;
                  saveArticleShowZh(next);
                  return next;
                })}
              />
              <ReaderToolButton c={c} label="字号" onClick={() => setFontIdx((index) => (index + 1) % READING_FONT_SIZES.length)} />
              {pcLayout && (
                <ReaderToolButton
                  c={c}
                  label={dualPageLabel(dualPage, spreadLayout.cardWidth)}
                  active={dualPage}
                  onClick={() => setDualPage((value) => {
                    saveDualPagePreference(!value);
                    return !value;
                  })}
                />
              )}
              {article?.audioUrl && (
                <ReaderToolButton
                  c={c}
                  label={isPlaying ? "暂停" : seekArmed ? "继续" : "播放"}
                  active={isPlaying || seekArmed}
                  onClick={() => {
                    const media = audioRef.current;
                    if (!media) return;
                    if (media.paused) void media.play().catch(() => {});
                    else media.pause();
                  }}
                />
              )}
              {article?.audioUrl && (isPlaying || seekArmed) && (
                <ReaderToolButton
                  c={c}
                  label="停止"
                  onClick={() => {
                    const media = audioRef.current;
                    if (!media) return;
                    media.pause();
                    media.currentTime = 0;
                    seekArmedRef.current = false;
                    setSeekArmed(false);
                    setIsPlaying(false);
                    activeCueIndexRef.current = -1;
                    setActiveCueIndex(-1);
                    if (selected) rememberPlaybackPosition(`article:${selected.id}`, 0);
                  }}
                />
              )}
              {article?.audioUrl && (
                <ReaderToolButton
                  c={c}
                  label={`${speed === 1 ? "1.0" : speed}×`}
                  active={speed !== 1}
                  onClick={() => setSpeed((value) => {
                    const next = nextPlaybackRate(value);
                    saveArticleRate(next);
                    return next;
                  })}
                />
              )}
              {article?.audioUrl && (
                <ReaderToolButton
                  c={c}
                  label="单句循环"
                  active={loopSentence}
                  disabled={!seekArmed}
                  onClick={() => setLoopSentence((value) => {
                    const next = !value;
                    if (next) {
                      const cue = lockedCue ?? (activeCueIndex >= 0 ? cues[activeCueIndex] ?? null : null);
                      if (cue) setLockedCue(cue);
                    }
                    return next;
                  })}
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
            </ReaderToolDock>
          )}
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
                  title={selected.title}
                  subtitle={showZh ? selected.titleZh : undefined}
                  meta={`${article?.wordCount ?? selected.wordCount} 词 · ${formatArticleLength(article?.durationSec ?? selected.durationSec)} · ${activeIdx + 1}/${queue.length}`}
                />
              )}
              <ReaderBody immersive={immersive}>
                {cues.map((cue, index) => {
                  const active = (isPlaying || seekArmed) && index === activeCueIndex;
                  const gap = index > 0 && cue.paragraphIndex !== cues[index - 1].paragraphIndex;
                  return (
                    <div key={cue.id} className={gap ? "mt-5" : undefined}>
                      <ReaderCueLine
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
                        vocabMatcher={null}
                        vocabMastered={vocabMastered}
                        activeLineRef={active ? activeLineRef : undefined}
                        onActivate={() => jumpToCue(cue)}
                        onDoubleClick={() => saveCue(cue)}
                        onOpenVocab={openVocab}
                      />
                    </div>
                  );
                })}
              </ReaderBody>
              <ReaderEnd
                c={c}
                nextLabel={nextArticle ? `下一篇 · ${nextArticle.title}` : undefined}
                onNext={nextArticle ? () => openArticle(nextArticle) : undefined}
                doneText="已读完最后一篇"
              />
              {error && <p className="mt-6 text-sm" style={{ color: c.danger }}>{error}</p>}
            </>
          )}
        </ReaderBook>
      </ReaderStage>
    </>
  );
}
