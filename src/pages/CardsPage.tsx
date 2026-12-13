import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCadenceDismiss } from "../features/navigation/cadenceBackStack";
import type { VocabCategoryMeta, VocabEntry } from "@shared/schemas";
import { Button, Card, EmptyState, FilterChip, Modal, SearchField } from "../components/ui";
import { CheckIcon } from "../components/ui/navigationIcons";
import { addUserChunk } from "../features/chunks/chunksStore";
import { loadSentenceLearningStats } from "../features/english/learningStats";
import { markTodayModule } from "../features/persistence/todayActivity";
import { getBookmarkTranslation, getSentenceTranslation } from "../features/vocab/sentenceTranslations";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";
import {
  getCardImageUrl,
  getEntryMode,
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
    title: "单词词卡",
    searchPlaceholder: "搜索英文单词、中文释义或例句…",
  },
  phrase: {
    title: "词组搭配",
    searchPlaceholder: "搜索英文词组、搭配或例句…",
  },
  sentence: {
    title: "情景句子",
    searchPlaceholder: "搜索英文句子、中文翻译或情境…",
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
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);

  useCadenceDismiss(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const selected = groups.flatMap((group) => group.options).find((option) => option.value === value);
  const q = query.trim().toLowerCase();
  const shownGroups = groups
    .map((group) => ({
      label: group.label,
      options: group.options.filter(
        (option) => !q || option.label.toLowerCase().includes(q) || option.value.toLowerCase().includes(q),
      ),
    }))
    .filter((group) => group.options.length > 0);

  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="vocab-category-list"
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-10 w-full items-center justify-between gap-2 rounded-xl border px-3 text-[13px] font-medium cursor-pointer transition-all outline-none sm:w-[228px]"
        style={{
          background: value !== allValue || open ? c.card : c.inputBg,
          borderColor: open || value !== allValue ? c.accent : c.inputBorder,
          color: value !== allValue ? c.accent : c.fg,
          boxShadow: open ? `0 0 0 3px ${c.accentDim}` : undefined,
        }}
      >
        <span className="flex items-center gap-2 min-w-0">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 opacity-75"
          >
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
          </svg>
          <span className="truncate">{selected?.label ?? allLabel}</span>
        </span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
          className={`shrink-0 opacity-75 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && (
        <div
          className="absolute left-0 sm:left-auto sm:right-0 top-[calc(100%+6px)] z-50 w-full sm:w-[320px] rounded-2xl border p-2 zen-card"
          style={{ background: c.card, borderColor: c.border, boxShadow: "0 18px 40px -16px rgba(15,23,42,0.35)" }}
        >
          <div className="px-1 pb-2">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索分类…"
              aria-label="搜索分类"
              className="h-8 w-full rounded-lg border px-2.5 text-xs outline-none"
              style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg }}
            />
          </div>
          <div id="vocab-category-list" role="listbox" aria-label="词汇分类" className="max-h-[280px] overflow-y-auto zen-no-scrollbar">
            <button
              type="button"
              role="option"
              aria-selected={value === allValue}
              onClick={() => choose(allValue)}
              className="mb-1 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] font-medium cursor-pointer"
              style={{ background: value === allValue ? c.accentDim : "transparent", color: value === allValue ? c.accent : c.fg }}
            >
              <span>{allLabel}</span>
              {value === allValue && <CheckIcon size={13} />}
            </button>
            {shownGroups.map((group) => (
              <div key={group.label} className="px-1 pb-1.5">
                <p className="px-2 py-1 text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>
                  {group.label}
                </p>
                {group.options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={value === option.value}
                    onClick={() => choose(option.value)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] cursor-pointer transition-colors"
                    style={{
                      background: value === option.value ? c.accentDim : "transparent",
                      color: value === option.value ? c.accent : c.fg,
                    }}
                  >
                    <span className="truncate">{option.label}</span>
                    {option.count !== undefined && (
                      <span className="zen-tnum shrink-0 text-xs opacity-60">{option.count}</span>
                    )}
                  </button>
                ))}
              </div>
            ))}
            {shownGroups.length === 0 && (
              <p className="px-2 py-4 text-center text-xs" style={{ color: c.fgMuted }}>没有匹配的分类</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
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
  catName,
  showCategoryTag,
  cdnBaseUrl,
  isBookmarked,
  isMastered,
  onToggleBookmark,
  onToggleMastered,
}: {
  item: VocabEntry;
  catName: string;
  showCategoryTag: boolean;
  cdnBaseUrl: string;
  isBookmarked: boolean;
  isMastered: boolean;
  onToggleBookmark: (id: string) => void;
  onToggleMastered: (id: string) => void;
}) {
  const gloss = /^Oxford\b/i.test(item.definition.trim()) ? "" : item.definition.trim();
  return (
    <article className="vocab-card">
      <div className="vocab-card-header">
        <span className="vocab-card-tags">
          {showCategoryTag && (
            <span className="vocab-category-tag opacity-75" title={catName}>
              {catName}
            </span>
          )}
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
          {gloss && <span className="vocab-meaning-text" lang="en">{gloss}</span>}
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
  onToggleBookmark,
  onToggleMastered,
}: {
  item: VocabEntry;
  attemptCount: number;
  isBookmarked: boolean;
  isMastered: boolean;
  showZh: boolean;
  onToggleBookmark: (id: string) => void;
  onToggleMastered: (id: string) => void;
}) {
  const translation = getSentenceTranslation(item);
  return (
    <article className="sentence-card">
      <h3 className="sentence-target" lang="en">
        {item.word}
      </h3>
      {showZh && translation && (
        <p className="sentence-definition" lang="zh-CN">{translation}</p>
      )}
      <div className="sentence-tools">
        <DifficultyBadge score={item.difficultyScore} />
        <span
          className="rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums shrink-0"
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
  const [cdnBaseUrl, setCdnBaseUrl] = useState("");

  const [currentCategory, setCurrentCategory] = useState<string>("all");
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
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [sentenceTopic, setSentenceTopic] = useState("");
  const [activeFilter, setActiveFilter] = useState("all");
  const [difficultyFilter, setDifficultyFilter] = useState<(typeof DIFFICULTY_FILTERS)[number]["id"]>("all");
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [showSentenceZh, setShowSentenceZh] = useState(false);
  useCadenceDismiss(mobileFilterOpen, () => setMobileFilterOpen(false));
  const [visibleLimit, setVisibleLimit] = useState(PAGE_BATCH_SIZE);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const initial = useMemo(() => loadVocabProgress(), []);
  const [bookmarked, setBookmarked] = useState<Set<string>>(initial.bookmarked);
  const [mastered, setMastered] = useState<Set<string>>(initial.mastered);

  const [flashcardOpen, setFlashcardOpen] = useState(false);
  const [flashcardIndex, setFlashcardIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [shuffledOrder, setShuffledOrder] = useState<VocabEntry[] | null>(null);

  useEffect(() => {
    api.health().then((h) => setCdnBaseUrl(h.cardsCdnUrl || "")).catch(() => undefined);
    loadVocabIndex().then(setCategories).catch(() => undefined);
  }, []);

  useEffect(() => {
    setActiveFilter("all");
    setDifficultyFilter("all");
    setSearchQuery("");
    setSentenceTopic("");
    setVisibleLimit(PAGE_BATCH_SIZE);
    if (!categories.length) return;
    if (mode === "sentence") {
      const sentenceCat = categories.find((cat) => cat.group === "sentence");
      if (sentenceCat) setCurrentCategory(sentenceCat.id);
    } else {
      setCurrentCategory("all");
    }
  }, [mode, categories]);

  useEffect(() => {
    if (!categories.length) return;
    let active = true;
    setLoading(true);
    if (currentCategory === "all") {
      const wordCats = categories.filter((cat) => cat.count > 0 && cat.group !== "sentence");
      const firstBatch = wordCats.slice(0, 2);
      Promise.all(firstBatch.map((cat) => loadCategoryEntries(cat.id)))
        .then((lists) => {
          if (active) {
            setEntries(lists.flat());
            setLoading(false);
          }
          return loadAllVocabEntries(categories);
        })
        .then((all) => {
          if (active) setEntries(all);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      loadCategoryEntries(currentCategory)
        .then((list) => {
          if (active) setEntries(list);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [categories, currentCategory]);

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

  const filteredCards = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return entries.filter((item) => {
      if (getEntryMode(item) !== mode) return false;
      if (mode === "sentence" && sentenceTopic && item.topic !== sentenceTopic) return false;

      if (difficultyFilter !== "all") {
        const band = DIFFICULTY_FILTERS.find((option) => option.id === difficultyFilter);
        const score = item.difficultyScore;
        if (band && (typeof score !== "number" || score < band.min || score > band.max)) return false;
      }
      if (activeFilter === "bookmarked" && !bookmarked.has(item.id)) return false;
      if (activeFilter === "mastered" && !mastered.has(item.id)) return false;
      if (activeFilter === "unmastered" && mastered.has(item.id)) return false;

      if (!q) return true;
      return (
        item.word.toLowerCase().includes(q) ||
        item.definition.toLowerCase().includes(q) ||
        getSentenceTranslation(item).toLowerCase().includes(q) ||
        (item.topic || "").toLowerCase().includes(q) ||
        (item.sentence || "").toLowerCase().includes(q) ||
        (item.pattern || "").toLowerCase().includes(q)
      );
    });
  }, [entries, mode, sentenceTopic, activeFilter, difficultyFilter, bookmarked, mastered, deferredSearchQuery]);

  useEffect(() => {
    setVisibleLimit(PAGE_BATCH_SIZE);
  }, [mode, currentCategory, activeFilter, difficultyFilter, deferredSearchQuery, sentenceTopic]);

  const visibleCards = useMemo(
    () => filteredCards.slice(0, visibleLimit),
    [filteredCards, visibleLimit],
  );

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || visibleLimit >= filteredCards.length) return;
    const observer = new IntersectionObserver(
      (obs) => {
        if (obs[0]?.isIntersecting) {
          setVisibleLimit((prev) => Math.min(filteredCards.length, prev + PAGE_BATCH_SIZE));
        }
      },
      { rootMargin: "320px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visibleLimit, filteredCards.length]);

  const sentenceGroups = useMemo(() => {
    if (mode !== "sentence") return [];
    const groups = new Map<string, VocabEntry[]>();
    for (const item of visibleCards) {
      const topic = item.topic || "Sentences";
      const arr = groups.get(topic) ?? [];
      arr.push(item);
      groups.set(topic, arr);
    }
    return [...groups.entries()];
  }, [mode, visibleCards]);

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

  const flashcardList = shuffledOrder ?? filteredCards;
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
                  label={meta.title}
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
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5" role="tablist" aria-label="句子库切换">
                {categories
                  .filter((cat) => cat.group === "sentence")
                  .map((cat) => (
                    <FilterChip
                      key={cat.id}
                      c={c}
                      active={currentCategory === cat.id}
                      onClick={() => {
                        setCurrentCategory(cat.id);
                        setSentenceTopic("");
                        setVisibleLimit(PAGE_BATCH_SIZE);
                      }}
                    >
                      {cat.nameZh || cat.nameEn} ({cat.count})
                    </FilterChip>
                  ))}
              </div>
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
            {mode === "sentence" && (
              <FilterChip c={c} compact active={showSentenceZh} onClick={() => setShowSentenceZh((value) => !value)}>
                显示中文
              </FilterChip>
            )}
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
          </div>
          <p className="text-xs sm:text-sm zen-tnum md:hidden" style={{ color: c.fgMuted }}>
            {filteredCards.length} 张
          </p>
          <div className="flex items-center gap-2">
            <p className="hidden text-xs sm:text-sm zen-tnum md:block" style={{ color: c.fgMuted }}>
              {filteredCards.length} 张
            </p>
            <Button
              c={c}
              variant="secondary"
              className="!h-8 !min-h-0 px-2.5 text-sm md:hidden"
              onClick={() => setMobileFilterOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={mobileFilterOpen}
            >
              筛选
            </Button>
            {(searchQuery || activeFilter !== "all" || difficultyFilter !== "all" || sentenceTopic || showSentenceZh) && (
              <Button
                c={c}
                variant="ghost"
                className="hidden md:inline-flex"
                onClick={() => {
                  setSearchQuery("");
                  setActiveFilter("all");
                  setDifficultyFilter("all");
                  setSentenceTopic("");
                  setShowSentenceZh(false);
                }}
              >
                重置筛选
              </Button>
            )}
          </div>
        </div>

        {/* Active filters as removable chips */}
        {(searchQuery || activeFilter !== "all" || difficultyFilter !== "all" || sentenceTopic || (mode === "sentence" && showSentenceZh) || currentCategory !== "all") && (
          <div className="flex flex-wrap items-center gap-1.5 px-0.5" aria-label="当前筛选">
            {searchQuery && (
              <button type="button" className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setSearchQuery("")}>
                搜索「{searchQuery}」 <span aria-hidden="true">×</span>
              </button>
            )}
            {currentCategory !== "all" && (
              <button type="button" className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setCurrentCategory("all")}>
                {categories.find((cat) => cat.id === currentCategory)?.nameZh || categories.find((cat) => cat.id === currentCategory)?.nameEn || currentCategory} <span aria-hidden="true">×</span>
              </button>
            )}
            {activeFilter !== "all" && (
              <button type="button" className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setActiveFilter("all")}>
                {STATUS_FILTERS.find((item) => item.id === activeFilter)?.label ?? activeFilter} <span aria-hidden="true">×</span>
              </button>
            )}
            {difficultyFilter !== "all" && (
              <button type="button" className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setDifficultyFilter("all")}>
                {DIFFICULTY_FILTERS.find((item) => item.id === difficultyFilter)?.label ?? difficultyFilter} <span aria-hidden="true">×</span>
              </button>
            )}
            {sentenceTopic && (
              <button type="button" className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setSentenceTopic("")}>
                {sentenceTopic} <span aria-hidden="true">×</span>
              </button>
            )}
            {mode === "sentence" && showSentenceZh && (
              <button type="button" className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer" style={{ background: c.accentDim, color: c.accent }} onClick={() => setShowSentenceZh(false)}>
                显示中文 <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
        )}

        {/* Cards Viewport */}
        {loading ? (
          <div className="py-20 text-center type-secondary" style={{ color: c.fgMuted }}>
            正在加载词卡…
          </div>
        ) : filteredCards.length === 0 ? (
          <EmptyState
            c={c}
            title="没有找到匹配的卡片"
            description="试试调整关键词，或清除当前筛选条件。"
            action={
              <Button
                c={c}
                variant="secondary"
                onClick={() => {
                  setSearchQuery("");
                  setActiveFilter("all");
                  setDifficultyFilter("all");
                  setSentenceTopic("");
                }}
              >
                查看全部
              </Button>
            }
          />
        ) : mode === "sentence" ? (
          <div className="sentence-groups">
            {sentenceGroups.map(([topic, items]) => (
              <section key={topic}>
                <h3 className="sentence-group-title">
                  {cleanTopicLabel(topic)}
                  <span>{items.length}</span>
                </h3>
                <div className="sentence-list">
                  {items.map((item) => (
                    <SentenceCardItem
                      key={item.id}
                      item={item}
                      attemptCount={sentenceStats[item.id]?.attemptCount ?? 0}
                      isBookmarked={bookmarked.has(item.id)}
                      isMastered={mastered.has(item.id)}
                      showZh={showSentenceZh}
                      onToggleBookmark={toggleBookmark}
                      onToggleMastered={toggleMastered}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="vocab-cards-grid">
            {visibleCards.map((item) => (
              <VocabCardItem
                key={item.id}
                item={item}
                catName={item.topic || categoryNameById.get(item.category) || ""}
                showCategoryTag={currentCategory === "all"}
                cdnBaseUrl={cdnBaseUrl}
                isBookmarked={bookmarked.has(item.id)}
                isMastered={mastered.has(item.id)}
                onToggleBookmark={toggleBookmark}
                onToggleMastered={toggleMastered}
              />
            ))}
          </div>
        )}

        {visibleLimit < filteredCards.length && (
          <div ref={loadMoreRef} className="py-6 text-center">
            <Button
              c={c}
              variant="secondary"
              onClick={() =>
                setVisibleLimit((prev) => Math.min(filteredCards.length, prev + PAGE_BATCH_SIZE))
              }
            >
              加载更多（已显示 {visibleCards.length} / {filteredCards.length}）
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
              {mode === "sentence" && (
                <div>
                  <p className="mb-2 text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>中文</p>
                  <FilterChip c={c} active={showSentenceZh} onClick={() => setShowSentenceZh((value) => !value)}>
                    显示中文
                  </FilterChip>
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <Button
                  c={c}
                  variant="ghost"
                  className="flex-1 min-h-11"
                  onClick={() => {
                    setActiveFilter("all");
                    setDifficultyFilter("all");
                    setShowSentenceZh(false);
                  }}
                >
                  清除条件
                </Button>
                <Button c={c} variant="primary" className="flex-1 min-h-11" onClick={() => setMobileFilterOpen(false)}>
                  查看结果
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
