import { useEffect, useSyncExternalStore } from "react";
import { EnglishButton, EnglishPageHeader } from "../components/english/EnglishUi";
import { appUpdateClient, isAndroidApp } from "../features/native/appUpdate";
import type { UpdateStatus } from "../features/native/appUpdateClient";
import type { ThemeColors } from "../types";

const STATUS: Record<UpdateStatus, string> = {
  idle: "点击检查，查看是否有新版。", checking: "正在检查更新…", web: "已获取最新发布信息。",
  current: "已是最新版本", available: "发现新版本", downloading: "正在下载安装包…",
  cancelling: "正在取消下载，请稍候…",
  ready: "新版已下载，点击安装完成更新。", permission: "需要允许 Cadence 安装应用。",
  installing: "正在打开系统安装界面…", launched: "系统安装已唤起，请在安装界面完成更新。",
  error: "暂时无法完成更新检查或安装。", downloadError: "安装包下载失败，可点击重试。", incompatible: "此版本暂时无法更新。",
};
const bytes = (value: number) => value >= 1024 * 1024 ? `${(value / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(value / 1024)} KB`;

export default function UpdatesPage({ c }: { c: ThemeColors }) {
  const state = useSyncExternalStore(appUpdateClient.subscribe, appUpdateClient.getSnapshot);
  useEffect(() => {
    let disposed = false;
    let removeProgress: (() => Promise<void>) | undefined;
    void appUpdateClient.attachProgress().then(remove => { if (disposed) void remove(); else removeProgress = remove; }).catch(() => {}).finally(() => { if (!disposed) void appUpdateClient.refreshInfo(); });
    const refresh = () => { if (document.visibilityState !== "hidden") void appUpdateClient.refreshInfo(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      appUpdateClient.cancelCheck();
      void removeProgress?.();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const { status, installed, release, progress, error } = state;
  const busy = status === "checking" || status === "downloading" || status === "cancelling" || status === "installing";
  const downloadable = status === "available" || status === "downloadError";
  const installable = status === "ready" || status === "launched";
  return <div className="mx-auto w-full min-w-0 max-w-2xl space-y-4 break-words">
    <EnglishPageHeader c={c} eyebrow="APP UPDATE" title="检查更新" description="下载新版，继续你的学习。">
      <p className="text-sm leading-relaxed" style={{ color: c.fgMuted }}>{isAndroidApp
        ? "正常覆盖更新会保留已下载的音视频和学习记录。下载完成后，由你点击打开系统安装。"
        : "网页端可查看最新版本和下载安装包。应用内更新请在安卓 App 的“我的 → 检查更新”中完成。"}</p>
    </EnglishPageHeader>

    <section aria-label="应用版本" className="min-w-0 space-y-4 rounded-2xl border p-4 sm:p-5" style={{ background: c.card, borderColor: c.border }}>
      <dl className="grid grid-cols-2 gap-4 text-sm">
        <div className="min-w-0"><dt style={{ color: c.fgMuted }}>当前版本</dt><dd className="mt-1 font-semibold">{isAndroidApp ? installed?.versionName ?? (status === "error" ? "暂时无法读取" : "读取中…") : "网页端"}</dd></div>
        <div className="min-w-0"><dt style={{ color: c.fgMuted }}>最新版本</dt><dd className="mt-1 font-semibold">{release?.versionName ?? "等待检查"}</dd></div>
      </dl>
      <div className="space-y-2 rounded-xl p-3 text-sm leading-relaxed" style={{ background: c.accentDim }} aria-live="polite" role="status">
        <p style={{ color: c.accent }}>{STATUS[status]}</p>
        {status === "downloading" && <>
          <div className="flex min-w-0 items-center gap-3"><progress className="h-2 min-w-0 flex-1" value={progress?.percent ?? 0} max={100} aria-label="安装包下载进度" style={{ accentColor: c.accent }} /><span className="shrink-0 tabular-nums">{Math.floor(progress?.percent ?? 0)}%</span></div>
          <p className="text-xs" style={{ color: c.fgMuted }}>{bytes(progress?.received ?? 0)} / {bytes(progress?.total || release?.size || 0)} · 建议使用 Wi-Fi，保持 App 在前台</p>
        </>}
        {status === "permission" && <p style={{ color: c.fgMuted }}>前往系统设置开启“允许来自此来源的应用”，返回后再点击安装。</p>}
        {status === "launched" && <p style={{ color: c.fgMuted }}>如果取消了安装，可以再次点击“安装新版”。</p>}
      </div>
      {error && <p role="alert" className="text-sm leading-relaxed" style={{ color: c.warning }}>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <EnglishButton c={c} variant={downloadable || installable ? "secondary" : "primary"} disabled={busy} onClick={() => void appUpdateClient.check()}>{status === "checking" ? "检查中…" : release ? "重新检查" : "检查更新"}</EnglishButton>
        {isAndroidApp && downloadable && <EnglishButton c={c} variant="primary" onClick={() => void appUpdateClient.download()}>{status === "downloadError" ? "重新下载" : "下载新版"}</EnglishButton>}
        {isAndroidApp && status === "downloading" && <EnglishButton c={c} variant="secondary" onClick={() => void appUpdateClient.cancel()}>取消下载</EnglishButton>}
        {isAndroidApp && installable && <EnglishButton c={c} variant="primary" onClick={() => void appUpdateClient.install()}>安装新版</EnglishButton>}
        {isAndroidApp && status === "permission" && <>
          <EnglishButton c={c} variant="primary" onClick={() => void appUpdateClient.openInstallSettings()}>前往授权</EnglishButton>
          <EnglishButton c={c} variant="secondary" onClick={() => void appUpdateClient.install()}>我已授权，继续安装</EnglishButton>
        </>}
        {!isAndroidApp && release && <a href={release.apkUrl} className="inline-flex min-h-10 items-center rounded-xl px-4 text-sm font-medium underline underline-offset-4" style={{ color: c.accent }}>下载安卓安装包（{bytes(release.size)}）</a>}
      </div>
      {status === "incompatible" && <p className="text-xs leading-relaxed" style={{ color: c.fgMuted }}>更新已停止。现有音视频和学习记录未更改，可继续使用当前版本。</p>}
    </section>

    {release && <section aria-label="版本说明" className="min-w-0 space-y-3 rounded-2xl border p-4 sm:p-5" style={{ background: c.card, borderColor: c.border }}>
      <h3 className="font-semibold">{release.versionName} 版本说明</h3>
      <p className="text-xs" style={{ color: c.fgMuted }}>{new Date(release.publishedAt).toLocaleDateString("zh-CN")} 发布 · 安装包 {bytes(release.size)}</p>
      {release.releaseNotes.length ? <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed" style={{ color: c.fgMuted }}>{release.releaseNotes.map((note, index) => <li key={index}>{note}</li>)}</ul> : <p className="text-sm" style={{ color: c.fgMuted }}>此版本暂无更新说明。</p>}
    </section>}
  </div>;
}
