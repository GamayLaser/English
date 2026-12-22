import { SortControl } from "../components/ui/SortControl";
import { matchesTerms, searchText } from "../components/ui/searchText";
import { useSavedView, useListPosition, useVisit } from "../features/navigation/studyHistory";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCadenceDismiss } from "../features/navigation/cadenceBackStack";
import type { VocabCategoryMeta, VocabEntry } from "@shared/schemas";
import { Button, Card, EmptyState, FilterChip, Modal, SearchField, ZenCheckbox } from "../components/ui";
import { LiaisonLegend, LiaisonText } from "../components/reading/LiaisonText";
import { loadLiaisonEnabled, saveLiaisonEnabled } from "../features/reading/liaison";
import { getHeadwordZh, loadMeaningZhMap, SHOW_VOCAB_ZH_KEY } from "../features/vocab/meaningZh";
import SelectDropdown from "../components/ui/SelectDropdown";
import { ChoiceTabs } from "../components/ui/ChoiceTabs";
import { addUserChunk } from "../features/chunks/chunksStore";
import { loadSentenceLearningStats } from "../features/english/learningStats";
import { markTodayModule } from "../features/persistence/todayActivity";
import { getBookmarkTranslation, getSentenceTranslation } from "../features/vocab/sentenceTranslations";
import type { ThemeColors } from "../types";
import {
  getCardImageUrl,
  getEntryMode,
  getCardsBaseUrl,
  loadAllVocabEntries,
  loadCategoryEntries,
  loadVocabIndex,
  loadVocabProgress,
  playVocabEntryAudio,
  preloadVocabEntryAudio,
  prefetchCardImage,
  saveVocabBookmarks,
  saveVocabMastered,
  speakVocabText,
  type VocabMode,
} from "../features/vocab/vocabStore";

const MODE_META: Record<
  VocabMode,
  { title: string; searchPlaceholder: string }
> = {
  word: {
    title: "单词",
    searchPlaceholder: "搜索单词、释义或例句",
  },
  phrase: {
    title: "短语",
    searchPlaceholder: "搜索短语、释义或例句",
  },
  sentence: {
    title: "句子",
    searchPlaceholder: "搜索句子、翻译或情境",
  },
};

const STATUS_FILTERS = [
  { id: "all", label: "全部" },
  { id: "unmastered", label: "未掌握" },
  { id: "bookmarked", label: "已收藏" },
  { id: "mastered", label: "已掌握" },
] as const;

const PAGE_BATCH_SIZE = 48;

/** 100 分制难度分段，与 scripts/vocab-clean-and-score.py 的 band() 一致。 */
const DIFFICULTY_FILTERS = [
  { id: "all", label: "全部难度", min: 1, max: 100 },
  { id: "入门", label: "入门 1–25", min: 1, max: 25 },
  { id: "基础", label: "基础 26–50", min: 26, max: 50 },
  { id: "进阶", label: "进阶 51–75", min: 51, max: 75 },
  { id: "高阶", label: "高阶 76–100", min: 76, max: 100 },
] as const;

const alphabet = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const byCategory = new Intl.Collator("zh-CN", { numeric: true });
const SORT_OPTIONS = [
  { id: "original", label: "原始顺序" },
  { id: "alpha", label: "字母 A–Z" },
  { id: "difficulty", label: "由易到难" },
  { id: "category", label: "分类" },
] as const;

type VocabSortId = (typeof SORT_OPTIONS)[number]["id"];

function sortVocabEntries(
  items: VocabEntry[],
  sortBy: VocabSortId,
  categoryNameById: Map<string, string>,
  mode: VocabMode,
) {
  if (sortBy === "original") return items;
  const list = [...items];
  list.sort((a, b) => {
    if (sortBy === "difficulty") {
      const sa = a.difficultyScore ?? 999;
      const sb = b.difficultyScore ?? 999;
      if (sa !== sb) return sa - sb;
    } else if (sortBy === "category") {
      const label = (item: VocabEntry) =>
        mode === "sentence"
          ? item.topic || ""
          : item.topic || categoryNameById.get(item.category) || item.category || "";
      const cmp = byCategory.compare(label(a), label(b));
      if (cmp) return cmp;
    }
    return alphabet.compare(a.word, b.word);
  });
  return list;
}

function DifficultyBadge({ score }: { score?: number }) {
  if (typeof score !== "number") return null;
  return (
    <span className="vocab-difficulty-tag zen-tnum" title={"难度分 " + score + " / 100"}>
      难度 {score}
    </span>
  );
}

type CategoryOption = { value: string; label: string; count?: number };
type CategoryOptionGroup = { label: string; options: CategoryOption[] };

/** 单词 / 词组主题：按学习用途重新划分为 6 组，覆盖全部词库分类。 */
const CATEGORY_THEME_IDS: Array<{ label: string; ids: string[] }> = [
  {
    label: "高频动作与表达",
    ids: [
      "daily-routines", "body-actions", "everyday-actions", "hands-tasks", "home-housework",
      "cooking-actions", "communication-verbs", "digital-actions", "core-verbs", "verb-combinations",
      "verb-patterns", "organising-phrases", "linking-adverbs", "situation-phrases", "language-learning",
    ],
  },
  {
    label: "情景 · 社交短语",
    ids: [
      "travel-phrases", "everyday-phrases", "scene-phrases", "meal-shopping-phrases", "social-phrases",
      "health-phrases", "time-phrases", "adjective-phrases", "reference-comparison", "question-patterns",
      "reference-quantity", "manner-degree", "people-descriptions", "feelings", "condition-state",
    ],
  },
  {
    label: "人物 · 工作 · 概念",
    ids: [
      "body-parts", "people-family", "jobs", "personal-info", "personal-care", "ideas-concepts",
      "work-business", "general-nouns", "healthcare-items", "sports-hobbies", "celebrations",
    ],
  },
  {
    label: "家居 · 出行 · 自然",
    ids: [
      "home-rooms", "household-items", "kitchen-items", "clothes", "town-places", "transport",
      "travel-facilities", "geography", "nature-weather", "animals", "materials", "food-items",
      "drinks-dining", "restaurant", "money-shopping",
    ],
  },
  {
    label: "描述 · 时间 · 空间",
    ids: [
      "size-quality", "food-taste", "colors-shapes", "weather-conditions", "prepositions-place",
      "prepositions-movement", "place-expressions", "order-quantity", "time-day", "week-seasons",
      "months-calendar", "time-frequency", "tools-measurement", "school-office", "technology",
      "objects-parts", "relation-words",
    ],
  },
  {
    label: "行业专项（外贸 / 美容）",
    ids: [
      "trade-sales", "trade-orders", "trade-shipping", "trade-quality", "trade-phrases",
      "beauty-devices", "beauty-skin", "beauty-components", "beauty-parameters", "beauty-phrases",
      "beauty-applications", "beauty-hair", "beauty-body", "beauty-facial", "beauty-consultation",
    ],
  },
];

function cleanTopicLabel(topic: string): string {
  return topic.replace(/^Ch\d+-\d+\s*/i, "").trim() || topic;
}

function groupSentenceTopics(topics: string[], order: string[] = []): CategoryOptionGroup[] {
  if (!topics.length) return [];
  const rank = (topic: string) => {
    const i = order.indexOf(topic);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const sorted = [...topics].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "zh-CN"));
  return [{ label: "生活场景", options: sorted.map((topic) => ({ value: topic, label: cleanTopicLabel(topic) })) }];
}

/** 主题下拉卡片：分组、可搜索、点击外部/Esc 关闭。 */
function CategoryDropdown({
  c,
  value,
  allValue,
  allLabel,
  groups,
  onChange,
}: {
  c: ThemeColors;
  value: string;
  allValue: string;
  allLabel: string;
  groups: CategoryOptionGroup[];
  onChange: (value: string) => void;
}) {
  return <SelectDropdown c={c} value={value} onChange={onChange}
    ariaLabel={allValue ? "选择主题" : "选择情境"} searchable searchPlaceholder="搜索分类…"
    align="right" className="w-full sm:w-[228px]" options={[
      {value:allValue,label:allLabel},
      ...groups.flatMap(group => group.options.map(option=>({
        ...option, group:group.label, hint:option.count?.toString(), keywords:option.value,
      }))),
    ]} />;
}

function SpeakerSvg({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
    </svg>
  );
}

function BookmarkSvg({ filled }: { filled: boolean }) {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2">
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

function MasteredSvg() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}

const HighlightedSentence = memo(function HighlightedSentence({ sentence, word }: { sentence: string; word: string }) {
  const parts = useMemo(() => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!escaped) return null;
    const regex = new RegExp(`(\\b${escaped}\\b)`, "gi");
    return sentence.split(regex);
  }, [sentence, word]);
  if (!parts) return <>{sentence}</>;
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? <mark key={i}>{part}</mark> : <span key={i}>{part}</span>,
      )}
    </>
  );
});

const VocabCardItem = memo(function VocabCardItem({
  item,
  cdnBaseUrl,
  isBookmarked,
  isMastered,
  onToggleBookmark,
  onToggleMastered,
  showZh,
  meaningMap,
}: {
  item: VocabEntry;
  cdnBaseUrl: string;
  isBookmarked: boolean;
  isMastered: boolean;
  onToggleBookmark: (id: string) => void;
  onToggleMastered: (id: string) => void;
  showZh?: boolean;
  meaningMap?: Record<string, string>;
}) {
  const gloss = /^Oxford\b/i.test(item.definition.trim()) ? "" : item.definition.trim();
  const headwordZh = showZh ? getHeadwordZh(item, meaningMap) : "";
  return (
    <article className="vocab-card">
      <div className="vocab-card-header">
        <span className="vocab-card-tags">
          <DifficultyBadge score={item.difficultyScore} />
        </span>
        <div className="vocab-card-actions">
          <button
            type="button"
            className={`vocab-action-btn ${isBookmarked ? "bookmarked" : ""}`}
            onClick={() => onToggleBookmark(item.id)}
            title={isBookmarked ? "取消收藏" : "收藏卡片"}
            aria-label="收藏卡片"
          >
            <BookmarkSvg filled={isBookmarked} />
          </button>
          <button
            type="button"
            className={`vocab-action-btn ${isMastered ? "mastered" : ""}`}
            onClick={() => onToggleMastered(item.id)}
            title={isMastered ? "取消掌握" : "标记为已掌握"}
            aria-label="标记掌握"
          >
            <MasteredSvg />
          </button>
        </div>
      </div>

      {item.entryType !== "sentence" && (
        <button
          type="button"
          className="vocab-illustration-frame"
          onClick={() => speakVocabText(item.word, 1)}
          title="点击图片朗读"
          aria-label={`朗读 ${item.word}`}
        >
          <div className="vocab-img-wrapper">
            <img
              src={getCardImageUrl(item, cdnBaseUrl)}
              alt={item.word}
              loading="lazy"
              decoding="async"
              className="vocab-card-img"
            />
          </div>
        </button>
      )}

      <div className="vocab-card-body">
        <div className="vocab-word-row">
          <h3 className="vocab-word-text" lang="en">
            {item.word}
          </h3>
          <button
            type="button"
            className="vocab-audio-btn"
            onClick={() => speakVocabText(item.word, 1)}
            aria-label="朗读单词"
            title="朗读单词"
          >
            <SpeakerSvg size={16} />
          </button>
        </div>

        <div className="vocab-meaning-row">
          {item.pos && <span className="vocab-pos-tag">{item.pos}</span>}
          {showZh && headwordZh ? (
            <span className="vocab-meaning-text" lang="zh">{headwordZh}</span>
          ) : !showZh && gloss ? (
            <span className="vocab-meaning-text" lang="en">{gloss}</span>
          ) : showZh ? (
            <span className="vocab-meaning-text opacity-60" lang="zh">暂无译文</span>
          ) : null}
        </div>

        {item.sentence && (
          <div className="vocab-example-box">
            <div className="vocab-example-en" lang="en">
              <span>
                <HighlightedSentence sentence={item.sentence} word={item.word} />
              </span>
              <button
                type="button"
                className="vocab-sentence-audio-btn"
                onClick={() => speakVocabText(item.sentence || item.word, 1)}
                title="朗读例句"
                aria-label="朗读例句"
              >
                <SpeakerSvg size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
});

const SentenceCardItem = memo(function SentenceCardItem({
  item,
  attemptCount,
  isBookmarked,
  isMastered,
  showZh,
  showLiaison,
  onToggleBookmark,
  onToggleMastered,
}: {
  item: VocabEntry;
  attemptCount: number;
  isBookmarked: boolean;
  isMastered: boolean;
  showZh: boolean;
  showLiaison: boolean;
  onToggleBookmark: (id: string) => void;
  onToggleMastered: (id: string) => void;
}) {
  const translation = getSentenceTranslation(item);
  return (
    <article className="sentence-card">
      <h3 className="sentence-target" lang="en">
        {showLiaison ? <LiaisonText text={item.word} /> : item.word}
      </h3>
      {showZh && translation && (
        <p className="sentence-definition" lang="zh-CN">{translation}</p>
      )}
      <div className="sentence-tools">
        <DifficultyBadge score={item.difficultyScore} />
        <span
          className="rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums shrink-0"
          style={{
            background: attemptCount > 0 ? "var(--accent-dim)" : "var(--input-bg, rgba(128,128,128,0.12))",
            color: attemptCount > 0 ? "var(--accent-primary)" : "var(--fg-muted)",
          }}
          title={"翻译训练已练习 " + attemptCount + " 次"}
        >
          练 {attemptCount} 次
        </span>
        <button
          type="button"
          className="vocab-audio-btn relative"
          onPointerDown={() => {
            if (item.audioUrl) preloadVocabEntryAudio(item);
          }}
          onClick={() => playVocabEntryAudio(item, 1)}
          aria-label={item.audioUrl ? "朗读句子（真人原声）" : "朗读句子（浏览器语音）"}
          title={item.audioUrl ? "真人原声朗读" : "浏览器语音朗读"}
        >
          <SpeakerSvg size={15} />
          {!item.audioUrl && (
            <span
              className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-emerald-500 ring-1 ring-white/80"
              aria-hidden="true"
            />
          )}
        </button>
        <button
          type="button"
          className={"vocab-action-btn " + (isBookmarked ? "bookmarked" : "")}
          onClick={() => onToggleBookmark(item.id)}
          title="收藏"
        >
          <BookmarkSvg filled={isBookmarked} />
        </button>
        <button
          type="button"
          className={"vocab-action-btn " + (isMastered ? "mastered" : "")}
          onClick={() => onToggleMastered(item.id)}
          title="标记掌握"
        >
          <MasteredSvg />
        </button>
      </div>
    </article>
  );
});

export default function CardsPage({ mode, c }: { mode: VocabMode; c: ThemeColors }) {
  const meta = MODE_META[mode];
  const [categories, setCategories] = useState<VocabCategoryMeta[]>([]);
  const [entries, setEntries] = useState<VocabEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [showLiaison, setShowLiaison] = useState(loadLiaisonEnabled);
  const cdnBaseUrl = getCardsBaseUrl();
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  const [currentCategory, setCurrentCategory] = useSavedView<string>(mode + ":currentCategory", mode === "sentence" ? "sentences" : "all");
  const [sentenceStats, setSentenceStats] = useState(() =>
    mode === "sentence" ? loadSentenceLearningStats() : {},
  );

  useEffect(() => {
    if (mode !== "sentence") return;
    const refresh = () => setSentenceStats(loadSentenceLearningStats());
    refresh();
    window.addEventListener("workspace:stats-updated", refresh);
    return () => window.removeEventListener("workspace:stats-updated", refresh);
  }, [mode]);
  const [searchQuery, setSearchQuery] = useSavedView(mode + ":searchQuery", "");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [sentenceTopic, setSentenceTopic] = useSavedView(mode + ":sentenceTopic", "");
  const [activeFilter, setActiveFilter] = useSavedView(mode + ":activeFilter", "all");
  const [difficultyFilter, setDifficultyFilter] = useSavedView<(typeof DIFFICULTY_FILTERS)[number]["id"]>(mode + ":difficultyFilter", "all");
  const defaultSort = mode === "sentence" ? "original" : "difficulty";
  const [sortBy, setSortBy] = useSavedView<VocabSortId>(mode + ":sortBy", defaultSort);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [showZh, setShowZh] = useSavedView(SHOW_VOCAB_ZH_KEY, false);
  const [meaningMap, setMeaningMap] = useState<Record<string, string>>({});
  useEffect(() => {
    if (mode === "word" || mode === "phrase") void loadMeaningZhMap().then(setMeaningMap);
  }, [mode]);
  useCadenceDismiss(mobileFilterOpen, () => setMobileFilterOpen(false));
  const [visibleLimit, setVisibleLimit] = useSavedView(mode + ":visibleLimit", PAGE_BATCH_SIZE);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const initial = useMemo(() => loadVocabProgress(), []);
  const [bookmarked, setBookmarked] = useState<Set<string>>(initial.bookmarked);
  const [mastered, setMastered] = useState<Set<string>>(initial.mastered);

  const [flashcardOpen, setFlashcardOpen] = useState(false);
  const [flashcardIndex, setFlashcardIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [shuffledOrder, setShuffledOrder] = useState<VocabEntry[] | null>(null);

  useEffect(() => {
    setLoadError(false);
    loadVocabIndex().then(setCategories).catch(() => { setLoadError(true); setLoading(false); });
  }, [retry]);

  useVisit("/" + mode + "s", ({word:"单词",phrase:"短语",sentence:"句子"})[mode]);
  useListPosition(mode, !loading && entries.length > 0);
  const filterMounted = useRef(false);
  const defaultCategory = mode === "sentence" ? "sentences" : "all";
  const filterCount = [activeFilter !== "all", difficultyFilter !== "all", !!sentenceTopic, currentCategory !== defaultCategory].filter(Boolean).length;
  function resetFilters() {
    setSearchQuery("");
    setActiveFilter("all");
    setDifficultyFilter("all");
    setCurrentCategory(defaultCategory);
    setSentenceTopic("");
    setVisibleLimit(PAGE_BATCH_SIZE);
  }

  useEffect(() => {
    if (!categories.length) return;
    let active = true;
    setLoading(true);
    setLoadError(false);
    // A complete catalog makes counts, sort and the first flashcard stable on first paint.
    const task = currentCategory === "all" ? loadAllVocabEntries(categories) : loadCategoryEntries(currentCategory);
    task.then(list => { if (active) setEntries(list); })
      .catch(() => { if (active) { setEntries([]); setLoadError(true); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [categories, currentCategory, retry]);

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) map.set(cat.id, cat.nameZh || cat.nameEn);
    return map;
  }, [categories]);

  const categoryGroups = useMemo<CategoryOptionGroup[]>(() => {
    const filtered = categories.filter((cat) => {
      if (mode === "sentence" && cat.group !== "sentence") return false;
      if (mode !== "sentence" && cat.group === "sentence") return false;
      return true;
    });
    const modeCount = (cat: VocabCategoryMeta) =>
      mode === "word" ? cat.wordCount : mode === "phrase" ? cat.phraseCount : cat.sentenceCount;
    // 新数据带 theme：按数据里的主题分组，只列出当前模式（单词/词组）下有内容的分类，避免点进去是空的。
    if (filtered.some((cat) => cat.theme)) {
      const themes = new Map<string, { label: string; order: number; options: CategoryOption[] }>();
      for (const cat of filtered) {
        const count = modeCount(cat) ?? cat.count;
        if (!count) continue;
        const key = cat.theme || "other";
        const order = cat.themeOrder ?? Number.MAX_SAFE_INTEGER;
        const group = themes.get(key) ?? { label: cat.themeLabel || "其他", order, options: [] };
        group.order = Math.min(group.order, order);
        group.options.push({ value: cat.id, label: cat.nameZh || cat.nameEn, count });
        themes.set(key, group);
      }
      return [...themes.values()]
        .sort((a, b) => a.order - b.order)
        .map(({ label, options }) => ({ label, options }));
    }
    const byId = new Map(filtered.map((cat) => [cat.id, cat]));
    return CATEGORY_THEME_IDS.map((theme) => ({
      label: theme.label,
      options: theme.ids
        .map((id) => byId.get(id))
        .filter((cat): cat is VocabCategoryMeta => Boolean(cat))
        .map((cat) => ({ value: cat.id, label: cat.nameEn, count: cat.count })),
    })).filter((group) => group.options.length > 0);
  }, [categories, mode]);

  const categoryTotal = useMemo(
    () => categoryGroups.reduce((sum, group) => sum + group.options.length, 0),
    [categoryGroups],
  );

  const sentenceTopics = useMemo(() => {
    const set = new Set<string>();
    for (const item of entries) {
      if (item.entryType === "sentence" && item.topic) set.add(item.topic);
    }
    return [...set];
  }, [entries]);

  const sentenceSceneOrder = useMemo(
    () => categories.find((cat) => cat.group === "sentence")?.scenes ?? [],
    [categories],
  );
  const sentenceTopicGroups = useMemo(
    () => groupSentenceTopics(sentenceTopics, sentenceSceneOrder),
    [sentenceTopics, sentenceSceneOrder],
  );

  const ordered = useMemo(() => {
    const pool = entries.filter(item => getEntryMode(item) === mode);
    return sortVocabEntries(pool, sortBy, categoryNameById, mode);
  }, [entries, mode, sortBy, categoryNameById]);
  const searchIndex = useMemo(() => new WeakMap<VocabEntry, { word: string; text: string }>(), [entries, meaningMap]);
  const filteredCards = useMemo(() => {
    const q = searchText(deferredSearchQuery);
    const band = DIFFICULTY_FILTERS.find(option => option.id === difficultyFilter);
    const exact: VocabEntry[] = [], prefix: VocabEntry[] = [], rest: VocabEntry[] = [];
    for (const item of ordered) {
      if (mode === "sentence" && sentenceTopic && item.topic !== sentenceTopic) continue;
      if (difficultyFilter !== "all" && band && (item.difficultyScore == null ||
          item.difficultyScore < band.min || item.difficultyScore > band.max)) continue;
      if (activeFilter === "bookmarked" && !bookmarked.has(item.id)) continue;
      if (activeFilter === "mastered" && !mastered.has(item.id)) continue;
      if (activeFilter === "unmastered" && mastered.has(item.id)) continue;
      if (!q) { rest.push(item); continue; }
      let normalized = searchIndex.get(item);
      if (!normalized) {
        const word = searchText(item.word);
        normalized = {word, text:searchText([word, item.definition, getHeadwordZh(item, meaningMap),
          getSentenceTranslation(item), item.topic, item.sentence, item.pattern, categoryNameById.get(item.category)].join(" "))};
        searchIndex.set(item, normalized);
      }
      if (normalized.word === q) exact.push(item);
      else if (normalized.word.startsWith(q)) prefix.push(item);
      else if (matchesTerms(normalized.text, q)) rest.push(item);
    }
    return q ? exact.concat(prefix, rest) : rest;
  }, [ordered, mode, sentenceTopic, activeFilter, difficultyFilter, bookmarked, mastered, deferredSearchQuery, searchIndex, meaningMap, categoryNameById]);
  const sortedCards = filteredCards;

  useEffect(() => {
    if (filterMounted.current) setVisibleLimit(PAGE_BATCH_SIZE);
    filterMounted.current = true;
  }, [mode, currentCategory, activeFilter, difficultyFilter, deferredSearchQuery, sentenceTopic, sortBy]);

  const visibleCards = useMemo(
    () => sortedCards.slice(0, visibleLimit),
    [sortedCards, visibleLimit],
  );

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || visibleLimit >= sortedCards.length) return;
    const observer = new IntersectionObserver(
      (obs) => {
        if (obs[0]?.isIntersecting) {
          setVisibleLimit((prev) => Math.min(sortedCards.length, prev + PAGE_BATCH_SIZE));
        }
      },
      { rootMargin: "320px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visibleLimit, sortedCards.length]);

  const toggleBookmark = useCallback((id: string) => {
    const next = new Set(loadVocabProgress().bookmarked);
    const adding = !next.has(id);
    if (adding) next.add(id);
    else next.delete(id);
    setBookmarked(next);
    saveVocabBookmarks(next);
    if (adding) {
      const found = entries.find((e) => e.id === id);
      if (found) {
        addUserChunk({
          en: found.word,
          zh: getBookmarkTranslation(found),
          context: found.sentence || undefined,
          source: "card",
        });
      }
    }
  }, [entries]);

  const toggleMastered = useCallback((id: string) => {
    markTodayModule("vocab");
    const next = new Set(loadVocabProgress().mastered);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setMastered(next);
    saveVocabMastered(next);
  }, []);

  const flashcardList = shuffledOrder ?? sortedCards;
  const activeFlashcard = flashcardList[flashcardIndex] ?? null;

  useEffect(() => {
    if (!flashcardOpen) return;
    const nextCard = flashcardList[flashcardIndex + 1];
    if (nextCard) prefetchCardImage(nextCard, cdnBaseUrl);
  }, [flashcardOpen, flashcardIndex, flashcardList, cdnBaseUrl]);

  useCadenceDismiss(flashcardOpen, () => setFlashcardOpen(false));

  useEffect(() => {
    if (!flashcardOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFlashcardOpen(false);
      else if (e.key === " ") {
        e.preventDefault();
        setIsFlipped((f) => !f);
      } else if (e.key === "ArrowRight") {
        setIsFlipped(false);
        setFlashcardIndex((i) => Math.min(flashcardList.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        setIsFlipped(false);
        setFlashcardIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flashcardOpen, flashcardList.length]);

  const openFlashcards = () => {
    if (!filteredCards.length) return;
    setShuffledOrder(null);
    setFlashcardIndex(0);
    setIsFlipped(false);
    setFlashcardOpen(true);
  };

  const shuffleFlashcards = () => {
    const copy = [...filteredCards];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    setShuffledOrder(copy);
    setFlashcardIndex(0);
    setIsFlipped(false);
  };

  return (
    <div className="space-y-3.5 sm:space-y-4 pb-8 zen-page-enter">
      <div className="space-y-3 sm:space-y-4">
        {/* Compact Top Controls */}
        <Card c={c} wash={c.accentDim}>
          <div className="p-3 sm:p-4 space-y-2.5 sm:space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg sm:text-xl font-bold tracking-tight" style={{ color: c.fg, fontFamily: "var(--font-serif)" }}>
                {meta.title}
              </h2>
              <Button
                c={c}
                variant="primary"
                onClick={openFlashcards}
                disabled={!filteredCards.length}
                className="shrink-0 h-8 sm:h-9 px-3 text-xs sm:text-[13px]"
              >
                翻卡练习 ({filteredCards.length})
              </Button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 sm:gap-2.5 items-stretch sm:items-center">
              <div className="flex-1 min-w-0">
                <SearchField
                  c={c}
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder={meta.searchPlaceholder}
                  label={"搜索" + meta.title}
                />
              </div>
              <div className="shrink-0">
                {mode !== "sentence" ? (
                  <CategoryDropdown
                    c={c}
                    value={currentCategory}
                    allValue="all"
                    allLabel={`全部主题 (${categoryTotal})`}
                    groups={categoryGroups}
                    onChange={setCurrentCategory}
                  />
                ) : sentenceTopicGroups.length > 0 ? (
                  <CategoryDropdown
                    c={c}
                    value={sentenceTopic}
                    allValue=""
                    allLabel={`全部情境 (${sentenceTopics.length})`}
                    groups={sentenceTopicGroups}
                    onChange={setSentenceTopic}
                  />
                ) : null}
              </div>
            </div>
            {mode === "sentence" && categories.filter((cat) => cat.group === "sentence").length > 1 && (
              <ChoiceTabs ariaLabel="句子库切换" value={currentCategory}
                tabs={categories.filter(cat=>cat.group==="sentence").map(cat=>({id:cat.id,label:(cat.nameZh || cat.nameEn) + " " + cat.count}))}
                onChange={id=>{setCurrentCategory(id);setSentenceTopic("");setVisibleLimit(PAGE_BATCH_SIZE);}} />
            )}
          </div>
        </Card>

        {/* Status Filter & Count Bar — desktop chips; mobile opens a filter sheet */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="hidden md:flex flex-wrap items-center gap-1.5">
            {STATUS_FILTERS.map((chip) => (
              <FilterChip
                key={chip.id}
                c={c}
                compact
                active={activeFilter === chip.id}
                onClick={() => setActiveFilter(chip.id)}
              >
                {chip.label}
              </FilterChip>
            ))}
            <span className="mx-0.5 h-4 w-px opacity-30" style={{ background: c.fgMuted }} aria-hidden="true" />
            {DIFFICULTY_FILTERS.map((option) => (
              <FilterChip
                key={option.id}
                c={c}
                compact
                active={difficultyFilter === option.id}
                onClick={() => setDifficultyFilter(option.id)}
              >
                {option.label}
              </FilterChip>
            ))}
            <span className="mx-0.5 h-4 w-px opacity-30" style={{ background: c.fgMuted }} aria-hidden="true" />
            <SortControl value={sortBy} options={SORT_OPTIONS} onChange={setSortBy} />
          </div>
          <p role="status" className="text-xs sm:text-sm zen-tnum md:hidden" style={{ color: c.fgMuted }}>
            {filteredCards.length} 张
          </p>
          <div className="flex items-center gap-2">
            {mode === "sentence" && (
              <label className="flex shrink-0 items-center gap-2 text-xs font-medium" style={{ color: c.fgMuted }}>
                连读
                <ZenCheckbox
                  checked={showLiaison}
                  aria-label="显示连读标记"
                  onChange={(next) => {
                    setShowLiaison(next);
                    saveLiaisonEnabled(next);
                  }}
                />
              </label>
            )}
            <label className="flex shrink-0 items-center gap-2 text-xs font-medium" style={{ color: c.fgMuted }}>
              显示中文
              <ZenCheckbox checked={showZh} aria-label="显示中文释义" onChange={setShowZh} />
            </label>
            <p className="hidden text-xs sm:text-sm zen-tnum md:block" style={{ color: c.fgMuted }}>
              {filteredCards.length} 张
            </p>
            <Button
              c={c}
              variant="secondary"
              className="min-h-11 px-3 text-sm md:hidden"
              onClick={() => setMobileFilterOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={mobileFilterOpen}
            >
              筛选{filterCount ? " · " + filterCount : ""}
            </Button>
          </div>
        </div>
        {mode === "sentence" && showLiaison && (
          <div className="mt-1">
            <LiaisonLegend />
          </div>
        )}

        {/* Active filters as removable chips */}
        {(filterCount > 0 || sortBy !== defaultSort || searchQuery.trim()) && (
          <div className="flex flex-wrap items-center gap-1.5 px-0.5" aria-label="当前筛选">
            {activeFilter !== "all" && (
              <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setActiveFilter("all")}>
                {STATUS_FILTERS.find((item) => item.id === activeFilter)?.label ?? activeFilter} <span aria-hidden="true">×</span>
              </button>
            )}
            {difficultyFilter !== "all" && (
              <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setDifficultyFilter("all")}>
                {DIFFICULTY_FILTERS.find((item) => item.id === difficultyFilter)?.label ?? difficultyFilter} <span aria-hidden="true">×</span>
              </button>
            )}
            {sentenceTopic && (
              <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setSentenceTopic("")}>
                {sentenceTopic} <span aria-hidden="true">×</span>
              </button>
            )}
            {currentCategory !== defaultCategory && (
              <button type="button" className="min-h-10 rounded-xl bg-info-dim px-2.5 text-xs text-accent"
                onClick={() => setCurrentCategory(defaultCategory)}>{categoryNameById.get(currentCategory) || currentCategory} ×</button>
            )}
            {(filterCount > 0 || searchQuery.trim()) && <button className="min-h-10 px-2 text-xs font-medium text-accent" onClick={resetFilters}>清空条件</button>}
            {sortBy !== defaultSort && (
              <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setSortBy(defaultSort)}>
                {SORT_OPTIONS.find((item) => item.id === sortBy)?.label ?? sortBy} <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
        )}

        {/* Cards Viewport */}
        {loading ? (
          <div className="py-20 text-center type-secondary" style={{ color: c.fgMuted }}>
            正在加载词卡…
          </div>
        ) : loadError ? (
          <EmptyState c={c} title="词卡加载失败" description="请检查网络后重试。" action={<Button c={c} onClick={() => setRetry(n => n+1)}>重试</Button>} />
        ) : filteredCards.length === 0 ? (
          <EmptyState
            c={c}
            title="没有找到匹配的卡片"
            description="试试调整关键词，或清除当前筛选条件。"
            action={
              <Button
                c={c}
                variant="secondary"
                onClick={resetFilters}
              >
                查看全部
              </Button>
            }
          />
        ) : mode === "sentence" ? (
          <div className="sentence-list">
            {visibleCards.map((item) => (
              <SentenceCardItem
                key={item.id}
                item={item}
                attemptCount={sentenceStats[item.id]?.attemptCount ?? 0}
                isBookmarked={bookmarked.has(item.id)}
                isMastered={mastered.has(item.id)}
                showZh={showZh}
                showLiaison={showLiaison}
                onToggleBookmark={toggleBookmark}
                onToggleMastered={toggleMastered}
              />
            ))}
          </div>
        ) : (
          <div className="vocab-cards-grid">
            {visibleCards.map((item) => (
              <VocabCardItem
                key={item.id}
                item={item}
                cdnBaseUrl={cdnBaseUrl}
                isBookmarked={bookmarked.has(item.id)}
                isMastered={mastered.has(item.id)}
                onToggleBookmark={toggleBookmark}
                onToggleMastered={toggleMastered}
                showZh={showZh}
                meaningMap={meaningMap}
              />
            ))}
          </div>
        )}

        {visibleLimit < sortedCards.length && (
          <div ref={loadMoreRef} className="py-6 text-center">
            <Button
              c={c}
              variant="secondary"
              onClick={() =>
                setVisibleLimit((prev) => Math.min(sortedCards.length, prev + PAGE_BATCH_SIZE))
              }
            >
              加载更多（已显示 {visibleCards.length} / {sortedCards.length}）
            </Button>
          </div>
        )}
      </div>

      {mobileFilterOpen && typeof document !== "undefined" && createPortal(
        <>
          <div className="fixed inset-0 z-[55] md:hidden" style={{ background: "rgba(15,23,42,0.45)" }} onClick={() => setMobileFilterOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="筛选词卡"
            className="fixed inset-x-0 bottom-0 z-[60] md:hidden rounded-t-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
            style={{ background: c.card, color: c.fg, borderTop: `1px solid ${c.border}` }}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full opacity-30" style={{ background: c.fgMuted }} />
            <div className="flex items-center justify-between gap-3 mb-4">
              <h3 className="text-base font-semibold">筛选</h3>
              <button type="button" className="min-h-10 px-2 text-sm font-medium cursor-pointer" style={{ color: c.accent }} onClick={() => setMobileFilterOpen(false)}>完成</button>
            </div>
            <div className="space-y-4">
              <div>
                <p className="mb-2 text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>掌握状态</p>
                <div className="flex flex-wrap gap-2">
                  {STATUS_FILTERS.map((chip) => (
                    <FilterChip
                      key={chip.id}
                      c={c}
                      active={activeFilter === chip.id}
                      onClick={() => setActiveFilter(chip.id)}
                    >
                      {chip.label}
                    </FilterChip>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>难度</p>
                <div className="flex flex-wrap gap-2">
                  {DIFFICULTY_FILTERS.map((option) => (
                    <FilterChip
                      key={option.id}
                      c={c}
                      active={difficultyFilter === option.id}
                      onClick={() => setDifficultyFilter(option.id)}
                    >
                      {option.label}
                    </FilterChip>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>排序</p>
                <div className="flex flex-wrap gap-2">
                  {SORT_OPTIONS.map((option) => (
                    <FilterChip
                      key={option.id}
                      c={c}
                      active={sortBy === option.id}
                      onClick={() => setSortBy(option.id)}
                    >
                      {option.label}
                    </FilterChip>
                  ))}
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <Button
                  c={c}
                  variant="ghost"
                  className="flex-1 min-h-11"
                  onClick={resetFilters}
                >
                  重置筛选
                </Button>
                <Button c={c} variant="primary" className="flex-1 min-h-11" onClick={() => setMobileFilterOpen(false)}>
                  查看 {filteredCards.length} 张
                </Button>
              </div>
            </div>
          </div>
        </>,
        document.body,
      )}

      {/* 3D Flashcard Modal */}
      <Modal
        c={c}
        open={flashcardOpen && Boolean(activeFlashcard)}
        onClose={() => setFlashcardOpen(false)}
        label="翻卡练习"
        maxWidthClassName="max-w-lg"
      >
        {activeFlashcard && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="type-secondary zen-tnum" style={{ color: c.fgMuted }}>
                {flashcardIndex + 1} / {flashcardList.length}
              </span>
              <div className="flex items-center gap-2">
                <Button c={c} variant="secondary" onClick={shuffleFlashcards}>
                  随机打乱
                </Button>
                <Button c={c} variant="ghost" onClick={() => setFlashcardOpen(false)}>
                  关闭
                </Button>
              </div>
            </div>

            <div
              onClick={() => setIsFlipped((f) => !f)}
              className="flashcard-perspective cursor-pointer select-none"
            >
              <div
                className={`flashcard-inner relative w-full min-h-[340px] transition-transform duration-500 ${
                  isFlipped ? "is-flipped" : ""
                }`}
              >
                <div
                  className="flashcard-face rounded-2xl border p-6 flex flex-col items-center justify-center text-center"
                  style={{ background: c.card, borderColor: c.border }}
                >
                  {activeFlashcard.entryType !== "sentence" && (
                    <img
                      src={getCardImageUrl(activeFlashcard, cdnBaseUrl)}
                      alt={activeFlashcard.word}
                      className="max-h-44 object-contain mb-4 rounded-xl"
                    />
                  )}
                  <h3 className="text-3xl font-bold" style={{ color: c.fg }} lang="en">
                    {activeFlashcard.word}
                  </h3>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      playVocabEntryAudio(activeFlashcard, 1, activeFlashcard.audioText || activeFlashcard.word);
                    }}
                    className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer"
                    style={{ background: c.accentDim, color: c.accent }}
                  >
                    <SpeakerSvg size={14} />
                    <span>朗读</span>
                  </button>
                  <p className="type-caption mt-4" style={{ color: c.fgMuted }}>
                    点击卡片或按空格键翻面
                  </p>
                </div>

                <div
                  className="flashcard-face flashcard-back rounded-2xl border p-6 flex flex-col items-center justify-center text-center"
                  style={{ background: c.card, borderColor: c.border }}
                >
                  {activeFlashcard.pos && (
                    <span className="type-caption font-medium mb-2" style={{ color: c.accent }}>
                      {activeFlashcard.pos}
                    </span>
                  )}
                  <p className="text-xl font-semibold mb-4" style={{ color: c.fg }}>
                    {activeFlashcard.entryType === "sentence" ? getSentenceTranslation(activeFlashcard) : (/^Oxford\b/i.test(activeFlashcard.definition.trim()) ? "" : activeFlashcard.definition)}
                  </p>
                  {activeFlashcard.sentence && (
                    <p
                      className="type-secondary p-3.5 rounded-xl w-full text-left"
                      style={{ background: c.inputBg, color: c.fgSub }}
                      lang="en"
                    >
                      {activeFlashcard.sentence}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <Button
                c={c}
                variant="secondary"
                disabled={flashcardIndex === 0}
                onClick={() => {
                  setIsFlipped(false);
                  setFlashcardIndex((i) => Math.max(0, i - 1));
                }}
              >
                ← 上一张
              </Button>
              <Button
                c={c}
                variant={mastered.has(activeFlashcard.id) ? "primary" : "secondary"}
                onClick={() => toggleMastered(activeFlashcard.id)}
              >
                {mastered.has(activeFlashcard.id) ? "已掌握" : "标记掌握"}
              </Button>
              <Button
                c={c}
                variant="secondary"
                disabled={flashcardIndex >= flashcardList.length - 1}
                onClick={() => {
                  setIsFlipped(false);
                  setFlashcardIndex((i) => Math.min(flashcardList.length - 1, i + 1));
                }}
              >
                下一张 →
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
