import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { EnglishButton, EnglishPageHeader, EnglishSegmentedTabs } from "../components/english/EnglishUi";
import { loadOfflineCatalog, type OfflineCatalog, type OfflineCatalogItem } from "../features/media/offlineCatalog";
import { offlineDownloadQueue } from "../features/media/offlineDownloadQueue";
import { formatBytes, isOfflineMediaSupported, listOfflineMedia, normalizeRemoteKey, OFFLINE_MEDIA_UPDATED_EVENT, removeOfflineMedia, type OfflineMediaModule } from "../features/media/offlineMediaStore";
import type { OfflineQueueStatus } from "../features/media/offlineQueue";
import type { ThemeColors } from "../types";

const PAGE_SIZE = 30;
const MODULES = [{ id: "novels", label: "小说" }, { id: "podcasts", label: "播客" }, { id: "shows", label: "影视" }, { id: "courses", label: "课程" }];
const STATUS: Record<OfflineQueueStatus, string> = { pending: "等待下载", downloading: "正在下载", done: "已完成", skipped: "已缓存 · 跳过", failed: "下载失败" };

function Pagination({ page, count, onChange, c }: { page: number; count: number; onChange: (page: number) => void; c: ThemeColors }) {
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  if (pages <= 1) return null;
  return <div className="flex items-center justify-between gap-3 pt-3 text-xs" style={{ color: c.fgMuted }}>
    <EnglishButton c={c} variant="secondary" disabled={page <= 0} onClick={() => onChange(page - 1)}>上一页</EnglishButton>
    <span>{page + 1} / {pages} 页 · {count} 项</span>
    <EnglishButton c={c} variant="secondary" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>下一页</EnglishButton>
  </div>;
}

function selectionSize(items: readonly OfflineCatalogItem[]) {
  const known = items.reduce((sum, item) => sum + (item.size ?? 0), 0);
  const unknown = items.filter((item) => !item.size).length;
  return [known ? `约 ${formatBytes(known)}` : "", unknown ? `${unknown} 项大小待确认` : ""].filter(Boolean).join(" · ");
}

export default function DownloadsPage({ c }: { c: ThemeColors }) {
  const supported = isOfflineMediaSupported();
  const [catalog, setCatalog] = useState<OfflineCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [module, setModule] = useState<OfflineMediaModule>("novels");
  const [groupId, setGroupId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [queuePage, setQueuePage] = useState(0);
  const [selected, setSelected] = useState<ReadonlyMap<string, OfflineCatalogItem>>(() => new Map());
  const [cached, setCached] = useState(listOfflineMedia);
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const queue = useSyncExternalStore(offlineDownloadQueue.subscribe, offlineDownloadQueue.getSnapshot);

  useEffect(() => {
    let active = true;
    setCatalogError("");
    void loadOfflineCatalog().then((value) => { if (active) setCatalog(value); }).catch((error: unknown) => {
      if (active) setCatalogError(error instanceof Error ? error.message : "目录加载失败");
    });
    return () => { active = false; };
  }, [loadAttempt]);

  useEffect(() => {
    const refresh = () => setCached(listOfflineMedia());
    const connectivity = () => { setOnline(navigator.onLine !== false); if (navigator.onLine === false) offlineDownloadQueue.pause(); };
    window.addEventListener(OFFLINE_MEDIA_UPDATED_EVENT, refresh);
    window.addEventListener("online", connectivity);
    window.addEventListener("offline", connectivity);
    return () => {
      window.removeEventListener(OFFLINE_MEDIA_UPDATED_EVENT, refresh);
      window.removeEventListener("online", connectivity);
      window.removeEventListener("offline", connectivity);
    };
  }, []);

  const cachedByKey = useMemo(() => new Map(cached.map((item) => [normalizeRemoteKey(item.remotePath), item])), [cached]);
  const queueByKey = useMemo(() => new Map(queue.items.map((item) => [normalizeRemoteKey(item.remoteUrl), item])), [queue.items]);
  const groups = useMemo(() => catalog?.groups.filter((group) => group.module === module) ?? [], [catalog, module]);
  const group = groups.find((value) => value.id === groupId) ?? groups[0];
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return group?.items.filter((item) => !query || item.title.toLocaleLowerCase().includes(query)) ?? [];
  }, [group, search]);
  const available = useMemo(() => filtered.filter((item) => {
    const key = normalizeRemoteKey(item.remoteUrl);
    const state = queueByKey.get(key)?.status;
    return !cachedByKey.has(key) && state !== "pending" && state !== "downloading";
  }), [filtered, cachedByKey, queueByKey]);
  const chosen = [...selected.values()].filter((item) => {
    const key = normalizeRemoteKey(item.remoteUrl);
    const status = queueByKey.get(key)?.status;
    return !cachedByKey.has(key) && status !== "pending" && status !== "downloading";
  });
  const allSelected = available.length > 0 && available.every((item) => selected.has(item.id));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1));
  const currentQueuePage = Math.min(queuePage, Math.max(0, Math.ceil(queue.items.length / PAGE_SIZE) - 1));
  const pending = queue.items.filter((item) => item.status === "pending").length;
  const failed = queue.items.filter((item) => item.status === "failed").length;
  const finished = queue.items.filter((item) => item.status === "done" || item.status === "skipped").length;
  const active = queue.items.find((item) => item.status === "downloading");

  function toggle(item: OfflineCatalogItem) {
    setSelected((previous) => {
      const next = new Map(previous);
      if (next.has(item.id)) next.delete(item.id); else next.set(item.id, item);
      return next;
    });
  }
  function toggleAll() {
    setSelected((previous) => {
      const next = new Map(previous);
      for (const item of available) { if (allSelected) next.delete(item.id); else next.set(item.id, item); }
      return next;
    });
  }
  function addSelected() {
    offlineDownloadQueue.enqueue(chosen);
    for (const item of chosen) offlineDownloadQueue.retryFailed(item.remoteUrl);
    setNotice(`已将 ${chosen.length} 项加入队列；点击“开始下载”后下载。`);
    setSelected(new Map());
  }
  async function removeCache(item: OfflineCatalogItem) {
    try {
      await removeOfflineMedia(item.remoteUrl);
      offlineDownloadQueue.remove(item.remoteUrl);
      setNotice(`已删除「${item.title}」的本地音视频。`);
    } catch { setNotice("本地缓存删除失败，请重试。"); }
  }
  const panel = { background: c.card, border: `1px solid ${c.border}` };
  const field = { background: c.inputBg, border: `1px solid ${c.inputBorder}`, color: c.fg };

  return <div className="mx-auto max-w-5xl space-y-4">
    <EnglishPageHeader c={c} eyebrow="OFFLINE LIBRARY" title="离线下载" description="先选择想带走的内容，再按顺序下载。已缓存文件会自动跳过。"
      aside={<span className="text-xs" style={{ color: c.fgMuted }}>本机已缓存 {cached.length} 项{cached.length > 0 ? ` · ${formatBytes(cached.reduce((sum, item) => sum + item.bytes, 0))}` : ""}</span>}>
      <p className="text-xs leading-relaxed" style={{ color: c.fgMuted }}>小说、字幕和课程文字随安卓 App 提供；这里只列出已有音视频的内容。仅安卓 App 支持下载，请保持 App 在前台，建议使用 Wi-Fi。文件大小以实际下载为准。</p>
      {!supported && <p className="rounded-xl p-3 text-sm" style={{ background: c.infoDim, color: c.info }}>网页端可查看目录和本机状态。请在安卓 App 的“我的 → 离线下载”中下载。</p>}
    </EnglishPageHeader>

    <section aria-label="下载队列" className="rounded-2xl p-4 sm:p-5 space-y-3" style={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">下载队列 <span className="ml-1 text-xs font-normal" style={{ color: c.fgMuted }}>{finished} 已完成 · {pending} 等待{failed > 0 ? ` · ${failed} 失败` : ""}</span></h3>
        <div className="flex flex-wrap gap-2">
          {queue.paused ? <EnglishButton c={c} variant="primary" disabled={!supported || !online || pending === 0} onClick={() => { offlineDownloadQueue.start(); setNotice(""); }}>{active ? "继续后续下载" : finished || failed ? "继续下载" : "开始下载"}</EnglishButton>
            : <EnglishButton c={c} variant="secondary" onClick={() => offlineDownloadQueue.pause()}>暂停后续</EnglishButton>}
          {failed > 0 && <EnglishButton c={c} variant="secondary" disabled={!supported || Boolean(active)} onClick={() => { offlineDownloadQueue.retryFailed(); setNotice("失败项目已重新排队，点击继续下载。"); }}>失败重试</EnglishButton>}
        </div>
      </div>
      <p className="text-xs" style={{ color: c.fgMuted }}>暂停会让当前文件下载完成，再停止后续文件。关闭后重开 App，队列保持暂停，需手动继续。</p>
      {!online && <p className="text-sm" style={{ color: c.warning }}>当前无网络，后续下载已暂停。联网后请手动继续。</p>}
      {queue.storageError && <p className="text-sm" role="alert" style={{ color: c.warning }}>{queue.storageError}</p>}
      {active && <div className="rounded-xl p-3 space-y-2" style={{ background: c.accentDim }}>
        <p className="text-sm break-words" style={{ color: c.accent }}>{active.title}</p>
        <div className="flex gap-3 items-center"><progress className="h-2 w-full" value={active.progress || undefined} max={100} aria-label="当前文件下载进度" style={{ accentColor: c.accent }} /><span className="shrink-0 text-xs" style={{ color: c.fgMuted }}>{active.progress > 0 ? `${active.progress}%` : "进度待确认"}</span></div>
        {queue.paused && <p className="text-xs" style={{ color: c.fgMuted }}>当前文件完成后暂停。</p>}
      </div>}
      {queue.items.length === 0 ? <p className="text-sm py-2" style={{ color: c.fgMuted }}>队列为空。在下方选择内容，加入后再开始下载。</p>
        : <details>
          <summary className="text-sm cursor-pointer py-1" style={{ color: c.fgMuted }}>查看队列（{queue.items.length} 项）</summary>
          <div className="mt-2 divide-y" style={{ borderColor: c.borderSub }}>
            {queue.items.slice(currentQueuePage * PAGE_SIZE, (currentQueuePage + 1) * PAGE_SIZE).map((item) => <div key={item.remoteUrl} className="flex items-center gap-3 py-3 text-xs">
              <div className="min-w-0 flex-1"><p className="break-words text-sm">{item.title}</p><p className="mt-1" style={{ color: item.status === "failed" ? c.danger : c.fgMuted }}>{STATUS[item.status]}{item.status === "downloading" && item.progress > 0 ? ` ${item.progress}%` : ""}{item.error ? ` · ${item.error}` : ""}</p></div>
              {item.status !== "downloading" && <EnglishButton c={c} variant="ghost" onClick={() => offlineDownloadQueue.remove(item.remoteUrl)} aria-label={`从队列移除${item.title}`}>移除</EnglishButton>}
            </div>)}
          </div>
          <Pagination c={c} page={currentQueuePage} count={queue.items.length} onChange={setQueuePage} />
          {finished > 0 && <EnglishButton c={c} variant="ghost" onClick={() => offlineDownloadQueue.clearFinished()}>清理已完成记录（保留缓存）</EnglishButton>}
        </details>}
    </section>

    <section aria-label="选择下载内容" className="rounded-2xl p-4 sm:p-5 space-y-4" style={panel}>
      <EnglishSegmentedTabs c={c} tabs={MODULES} value={module} ariaLabel="音视频类型" onChange={(value) => { setModule(value as OfflineMediaModule); setGroupId(""); setPage(0); setSearch(""); }} />
      {catalogError ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><span style={{ color: c.danger }}>{catalogError}</span><EnglishButton c={c} variant="secondary" onClick={() => setLoadAttempt((value) => value + 1)}>重试</EnglishButton></div>
        : !catalog ? <p className="text-sm" style={{ color: c.fgMuted }}>正在加载目录…</p> : <>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs" style={{ color: c.fgMuted }}><span>选择卷 / 栏目 / 课程</span><select value={group?.id ?? ""} onChange={(event) => { setGroupId(event.target.value); setPage(0); }} className="block min-h-11 w-full rounded-xl px-3 text-sm" style={field}>{groups.map((value) => <option value={value.id} key={value.id}>{value.title} · {value.items.length} 项</option>)}</select></label>
            <label className="space-y-1 text-xs" style={{ color: c.fgMuted }}><span>搜索当前分组</span><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="输入标题" className="block min-h-11 w-full rounded-xl px-3 text-sm" style={field} /></label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3" style={{ background: c.inputBg }}>
            <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={allSelected} disabled={!supported || available.length === 0} onChange={toggleAll} style={{ accentColor: c.accent }} /><span>全选当前分组{search ? "匹配项" : ""}（{available.length} 项可下载）</span></label>
            <div className="flex flex-wrap items-center gap-2">
              {selected.size > 0 && <EnglishButton c={c} variant="ghost" onClick={() => setSelected(new Map())}>取消选择</EnglishButton>}
              <EnglishButton c={c} variant="primary" disabled={!supported || chosen.length === 0} onClick={addSelected}>加入队列{chosen.length > 0 ? `（${chosen.length}）` : ""}</EnglishButton>
            </div>
            {chosen.length > 0 && <p className="w-full text-xs" style={{ color: c.fgMuted }}>已选 {chosen.length} 项 · {selectionSize(chosen)}{module === "shows" ? "；视频可能占用较多空间。" : ""}</p>}
          </div>
          <div className="divide-y" style={{ borderColor: c.borderSub }}>
            {filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((item) => {
              const key = normalizeRemoteKey(item.remoteUrl);
              const record = cachedByKey.get(key);
              const state = queueByKey.get(key)?.status;
              const queued = state === "pending" || state === "downloading";
              return <div key={item.id} className="flex items-center gap-3 py-3">
                <label className="flex flex-1 min-w-0 cursor-pointer items-start gap-3 py-1">
                  <input type="checkbox" className="mt-1 size-4 shrink-0" checked={!record && selected.has(item.id)} disabled={!supported || Boolean(record) || queued} onChange={() => toggle(item)} style={{ accentColor: c.accent }} />
                  <span className="min-w-0"><span className="block text-sm leading-relaxed break-words">{item.title}</span><span className="block mt-1 text-xs" style={{ color: record ? c.success : c.fgMuted }}>{record ? `已缓存 · ${formatBytes(record.bytes)}` : `${formatBytes(item.size ?? 0)}${queued ? ` · ${STATUS[state]}` : ""}`}</span></span>
                </label>
                {record && supported && !queued && <EnglishButton c={c} variant="ghost" onClick={() => void removeCache(item)} aria-label={`删除${item.title}的本地缓存`}>删除缓存</EnglishButton>}
              </div>;
            })}
            {filtered.length === 0 && <p className="py-7 text-center text-sm" style={{ color: c.fgMuted }}>{group?.items.length === 0 ? "本组尚无可下载音视频，文字内容随 App 提供。" : "没有匹配的内容。"}</p>}
          </div>
          <Pagination c={c} page={currentPage} count={filtered.length} onChange={setPage} />
        </>}
    </section>
    <p role="status" aria-live="polite" className="text-sm min-h-5 px-1" style={{ color: c.fgMuted }}>{notice}</p>
  </div>;
}
