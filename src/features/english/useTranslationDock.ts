import { useLayoutEffect, type RefObject } from "react";

export const mobileAnswerLayout = () => window.matchMedia("(max-width: 1023px), (pointer: coarse)").matches;

// Keep the same textarea mounted throughout IME composition. Keyboard animation
// changes layout in some WebViews, but only pans/resizes visualViewport in Safari.
export function useTranslationDock(ref: RefObject<HTMLDivElement | null>, focused: boolean) {
  useLayoutEffect(() => {
    const panel = ref.current;
    const slot = panel?.parentElement;
    if (!focused || !panel || !slot) return;
    const viewport = window.visualViewport;
    let frame = 0;
    let closeTimer = 0;
    const initialWidth = window.innerWidth;
    const initialHeight = window.innerHeight;
    let sawKeyboard = false;
    const release = () => {
      panel.classList.remove("is-docked");
      for (const property of ["top", "left", "width", "height"]) panel.style.removeProperty(property);
      slot.style.removeProperty("height");
    };
    const layout = () => {
      const height = Math.min(viewport?.height ?? window.innerHeight, window.innerHeight);
      // Android's keyboard back button can leave the textarea focused. Only
      // leave the editor after a full shrink/restore cycle at the same width.
      window.clearTimeout(closeTimer);
      if (Math.abs(initialWidth - window.innerWidth) > 40 || (viewport?.scale ?? 1) > 1.05) {
        sawKeyboard = false;
      } else if (initialHeight - height > 120) {
        sawKeyboard = true;
      } else if (sawKeyboard && height >= initialHeight - 60 && mobileAnswerLayout()) {
        closeTimer = window.setTimeout(() => panel.querySelector("textarea")?.blur(), 180);
      }
      if (!mobileAnswerLayout() && window.innerHeight - height < 80) {
        release();
        return;
      }
      if (!panel.classList.contains("is-docked")) {
        slot.style.height = panel.getBoundingClientRect().height + "px";
        panel.classList.add("is-docked");
      }
      Object.assign(panel.style, {
        top: (viewport?.offsetTop ?? 0) + "px",
        left: (viewport?.offsetLeft ?? 0) + "px",
        width: (viewport?.width ?? window.innerWidth) + "px",
        height: height + "px",
      });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };
    layout();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(closeTimer);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      release();
    };
  }, [ref, focused]);
}
