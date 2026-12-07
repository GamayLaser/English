import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, type RefObject } from "react";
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

/** 阅读器、影视工具栏共用的浮动按钮尺寸与拖拽边界。 */
const TOOL_FAB_SIZE = 44;
const TOOL_FAB_EDGE = 10;
const TOOL_PANEL_WIDTH = 138;
const TOOL_FAB_POS_KEY = "workspace:tool-fab-pos-v1";

function clampNumber(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function readStoredFabPosition(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(TOOL_FAB_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof parsed.x !== "number" || typeof parsed.y !== "number") return null;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    return { x: parsed.x, y: parsed.y };
  } catch {
    return null;
  }
}

function ToolSlidersIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
      <circle cx="9" cy="7" r="2.1" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="12" r="2.1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="17" r="2.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function ToolCloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/**
 * 阅读/影视页的操作栏入口。收起后是一枚可拖动的小圆钮（纯图标，不带文字），
 * 可以拖到屏幕任意位置，位置会记住；点一下在圆钮旁浮出操作面板，再点一下收起。
 */
export function ReaderToolDock({
  c,
  drawerOpen,
  onDrawerOpenChange,
  drawerRef,
  children,
}: {
  c: ThemeColors;
  drawerOpen: boolean;
  onDrawerOpenChange: (open: boolean) => void;
  drawerRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const [viewport, setViewport] = useState(() => ({
    w: typeof window === "undefined" ? 1280 : window.innerWidth,
    h: typeof window === "undefined" ? 800 : window.innerHeight,
  }));
  const [pos, setPosState] = useState(() => {
    const w = typeof window === "undefined" ? 1280 : window.innerWidth;
    const h = typeof window === "undefined" ? 800 : window.innerHeight;
    const stored = readStoredFabPosition() ?? { x: w - TOOL_FAB_SIZE - TOOL_FAB_EDGE, y: Math.round(h * 0.4) };
    return {
      x: clampNumber(stored.x, TOOL_FAB_EDGE, w - TOOL_FAB_SIZE - TOOL_FAB_EDGE),
      y: clampNumber(stored.y, TOOL_FAB_EDGE, h - TOOL_FAB_SIZE - TOOL_FAB_EDGE),
    };
  });
  const posRef = useRef(pos);
  const [dragging, setDragging] = useState(false);
  const [panelHeight, setPanelHeight] = useState(0);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const setPos = (next: { x: number; y: number }) => {
    posRef.current = next;
    setPosState(next);
  };

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setViewport({ w, h });
      setPos({
        x: clampNumber(posRef.current.x, TOOL_FAB_EDGE, w - TOOL_FAB_SIZE - TOOL_FAB_EDGE),
        y: clampNumber(posRef.current.y, TOOL_FAB_EDGE, h - TOOL_FAB_SIZE - TOOL_FAB_EDGE),
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useLayoutEffect(() => {
    if (!drawerOpen) return;
    const el = drawerRef.current;
    if (!el) return;
    const measure = () => setPanelHeight(el.offsetHeight);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [drawerOpen, drawerRef]);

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

  const onFabPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: posRef.current.x,
      originY: posRef.current.y,
      moved: false,
    };
    setDragging(true);
  };

  const onFabPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    setPos({
      x: clampNumber(drag.originX + dx, TOOL_FAB_EDGE, viewport.w - TOOL_FAB_SIZE - TOOL_FAB_EDGE),
      y: clampNumber(drag.originY + dy, TOOL_FAB_EDGE, viewport.h - TOOL_FAB_SIZE - TOOL_FAB_EDGE),
    });
  };

  const finishDrag = (event: ReactPointerEvent<HTMLButtonElement>, cancelled = false) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (cancelled) return;
    if (!drag.moved) {
      onDrawerOpenChange(!drawerOpen);
      return;
    }
    try {
      localStorage.setItem(TOOL_FAB_POS_KEY, JSON.stringify(posRef.current));
    } catch {}
  };

  const openSideways =
    pos.x + TOOL_FAB_SIZE + 10 + TOOL_PANEL_WIDTH <= viewport.w - TOOL_FAB_EDGE;
  const panelLeft = openSideways
    ? pos.x + TOOL_FAB_SIZE + 10
    : clampNumber(pos.x - TOOL_PANEL_WIDTH - 10, TOOL_FAB_EDGE, viewport.w - TOOL_PANEL_WIDTH - TOOL_FAB_EDGE);
  const panelTop = panelHeight
    ? clampNumber(pos.y + TOOL_FAB_SIZE / 2 - panelHeight / 2, TOOL_FAB_EDGE, viewport.h - panelHeight - TOOL_FAB_EDGE)
    : clampNumber(pos.y, TOOL_FAB_EDGE, viewport.h - 260);

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <button
        type="button"
        data-tool-float
        aria-label={drawerOpen ? "收起操作栏" : "打开操作栏"}
        aria-expanded={drawerOpen}
        title={drawerOpen ? "收起操作栏" : "打开操作栏（可拖动到任意位置）"}
        onPointerDown={onFabPointerDown}
        onPointerMove={onFabPointerMove}
        onPointerUp={(event) => finishDrag(event)}
        onPointerCancel={(event) => finishDrag(event, true)}
        className="fixed z-[60] grid touch-none select-none place-items-center rounded-full transition-shadow duration-150"
        style={{
          left: pos.x,
          top: pos.y,
          width: TOOL_FAB_SIZE,
          height: TOOL_FAB_SIZE,
          background: drawerOpen ? c.accent : c.card,
          color: drawerOpen ? c.accentFg : c.fgSub,
          border: `1px solid ${drawerOpen ? c.accent : c.border}`,
          boxShadow: dragging
            ? "0 16px 32px -12px rgba(0,0,0,0.5), 0 0 0 6px var(--accent-soft)"
            : "0 8px 20px -10px rgba(0,0,0,0.42)",
          cursor: dragging ? "grabbing" : "grab",
          transform: dragging ? "scale(1.06)" : undefined,
        }}
      >
        {drawerOpen ? <ToolCloseIcon /> : <ToolSlidersIcon />}
      </button>
      {drawerOpen && (
        <div
          ref={drawerRef}
          data-tool-float
          role="dialog"
          aria-label="操作栏"
          className="zen-no-scrollbar fixed z-[61] flex flex-col gap-1 overflow-y-auto rounded-2xl p-1.5 zen-card zen-glass shadow-2xl"
          style={{
            left: panelLeft,
            top: panelTop,
            width: TOOL_PANEL_WIDTH,
            maxHeight: viewport.h - TOOL_FAB_EDGE * 2,
            borderColor: c.border,
          }}
        >
          {children}
        </div>
      )}
    </>,
    document.body,
  );
}
