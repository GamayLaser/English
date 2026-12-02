import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { NavLink } from "react-router";
import type { VocabCategoryMeta, VocabEntry } from "@shared/schemas";
import { Button, Card, EmptyState, FilterChip, Modal, SearchField } from "../components/ui";
import { addUserChunk } from "../features/chunks/chunksStore";
import { markTodayModule } from "../features/persistence/todayActivity";
import { api } from "../lib/api";
import type { ThemeColors } from "../types";
import {
  dialogueLines,
  getCardImageUrl,
  getEntryMode,
  loadAllVocabEntries,
  loadCategoryEntries,
  loadVocabIndex,
  loadVocabProgress,
  prefetchCardImage,
  saveVocabBookmarks,
  saveVocabMastered,
  saveVocabSpeed,
  speakVocabText,
  type VocabMode,
} from "../features/vocab/vocabStore";

const MODE_META: Record<
  VocabMode,
  { eyebrow: string; title: string; subtitle: string; searchPlaceholder: string }
> = {
  word: {
    eyebrow: "Visual Words",
    title: "单词词卡",
    subtitle: "结合插画与高频例句记忆核心日常单词，支持 3D 翻卡与 A4 打印。",
    searchPlaceholder: "搜索英文单词、中文释义或例句…",
  },
  phrase: {
    eyebrow: "Useful Phrases",
    title: "词组搭配",
    subtitle: "聚焦动词短语、介词搭配与高频习惯表达。",
    searchPlaceholder: "搜索英文词组、搭配或例句…",
  },
  sentence: {
    eyebrow: "Everyday Sentences",
    title: "情景句子",
    subtitle: "按真实生活场景分组的短对话与高频句型。",
    searchPlaceholder: "搜索英文句子、对话或情境…",
  },
};

const STATUS_FILTERS = [
  { id: "all", label: "全部" },
  { id: "bookmarked", label: "已收藏" },
  { id: "mastered", label: "已掌握" },
  { id: "unmastered", label: "待复习" },
] as const;

const SPEEDS: number[] = [0.75, 0.9, 1, 1.25, 1.5];
const PAGE_BATCH_SIZE = 48;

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

/** 句子情境：按交际场景重新划分为 6 组。 */
const SENTENCE_TOPIC_THEMES: Array<{ label: string; pattern: RegExp }> = [
  { label: "沟通与交际", pattern: /greeting|introduction|chat|help|request|reply|refus|opinion|discussion|phone|message/i },
  { label: "日常生活与消费", pattern: /home|daily|food|dining|shopping|service|money|bank|time|plan|delivery/i },
  { label: "出行与安全", pattern: /travel|direction|hotel|airport|flight|weather|outdoor|public places|safety|emergenc/i },
  { label: "工作与学习", pattern: /work|collaborat|learning|understanding|professional|training/i },
  { label: "健康与情绪", pattern: /health|appointment|feeling|support/i },
  { label: "行业场景（外贸 / 美容）", pattern: /customer|quote|order|shipping|trade|after-sales|beauty|equipment|installation|troubleshoot/i },
];

function groupSentenceTopics(topics: string[]): CategoryOptionGroup[] {
  const buckets = SENTENCE_TOPIC_THEMES.map((theme) => ({ label: theme.label, options: [] as CategoryOption[] }));
  const rest: CategoryOption[] = [];
  for (const topic of topics) {
    const option = { value: topic, label: topic };
    const idx = SENTENCE_TOPIC_THEMES.findIndex((theme) => theme.pattern.test(topic));
    if (idx >= 0) buckets[idx].options.push(option);
    else rest.push(option);
  }
  if (rest.length) buckets.push({ label: "其他情境", options: rest });
  return buckets.filter((bucket) => bucket.options.length > 0);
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
        className="flex h-9 w-full items-center justify-between gap-2 rounded-xl border px-3 text-[13px] font-medium cursor-pointer transition-colors outline-none sm:w-[240px]"
        style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg }}
      >
        <span className="truncate">{selected?.label ?? allLabel}</span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && (
        <div
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(320px,85vw)] rounded-2xl border p-2 zen-card"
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
          <div id="vocab-category-list" role="listbox" aria-label="词汇分类" className="max-h-[300px] overflow-y-auto zen-no-scrollbar">
            <button
              type="button"
              role="option"
              aria-selected={value === allValue}
              onClick={() => choose(allValue)}
              className="mb-1 flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] font-medium cursor-pointer"
              style={{ background: value === allValue ? c.accentDim : "transparent", color: value === allValue ? c.accent : c.fg }}
            >
              <span>{allLabel}</span>
            </button>
            {shownGroups.map((group) => (
              <div key={group.label} className="px-1 pb-1.5">
                <p className="px-2 py-1 text-[11px] font-semibold tracking-wide" style={{ color: c.fgMuted }}>
                  {group.label}
                </p>
                {group.options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={value === option.value}
                    onClick={() => choose(option.value)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] cursor-pointer"
                    style={{
                      background: value === option.value ? c.accentDim : "transparent",
                      color: value === option.value ? c.accent : c.fg,
                    }}
                  >
                    <span className="truncate">{option.label}</span>
                    {option.count !== undefined && (
                      <span className="zen-tnum shrink-0 text-[11px] opacity-60">{option.count}</span>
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
  speed,
  isBookmarked,
  isMastered,
  onToggleBookmark,
  onToggleMastered,
}: {
  item: VocabEntry;
  catName: string;
  showCategoryTag: boolean;
  cdnBaseUrl: string;
  speed: number;
  isBookmarked: boolean;
  isMastered: boolean;
  onToggleBookmark: (id: string) => void;
  onToggleMastered: (id: string) => void;
}) {
  return (
    <article className="vocab-card">
      <div className="vocab-card-header">
        {showCategoryTag ? (
          <span className="vocab-category-tag opacity-75" title={catName}>
            {catName}
          </span>
        ) : (
          <span />
        )}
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
          onClick={() => speakVocabText(item.audioText || item.word, speed)}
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
            onClick={() => speakVocabText(item.audioText || item.word, speed)}
            aria-label="朗读单词"
            title="朗读单词"
          >
            <SpeakerSvg size={16} />
          </button>
        </div>

        <div className="vocab-meaning-row">
          {item.pos && <span className="vocab-pos-tag">{item.pos}</span>}
          <span className="vocab-meaning-text">{item.definition}</span>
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
                onClick={() =>
                  speakVocabText(item.exampleAudio || item.sentence || item.word, speed)
                }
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
  speed,
  isBookmarked,
  isMastered,
  onToggleBookmark,
  onToggleMastered,
}: {
  item: VocabEntry;
  speed: number;
  isBookmarked: boolean;
  isMastered: boolean;
  onToggleBookmark: (id: string) => void;
  onToggleMastered: (id: string) => void;
}) {
  return (
    <article className="sentence-card">
      <div className="sentence-headline">
        <h3 className="sentence-target" lang="en">
          {item.word}
        </h3>
        <div className="sentence-tools">
          <button
            type="button"
            className="vocab-audio-btn"
            onClick={() => speakVocabText(item.exampleAudio || item.sentence || item.word, speed)}
            aria-label="朗读句子"
            title="朗读句子"
          >
            <SpeakerSvg size={15} />
          </button>
          <button
            type="button"
            className={`vocab-action-btn ${isBookmarked ? "bookmarked" : ""}`}
            onClick={() => onToggleBookmark(item.id)}
            title="收藏"
          >
            <BookmarkSvg filled={isBookmarked} />
          </button>
          <button
            type="button"
            className={`vocab-action-btn ${isMastered ? "mastered" : ""}`}
            onClick={() => onToggleMastered(item.id)}
            title="标记掌握"
          >
            <MasteredSvg />
          </button>
        </div>
      </div>
      <p className="sentence-definition">{item.definition}</p>
      <div className="dialogue-box" lang="en">
        {dialogueLines(item).map((line, i) => {
          const match = line.match(/^([AB]):\s*(.*)$/);
          return (
            <p key={i} className="dialogue-line">
              {match && <span className="dialogue-speaker">{match[1]}</span>}
              <span className="dialogue-text">{match ? match[2] : line}</span>
            </p>
          );
        })}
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
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [sentenceTopic, setSentenceTopic] = useState("");
  const [activeFilter, setActiveFilter] = useState("all");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_BATCH_SIZE);
  const [printing, setPrinting] = useState(false);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const initial = useMemo(() => loadVocabProgress(), []);
  const [speed, setSpeed] = useState<number>(initial.speed);
  const [bookmarked, setBookmarked] = useState<Set<string>>(initial.bookmarked);
  const [mastered, setMastered] = useState<Set<string>>(initial.mastered);

  const [flashcardOpen, setFlashcardOpen] = useState(false);
  const [flashcardIndex, setFlashcardIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [shuffledOrder, setShuffledOrder] = useState<VocabEntry[] | null>(null);

  type QuizQuestion = { target: VocabEntry; options: VocabEntry[] };
  const [quizOpen, setQuizOpen] = useState(false);
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizSelectedId, setQuizSelectedId] = useState<string | null>(null);
  const [quizScore, setQuizScore] = useState(0);

  useEffect(() => {
    api.health().then((h) => setCdnBaseUrl(h.cardsCdnUrl || "")).catch(() => undefined);
    loadVocabIndex().then(setCategories).catch(() => undefined);
  }, []);

  useEffect(() => {
    setActiveFilter("all");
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
    const loader =
      currentCategory === "all"
        ? loadAllVocabEntries(categories)
        : loadCategoryEntries(currentCategory);
    loader
      .then((list) => {
        if (active) setEntries(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [categories, currentCategory]);

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) map.set(cat.id, cat.nameEn);
    return map;
  }, [categories]);

  const categoryGroups = useMemo<CategoryOptionGroup[]>(() => {
    const filtered = categories.filter((cat) => {
      if (mode === "sentence" && cat.group !== "sentence") return false;
      if (mode !== "sentence" && cat.group === "sentence") return false;
      return true;
    });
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

  const sentenceTopicGroups = useMemo(() => groupSentenceTopics(sentenceTopics), [sentenceTopics]);

  const filteredCards = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return entries.filter((item) => {
      if (getEntryMode(item) !== mode) return false;
      if (mode === "sentence" && sentenceTopic && item.topic !== sentenceTopic) return false;

      if (activeFilter === "bookmarked" && !bookmarked.has(item.id)) return false;
      if (activeFilter === "mastered" && !mastered.has(item.id)) return false;
      if (activeFilter === "unmastered" && mastered.has(item.id)) return false;

      if (!q) return true;
      return (
        item.word.toLowerCase().includes(q) ||
        item.definition.toLowerCase().includes(q) ||
        (item.sentence || "").toLowerCase().includes(q) ||
        (item.pattern || "").toLowerCase().includes(q)
      );
    });
  }, [entries, mode, sentenceTopic, activeFilter, bookmarked, mastered, deferredSearchQuery]);

  useEffect(() => {
    setVisibleLimit(PAGE_BATCH_SIZE);
  }, [mode, currentCategory, activeFilter, deferredSearchQuery, sentenceTopic]);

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
    setBookmarked((prev) => {
      const next = new Set(prev);
      const adding = !next.has(id);
      if (adding) next.add(id);
      else next.delete(id);
      saveVocabBookmarks(next);
      if (adding) {
        const found = entries.find((e) => e.id === id);
        if (found) {
          addUserChunk({
            en: found.word,
            zh: found.definition,
            context: found.sentence || undefined,
            source: "card",
          });
        }
      }
      return next;
    });
  }, [entries]);

  const toggleMastered = useCallback((id: string) => {
    markTodayModule("vocab");
    setMastered((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveVocabMastered(next);
      return next;
    });
  }, []);

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    saveVocabSpeed(next);
  };

  const flashcardList = shuffledOrder ?? filteredCards;
  const activeFlashcard = flashcardList[flashcardIndex] ?? null;

  useEffect(() => {
    if (!flashcardOpen) return;
    const nextCard = flashcardList[flashcardIndex + 1];
    const prevCard = flashcardList[flashcardIndex - 1];
    if (nextCard) prefetchCardImage(nextCard, cdnBaseUrl);
    if (prevCard) prefetchCardImage(prevCard, cdnBaseUrl);
  }, [flashcardOpen, flashcardIndex, flashcardList, cdnBaseUrl]);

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

  const startAudioQuiz = () => {
    if (filteredCards.length < 4) return;
    const pool = [...filteredCards];
    const unmasteredFirst = [
      ...pool.filter((item) => !mastered.has(item.id)).sort(() => Math.random() - 0.5),
      ...pool.filter((item) => mastered.has(item.id)).sort(() => Math.random() - 0.5),
    ].slice(0, 10);

    const built: QuizQuestion[] = unmasteredFirst.map((target) => {
      const distractors = pool
        .filter((item) => item.id !== target.id)
        .sort(() => Math.random() - 0.5)
        .slice(0, 3);
      const options = [target, ...distractors].sort(() => Math.random() - 0.5);
      return { target, options };
    });

    setQuizQuestions(built);
    setQuizIndex(0);
    setQuizSelectedId(null);
    setQuizScore(0);
    setQuizOpen(true);
    if (built[0]) {
      speakVocabText(built[0].target.audioText || built[0].target.word, speed);
    }
  };

  const activeQuiz = quizQuestions[quizIndex] ?? null;
  const quizFinished = quizOpen && quizQuestions.length > 0 && quizIndex >= quizQuestions.length;

  useEffect(() => {
    const onBeforePrint = () => setPrinting(true);
    const onAfterPrint = () => setPrinting(false);
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
    };
  }, []);

  const handlePrint = () => {
    flushSync(() => setPrinting(true));
    window.print();
  };

  const printSheets = useMemo(() => {
    if (!printing) return [];
    const sheets: VocabEntry[][] = [];
    const perSheet = mode === "sentence" ? 8 : 16;
    for (let i = 0; i < filteredCards.length; i += perSheet) {
      sheets.push(filteredCards.slice(i, i + perSheet));
    }
    return sheets;
  }, [printing, filteredCards, mode]);

  return (
    <div className="space-y-5 pb-8 zen-page-enter">
      <div className="no-print space-y-5">
        {/* Top Hero & Controls */}
        <Card c={c} wash={c.accentDim}>
          <div className="p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>
                  {meta.eyebrow}
                </p>
                <h2 className="type-page mt-1" style={{ color: c.fg }}>
                  {meta.title}
                </h2>
                <p className="type-secondary mt-1" style={{ color: c.fgMuted }}>
                  {meta.subtitle}
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="词汇类型">
                  {([
                    ["/words", "word", "单词"],
                    ["/phrases", "phrase", "词组"],
                    ["/sentences", "sentence", "句子"],
                  ] as const).map(([to, id, label]) => (
                    <NavLink
                      key={id}
                      to={to}
                      role="tab"
                      aria-selected={mode === id}
                      className="rounded-lg px-3 py-1.5 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                      style={{
                        background: mode === id ? c.accent : c.inputBg,
                        color: mode === id ? c.accentFg : c.fgMuted,
                      }}
                    >
                      {label}
                    </NavLink>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button c={c} variant="secondary" onClick={handlePrint}>
                  打印 A4
                </Button>
                <Button c={c} variant="secondary" onClick={cycleSpeed}>
                  语速 {speed.toFixed(1)}x
                </Button>
                <Button
                  c={c}
                  variant="secondary"
                  onClick={startAudioQuiz}
                  disabled={filteredCards.length < 4}
                >
                  听音辨词
                </Button>
                <Button
                  c={c}
                  variant="primary"
                  onClick={openFlashcards}
                  disabled={!filteredCards.length}
                >
                  翻卡练习 ({filteredCards.length})
                </Button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
              <div className="flex-1 sm:pr-5">
                <SearchField
                  c={c}
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder={meta.searchPlaceholder}
                  label={meta.title}
                />
              </div>
              <div className="sm:-ml-5 sm:mr-5">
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
          </div>
        </Card>

        {/* Status Filter & Count Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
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
          </div>
          <div className="flex items-center gap-3">
            <p className="type-secondary zen-tnum" style={{ color: c.fgMuted }}>
              共 {filteredCards.length} 条记录
            </p>
            {(searchQuery || activeFilter !== "all" || sentenceTopic) && (
              <Button
                c={c}
                variant="ghost"
                onClick={() => {
                  setSearchQuery("");
                  setActiveFilter("all");
                  setSentenceTopic("");
                }}
              >
                重置筛选
              </Button>
            )}
          </div>
        </div>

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
                  {topic}
                  <span>{items.length}</span>
                </h3>
                <div className="sentence-list">
                  {items.map((item) => (
                    <SentenceCardItem
                      key={item.id}
                      item={item}
                      speed={speed}
                      isBookmarked={bookmarked.has(item.id)}
                      isMastered={mastered.has(item.id)}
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
                speed={speed}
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
              加载更多 ({visibleCards.length} / {filteredCards.length})
            </Button>
          </div>
        )}
      </div>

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
                      speakVocabText(activeFlashcard.audioText || activeFlashcard.word, speed);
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
                    {activeFlashcard.definition}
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

      {/* Audio Quiz Modal */}
      <Modal
        c={c}
        open={quizOpen}
        onClose={() => setQuizOpen(false)}
        label="听音辨词闯关"
        maxWidthClassName="max-w-lg"
      >
        {quizFinished ? (
          <div className="space-y-5 text-center py-4">
            <p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>
              QUIZ COMPLETE
            </p>
            <h3 className="type-display" style={{ color: c.fg }}>
              {quizScore} / {quizQuestions.length} 题正确
            </h3>
            <p className="type-secondary" style={{ color: c.fgMuted }}>
              {quizScore >= Math.ceil(quizQuestions.length * 0.8)
                ? "听音反应很敏捷！可以继续挑战下一组或进入情景句子。"
                : "多听几遍慢速发音，耳朵会越来越熟悉这些高频表达。"}
            </p>
            <div className="flex justify-center gap-3 pt-2">
              <Button c={c} variant="secondary" onClick={() => setQuizOpen(false)}>
                返回词卡
              </Button>
              <Button c={c} variant="primary" onClick={startAudioQuiz}>
                再来一轮
              </Button>
            </div>
          </div>
        ) : activeQuiz ? (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <span className="type-secondary zen-tnum" style={{ color: c.fgMuted }}>
                第 {quizIndex + 1} / {quizQuestions.length} 题
              </span>
              <Button c={c} variant="ghost" onClick={() => setQuizOpen(false)}>
                退出
              </Button>
            </div>

            <div
              className="rounded-2xl p-6 text-center space-y-3"
              style={{ background: c.inputBg, border: `1px solid ${c.borderSub}` }}
            >
              <p className="text-xs font-medium" style={{ color: c.fgMuted }}>
                听发音，选出正确的中文释义
              </p>
              <button
                type="button"
                onClick={() =>
                  speakVocabText(activeQuiz.target.audioText || activeQuiz.target.word, speed)
                }
                className="mx-auto inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition-transform hover:scale-105 cursor-pointer"
                style={{ background: c.accent, color: c.accentFg }}
              >
                <SpeakerSvg size={16} />
                <span>重听发音 ({speed.toFixed(1)}x)</span>
              </button>
              {quizSelectedId && (
                <p className="text-lg font-bold pt-1" style={{ color: c.fg }} lang="en">
                  {activeQuiz.target.word}
                </p>
              )}
            </div>

            <div className="grid gap-2.5">
              {activeQuiz.options.map((opt) => {
                const answered = quizSelectedId !== null;
                const isCorrect = opt.id === activeQuiz.target.id;
                const isChosen = opt.id === quizSelectedId;
                let bg = c.card;
                let border = c.border;
                let color = c.fg;
                if (answered) {
                  if (isCorrect) {
                    bg = c.successDim;
                    border = c.success;
                    color = c.success;
                  } else if (isChosen) {
                    bg = c.dangerDim;
                    border = c.danger;
                    color = c.danger;
                  }
                }
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={answered}
                    onClick={() => {
                      setQuizSelectedId(opt.id);
                      markTodayModule("vocab");
                      if (opt.id === activeQuiz.target.id) {
                        setQuizScore((s) => s + 1);
                        return;
                      }
                      const missedId = activeQuiz.target.id;
                      setMastered((prev) => {
                        if (!prev.has(missedId)) return prev;
                        const next = new Set(prev);
                        next.delete(missedId);
                        saveVocabMastered(next);
                        return next;
                      });
                      setBookmarked((prev) => {
                        if (prev.has(missedId)) return prev;
                        const next = new Set(prev);
                        next.add(missedId);
                        saveVocabBookmarks(next);
                        return next;
                      });
                    }}
                    className="flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm font-medium transition-all cursor-pointer disabled:cursor-default"
                    style={{ background: bg, border: `1px solid ${border}`, color }}
                  >
                    <span>{opt.definition}</span>
                    {answered && (
                      <span className="text-xs font-semibold shrink-0" lang="en">
                        {opt.word}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {quizSelectedId && (
              <div className="flex items-center justify-between pt-1">
                <Button
                  c={c}
                  variant={mastered.has(activeQuiz.target.id) ? "secondary" : "ghost"}
                  onClick={() => toggleMastered(activeQuiz.target.id)}
                >
                  {mastered.has(activeQuiz.target.id) ? "已掌握" : "标记掌握"}
                </Button>
                <Button
                  c={c}
                  variant="primary"
                  onClick={() => {
                    const nextIdx = quizIndex + 1;
                    setQuizIndex(nextIdx);
                    setQuizSelectedId(null);
                    if (quizQuestions[nextIdx]) {
                      speakVocabText(
                        quizQuestions[nextIdx].target.audioText || quizQuestions[nextIdx].target.word,
                        speed,
                      );
                    }
                  }}
                >
                  {quizIndex + 1 >= quizQuestions.length ? "查看成绩" : "下一题 →"}
                </Button>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* A4 Print Sheets (mounted only while printing to keep DOM light) */}
      {printing && (
        <section className="print-only" aria-label="A4 vocabulary sheets">
          {printSheets.map((sheet, idx) => (
            <article key={idx} className="print-sheet">
              <header className="print-sheet-header">
                <span>{meta.title}</span>
                <span>
                  {idx + 1} / {printSheets.length}
                </span>
              </header>
              <div className={mode === "sentence" ? "print-grid-sentence" : "print-grid-card"}>
                {sheet.map((item) => (
                  <div key={item.id} className="print-cell">
                    {item.entryType !== "sentence" && (
                      <img
                        src={getCardImageUrl(item, cdnBaseUrl)}
                        alt={item.word}
                        className="print-cell-img"
                      />
                    )}
                    <strong className="print-cell-word">{item.word}</strong>
                    <span className="print-cell-def">{item.definition}</span>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
