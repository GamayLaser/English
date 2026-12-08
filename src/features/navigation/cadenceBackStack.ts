import { useEffect, useRef } from "react";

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

/**
 * 将一层 UI（目录、片库、播客集库等）挂到浏览器 history，使移动端边缘左滑先走这一层，而不是直接离开站点或跳路由。
 */
export function useCadenceBackStep(active: boolean, onBack: () => void, layerKey: unknown = 0) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    return pushCadenceBackStep(() => onBackRef.current());
  }, [active, layerKey]);
}