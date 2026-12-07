import { memo, useEffect, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { VocabEntry } from "@shared/schemas";
import { VocabLinkedText } from "../english/VocabCardPopover";
import { MEDIA_SHORTCUT_HINT } from "../../features/media/mediaKeys";
import { DUAL_GAP_TARGET, type SpreadLayoutState } from "../../features/reading/dualPageSpread";
import { BILINGUAL_ZH_CLASS, READING_FONT_FAMILY } from "../../features/reading/typography";
import type { VocabMatcher, VocabToken } from "../../features/vocab/vocabMatcher";
import type { ThemeColors } from "../../types";

/** Shared reader chrome for novels, podcasts and the American English / EnglishPod courses. */

export function spreadGeometry(width: number) {
  const columnWidth = Math.max(200, Math.floor((width - DUAL_GAP_TARGET) / 2));
  const gap = width - 2 * columnWidth;
  return { columnWidth, gap, stride: width + gap };
}

export function dualPageLabel(dualPage: boolean, cardWidth: number) {
  if (!dualPage) return "双页";
  return cardWidth > 0 && cardWidth < 960 ? "双页（需宽屏）" : "双页 ✓";
}

export function ReaderStage({
  immersive,
  dockOpen,
  children,
}: {
  immersive: boolean;
  dockOpen: boolean;
  children: ReactNode;
}) {
  const dockSpace = dockOpen ? "lg:pr-[8rem] lg:pl-1.5" : "lg:pl-2 lg:pr-10";
  return (
    <div
      className={
        immersive
          ? `fixed inset-0 z-40 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 py-1.5 sm:px-2 sm:py-2.5 lg:py-3 ${dockSpace}`
          : `zen-page-enter -mx-3 -my-3 sm:-mx-4 sm:-my-4 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 sm:px-2 md:-mx-7 md:-my-6 md:px-2.5 h-[calc(100dvh-3.5rem)] py-1.5 sm:py-2.5 ${dockSpace}`
      }
      style={immersive ? { background: "var(--bg-canvas)" } : undefined}
    >
      {children}
    </div>
  );
}

export function ReaderBook({
  c,
  cardRef,
  viewportRef,
  trackRef,
  dualPage,
  dualSpreadActive,
  immersive,
  spreadLayout,
  spreadPage,
  bookFlip,
  runningLeft,
  runningRight,
  onUserScroll,
  onViewportMouseUp,
  footer,
  dock,
  before,
  children,
}: {
  c: ThemeColors;
  cardRef: Ref<HTMLDivElement>;
  viewportRef: Ref<HTMLDivElement>;
  trackRef: Ref<HTMLDivElement>;
  dualPage: boolean;
  dualSpreadActive: boolean;
  immersive: boolean;
  spreadLayout: SpreadLayoutState;
  spreadPage: number;
  bookFlip: { dir: "next" | "prev"; key: number } | null;
  runningLeft: ReactNode;
  runningRight: ReactNode;
  onUserScroll?: () => void;
  onViewportMouseUp?: (event: MouseEvent<HTMLDivElement>) => void;
  footer?: ReactNode;
  dock?: ReactNode;
  before?: ReactNode;
  children: ReactNode;
}) {
  const geometry = spreadGeometry(spreadLayout.width);
  return (
    <div
      ref={cardRef}
      className={`relative min-h-0 w-full self-stretch ${
        dualPage ? "max-w-5xl lg:max-w-[1720px]" : immersive ? "max-w-5xl lg:max-w-[min(74rem,calc(100%-8rem))]" : "max-w-5xl"
      }`}
    >
      {before}
      <div
        className={dualSpreadActive ? "h-full flex flex-col zen-book-cover" : "h-full flex flex-col overflow-hidden rounded-2xl zen-paper"}
        style={dualSpreadActive ? undefined : { boxShadow: "var(--shadow-book)", background: c.card, border: `1px solid ${c.border}` }}
      >
        <div className={dualSpreadActive ? "h-full flex flex-col overflow-hidden zen-book-pages" : "h-full flex flex-col overflow-hidden"}>
          {dualSpreadActive && (
            <>
              <div className="pointer-events-none absolute inset-0 z-10 zen-book-spine" aria-hidden="true" />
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
              <div
                className="relative z-10 shrink-0 grid grid-cols-2 gap-12 px-3 lg:px-5 pt-3 pb-0.5 text-xs tracking-[0.14em] uppercase opacity-50 select-none"
                style={{ color: c.fgMuted }}
              >
                <span className="truncate">{runningLeft}</span>
                <span className="truncate text-right italic normal-case tracking-normal" style={{ fontFamily: READING_FONT_FAMILY }} lang="en">
                  {runningRight}
                </span>
              </div>
            </>
          )}
          <div
            ref={viewportRef}
            onMouseUp={onViewportMouseUp}
            className={`relative z-10 min-h-0 flex-1 ${
              dualSpreadActive ? "overflow-hidden mx-2 my-1.5 lg:mx-3 lg:my-2" : "overflow-y-auto px-1.5 py-4 sm:px-4 sm:py-5"
            }`}
          >
            <div
              ref={trackRef}
              className={dualSpreadActive ? "transition-transform duration-300 ease-out" : undefined}
              onWheel={onUserScroll}
              onTouchMove={onUserScroll}
              style={
                dualSpreadActive
                  ? {
                      width: `${spreadLayout.width}px`,
                      height: `${spreadLayout.height}px`,
                      columnWidth: `${geometry.columnWidth}px`,
                      columnGap: `${geometry.gap}px`,
                      columnFill: "auto",
                      transform: `translateX(-${spreadPage * geometry.stride}px)`,
                    }
                  : undefined
              }
            >
              {children}
            </div>
          </div>
          {dualSpreadActive && footer}
        </div>
      </div>
      {dock}
    </div>
  );
}

export function ReaderHeader({
  c,
  eyebrow,
  title,
  subtitle,
  meta,
  compact,
  immersive,
}: {
  c: ThemeColors;
  eyebrow: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  compact: boolean;
  immersive: boolean;
}) {
  return (
    <header
      className={`text-center ${compact ? "border-b pb-3.5 mb-4" : immersive ? "mb-4" : "border-b pb-5 mb-6"}`}
      style={{ borderColor: c.borderSub, breakAfter: "avoid" }}
    >
      {!compact && !immersive && (
        <p className="text-xs font-semibold tracking-[0.2em] uppercase" style={{ color: c.accent }}>
          {eyebrow}
        </p>
      )}
      <h1
        className={`${compact ? "text-xl" : immersive ? "text-xl sm:text-2xl" : "mt-2 text-2xl"} font-bold tracking-tight`}
        style={{ color: c.fg, fontFamily: READING_FONT_FAMILY }}
        lang="en"
      >
        {title}
      </h1>
      {subtitle && (
        <p lang="zh-CN" className="mt-1 text-sm font-medium" style={{ color: c.fgMuted }}>
          {subtitle}
        </p>
      )}
      {!immersive && meta && (
        <p className="mt-1.5 text-xs zen-tnum" style={{ color: c.fgMuted }}>
          {meta}
        </p>
      )}
    </header>
  );
}

export function ReaderBody({ immersive, children }: { immersive: boolean; children: ReactNode }) {
  return <div className={immersive ? "space-y-3" : "space-y-3.5"}>{children}</div>;
}

export function ReaderEnd({
  c,
  nextLabel,
  onNext,
  doneText,
  note,
}: {
  c: ThemeColors;
  nextLabel?: string;
  onNext?: () => void;
  doneText: string;
  note?: ReactNode;
}) {
  return (
    <div className="mt-8 pt-6 border-t flex flex-col items-center gap-2" style={{ borderColor: c.borderSub, breakInside: "avoid" }}>
      {nextLabel && onNext ? (
        <button
          type="button"
          onClick={onNext}
          className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold cursor-pointer transition-opacity hover:opacity-90"
          style={{ background: c.accent, color: c.accentFg }}
        >
          <span className="truncate max-w-[260px]" lang="en">{nextLabel} →</span>
        </button>
      ) : (
        <span className="text-xs" style={{ color: c.fgMuted }}>{doneText}</span>
      )}
      {note && <span className="text-xs" style={{ color: c.fgMuted }}>{note}</span>}
    </div>
  );
}

export const ReaderCueLine = memo(function ReaderCueLine({
  cueId,
  text,
  zhText,
  active,
  clickable,
  fontSize,
  lineHeight,
  zhFontSize,
  zhLineHeight,
  breakInside,
  c,
  vocabMatcher,
  vocabMastered,
  tokens,
  activeLineRef,
  onActivate,
  onDoubleClick,
  onOpenVocab,
}: {
  cueId?: string;
  text: string;
  zhText?: string;
  active: boolean;
  clickable: boolean;
  fontSize: number;
  lineHeight: number;
  zhFontSize: number;
  zhLineHeight: number;
  breakInside?: boolean;
  c: ThemeColors;
  vocabMatcher: VocabMatcher | null;
  vocabMastered: Set<string>;
  tokens?: VocabToken[];
  activeLineRef?: RefObject<HTMLParagraphElement | null>;
  onActivate?: () => void;
  onDoubleClick?: () => void;
  onOpenVocab: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
}) {
  return (
    <div
      data-audio-cue={cueId}
      className={`select-text group relative ${active ? "novel-cue-active" : ""}`}
      style={breakInside ? { breakInside: "avoid" } : undefined}
    >
      <p
        ref={activeLineRef}
        lang="en"
        onClick={clickable && onActivate ? (event) => {
          if (event.target instanceof HTMLElement && event.target.closest("button")) return;
          const selection = window.getSelection();
          if (selection && !selection.isCollapsed) return;
          onActivate();
        } : undefined}
        onDoubleClick={onDoubleClick}
        className={clickable && onActivate ? "cursor-pointer" : undefined}
        style={{ color: c.fg, fontFamily: READING_FONT_FAMILY, fontSize: `${fontSize}px`, lineHeight }}
      >
        <span className="zen-cue-text" style={active ? { background: c.accentDim } : undefined}>
          <VocabLinkedText text={text} matcher={vocabMatcher} excludedIds={vocabMastered} tokens={tokens} onOpen={onOpenVocab} />
        </span>
      </p>
      {zhText ? (
        <p data-podcast-zh className={BILINGUAL_ZH_CLASS} style={{ color: c.fgMuted, fontSize: `${zhFontSize}px`, lineHeight: zhLineHeight }}>
          {zhText}
        </p>
      ) : null}
    </div>
  );
});

export function ReaderToolButton({
  c,
  label,
  onClick,
  active = false,
  disabled = false,
}: {
  c: ThemeColors;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={label.includes("×") ? MEDIA_SHORTCUT_HINT : undefined}
      className="w-full shrink-0 whitespace-nowrap min-h-9 rounded-xl px-2.5 text-xs font-medium text-center cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
      style={active ? { background: c.accentDim, color: c.accent } : { background: c.inputBg, color: c.fgSub }}
    >
      {label}
    </button>
  );
}

export function ReaderToolDivider({ c }: { c: ThemeColors }) {
  return <div className="my-0.5 h-px w-full" style={{ background: c.borderSub }} aria-hidden="true" />;
}

/**
 * Wide screens keep a docked panel beside the book. Collapsing it (or any narrow screen)
 * leaves a labelled "工具" tab on the right edge that opens the same panel as a drawer.
 */
export function ReaderToolDock({
  c,
  collapsed,
  onCollapsedChange,
  drawerOpen,
  onDrawerOpenChange,
  drawerRef,
  children,
}: {
  c: ThemeColors;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  drawerOpen: boolean;
  onDrawerOpenChange: (open: boolean) => void;
  drawerRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!drawerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (drawerRef.current && !drawerRef.current.contains(event.target as Node)) onDrawerOpenChange(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDrawerOpenChange(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen, drawerRef, onDrawerOpenChange]);

  const panelClass = "w-[112px] flex-col gap-1.5 rounded-2xl p-2 zen-card zen-glass";

  return (
    <>
      {!collapsed && (
        <div
          className={`hidden lg:flex absolute left-full top-1/2 -translate-y-1/2 ml-3 z-40 ${panelClass}`}
          style={{ borderColor: c.border }}
        >
          {children}
          <button
            type="button"
            onClick={() => {
              onDrawerOpenChange(false);
              onCollapsedChange(true);
            }}
            title="收起操作栏"
            className="mt-0.5 w-full rounded-lg py-1 text-xs opacity-65 hover:opacity-100 cursor-pointer"
            style={{ color: c.fgMuted }}
          >
            收起 ›
          </button>
        </div>
      )}
      {typeof document !== "undefined" &&
        createPortal(
          <div className={`fixed right-0 top-1/2 -translate-y-1/2 z-[45] ${!collapsed ? "lg:hidden" : ""}`}>
            {drawerOpen ? (
              <div ref={drawerRef} className={`relative z-50 mr-2 flex shadow-xl ${panelClass}`} style={{ borderColor: c.border }}>
                {children}
                <button
                  type="button"
                  onClick={() => onDrawerOpenChange(false)}
                  className="mt-0.5 w-full rounded-lg py-1 text-xs opacity-65 hover:opacity-100 cursor-pointer"
                  style={{ color: c.fgMuted }}
                >
                  收起 ›
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (collapsed && window.innerWidth >= 1024) onCollapsedChange(false);
                  else onDrawerOpenChange(true);
                }}
                aria-label="展开操作栏"
                title="展开操作栏"
                className="flex w-8 flex-col items-center gap-1 rounded-l-xl py-3 text-xs font-medium shadow-md cursor-pointer opacity-90 hover:opacity-100 transition-opacity"
                style={{ background: c.accent, color: c.accentFg }}
              >
                <span aria-hidden="true">‹</span>
                <span className="leading-tight [writing-mode:vertical-rl]">工具</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
