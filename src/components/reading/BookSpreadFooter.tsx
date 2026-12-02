import type { ThemeColors } from "../../types";

export function BookSpreadFooter({
  c,
  page,
  total,
  onPrev,
  onNext,
  prevDisabled = false,
  nextDisabled = false,
  nextLabel = "下一页 →",
  nextSolid = false,
  centerExtra = "",
  leftMark,
  rightMark,
}: {
  c: ThemeColors;
  page: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  prevDisabled?: boolean;
  nextDisabled?: boolean;
  nextLabel?: string;
  nextSolid?: boolean;
  centerExtra?: string;
  leftMark?: string;
  rightMark?: string;
}) {
  return (
    <div
      className="relative z-10 grid shrink-0 grid-cols-3 items-center border-t px-8 py-2.5 text-xs lg:px-12"
      style={{ borderColor: c.borderSub }}
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={prevDisabled}
          onClick={onPrev}
          className="rounded-lg px-2.5 py-1 font-medium cursor-pointer transition-opacity disabled:cursor-not-allowed disabled:opacity-30 hover:opacity-80"
          style={{ color: c.fgSub }}
        >
          ← 上一页
        </button>
        {leftMark && (
          <span className="zen-tnum hidden text-[11px] opacity-60 sm:inline" style={{ color: c.fgMuted, fontFamily: "var(--font-reading)" }}>
            {leftMark}
          </span>
        )}
      </div>
      <span className="text-center text-[11px] zen-tnum opacity-60" style={{ color: c.fgMuted }}>
        {page + 1} / {total}{centerExtra ? ` ${centerExtra}` : ""}
      </span>
      <div className="flex items-center justify-end gap-3">
        {rightMark && (
          <span className="zen-tnum hidden text-[11px] opacity-60 sm:inline" style={{ color: c.fgMuted, fontFamily: "var(--font-reading)" }}>
            {rightMark}
          </span>
        )}
        <button
          type="button"
          disabled={nextDisabled}
          onClick={onNext}
          className="rounded-lg px-2.5 py-1 font-semibold cursor-pointer transition-opacity disabled:cursor-not-allowed disabled:opacity-30 hover:opacity-80"
          style={nextSolid ? { background: c.accent, color: c.accentFg } : { color: c.accent }}
        >
          {nextLabel}
        </button>
      </div>
    </div>
  );
}
