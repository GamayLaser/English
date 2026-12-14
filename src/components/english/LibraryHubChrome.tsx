import type { ReactNode } from "react";
import type { ThemeColors } from "../../types";
import { Button, Card, SearchField } from "../ui";

export function ActiveFilterChip({
  c,
  label,
  onRemove,
}: {
  c: ThemeColors;
  label: string;
  onRemove: () => void;
}) {
  return (
    <button
      type="button"
      className="inline-flex min-h-10 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium cursor-pointer"
      style={{ background: c.accentDim, color: c.accent }}
      onClick={onRemove}
    >
      {label}
      <span aria-hidden="true">×</span>
    </button>
  );
}

export function LibraryHubChrome({
  c,
  searchLabel,
  searchPlaceholder,
  query,
  onQueryChange,
  searchAside,
  count,
  countUnit,
  desktopFilters,
  onMobileFilterOpen,
  mobileFilterOpen,
  mobileFilterDialog,
  activeChips,
}: {
  c: ThemeColors;
  searchLabel: string;
  searchPlaceholder: string;
  query: string;
  onQueryChange: (value: string) => void;
  searchAside?: ReactNode;
  count: number;
  countUnit: string;
  desktopFilters?: ReactNode;
  onMobileFilterOpen?: (open: boolean) => void;
  mobileFilterOpen?: boolean;
  mobileFilterDialog?: ReactNode;
  activeChips?: ReactNode;
}) {
  const showMobileFilter = Boolean(mobileFilterDialog) && Boolean(onMobileFilterOpen);

  return (
  <>
    <Card c={c} wash={c.accentDim}>
      <div className="p-3 sm:p-4 space-y-2.5 sm:space-y-3">
        <div className="flex flex-col sm:flex-row gap-2 sm:gap-2.5 items-stretch sm:items-center">
          <div className="flex-1 min-w-0">
            <SearchField
              c={c}
              value={query}
              onChange={onQueryChange}
              label={searchLabel}
              placeholder={searchPlaceholder}
            />
          </div>
          {searchAside ? <div className="shrink-0 w-full sm:w-[228px]">{searchAside}</div> : null}
        </div>
      </div>
    </Card>

    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
      {desktopFilters ? (
        <div className="hidden md:flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{desktopFilters}</div>
      ) : (
        <span className="hidden md:block flex-1" aria-hidden="true" />
      )}
      <p className="text-xs sm:text-sm zen-tnum md:hidden" style={{ color: c.fgMuted }}>
        {count} {countUnit}
      </p>
      <div className="flex items-center gap-2">
        <p className="hidden text-xs sm:text-sm zen-tnum md:block" style={{ color: c.fgMuted }}>
          {count} {countUnit}
        </p>
        {showMobileFilter ? (
          <Button
            c={c}
            variant="secondary"
            className="min-h-11 px-3 text-sm md:hidden"
            onClick={() => onMobileFilterOpen?.(true)}
            aria-haspopup="dialog"
            aria-expanded={mobileFilterOpen}
          >
            筛选
          </Button>
        ) : null}
      </div>
    </div>

    {activeChips ? (
      <div className="flex flex-wrap items-center gap-1.5 px-0.5" aria-label="当前筛选">
        {activeChips}
      </div>
    ) : null}

    {mobileFilterDialog}
  </>
  );
}