import { memo, useEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "../ui/navigationIcons";
import type { VocabEntry } from "@shared/schemas";
import { VocabLinkedText } from "../english/VocabCardPopover";
import { MEDIA_SHORTCUT_HINT } from "../../features/media/mediaKeys";
import { DUAL_GAP_TARGET, type SpreadLayoutState } from "../../features/reading/dualPageSpread";
import { SleepButton } from "../../features/media/SleepButton";
import { savedView, saveView } from "../../features/navigation/studyHistory";
import { BackButton } from "../ui/BackButton";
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
  return cardWidth > 0 && cardWidth < 960 ? "双页（需宽屏）" : "双页·开";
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
          ? "reader-screen fixed inset-0 z-40 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 py-1.5 sm:px-2 sm:py-2.5 lg:px-2 lg:py-3"
          : `reader-screen zen-page-enter -mx-3 -my-3 sm:-mx-4 sm:-my-4 flex min-h-0 items-stretch justify-center overflow-hidden px-0.5 sm:px-2 md:-mx-7 md:-my-6 md:px-2.5 h-[calc(100dvh-3.5rem)] py-1.5 sm:py-2.5`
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
        style={dualSpreadActive ? undefined : { boxShadow: "var(--shadow-book)", background: "var(--bg-paper)", border: `1px solid ${c.border}` }}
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
                className="relative z-10 shrink-0 grid grid-cols-2 gap-12 px-3 lg:pl-5 lg:pr-24 pt-3 pb-0.5 text-xs tracking-[0.14em] uppercase opacity-50 select-none"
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
              dualSpreadActive ? "overflow-hidden ml-2 mr-16 my-1.5 lg:ml-4 lg:mr-24 lg:my-2" : "overflow-y-auto px-1.5 py-4 sm:px-4 sm:py-5 lg:pr-20"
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
      className={`relative text-center ${!immersive ? "max-lg:px-10" : ""} ${compact ? "border-b pb-3.5 mb-4" : immersive ? "mb-4" : "border-b pb-5 mb-6"}`}
      style={{ borderColor: c.borderSub, breakAfter: "avoid" }}
    >
      {!immersive && <BackButton reader />}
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
  showLiaison = false,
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
  showLiaison?: boolean;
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
                      <CloseIcon size={11} />
                    </button>
                  )}
                </span>
              ) : (
                <VocabLinkedText
                  key={index}
                  text={segment.text}
                  matcher={vocabMatcher}
                  excludedIds={vocabMastered}
                  showLiaison={showLiaison}
                  onOpen={onOpenVocab}
                />
              )
            ))
          ) : (
            <VocabLinkedText text={text} matcher={vocabMatcher} excludedIds={vocabMastered} tokens={tokens} showLiaison={showLiaison} onOpen={onOpenVocab} />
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
      className="zen-tool-chip reader-tool-action w-full shrink-0 whitespace-nowrap rounded-[10px] px-2.5 text-[12px] font-medium text-center cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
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
 * 阅读/影视页的右侧工具栏：
 * PC 端默认右侧悬浮条（可收起）；移动端与收起态贴右边沿显示细竖条，点开弹出紧凑竖排面板。
 */
export function ReaderToolDock({
  resumeFollow,
  c,
  drawerOpen,
  onDrawerOpenChange,
  drawerRef,
  boundsRef: _boundsRef,
  playbackActive = false,
  children,
}: {
  c: ThemeColors;
  resumeFollow?: () => void;
  drawerOpen: boolean;
  onDrawerOpenChange: (open: boolean) => void;
  drawerRef: RefObject<HTMLDivElement | null>;
  boundsRef?: { readonly current: HTMLElement | null };
  /** When false, hide sleep timer until media is playing (or armed). */
  playbackActive?: boolean;
  children: ReactNode;
}) {
  const [pcDockCollapsed, setPcDockCollapsed] = useState(false);
  const [dockY,setDockY] = useState(() => savedView("dock-y",50));
  const drag = useRef({origin:0, moved:false, y:50});

  useEffect(() => {
    if (!drawerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (drawerRef.current && target && !drawerRef.current.contains(target)) {
        onDrawerOpenChange(false);
      }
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

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      {resumeFollow && <button type="button" className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-40 min-h-10 -translate-x-1/2 rounded-full bg-accent px-4 text-sm text-[var(--accent-on-primary)] shadow-md" onClick={resumeFollow}>回到当前句 ↓</button>}
      {!pcDockCollapsed && (
        <aside
          aria-label="页面阅读与播放工具"
          className="reader-tool-dock hidden lg:flex fixed right-3 top-1/2 -translate-y-1/2 z-[45] w-[92px] max-h-[calc(100dvh-32px)] overflow-y-auto zen-no-scrollbar flex-col gap-1.5 rounded-2xl p-1.5 zen-card zen-glass"
        >
          {children}
          {playbackActive && <SleepButton />}
          <button
            type="button"
            onClick={() => setPcDockCollapsed(true)}
            aria-label="收起右侧工具栏"
            className="text-xs min-h-9 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
            style={{ color: c.fgMuted }}
          >
            收起 ›
          </button>
        </aside>
      )}

      <div
        ref={drawerRef}
        style={{top:drawerOpen?"50%":dockY+"%"}}
        className={`fixed right-0 top-1/2 -translate-y-1/2 z-[45] ${pcDockCollapsed ? "" : "lg:hidden"}`}
      >
        {drawerOpen ? (
          <div className="reader-tool-dock mr-2 w-[96px] max-h-[calc(100dvh-32px)] overflow-y-auto zen-no-scrollbar flex flex-col gap-1.5 rounded-2xl p-1.5 shadow-xl zen-card zen-glass">
            {children}
            {playbackActive && <SleepButton />}
            <button
              type="button"
              onClick={() => onDrawerOpenChange(false)}
              className="text-xs min-h-9 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
              style={{ color: c.fgMuted }}
            >
              收起 ›
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (drag.current.moved) { drag.current.moved=false; return; }
              if (pcDockCollapsed) setPcDockCollapsed(false);
              else onDrawerOpenChange(true);
            }}
            onPointerDown={e=>{drag.current={origin:e.clientY,moved:false,y:dockY}; e.currentTarget.setPointerCapture(e.pointerId);}}
            onPointerMove={e=>{
              if (!e.currentTarget.hasPointerCapture(e.pointerId) || Math.abs(e.clientY-drag.current.origin)<5) return;
              drag.current.moved=true;
              drag.current.y=Math.max(12,Math.min(88,e.clientY/innerHeight*100));
              setDockY(drag.current.y);
            }}
            onPointerUp={()=>{ if (drag.current.moved) saveView("dock-y",drag.current.y); }}
            aria-label="展开工具栏"
            className="touch-none w-4 h-16 before:absolute before:inset-y-0 before:-left-3 before:right-0 rounded-l-md flex items-center justify-center shadow-md cursor-pointer opacity-90 hover:opacity-100 transition-opacity"
            style={{ background: c.accent, color: c.accentFg }}
          >
            <span className="w-0.5 h-7 rounded-full bg-white/85" />
          </button>
        )}
      </div>
    </>,
    document.body,
  );
}
