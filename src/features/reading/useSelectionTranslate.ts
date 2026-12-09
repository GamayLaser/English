import { useCallback, useEffect, useRef, useState } from "react";
import { addUserChunk, type ChunkSource } from "../chunks/chunksStore";
import { loadAiSettings } from "../english/aiSettings";
import { quickTranslate } from "../translator/quickTranslate";
import { useCadenceDismiss } from "../navigation/cadenceBackStack";
import { removeMediaAnnotation, upsertMediaAnnotation, type MediaAnnotation } from "./mediaAnnotations";

export interface PendingSelection {
  lineId: string;
  text: string;
  startIndex?: number;
  translation: string;
  x: number;
  y: number;
  above?: boolean;
}

const POPUP_WIDTH = 320;
const POPUP_HEIGHT = 216;

/**
 * 播客/课程正文的「选中即翻译」：选中英文短语后弹卡，译文可改，
 * 支持写入行内标注（标注在文中）与收藏语块。
 */
export function useSelectionTranslate({
  contentKey,
  chunkContext,
  source = "podcast",
  onAnnotationsChange,
}: {
  contentKey: string;
  chunkContext: string;
  source?: ChunkSource;
  onAnnotationsChange: (annotations: MediaAnnotation[]) => void;
}) {
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const [chunkSaved, setChunkSaved] = useState(false);
  const [message, setMessage] = useState("");

  const latest = useRef({ contentKey, chunkContext, source, onAnnotationsChange });
  latest.current = { contentKey, chunkContext, source, onAnnotationsChange };

  useEffect(() => {
    setPending(null);
    setBusy(false);
    setChunkSaved(false);
    setMessage("");
  }, [contentKey]);

  const lastCapturedRef = useRef("");

  const close = useCallback(() => {
    lastCapturedRef.current = "";
    setPending(null);
    setChunkSaved(false);
    setMessage("");
  }, []);

  useCadenceDismiss(Boolean(pending), () => {
    close();
    window.getSelection()?.removeAllRanges();
  });

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending, close]);

  const capture = useCallback(async (lineId: string, sourceText: string) => {
    const selection = window.getSelection();
    const selectedText = (selection?.toString() ?? "").replace(/\s+/g, " ").trim();
    if (!selectedText || !selection?.rangeCount) {
      lastCapturedRef.current = "";
      setPending(null);
      setMessage("");
      return;
    }

    const anchor = (node: Node | null) => {
      const element = node instanceof Element ? node : node?.parentElement ?? null;
      return {
        lineId: element?.closest<HTMLElement>("[data-transcript-line]")?.dataset.transcriptLine ?? null,
        inEnglish: Boolean(element?.closest("[data-cue-en]")),
      };
    };
    const start = anchor(selection.anchorNode);
    const end = anchor(selection.focusNode);
    if (start.lineId !== lineId || end.lineId !== lineId || !start.inEnglish || !end.inEnglish) {
      return;
    }

    const sig = `${lineId}:${selectedText}`;
    if (sig === lastCapturedRef.current) return;
    lastCapturedRef.current = sig;

    const range = selection.getRangeAt(0);
    const rawRect = range.getBoundingClientRect();
    const clientRects = range.getClientRects();
    const rect =
      rawRect.width === 0 && rawRect.height === 0 && clientRects.length > 0
        ? clientRects[0]
        : rawRect;
    const width = Math.min(POPUP_WIDTH, window.innerWidth - 24);
    const half = width / 2 + 12;
    const x = Math.min(window.innerWidth - half, Math.max(half, rect.left + rect.width / 2));
    const spaceBelow = window.innerHeight - rect.bottom;
    const above = spaceBelow < POPUP_HEIGHT && rect.top > spaceBelow;
    const y = above ? Math.max(12, rect.top - 12) : Math.min(window.innerHeight - 12, rect.bottom + 14);
    const index = sourceText.toLocaleLowerCase().indexOf(selectedText.toLocaleLowerCase());

    setPending({ lineId, text: selectedText, startIndex: index >= 0 ? index : undefined, translation: "", x, y, above });
    setChunkSaved(false);
    setMessage("");
    setBusy(true);
    try {
      const settings = loadAiSettings();
      const translation = await quickTranslate({ settings, text: selectedText, mode: "en2zh" });
      setPending((current) => (
        current && current.lineId === lineId && current.text === selectedText
          ? { ...current, translation }
          : current
      ));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "翻译失败，请重试。");
    } finally {
      setBusy(false);
    }
  }, []);

  // 统一处理 PC 拖拽松手与移动端长按/拖动选词手柄：按下过程中不频繁翻译，松手后立即弹出。
  useEffect(() => {
    let timer: number | null = null;
    let isPointerDown = false;
    // 安卓长按选词会取消触摸序列，随后拖动的是原生手柄，网页收不到松手事件。
    let nativeSelecting = false;

    const tryCaptureFromSelection = () => {
      if (document.activeElement?.closest("[data-selection-popup]")) return;
      const sel = window.getSelection();
      const text = (sel?.toString() ?? "").replace(/\s+/g, " ").trim();
      if (!text || !sel?.rangeCount) return;
      const node = sel.anchorNode;
      const el = node instanceof Element ? node : node?.parentElement ?? null;
      const lineEl = el?.closest<HTMLElement>("[data-transcript-line]");
      const enEl = el?.closest<HTMLElement>("[data-cue-en]");
      if (!lineEl || !enEl) return;
      const lineId = lineEl.dataset.transcriptLine;
      const sourceText = (enEl.textContent ?? "").replace(/\s+/g, " ").trim();
      if (lineId && sourceText) void capture(lineId, sourceText);
    };

    const scheduleCapture = (delayMs: number) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        tryCaptureFromSelection();
      }, delayMs);
    };

    const onPointerDown = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-selection-popup]")) return;
      isPointerDown = true;
      nativeSelecting = false;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const onPointerUp = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-selection-popup]")) return;
      isPointerDown = false;
      scheduleCapture(24);
    };

    const onPointerCancel = () => {
      if (!isPointerDown) return;
      isPointerDown = false;
      nativeSelecting = true;
      scheduleCapture(450);
    };

    const onSelectionChange = () => {
      if (isPointerDown) return;
      scheduleCapture(nativeSelecting ? 450 : 180);
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("touchstart", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("touchend", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerCancel, true);
    document.addEventListener("touchcancel", onPointerCancel, true);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("touchstart", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("touchend", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerCancel, true);
      document.removeEventListener("touchcancel", onPointerCancel, true);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [capture]);

  const setTranslation = useCallback((value: string) => {
    setPending((current) => (current ? { ...current, translation: value } : current));
  }, []);

  const addAnnotation = useCallback(() => {
    const current = pending;
    if (!current || !current.translation.trim()) return;
    const annotations = upsertMediaAnnotation(latest.current.contentKey, {
      lineId: current.lineId,
      selectedText: current.text,
      startIndex: current.startIndex,
      translation: current.translation,
    });
    latest.current.onAnnotationsChange(annotations);
    lastCapturedRef.current = "";
    setPending(null);
    setChunkSaved(false);
    window.getSelection()?.removeAllRanges();
  }, [pending]);

  const saveAsChunk = useCallback(() => {
    const current = pending;
    if (!current || !current.translation.trim()) return;
    addUserChunk({
      en: current.text,
      zh: current.translation,
      context: latest.current.chunkContext,
      source: latest.current.source,
      sourceRef: latest.current.chunkContext,
    });
    setChunkSaved(true);
  }, [pending]);

  const removeNote = useCallback((lineId: string, selectedText: string, startIndex?: number) => {
    const annotations = removeMediaAnnotation(latest.current.contentKey, lineId, selectedText, startIndex);
    latest.current.onAnnotationsChange(annotations);
  }, []);

  return { pending, busy, chunkSaved, message, capture, setTranslation, addAnnotation, saveAsChunk, removeNote, close };
}
