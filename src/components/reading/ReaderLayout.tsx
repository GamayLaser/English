import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { VocabEntry } from "@shared/schemas";
import { VocabLinkedText } from "../english/VocabCardPopover";
import { MEDIA_SHORTCUT_HINT } from "../../features/media/mediaKeys";
import { DUAL_GAP_TARGET, type SpreadLayoutState } from "../../features/reading/dualPageSpread";
import { BILINGUAL_ZH_CLASS, READING_FONT_FAMILY } from "../../features/reading/typography";
import { buildAnnotatedSegments, type MediaAnnotation } from "../../features/reading/mediaAnnotations";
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
  children,
}: {
  immersive: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        immersive
          ? "fixed inset-0 z-40 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 py-1.5 sm:px-2 sm:py-2.5 lg:px-2 lg:py-3"
          : `zen-page-enter -mx-3 -my-3 sm:-mx-4 sm:-my-4 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 sm:px-2 md:-mx-7 md:-my-6 md:px-2.5 h-[calc(100dvh-3.5rem)] py-1.5 sm:py-2.5`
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
        dualPage ? "max-w-5xl lg:max-w-[1720px]" : immersive ? "max-w-5xl lg:max-w-[min(74rem,100%)]" : "max-w-5xl"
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
  lineId,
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
  annotations,
  activeLineRef,
  onActivate,
  onDoubleClick,
  onOpenVocab,
  onCaptureSelection,
  onRemoveAnnotation,
}: {
  cueId?: string;
  lineId?: string;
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
  annotations?: MediaAnnotation[];
  activeLineRef?: RefObject<HTMLParagraphElement | null>;
  onActivate?: () => void;
  onDoubleClick?: () => void;
  onOpenVocab: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
  onCaptureSelection?: () => void;
  onRemoveAnnotation?: (selectedText: string, startIndex?: number) => void;
}) {
  const annotated = annotations && annotations.length > 0 ? annotations : null;
  return (
    <div
      data-audio-cue={cueId}
      data-transcript-line={lineId ?? cueId}
      className={`select-text group relative ${active ? "novel-cue-active" : ""}`}
      style={breakInside ? { breakInside: "avoid" } : undefined}
      onMouseUp={onCaptureSelection ? (event) => {
        if (event.target instanceof HTMLElement && event.target.closest("button")) return;
        onCaptureSelection();
      } : undefined}
    >
      <p
        ref={activeLineRef}
        lang="en"
        data-cue-en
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
          {annotated ? (
            buildAnnotatedSegments(text, annotated).map((segment, index) => (
              segment.translation ? (
                <span key={index} className="group/ann relative inline">
                  <span
                    className="underline decoration-dotted underline-offset-4"
                    style={{ textDecorationColor: c.accent }}
                  >
                    {segment.text}
                  </span>
                  <span className="ml-1 align-baseline font-sans text-[0.72em] font-medium" style={{ color: c.accent }}>
                    {segment.translation}
                  </span>
                  {onRemoveAnnotation && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onMouseUp={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveAnnotation(segment.text, segment.startIndex);
                      }}
                      className="ml-1 inline-flex items-center justify-center px-1 py-0.5 text-[11px] leading-none opacity-75 hover:opacity-100 cursor-pointer"
                      style={{ color: c.accent }}
                      aria-label={`删除 ${segment.text} 的释义`}
                    >
                      ✕
                    </button>
                  )}
                </span>
              ) : (
                <VocabLinkedText
                  key={index}
                  text={segment.text}
                  matcher={vocabMatcher}
                  excludedIds={vocabMastered}
                  onOpen={onOpenVocab}
                />
              )
            ))
          ) : (
            <VocabLinkedText text={text} matcher={vocabMatcher} excludedIds={vocabMastered} tokens={tokens} onOpen={onOpenVocab} />
          )}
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
      className="zen-tool-chip w-full shrink-0 whitespace-nowrap min-h-8 rounded-[10px] px-2.5 text-[12px] font-medium text-center cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
      style={active ? { background: c.accentDim, color: c.accent } : { background: c.inputBg, color: c.fgSub }}
    >
      {label}
    </button>
  );
}

export function ReaderToolDivider({ c }: { c: ThemeColors }) {
  return <div className="my-0.5 h-px w-full" style={{ background: c.borderSub }} aria-hidden="true" />;
}

const TOOL_FAB_EDGE = 10;

type ToolBounds = { left: number; right: number; top: number; bottom: number };

function viewportBounds(): ToolBounds {
  const w = typeof window === "undefined" ? 1280 : window.innerWidth;
  const h = typeof window === "undefined" ? 800 : window.innerHeight;
  return { left: TOOL_FAB_EDGE, right: w - TOOL_FAB_EDGE, top: TOOL_FAB_EDGE, bottom: h - TOOL_FAB_EDGE };
}

/** PC 端把按钮限制在正文/书页范围内，而不是贴到窗口边缘。 */
function measureToolBounds(element: HTMLElement | null): ToolBounds {
  const base = viewportBounds();
  if (!element) return base;
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) return base;
  return {
    left: Math.max(base.left, rect.left),
    right: Math.min(base.right, rect.right),
    top: Math.max(base.top, rect.top + 16),
    bottom: Math.min(base.bottom, rect.bottom - 16),
  };
}

/** 两根推子（横轨 + 竖把手）的「操作台」图标，小尺寸下依然清晰。 */
function ToolSlidersIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M4 9h16M4 15h16" />
      </g>
      <circle cx="15.2" cy="9" r="2.5" fill="currentColor" />
      <circle cx="8.8" cy="15" r="2.5" fill="currentColor" />
    </svg>
  );
}

function ToolCloseIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
      <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
    </svg>
  );
}

/**
 * 阅读/影视页的操作栏入口：固定位置轻量胶囊（「设置」），
 * 避免拖拽误触；点击展开分块清晰的操作面板，移动端在右下角便于单手操作。
 */
export function ReaderToolDock({
  c,
  drawerOpen,
  onDrawerOpenChange,
  drawerRef,
  boundsRef,
  children,
}: {
  c: ThemeColors;
  drawerOpen: boolean;
  onDrawerOpenChange: (open: boolean) => void;
  drawerRef: RefObject<HTMLDivElement | null>;
  boundsRef?: { readonly current: HTMLElement | null };
  children: ReactNode;
}) {
  const [bounds, setBounds] = useState<ToolBounds>(viewportBounds);

  const refreshBounds = useCallback(() => {
    setBounds(measureToolBounds(boundsRef?.current ?? null));
  }, [boundsRef]);

  useLayoutEffect(() => {
    refreshBounds();
    const timer = window.setTimeout(refreshBounds, 260);
    window.addEventListener("resize", refreshBounds);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", refreshBounds);
    };
  }, [refreshBounds]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-tool-float]")) return;
      onDrawerOpenChange(false);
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
  }, [drawerOpen, onDrawerOpenChange]);

  if (typeof document === "undefined") return null;

  const isNarrow = typeof window !== "undefined" && window.innerWidth < 768;
  const rightOffset = isNarrow ? 12 : Math.max(12, window.innerWidth - bounds.right + 10);
  const triggerBottom = isNarrow ? 76 : undefined;
  const triggerTop = isNarrow ? undefined : Math.max(68, bounds.top + 8);
  const panelTop = isNarrow ? undefined : (triggerTop ?? 68) + 46;
  const panelBottom = isNarrow ? 124 : undefined;
  const panelMaxHeight = isNarrow
    ? Math.max(200, window.innerHeight - 148)
    : Math.max(200, bounds.bottom - (panelTop ?? 114) - 12);

  return createPortal(
    <>
      <button
        type="button"
        data-tool-float
        data-open={drawerOpen ? "true" : undefined}
        aria-label={drawerOpen ? "收起阅读设置" : "打开阅读设置"}
        aria-expanded={drawerOpen}
        onClick={() => onDrawerOpenChange(!drawerOpen)}
        className="zen-tool-fab fixed z-[60] inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold shadow-lg transition-transform active:scale-95 cursor-pointer select-none"
        style={{
          right: rightOffset,
          top: triggerTop,
          bottom: triggerBottom,
          background: drawerOpen ? c.accent : "var(--fab-bg)",
          color: drawerOpen ? c.accentFg : "var(--fab-fg)",
          border: `1px solid ${drawerOpen ? c.accent : "var(--fab-border)"}`,
          boxShadow: "var(--fab-shadow)",
        }}
      >
        {drawerOpen ? <ToolCloseIcon /> : <ToolSlidersIcon />}
        <span>{drawerOpen ? "收起" : "设置"}</span>
      </button>
      {drawerOpen && (
        <div
          ref={drawerRef}
          data-tool-float
          role="dialog"
          aria-label="阅读与播放设置"
          className="zen-tool-panel zen-no-scrollbar fixed z-[61] flex w-[216px] flex-col gap-1.5 overflow-y-auto rounded-2xl p-2.5 shadow-2xl"
          style={{
            right: rightOffset,
            top: panelTop,
            bottom: panelBottom,
            maxHeight: panelMaxHeight,
          }}
        >
          {children}
        </div>
      )}
    </>,
    document.body,
  );
}
