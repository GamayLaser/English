import { useEffect, useState, useSyncExternalStore } from "react";
import {
  findOfflineMediaRecord,
  isOfflineMediaSupported,
  OFFLINE_MEDIA_UPDATED_EVENT,
  removeOfflineMedia,
  type OfflineMediaModule,
} from "../../features/media/offlineMediaStore";
import { normalizeRemoteKey } from "../../features/media/offlineMediaKey";
import { offlineDownloadQueue } from "../../features/media/offlineDownloadQueue";
import type { ThemeColors } from "../../types";

export function OfflineDownloadButton({
  c,
  id,
  title,
  module,
  remoteUrl,
}: {
  c: ThemeColors;
  id: string;
  title: string;
  module: OfflineMediaModule;
  remoteUrl: string;
}) {
  const [downloaded, setDownloaded] = useState(() => Boolean(findOfflineMediaRecord(remoteUrl)));
  const queue = useSyncExternalStore(offlineDownloadQueue.subscribe, offlineDownloadQueue.getSnapshot);
  const cached = downloaded ? findOfflineMediaRecord(remoteUrl) : undefined;
  const sourceUrl = cached?.remotePath || remoteUrl;
  const queued = queue.items.find((item) => normalizeRemoteKey(item.remoteUrl) === normalizeRemoteKey(sourceUrl));
  const downloading = queued?.status === "downloading";
  const waiting = queued?.status === "pending";

  useEffect(() => {
    const sync = () => setDownloaded(Boolean(findOfflineMediaRecord(remoteUrl)));
    sync();
    window.addEventListener(OFFLINE_MEDIA_UPDATED_EVENT, sync);
    return () => window.removeEventListener(OFFLINE_MEDIA_UPDATED_EVENT, sync);
  }, [remoteUrl]);

  if (!isOfflineMediaSupported() || !remoteUrl || (!cached && !normalizeRemoteKey(sourceUrl))) return null;

  async function handleClick() {
    if (downloading || waiting) return;
    if (downloaded) {
      if (window.confirm(`确定删除本地缓存的「${title}」吗？`)) {
        try {
          await removeOfflineMedia(remoteUrl);
          offlineDownloadQueue.remove(sourceUrl);
        } catch (error) {
          window.alert(error instanceof Error ? error.message : "本地缓存删除失败，请重试。");
        }
      }
      return;
    }
    offlineDownloadQueue.enqueue([{ id, title, module, remoteUrl: sourceUrl }]);
    offlineDownloadQueue.retryFailed(sourceUrl);
    offlineDownloadQueue.start();
  }

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={downloading || waiting}
      className="reader-tool-action zen-tool-chip w-full rounded-xl px-2.5 text-center text-xs font-medium leading-tight cursor-pointer transition-colors disabled:opacity-60"
      style={
        downloaded
          ? { background: c.successDim, color: c.success }
          : { background: c.inputBg, color: c.fgSub }
      }
      title={downloaded ? "点击删除离线缓存" : waiting ? "请在我的 → 离线下载中查看或继续队列" : "加入统一离线下载队列，按顺序下载"}
    >
      {downloading ? (queued.progress > 0 ? `下载 ${queued.progress}%` : "正在下载…") : downloaded ? "已缓存" : waiting ? "等待下载" : queued?.status === "failed" ? "下载失败 · 重试" : "离线缓存"}
    </button>
  );
}
