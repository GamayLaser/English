import { workspaceStorage } from "../persistence/privateWorkspaceStore";

const KEY = "english:media-progress-v1";

type Entry = { position: number; updatedAt: number };

function readAll(): Record<string, Entry> {
  try {
    const saved = JSON.parse(workspaceStorage.getItem(KEY) ?? "") as unknown;
    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved as Record<string, Entry>;
  } catch {
    // Ignore a damaged progress file and start again.
  }
  return {};
}

export function hasPlaybackUpdatedSince(since: number): boolean {
  return Object.values(readAll()).some((entry) => entry.updatedAt >= since);
}

/** Seconds already heard for this item. Positions under 1 second are treated as the start. */
export function loadPlaybackPosition(id: string): number {
  const position = readAll()[id]?.position;
  return typeof position === "number" && position > 1 ? position : 0;
}

let pending: { id: string; position: number } | null = null;
let timer: number | undefined;

export function rememberPlaybackPosition(id: string, position: number) {
  if (!id || !Number.isFinite(position) || position < 1) return;
  pending = { id, position };
  if (timer !== undefined) return;
  timer = window.setTimeout(flushPlaybackPosition, 4000);
}

export function flushPlaybackPosition() {
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  if (!pending) return;
  const next = pending;
  pending = null;
  const all = readAll();
  all[next.id] = { position: next.position, updatedAt: Date.now() };
  workspaceStorage.setItem(KEY, JSON.stringify(all));
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushPlaybackPosition);
}

export function formatPlaybackClock(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
