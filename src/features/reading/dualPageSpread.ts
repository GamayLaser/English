import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";

/** 双页分栏中间书脊间隙（与小说阅读一致） */
export const DUAL_GAP_TARGET = 48;
const DUAL_PAGE_KEY = "english:dual-page-v1";

/** Wide screens start in the book spread. A saved choice wins over the default. */
export function loadDualPagePreference(): boolean {
  const saved = workspaceStorage.getItem(DUAL_PAGE_KEY);
  if (saved === "0") return false;
  if (saved === "1") return true;
  return typeof window !== "undefined" && window.innerWidth >= 960;
}

export function saveDualPagePreference(enabled: boolean) {
  workspaceStorage.setItem(DUAL_PAGE_KEY, enabled ? "1" : "0");
}

/** Dual-page controls and layout only apply on a desktop-width window. */
export function usePcLayout() {
  const [pc, setPc] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setPc(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return pc;
}

export type SpreadLayoutState = {
  cardWidth: number;
  width: number;
  height: number;
  numCols: number;
  totalSpreads: number;
};

export const INITIAL_SPREAD_LAYOUT: SpreadLayoutState = {
  cardWidth: 0,
  width: 0,
  height: 0,
  numCols: 2,
  totalSpreads: 1,
};

/** Measure the book spread after the layout settles, shared by the novel and podcast readers. */
export function useDualPageSpread(
  enabled: boolean,
  cardRef: RefObject<HTMLElement | null>,
  viewportRef: RefObject<HTMLElement | null>,
  trackRef: RefObject<HTMLElement | null>,
  setLayout: Dispatch<SetStateAction<SpreadLayoutState>>,
  setPage: Dispatch<SetStateAction<number>>,
  watchKey: string,
) {
  useEffect(() => {
    if (!enabled) return;
    const cardEl = cardRef.current;
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!cardEl || !viewport || !track) return;

    let rafId = 0;
    let timer = 0;
    const measure = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const cardWidth = Math.floor(cardEl.clientWidth);
        const width = Math.floor(viewport.clientWidth);
        const height = Math.floor(viewport.clientHeight);
        if (cardWidth < 960 || height < 180 || width <= 0) {
          setLayout((prev) =>
            prev.cardWidth === cardWidth && prev.width === width && prev.height === height && prev.totalSpreads === 1
              ? prev
              : { cardWidth, width, height, numCols: 1, totalSpreads: 1 },
          );
          return;
        }
        const columnWidth = Math.max(200, Math.floor((width - DUAL_GAP_TARGET) / 2));
        const exactGap = width - 2 * columnWidth;
        const columnSpan = columnWidth + exactGap;
        const numCols = Math.max(1, Math.round((track.scrollWidth + exactGap) / columnSpan));
        const totalSpreads = Math.max(1, Math.ceil(numCols / 2));
        setLayout((prev) =>
          prev.cardWidth === cardWidth &&
          prev.width === width &&
          prev.height === height &&
          prev.numCols === numCols &&
          prev.totalSpreads === totalSpreads
            ? prev
            : { cardWidth, width, height, numCols, totalSpreads },
        );
        setPage((page) => Math.max(0, Math.min(totalSpreads - 1, page)));
      });
    };

    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 100);
    };
    schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(cardEl);
    observer.observe(viewport);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [enabled, watchKey, cardRef, viewportRef, trackRef, setLayout, setPage]);
}