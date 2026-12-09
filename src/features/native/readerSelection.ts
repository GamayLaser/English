import { registerPlugin } from "@capacitor/core";
import { isAndroidApp } from "./nativeApp";

const ReaderSelection = registerPlugin<{ setMenuSuppressed(options: { suppressed: boolean }): Promise<void> }>("ReaderSelection");

const LEARNING_TEXT = "[data-transcript-line], [data-reading-line], [data-cue-en]";
const EDITABLE = "input, textarea, select, [contenteditable='true'], [data-selection-popup]";

/**
 * 学习正文里长按选词只弹 AI 翻译卡：触摸开始时告诉原生这次选区是否在正文里，
 * 原生据此清空系统复制菜单（保留选词手柄）；输入框等其他位置保留系统菜单。
 */
export function installReaderSelectionMenu() {
  if (!isAndroidApp()) return () => {};
  let suppressed = false;
  const onTouchStart = (event: TouchEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const next = Boolean(target?.closest(LEARNING_TEXT) && !target.closest(EDITABLE));
    if (next === suppressed) return;
    suppressed = next;
    void ReaderSelection.setMenuSuppressed({ suppressed: next }).catch(() => {});
  };
  document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
  return () => document.removeEventListener("touchstart", onTouchStart, { capture: true });
}
