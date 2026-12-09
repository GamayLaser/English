import type { OfflineCatalogItem } from './offlineCatalog';
import type { OfflineQueueItem } from './offlineQueue';
import { normalizeRemoteKey } from './offlineMediaKey';

export type CacheHealth = 'valid' | 'missing' | 'corrupt' | 'unverified';
export function eligibleDownloads(items: readonly OfflineCatalogItem[], cachedKeys: ReadonlySet<string>, queue: readonly OfflineQueueItem[]) {
  const waiting = new Set(queue.filter(x => x.status === 'pending' || x.status === 'downloading').map(x => normalizeRemoteKey(x.remoteUrl)));
  return items.filter(x => !cachedKeys.has(normalizeRemoteKey(x.remoteUrl)) && !waiting.has(normalizeRemoteKey(x.remoteUrl)));
}
export function selectedDownloads(items: readonly OfflineCatalogItem[], selected: ReadonlySet<string>) {
  return items.filter(x => selected.has(x.id));
}
export function toggleDownloadSelection(selected: ReadonlySet<string>, items: readonly OfflineCatalogItem[]): Set<string> {
  const all = items.length > 0 && items.every(x => selected.has(x.id));
  const next = new Set(selected);
  for (const x of items) { if (all) next.delete(x.id); else next.add(x.id); }
  return next;
}
export function cacheHealthFromStatError(error: unknown): CacheHealth {
  const detail = error && typeof error === 'object' ? String((error as { message?: unknown }).message ?? '') : String(error);
  return /file (?:does not exist|not found)|ENOENT|no such file/i.test(detail) ? 'missing' : 'unverified';
}
export function cacheHealthFromSize(actual: number, expected: number): CacheHealth {
  return actual > 0 && (expected <= 0 || actual === expected) ? 'valid' : 'corrupt';
}
