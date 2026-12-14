import { createPortal } from "react-dom";
import { useMemo } from "react";
import type { ArticleMeta } from "../../features/articles/articleStore";
import type { ThemeColors } from "../../types";
import { ActiveFilterChip } from "../english/LibraryHubChrome";
import { Button, FilterChip } from "../ui";
import SelectDropdown from "../ui/SelectDropdown";

const LEVELS = ["1-10", "11-20", "21-30", "31-40", "41-50", "51-60", "61-70", "71-80", "81-90", "91-100"];

const CATEGORIES = [
  "日常生活", "人物故事", "心理情感", "科学科技", "历史文化", "自然世界",
  "健康运动", "商业财经", "职场成长", "社会观察", "旅行探索", "思维认知",
  "外贸实务", "美容仪器",
];

const STATUS_FILTERS = [
  { id: "all", label: "全部" },
  { id: "pending", label: "未完成" },
  { id: "done", label: "已完成" },
] as const;

export type ArticleHubStatus = (typeof STATUS_FILTERS)[number]["id"];

function tally(articles: ArticleMeta[], pick: (article: ArticleMeta) => string) {
  const counts = new Map<string, number>();
  for (const article of articles) {
    const key = pick(article);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function ArticleDesktopStatusChips({
  c,
  status,
  onStatus,
}: {
  c: ThemeColors;
  status: ArticleHubStatus;
  onStatus: (id: ArticleHubStatus) => void;
}) {
  return (
    <>
      {STATUS_FILTERS.map((chip) => (
        <FilterChip
          key={chip.id}
          c={c}
          compact
          active={status === chip.id}
          onClick={() => onStatus(chip.id)}
        >
          {chip.label}
        </FilterChip>
      ))}
    </>
  );
}

export function ArticleCategoryDropdown({
  c,
  articles,
  category,
  onCategory,
}: {
  c: ThemeColors;
  articles: ArticleMeta[];
  category: string;
  onCategory: (id: string) => void;
}) {
  const categoryCounts = useMemo(() => tally(articles, article => article.category), [articles]);
  const options = useMemo(() => {
    const ids = [...CATEGORIES];
    for (const id of categoryCounts.keys()) if (!ids.includes(id)) ids.push(id);
    return [
      { value: "all", label: `全部类别 (${articles.length})` },
      ...ids.map((id) => ({
        value: id,
        label: id,
        hint: String(categoryCounts.get(id) ?? 0),
        keywords: id,
      })),
    ];
  }, [articles.length, categoryCounts]);

  return (
    <SelectDropdown
      c={c}
      value={category}
      onChange={onCategory}
      ariaLabel="选择类别"
      searchable
      searchPlaceholder="搜索类别…"
      align="right"
      className="w-full sm:w-[228px]"
      options={options}
    />
  );
}

export function ArticleDesktopLevelChips({
  c,
  level,
  onLevel,
}: {
  c: ThemeColors;
  level: string;
  onLevel: (id: string) => void;
}) {
  return (
    <>
      <FilterChip c={c} compact active={level === "all"} onClick={() => onLevel("all")}>
        全部难度
      </FilterChip>
      {LEVELS.map((band) => (
        <FilterChip key={band} c={c} compact active={level === band} onClick={() => onLevel(band)}>
          {band}
        </FilterChip>
      ))}
    </>
  );
}

export function ArticleActiveFilterChips({
  c,
  level,
  category,
  status,
  onLevel,
  onCategory,
  onStatus,
}: {
  c: ThemeColors;
  level: string;
  category: string;
  status: ArticleHubStatus;
  onLevel: (id: string) => void;
  onCategory: (id: string) => void;
  onStatus: (id: ArticleHubStatus) => void;
}) {
  if (level === "all" && category === "all" && status === "all") return null;
  return (
    <>
      {status !== "all" ? (
        <ActiveFilterChip
          c={c}
          label={STATUS_FILTERS.find((item) => item.id === status)?.label ?? status}
          onRemove={() => onStatus("all")}
        />
      ) : null}
      {level !== "all" ? (
        <ActiveFilterChip c={c} label={`难度 ${level}`} onRemove={() => onLevel("all")} />
      ) : null}
      {category !== "all" ? (
        <ActiveFilterChip c={c} label={category} onRemove={() => onCategory("all")} />
      ) : null}
    </>
  );
}

function ChipGroup({
  label,
  value,
  options,
  c,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ id: string; label: string; count: number }>;
  c: ThemeColors;
  onChange: (id: string) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>
        {label}
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <FilterChip key={option.id} c={c} active={value === option.id} onClick={() => onChange(option.id)}>
            {option.label}
            {option.id !== "all" ? <span className="zen-tnum opacity-70">{option.count}</span> : null}
          </FilterChip>
        ))}
      </div>
    </div>
  );
}

function optionsFor(order: string[], counts: Map<string, number>, total: number) {
  const ids = [...order];
  for (const id of counts.keys()) if (!ids.includes(id)) ids.push(id);
  return [
    { id: "all", label: "全部", count: total },
    ...ids.map((id) => ({ id, label: id, count: counts.get(id) ?? 0 })),
  ];
}

export function ArticleMobileFilterSheet({
  c,
  open,
  extraFilters,
  onClose,
  articles,
  level,
  category,
  status,
  resultCount,
  onLevel,
  onCategory,
  onStatus,
  onReset,
}: {
  c: ThemeColors;
  open: boolean;
  extraFilters?: React.ReactNode;
  onClose: () => void;
  articles: ArticleMeta[];
  level: string;
  category: string;
  status: ArticleHubStatus;
  resultCount: number;
  onLevel: (id: string) => void;
  onCategory: (id: string) => void;
  onStatus: (id: ArticleHubStatus) => void;
  onReset: () => void;
}) {
  if (!open || typeof document === "undefined") return null;

  const levelCounts = tally(articles, (article) => article.level);
  const categoryCounts = tally(articles, (article) => article.category);
  const levelOptions = optionsFor(LEVELS, levelCounts, articles.length);
  const categoryOptions = optionsFor(CATEGORIES, categoryCounts, articles.length);

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[55] md:hidden"
        style={{ background: "rgba(15,23,42,0.45)" }}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="筛选文章"
        className="fixed inset-x-0 bottom-0 z-[60] md:hidden rounded-t-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
        style={{ background: c.card, color: c.fg, borderTop: `1px solid ${c.border}` }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full opacity-30" style={{ background: c.fgMuted }} />
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold">筛选</h3>
          <button
            type="button"
            className="min-h-10 cursor-pointer px-2 text-sm font-medium"
            style={{ color: c.accent }}
            onClick={onClose}
          >
            完成
          </button>
        </div>
        <div className="max-h-[min(52dvh,420px)] space-y-4 overflow-y-auto overscroll-contain">
          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>
              收听进度
            </p>
            <div className="flex flex-wrap gap-2">
              {STATUS_FILTERS.map((chip) => (
                <FilterChip key={chip.id} c={c} active={status === chip.id} onClick={() => onStatus(chip.id)}>
                  {chip.label}
                </FilterChip>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 empty:hidden">{extraFilters}</div>
          <ChipGroup label="难度" value={level} options={levelOptions} c={c} onChange={onLevel} />
          <ChipGroup label="类别" value={category} options={categoryOptions} c={c} onChange={onCategory} />
        </div>
        <div className="mt-4 flex gap-2 pt-1">
          <Button c={c} variant="ghost" className="min-h-11 flex-1" onClick={onReset}>
            重置筛选
          </Button>
          <Button c={c} variant="primary" className="min-h-11 flex-1" onClick={onClose}>
            查看 {resultCount} 篇
          </Button>
        </div>
      </div>
    </>,
    document.body,
  );
}