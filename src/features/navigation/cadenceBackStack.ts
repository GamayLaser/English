import { useEffect, useReducer, useRef } from "react";

type BackStep = {
  id: number;
  onBack: () => void;
};

let listenerInstalled = false;
let nextStepId = 0;
const steps: BackStep[] = [];
let ignoreNextPop = false;

function ensurePopListener() {
  if (listenerInstalled || typeof window === "undefined") return;
  listenerInstalled = true;
  window.addEventListener("popstate", () => {
    if (ignoreNextPop) {
      ignoreNextPop = false;
      return;
    }
    const step = steps.pop();
    step?.onBack();
  });
}

/** 压入一条可与系统「返回 / 左滑返回」对应的站内步骤；返回 disposer，在 UI 主动关闭时应调用以同步 history。 */
export function pushCadenceBackStep(onBack: () => void): () => void {
  ensurePopListener();
  const id = nextStepId++;
  steps.push({ id, onBack });
  window.history.pushState({ cadenceBack: id }, "");
  return () => {
    const idx = steps.findIndex((step) => step.id === id);
    if (idx < 0) return;
    steps.splice(idx, 1);
    const state = window.history.state as { cadenceBack?: number } | null;
    if (state?.cadenceBack === id) {
      ignoreNextPop = true;
      window.history.back();
    }
  };
}

const dismissers: { id: number; dismiss: () => void }[] = [];

/**
 * 安卓系统返回先调用此函数，关闭最近打开的浮层（选词卡、弹窗、菜单）。键盘展开时系统输入法会先消费返回。
 * 返回 false 时由原生继续走 WebView 历史，历史为空才退出 App。
 */
function handleNativeBack(): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (active?.matches("input, textarea, select, [contenteditable='true']")) active.blur();
  const top = dismissers[dismissers.length - 1];
  if (top) {
    top.dismiss();
    return true;
  }
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) {
    selection.removeAllRanges();
    return true;
  }
  return false;
}

if (typeof window !== "undefined") {
  (window as Window & { __cadenceBack?: () => boolean }).__cadenceBack = handleNativeBack;
}

/** 不占用 history 的临时浮层：系统返回时关闭，但不会与页面级返回步骤互相干扰。 */
export function useCadenceDismiss(active: boolean, onDismiss: () => void) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!active) return;
    const id = nextStepId++;
    dismissers.push({ id, dismiss: () => onDismissRef.current() });
    return () => {
      const idx = dismissers.findIndex((entry) => entry.id === id);
      if (idx >= 0) dismissers.splice(idx, 1);
    };
  }, [active]);
}

/**
 * 将一层 UI（目录、片库、播客集库等）挂到浏览器 history，使移动端边缘左滑先走这一层，而不是直接离开站点或跳路由。
 */
export function useCadenceBackStep(active: boolean, onBack: () => void) {
  // Multiple layers share one pending step. Rearm it only after a real pop,
  // so toggling the tool drawer cannot race history.back() with pushState().
  const [popped, rearm] = useReducer((version: number) => version + 1, 0);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    return pushCadenceBackStep(() => {
      onBackRef.current();
      rearm();
    });
  }, [active, popped]);
}