import { useEffect, useLayoutEffect, useState } from "react";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";

const prefix = "english:view-v2:";
export function savedView<T>(key: string, fallback: T): T {
  try {
    const value = JSON.parse(workspaceStorage.getItem(prefix + key) ?? "null");
    return value != null && typeof value === typeof fallback ? value as T : fallback;
  } catch { return fallback; }
}
export function saveView(key: string, value: unknown) {
  workspaceStorage.setItem(prefix + key, JSON.stringify(value));
}

export function useSavedView<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => savedView(key, fallback));
  useEffect(() => { saveView(key, value); }, [key, value]);
  return [value, setValue] as const;
}

export type Visit = { path: string; title: string; id: string; at: number };
export const recentVisits = () => savedView<Visit[]>("recent", []);
export function useVisit(path: string, title: string, id = "") {
  useEffect(() => {
    if (!title) return;
    const visit = { path, title, id, at: Date.now() };
    saveView("recent", [visit, ...recentVisits().filter(row => row.path !== path)].slice(0, 14));
  }, [path, title, id]);
}

export function detailRoute(path: string, id: string) {
  if (!id) return path;
  const param = path === "/reading" ? "chapter" : ["/podcasts","/shows","/voa","/articles"].includes(path) ? "item"
    : ["/american-english","/englishpod"].includes(path) ? "lesson" : "";
  return param ? path + "?" + param + "=" + encodeURIComponent(id) : path;
}

// Wait for asynchronously loaded list rows before restoring a deep position.
export function useListPosition(key: string, ready: boolean) {
  useLayoutEffect(() => {
    if (!ready) return;
    const target = savedView("scroll:" + key, 0);
    let last = target;
    const track = () => { if (!restoring) last = window.scrollY; };
    window.addEventListener("scroll",track, {passive:true});
    let restoring = target > 0;
    const observer = new ResizeObserver(() => { if (restoring) restore(); });
    function restore() {
      window.scrollTo(0, target);
      if (window.scrollY >= target - 2) finish();
    }
    function finish() { restoring = false; observer.disconnect(); }
    function persist() { if (!restoring) saveView("scroll:" + key, last); }
    observer.observe(document.body);
    const frame = requestAnimationFrame(restore);
    const timeout = setTimeout(finish, 3500);
    window.addEventListener("touchstart", finish, { passive: true });
    window.addEventListener("wheel", finish, { passive: true });
    window.addEventListener("pagehide", persist);
    return () => {
      persist();
      window.removeEventListener("scroll",track);
      finish();
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
      window.removeEventListener("touchstart", finish);
      window.removeEventListener("wheel", finish);
      window.removeEventListener("pagehide", persist);
    };
  }, [key, ready]);
}
