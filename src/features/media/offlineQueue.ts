import type { OfflineCatalogItem } from "./offlineCatalog";
import { normalizeRemoteKey } from "./offlineMediaKey";

export type OfflineQueueStatus = "pending" | "downloading" | "done" | "skipped" | "failed";
export interface OfflineQueueItem extends OfflineCatalogItem {
  status: OfflineQueueStatus;
  progress: number;
  error?: string;
}
export interface OfflineQueueSnapshot { items: readonly OfflineQueueItem[]; paused: boolean; storageError?: string }
export interface OfflineQueueDependencies {
  load: () => unknown;
  save: (items: readonly OfflineQueueItem[]) => void;
  isCached: (url: string) => boolean;
  isOnline: () => boolean;
  download: (item: OfflineCatalogItem, progress: (percent: number) => void) => Promise<unknown>;
}

/** No download starts from construction/enqueue/retry; only explicit start advances work. */
export class OfflineQueue {
  private snapshot: OfflineQueueSnapshot = { items: [], paused: true };
  private listeners = new Set<() => void>();
  private running = false;

  constructor(private readonly deps: OfflineQueueDependencies) {
    try {
      const raw = deps.load();
      const seen = new Set<string>();
      if (Array.isArray(raw)) this.snapshot.items = raw.filter((entry): entry is OfflineQueueItem => {
        if (!entry || typeof entry.title !== "string" || typeof entry.id !== "string" || typeof entry.remoteUrl !== "string" ||
          !["shows", "novels", "podcasts", "courses"].includes(entry.module) ||
          !["pending", "downloading", "done", "skipped", "failed"].includes(entry.status)) return false;
        const key = normalizeRemoteKey(entry.remoteUrl);
        if (!key || seen.has(key)) return false;
        seen.add(key); return true;
      }).map((entry) => ({ ...entry, status: entry.status === "downloading" ? "pending" : entry.status,
        progress: entry.status === "downloading" ? 0 : entry.progress }));
    } catch { /* A damaged queue must never prevent opening the app. */ }
  }

  getSnapshot = (): OfflineQueueSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };

  private publish(items = this.snapshot.items, paused = this.snapshot.paused, persist = true) {
    let storageError: string | undefined;
    if (persist) {
      try { this.deps.save(items); }
      catch { storageError = "队列无法保存到本机；关闭 App 后可能需要重新选择。"; }
    } else storageError = this.snapshot.storageError;
    this.snapshot = { items, paused, storageError };
    this.listeners.forEach((listener) => listener());
  }

  enqueue(entries: readonly OfflineCatalogItem[]) {
    const selectedKeys = new Set(entries.map((item) => normalizeRemoteKey(item.remoteUrl)));
    const existing = this.snapshot.items.map((item): OfflineQueueItem =>
      selectedKeys.has(normalizeRemoteKey(item.remoteUrl)) && (item.status === "done" || item.status === "skipped") && !this.deps.isCached(item.remoteUrl)
        ? { ...item, status: "pending", progress: 0, error: undefined } : item);
    const keys = new Set(existing.map((item) => normalizeRemoteKey(item.remoteUrl)));
    const added: OfflineQueueItem[] = [];
    for (const item of entries) {
      const key = normalizeRemoteKey(item.remoteUrl);
      if (!key || keys.has(key)) continue;
      keys.add(key);
      added.push({ ...item, status: this.deps.isCached(item.remoteUrl) ? "skipped" : "pending", progress: 0 });
    }
    this.publish([...existing, ...added]);
  }

  pause() { this.publish(this.snapshot.items, true); }
  start() {
    this.publish(this.snapshot.items, false);
    if (!this.running) void this.drain();
  }
  retryFailed(remoteUrl?: string) {
    this.publish(this.snapshot.items.map((item) => item.status === "failed" && (!remoteUrl || normalizeRemoteKey(item.remoteUrl) === normalizeRemoteKey(remoteUrl))
      ? { ...item, status: "pending", progress: 0, error: undefined } : item));
  }
  remove(remoteUrl: string) {
    const key = normalizeRemoteKey(remoteUrl);
    this.publish(this.snapshot.items.filter((item) => item.status === "downloading" || normalizeRemoteKey(item.remoteUrl) !== key));
  }
  clearFinished() { this.publish(this.snapshot.items.filter((item) => item.status !== "done" && item.status !== "skipped")); }

  private update(remoteUrl: string, update: Partial<OfflineQueueItem>, persist = true) {
    this.publish(this.snapshot.items.map((item) => item.remoteUrl === remoteUrl ? { ...item, ...update } : item), this.snapshot.paused, persist);
  }
  private async drain() {
    this.running = true;
    try {
      while (!this.snapshot.paused) {
        const next = this.snapshot.items.find((item) => item.status === "pending");
        if (!next || !this.deps.isOnline()) break;
        if (this.deps.isCached(next.remoteUrl)) { this.update(next.remoteUrl, { status: "skipped", progress: 100 }); continue; }
        this.update(next.remoteUrl, { status: "downloading", progress: 0, error: undefined });
        try {
          await this.deps.download(next, (percent) => this.update(next.remoteUrl, { progress: Math.min(100, Math.max(0, Math.round(percent))) }, false));
          this.update(next.remoteUrl, { status: "done", progress: 100 });
        } catch (error) {
          const nativeError = error && typeof error === "object" ? error as { message?: unknown; code?: unknown } : undefined;
          const message = typeof nativeError?.message === "string" ? nativeError.message : typeof error === "string" ? error : "下载失败，请重试";
          this.update(next.remoteUrl, { status: "failed", error: message });
          const detail = `${nativeError?.code ?? ""} ${message}`;
          if (!this.deps.isOnline() || /ENOSPC|no space|disk full|空间不足|存储空间|network|网络|connection (?:lost|reset|refused)|unable to resolve host|failed to connect/i.test(detail)) {
            this.pause();
          }
        }
      }
    } finally { this.running = false; this.publish(this.snapshot.items, true); }
  }
}
