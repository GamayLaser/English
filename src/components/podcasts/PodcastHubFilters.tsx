import { createPortal } from "react-dom";
import type { ThemeColors } from "../../types";
import { ActiveFilterChip } from "../english/LibraryHubChrome";
import { Button, FilterChip } from "../ui";
import SelectDropdown from "../ui/SelectDropdown";

const STATUS_FILTERS = [
  { id: "all", label: "全部" },
  { id: "pending", label: "未完成" },
  { id: "done", label: "已完成" },
] as const;

const SERIES_LABELS: Record<"all" | "daily" | "englishpod", string> = {
  all: "全部系列",
  daily: "日常英语",
  englishpod: "EnglishPod",
};

export type PodcastHubSeries = "all" | "daily" | "englishpod";
export type PodcastHubStatus = "all" | "pending" | "done";

export function PodcastSeriesDropdown({
  c,
  series,
  onSeries,
  total,
  dailyCount,
  epCount,
}: {
  c: ThemeColors;
  series: PodcastHubSeries;
  onSeries: (id: PodcastHubSeries) => void;
  total: number;
  dailyCount: number;
  epCount: number;
}) {
  return (
    <SelectDropdown
      c={c}
      value={series}
      onChange={(value) => onSeries(value as PodcastHubSeries)}
      ariaLabel="选择播客系列"
      align="right"
      className="w-full sm:w-[228px]"
      options={[
        { value: "all", label: `全部系列 (${total})` },
        { value: "daily", label: `日常英语 (${dailyCount})`, hint: String(dailyCount) },
        { value: "englishpod", label: `EnglishPod (${epCount})`, hint: String(epCount) },
      ]}
    />
  );
}

export function PodcastDesktopStatusChips({
  c,
  status,
  onStatus,
}: {
  c: ThemeColors;
  status: PodcastHubStatus;
  onStatus: (id: PodcastHubStatus) => void;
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

export function PodcastActiveFilterChips({
  c,
  series,
  status,
  onSeries,
  onStatus,
}: {
  c: ThemeColors;
  series: PodcastHubSeries;
  status: PodcastHubStatus;
  onSeries: (id: PodcastHubSeries) => void;
  onStatus: (id: PodcastHubStatus) => void;
}) {
  if (series === "all" && status === "all") return null;
  return (
    <>
      {series !== "all" ? (
        <ActiveFilterChip c={c} label={SERIES_LABELS[series]} onRemove={() => onSeries("all")} />
      ) : null}
      {status !== "all" ? (
        <ActiveFilterChip
          c={c}
          label={STATUS_FILTERS.find((item) => item.id === status)?.label ?? status}
          onRemove={() => onStatus("all")}
        />
      ) : null}
    </>
  );
}

export function PodcastMobileFilterSheet({
  c,
  open,
  onClose,
  series,
  status,
  resultCount,
  onSeries,
  onStatus,
  onReset,
}: {
  c: ThemeColors;
  open: boolean;
  onClose: () => void;
  series: PodcastHubSeries;
  status: PodcastHubStatus;
  resultCount: number;
  onSeries: (id: PodcastHubSeries) => void;
  onStatus: (id: PodcastHubStatus) => void;
  onReset: () => void;
}) {
  if (!open || typeof document === "undefined") return null;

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
        aria-label="筛选播客"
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
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>
              系列
            </p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: "all" as const, label: "全部系列" },
                  { id: "daily" as const, label: "日常英语" },
                  { id: "englishpod" as const, label: "EnglishPod" },
                ] as const
              ).map((chip) => (
                <FilterChip key={chip.id} c={c} active={series === chip.id} onClick={() => onSeries(chip.id)}>
                  {chip.label}
                </FilterChip>
              ))}
            </div>
          </div>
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
        </div>
        <div className="mt-4 flex gap-2 pt-1">
          <Button c={c} variant="ghost" className="min-h-11 flex-1" onClick={onReset}>
            重置筛选
          </Button>
          <Button c={c} variant="primary" className="min-h-11 flex-1" onClick={onClose}>
            查看 {resultCount} 集
          </Button>
        </div>
      </div>
    </>,
    document.body,
  );
}