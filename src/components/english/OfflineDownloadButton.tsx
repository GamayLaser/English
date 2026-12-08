import { useEffect, useState } from "react";
import {
  downloadMediaForOffline,
  findOfflineMediaRecord,
  isOfflineMediaSupported,
  OFFLINE_MEDIA_UPDATED_EVENT,
  removeOfflineMedia,
  type OfflineMediaModule,
} from "../../features/media/offlineMediaStore";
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
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const sync = () => setDownloaded(Boolean(findOfflineMediaRecord(remoteUrl)));
    sync();
    window.addEventListener(OFFLINE_MEDIA_UPDATED_EVENT, sync);
    return () => window.removeEventListener(OFFLINE_MEDIA_UPDATED_EVENT, sync);
  }, [remoteUrl]);

  if (!isOfflineMediaSupported() || !remoteUrl) return null;

  async function handleClick() {
    if (downloading) return;
    if (downloaded) {
      if (window.confirm(`确定删除本地缓存的「${title}」吗？`)) {
        await removeOfflineMedia(remoteUrl);
      }
      return;
    }
    setDownloading(true);
    setProgress(0);
    try {
      await downloadMediaForOffline({
        id,
        title,
        module,
        remoteUrl,
        onProgress: setProgress,
      });
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "下载失败，请稍后重试。");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={downloading}
      className="w-full rounded-xl py-1.5 px-1.5 text-center text-[11px] font-medium leading-tight cursor-pointer transition-colors disabled:opacity-60"
      style={
        downloaded
          ? { background: c.successDim, color: c.success }
          : { background: c.inputBg, color: c.fgSub }
      }
      title={downloaded ? "点击删除离线缓存" : "下载到本地离线播放"}
    >
      {downloading ? `下载 ${progress}%` : downloaded ? "已缓存" : "离线缓存"}
    </button>
  );
}
