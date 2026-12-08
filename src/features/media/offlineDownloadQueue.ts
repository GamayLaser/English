import { OfflineQueue } from "./offlineQueue";
import { downloadMediaForOffline, findOfflineMediaRecord, isOfflineMediaSupported } from "./offlineMediaStore";

const KEY = "english:offline-queue-v1";
export const offlineDownloadQueue = new OfflineQueue({
  load: () => typeof window === "undefined" ? [] : JSON.parse(window.localStorage.getItem(KEY) ?? "[]"),
  save: (items) => { if (typeof window !== "undefined") window.localStorage.setItem(KEY, JSON.stringify(items)); },
  isCached: (url) => Boolean(findOfflineMediaRecord(url)),
  isOnline: () => isOfflineMediaSupported() && (typeof navigator === "undefined" || navigator.onLine !== false),
  download: (item, onProgress) => downloadMediaForOffline({ ...item, onProgress }),
});
