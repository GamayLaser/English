import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { isNativeApp, resolveApiUrl } from "../native/nativeApp";

export type OfflineMediaModule = "shows" | "podcasts" | "courses" | "novels";

export interface OfflineMediaRecord {
  id: string;
  title: string;
  module: OfflineMediaModule;
  remotePath: string;
  localPath: string;
  localUri: string;
  bytes: number;
  downloadedAt: number;
}

const STORAGE_KEY = "english:offline-media-v1";
export const OFFLINE_MEDIA_UPDATED_EVENT = "offline-media:updated";

function notifyUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(OFFLINE_MEDIA_UPDATED_EVENT));
  }
}

function normalizeRemoteKey(url: string): string {
  if (!url) return "";
  try {
    if (/^https?:\/\//i.test(url)) {
      return new URL(url).pathname;
    }
  } catch {
    /* ignore */
  }
  return (url.startsWith("/") ? url : `/${url}`).split("?")[0];
}

export function isOfflineMediaSupported(): boolean {
  return isNativeApp();
}

export function listOfflineMedia(): OfflineMediaRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? (raw as OfflineMediaRecord[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineMediaList(records: OfflineMediaRecord[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  notifyUpdated();
}

export function findOfflineMediaRecord(urlOrPath: string): OfflineMediaRecord | undefined {
  const key = normalizeRemoteKey(urlOrPath);
  if (!key) return undefined;
  return listOfflineMedia().find((item) => item.remotePath === key);
}

export function getOfflineMediaUri(urlOrPath: string): string | null {
  if (!isNativeApp()) return null;
  const record = findOfflineMediaRecord(urlOrPath);
  if (!record?.localUri) return null;
  try {
    return Capacitor.convertFileSrc(record.localUri);
  } catch {
    return record.localUri;
  }
}

export async function downloadMediaForOffline({
  id,
  title,
  module,
  remoteUrl,
  onProgress,
}: {
  id: string;
  title: string;
  module: OfflineMediaModule;
  remoteUrl: string;
  onProgress?: (percent: number) => void;
}): Promise<OfflineMediaRecord> {
  if (!isNativeApp()) {
    throw new Error("离线下载仅在安卓 App 端可用");
  }
  const cleanKey = normalizeRemoteKey(remoteUrl);
  const extMatch = /\.([a-z0-9]+)$/i.exec(cleanKey);
  const ext = extMatch ? extMatch[1].toLowerCase() : "bin";
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "_");
  const localPath = `offline-media/${module}/${safeId}.${ext}`;
  const downloadUrl = resolveApiUrl(remoteUrl);

  let listenerHandle: { remove: () => Promise<void> } | null = null;
  if (onProgress) {
    listenerHandle = await Filesystem.addListener("progress", (status) => {
      if (status.url === downloadUrl && status.contentLength > 0) {
        onProgress(Math.min(100, Math.round((status.bytes / status.contentLength) * 100)));
      }
    });
  }

  try {
    await Filesystem.mkdir({
      path: `offline-media/${module}`,
      directory: Directory.Data,
      recursive: true,
    }).catch(() => {});

    const res = await Filesystem.downloadFile({
      url: downloadUrl,
      path: localPath,
      directory: Directory.Data,
      progress: Boolean(onProgress),
    });

    const stat = await Filesystem.stat({
      path: localPath,
      directory: Directory.Data,
    }).catch(() => null);

    const uriResult = res.path
      ? { uri: res.path }
      : await Filesystem.getUri({ path: localPath, directory: Directory.Data });

    const record: OfflineMediaRecord = {
      id,
      title,
      module,
      remotePath: cleanKey,
      localPath,
      localUri: uriResult.uri,
      bytes: typeof stat?.size === "number" ? stat.size : 0,
      downloadedAt: Date.now(),
    };

    const existing = listOfflineMedia().filter((item) => item.remotePath !== cleanKey && item.id !== id);
    saveOfflineMediaList([record, ...existing]);
    return record;
  } finally {
    await listenerHandle?.remove().catch(() => {});
  }
}

export async function removeOfflineMedia(idOrRemotePath: string): Promise<void> {
  const key = normalizeRemoteKey(idOrRemotePath);
  const records = listOfflineMedia();
  const target = records.find((item) => item.id === idOrRemotePath || item.remotePath === key);
  if (target) {
    await Filesystem.deleteFile({
      path: target.localPath,
      directory: Directory.Data,
    }).catch(() => {});
  }
  saveOfflineMediaList(records.filter((item) => item !== target));
}

export async function clearAllOfflineMedia(): Promise<void> {
  const records = listOfflineMedia();
  await Promise.all(
    records.map((item) =>
      Filesystem.deleteFile({
        path: item.localPath,
        directory: Directory.Data,
      }).catch(() => {}),
    ),
  );
  saveOfflineMediaList([]);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}
