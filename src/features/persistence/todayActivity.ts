import { workspaceStorage } from "./privateWorkspaceStore";

const KEY = "english:today-modules-v1";

function todayStamp(): string {
  const now = new Date();
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

function read(): { date: string; modules: string[] } {
  try {
    const parsed = JSON.parse(workspaceStorage.getItem(KEY) ?? "") as { date?: unknown; modules?: unknown };
    if (parsed && typeof parsed.date === "string" && Array.isArray(parsed.modules)) {
      return { date: parsed.date, modules: parsed.modules.filter((item): item is string => typeof item === "string") };
    }
  } catch {
    // A damaged note just means nothing is checked off yet.
  }
  return { date: "", modules: [] };
}

/** Remember that this module was used today, so the home path can show a check. */
export function markTodayModule(module: "vocab" | "listen" | "output"): void {
  const date = todayStamp();
  const current = read();
  const modules = new Set(current.date === date ? current.modules : []);
  if (modules.has(module)) return;
  modules.add(module);
  workspaceStorage.setItem(KEY, JSON.stringify({ date, modules: [...modules] }));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("workspace:stats-updated"));
}

export function loadTodayModules(): Set<string> {
  const current = read();
  return current.date === todayStamp() ? new Set(current.modules) : new Set();
}
