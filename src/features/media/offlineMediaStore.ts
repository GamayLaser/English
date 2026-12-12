import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { isNativeApp, resolveApiUrl } from "../native/nativeApp";
import { signMediaUrl } from "./mediaTicketState";
import { normalizeRemoteKey, offlineDownloadPath } from "./offlineMediaKey";
import { cacheHealthFromStatError } from "./offlineView";

export { normalizeRemoteKey } from "./offlineMediaKey";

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

export function isOfflineMediaSupported(): boolean {
  return isNativeApp();
}

export function listOfflineMedia(): OfflineMediaRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? (raw as OfflineMediaRecord[]).filter((item) => item && typeof item.remotePath === "string" && typeof item.localUri === "string" && typeof item.localPath === "string") : [];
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
  return listOfflineMedia().find((item) => {
    if (key && normalizeRemoteKey(item.remotePath) === key) return true;
    if (item.localUri === urlOrPath) return true;
    try { return Capacitor.convertFileSrc(item.localUri) === urlOrPath; } catch { return false; }
  });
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

type DownloadOptions = {
  id: string;
  title: string;
  module: OfflineMediaModule;
  remoteUrl: string;
  size?: number;
  onProgress?: (percent: number) => void;
};
const activeDownloads = new Map<string, Promise<OfflineMediaRecord>>();

export function downloadMediaForOffline(options: DownloadOptions): Promise<OfflineMediaRecord> {
  const cached = findOfflineMediaRecord(options.remoteUrl);
  if (cached) { options.onProgress?.(100); return Promise.resolve(cached); }
  const key = normalizeRemoteKey(options.remoteUrl);
  if (!key) return Promise.reject(new Error("下载地址不是有效的远程媒体"));
  const active = activeDownloads.get(key);
  if (active) return active;
  const request = downloadFile(options).finally(() => activeDownloads.delete(key));
  activeDownloads.set(key, request);
  return request;
}

async function downloadFile({
  id,
  title,
  module,
  remoteUrl,
  size,
  onProgress,
}: DownloadOptions): Promise<OfflineMediaRecord> {
  if (!isNativeApp()) {
    throw new Error("离线下载仅在安卓 App 端可用");
  }
  const cleanKey = normalizeRemoteKey(remoteUrl);
  const extMatch = /\.([a-z0-9]+)$/i.exec(cleanKey);
  const ext = extMatch ? extMatch[1].toLowerCase() : "bin";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cleanKey));
  const fileKey = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const localPath = `offline-media/${module}/${fileKey}.${ext}`;
  // A stable temporary path lets a retry remove an interrupted transfer from a closed App.
  const temporaryPath = `${localPath}.part-download`;
  const downloadUrl = signMediaUrl(resolveApiUrl(offlineDownloadPath(remoteUrl)));

  let listenerHandle: { remove: () => Promise<void> } | null = null;
  let finalized = false;
  try {
    await Filesystem.mkdir({
      path: `offline-media/${module}`,
      directory: Directory.Data,
      recursive: true,
    }).catch(() => {});

    await Filesystem.deleteFile({ path: temporaryPath, directory: Directory.Data }).catch(() => {});

    // The native download API can resolve after an early EOF. Confirm the actual
    // endpoint and a trusted byte length before starting the media transfer.
    const head = await fetch(downloadUrl, { method: "HEAD", cache: "no-store" });
    if (!head.ok) throw new Error(`无法确认远端音视频文件（HTTP ${head.status}），请稍后重试`);
    if (head.headers.get("content-type")?.toLowerCase().includes("text/html")) {
      throw new Error("下载地址返回了 HTML 网页，无法缓存为音视频");
    }
    const lengthHeader = head.headers.get("content-length");
    const headBytes = lengthHeader === null ? undefined : Number(lengthHeader);
    if (headBytes !== undefined && (!Number.isSafeInteger(headBytes) || headBytes <= 0)) {
      throw new Error("无法确认远端文件大小，请稍后重试");
    }
    const catalogBytes = typeof size === "number" && Number.isSafeInteger(size) && size > 0 ? size : undefined;
    if (headBytes !== undefined && catalogBytes !== undefined && headBytes !== catalogBytes) {
      throw new Error("文件已更新，请更新目录后重试");
    }
    const expectedBytes = headBytes ?? catalogBytes;
    if (expectedBytes === undefined) throw new Error("无法确认文件大小，暂时不能安全完成离线下载，请稍后重试");
    let progressLengthMismatch = false;
    if (onProgress) {
      listenerHandle = await Filesystem.addListener("progress", (status) => {
        if (status.url !== downloadUrl || status.contentLength <= 0) return;
        if (status.contentLength !== expectedBytes) progressLengthMismatch = true;
        onProgress(Math.min(100, Math.round((status.bytes / expectedBytes) * 100)));
      });
    }

    await Filesystem.downloadFile({
      url: downloadUrl,
      path: temporaryPath,
      directory: Directory.Data,
      progress: Boolean(onProgress),
    });

    const stat = await Filesystem.stat({
      path: temporaryPath,
      directory: Directory.Data,
    });
    if (stat.size <= 0) throw new Error("下载文件为空，请重试");
    if (stat.size !== expectedBytes || progressLengthMismatch) {
      throw new Error("下载文件大小与远端不符，文件不完整，请重试");
    }
    await Filesystem.rename({ from: temporaryPath, to: localPath, directory: Directory.Data, toDirectory: Directory.Data });
    finalized = true;
    const uriResult = await Filesystem.getUri({ path: localPath, directory: Directory.Data });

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

    const existing = listOfflineMedia().filter((item) => normalizeRemoteKey(item.remotePath) !== cleanKey);
    saveOfflineMediaList([record, ...existing]);
    return record;
  } catch (error) {
    await Filesystem.deleteFile({ path: temporaryPath, directory: Directory.Data }).catch(() => {});
    if (finalized) await Filesystem.deleteFile({ path: localPath, directory: Directory.Data }).catch(() => {});
    throw error;
  } finally {
    await listenerHandle?.remove().catch(() => {});
  }
}

export async function removeOfflineMedia(idOrRemotePath: string): Promise<void> {
  const records = listOfflineMedia();
  const matched = findOfflineMediaRecord(idOrRemotePath);
  const target = matched ? records.find((item) => item.localPath === matched.localPath) : records.find((item) => item.id === idOrRemotePath);
  if (target) {
    try {
      await Filesystem.deleteFile({ path: target.localPath, directory: Directory.Data });
    } catch (error) {
      // Only a definite absent file permits removing its stale index entry.
      if (cacheHealthFromStatError(error) !== "missing") throw error;
    }
  }
  if (target) saveOfflineMediaList(listOfflineMedia().filter((item) => item.localPath !== target.localPath));
}

export async function clearAllOfflineMedia(): Promise<void> {
  const records = listOfflineMedia();
  const results = await Promise.allSettled(
    records.map((item) =>
      Filesystem.deleteFile({
        path: item.localPath,
        directory: Directory.Data,
      }),
    ),
  );
  const removedPaths = new Set(records.filter((_, index) => results[index].status === "fulfilled").map((item) => item.localPath));
  saveOfflineMediaList(listOfflineMedia().filter((item) => !removedPaths.has(item.localPath)));
  if (results.some((result) => result.status === "rejected")) throw new Error("部分本地缓存删除失败，请重试");
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "大小待确认";
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}
