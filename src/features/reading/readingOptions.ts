import { useLayoutEffect, type RefObject } from "react";
import { savedView, saveView, useSavedView } from "../navigation/studyHistory";
import { READING_FONT_SIZES } from "./typography";

export const fonts = ["Lora", "Source Serif 4", "Open Sans"];
export const spacing = [1.55, 1.85, 2.15];
export const family = (index: number) => '"' + (fonts[index] ?? fonts[0]) + '", Georgia, serif';
export function useReadingStyle(legacy = () => 0) {
  const [fontIdx, setFontIdx] = useSavedView("size", legacy());
  const font = savedView("font", 0);
  const gap = savedView("line", 1);
  const base = READING_FONT_SIZES[fontIdx] ?? READING_FONT_SIZES[0];
  const lineHeight = spacing[gap] ?? 1.85;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--reader-typeface", family(font));
    return () => { root.style.removeProperty("--reader-typeface"); };
  }, [font]);
  return {fontIdx, setFontIdx, fontStyle:{ ...base, lineHeight, zhLineHeight: lineHeight - .18 }};
}

export function useReaderPosition(key: string, ref: RefObject<HTMLDivElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!active || !key || !node) return;
    const top = savedView("reader:" + key, 0);
    node.scrollTop = top;
    let mounted = true;
    const reposition = () => { if (mounted && !changed) node.scrollTop = top; };
    let changed = false;
    const onMove = () => { changed = true; };
    node.addEventListener("touchstart", onMove);
    node.addEventListener("wheel", onMove);
    void document.fonts.ready.then(reposition);
    let position = top;
    const track = () => { position = Math.round(node.scrollTop); };
    node.addEventListener("scroll", track, {passive:true});
    const save = () => saveView("reader:" + key, position);
    window.addEventListener("pagehide", save);
    return () => {
      mounted = false;
      save();
      node.removeEventListener("scroll",track);
      node.removeEventListener("touchstart", onMove);
      node.removeEventListener("wheel", onMove);
      window.removeEventListener("pagehide", save);
    };
  }, [key, ref, active]);
}
