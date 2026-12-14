import { searchText } from "../components/ui/searchText";
import { ResetFilters } from "../components/ui/SearchField";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useCadenceDismiss } from '../features/navigation/cadenceBackStack';
import { Link } from 'react-router';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { EnglishButton, EnglishPageHeader, EnglishSegmentedTabs } from '../components/english/EnglishUi';
import Card from '../components/ui/Card';
import SelectDropdown from '../components/ui/SelectDropdown';
import SearchField from '../components/ui/SearchField';
import { loadOfflineCatalog, type OfflineCatalog } from '../features/media/offlineCatalog';
import { offlineDownloadQueue } from '../features/media/offlineDownloadQueue';
import { formatBytes, isOfflineMediaSupported, listOfflineMedia, normalizeRemoteKey, OFFLINE_MEDIA_UPDATED_EVENT, removeOfflineMedia, type OfflineMediaModule, type OfflineMediaRecord } from '../features/media/offlineMediaStore';
import { cacheHealthFromSize, cacheHealthFromStatError, eligibleDownloads, selectedDownloads, toggleDownloadSelection, type CacheHealth } from '../features/media/offlineView';
import { getActivePlaybackRemoteUrl, stopPlayback } from '../features/native/backgroundPlayback';
import type { ThemeColors } from '../types';

const PAGE_SIZE = 30;
const TAB_KEY = 'english:offline-view-v1';
const TABS = [{ id: 'add', label: '添加下载' }, { id: 'queue', label: '下载中' }, { id: 'library', label: '已下载' }];
const MODULES = [{ value: 'novels', label: '小说' }, { value: 'podcasts', label: '播客' }, { value: 'shows', label: '影视' }, { value: 'courses', label: '课程' }];
const HEALTH_LABEL: Record<CacheHealth, string> = { valid: '可离线播放', missing: '文件已丢失，请移除记录后重新下载', corrupt: '文件不完整，请删除后重新下载', unverified: '暂时无法确认文件，请重新检查' };

export default function DownloadsPage({ c }: { c: ThemeColors }) {
  const supported = isOfflineMediaSupported();
  const [tab, setTab] = useState(() => { try { const saved = localStorage.getItem(TAB_KEY); return TABS.some(x => x.id === saved) ? saved! : 'add'; } catch { return 'add'; } });
  const [catalog, setCatalog] = useState<OfflineCatalog | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [module, setModule] = useState<OfflineMediaModule>('novels');
  const [groupId, setGroupId] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [cached, setCached] = useState(listOfflineMedia);
  const [health, setHealth] = useState<Record<string, CacheHealth>>({});
  const [probeAttempt, setProbeAttempt] = useState(0);
  const [managing, setManaging] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState<OfflineMediaRecord[] | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState('');
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const queue = useSyncExternalStore(offlineDownloadQueue.subscribe, offlineDownloadQueue.getSnapshot);

  useCadenceDismiss(Boolean(confirmation), () => { if (!deleting) setConfirmation(null); });

  useEffect(() => {
    if (!confirmation) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) setConfirmation(null);
      if (event.key !== 'Tab') return;
      const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
      if (!buttons?.length) { event.preventDefault(); return; }
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previousFocus?.focus(); };
  }, [confirmation, deleting]);

  useEffect(() => {
    let active = true; setCatalogError('');
    void loadOfflineCatalog().then(value => { if (active) setCatalog(value); }).catch((error: unknown) => { if (active) setCatalogError(error instanceof Error ? error.message : '目录加载失败'); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    const refresh = () => setCached(listOfflineMedia());
    const connectivity = () => { setOnline(navigator.onLine !== false); if (navigator.onLine === false) offlineDownloadQueue.pause(); };
    window.addEventListener(OFFLINE_MEDIA_UPDATED_EVENT, refresh);
    window.addEventListener('online', connectivity); window.addEventListener('offline', connectivity);
    return () => { window.removeEventListener(OFFLINE_MEDIA_UPDATED_EVENT, refresh); window.removeEventListener('online', connectivity); window.removeEventListener('offline', connectivity); };
  }, []);
  useEffect(() => {
    let active = true; if (!supported) return;
    void (async () => {
      const next: Record<string, CacheHealth> = {};
      for (const item of cached) {
        if (!active) return;
        try { const stat = await Filesystem.stat({ path: item.localPath, directory: Directory.Data }); next[item.localPath] = cacheHealthFromSize(stat.size, item.bytes); }
        catch (error) { next[item.localPath] = cacheHealthFromStatError(error); }
      }
      if (active) setHealth(next);
    })();
    return () => { active = false; };
  }, [cached, probeAttempt, supported]);

  const catalogItems = useMemo(() => catalog?.groups.flatMap(group => group.items.map(item => ({ ...item, groupId: group.id, groupTitle: group.title }))) ?? [], [catalog]);
  const byKey = useMemo(() => new Map(catalogItems.map(item => [normalizeRemoteKey(item.remoteUrl), item])), [catalogItems]);
  const cachedKeys = useMemo(() => new Set(cached.map(item => normalizeRemoteKey(item.remotePath))), [cached]);
  const queueByKey = useMemo(() => new Map(queue.items.map(item => [normalizeRemoteKey(item.remoteUrl), item])), [queue.items]);
  const groups = catalog?.groups.filter(group => group.module === module) ?? [];
  const currentGroupId = groupId || (tab === 'add' ? groups[0]?.id ?? '' : '');
  const query = searchText(search);
  const filtered = catalogItems.filter(item => item.module === module && (!currentGroupId || item.groupId === currentGroupId) && (!query || searchText(item.title).includes(query)));
  const eligible = eligibleDownloads(filtered, cachedKeys, queue.items);
  const chosen = selectedDownloads(eligible, selected);
  const library = cached.filter(item => item.module === module && (!currentGroupId || byKey.get(normalizeRemoteKey(item.remotePath))?.groupId === currentGroupId) && (!query || searchText(item.title).includes(query)));
  const selectedCache = library.filter(item => selected.has(item.localPath));
  const work = queue.items.filter(item => item.status !== 'done' && item.status !== 'skipped');
  const pending = work.filter(item => item.status === 'pending').length;
  const failures = work.filter(item => item.status === 'failed');
  const active = work.find(item => item.status === 'downloading');
  const completed = queue.items.length - work.length;
  const allSelected = tab === 'library' ? library.length > 0 && library.every(item => selected.has(item.localPath)) : eligible.length > 0 && eligible.every(item => selected.has(item.id));

  function resetSelection() { setSelected(new Set()); setLimit(PAGE_SIZE); }
  function changeTab(value: string) { setTab(value); try { localStorage.setItem(TAB_KEY, value); } catch { /* In-memory navigation remains available. */ } resetSelection(); setGroupId(''); setSearch(''); setManaging(false); }
  function toggle(id: string) { setSelected(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; }); }
  function downloadSelected() {
    offlineDownloadQueue.enqueue(chosen);
    for (const item of chosen) offlineDownloadQueue.retryFailed(item.remoteUrl);
    offlineDownloadQueue.start(); changeTab('queue'); setNotice('');
  }
  async function deleteConfirmed() {
    if (!confirmation || deleting) return; setDeleting(true); let removed = 0;
    try {
      const playing = getActivePlaybackRemoteUrl();
      if (playing && confirmation.some(item => normalizeRemoteKey(item.remotePath) === normalizeRemoteKey(playing))) await stopPlayback();
      for (const item of confirmation) {
        try { await removeOfflineMedia(item.remotePath); offlineDownloadQueue.remove(item.remotePath); removed++; } catch { /* Failed files and records remain visible. */ }
      }
      setNotice(removed === confirmation.length ? `已删除 ${removed} 项本地文件，学习进度和笔记已保留。` : `已删除 ${removed} 项，其余文件删除失败，请重试。`);
      setConfirmation(null); setSelected(new Set());
    } catch { setNotice('无法停止当前播放，尚未删除文件，请重试。'); }
    finally { setDeleting(false); }
  }
  const filters = <div className="grid gap-3 sm:grid-cols-3">
    <SelectDropdown c={c} ariaLabel="内容类型" value={module} options={MODULES} onChange={value => { setModule(value as OfflineMediaModule); setGroupId(''); setSearch(''); resetSelection(); }} />
    <SelectDropdown c={c} ariaLabel="内容分组" value={currentGroupId} options={[...(tab === 'library' ? [{ value: '', label: '全部分组' }] : []), ...groups.map(group => ({ value: group.id, label: group.title }))]} onChange={value => { setGroupId(value); resetSelection(); }} searchable />
    <div className="flex items-center gap-1"><SearchField c={c} label="搜索下载内容" placeholder="搜索标题" value={search} onChange={value => { setSearch(value); resetSelection(); }} />
      {(search || groupId) && <ResetFilters onClick={()=>{setGroupId("");setSearch("");resetSelection();}} />}</div>
  </div>;
  const more = (count: number) => count > limit && <EnglishButton c={c} variant="secondary" onClick={() => setLimit(value => value + PAGE_SIZE)}>加载更多（已显示 {Math.min(limit, count)} / {count}）</EnglishButton>;

  return <div className="mx-auto max-w-5xl space-y-4" style={{ color: c.fg }}>
    <EnglishPageHeader c={c} title="离线下载" />
    <EnglishSegmentedTabs c={c} tabs={TABS} value={tab} onChange={changeTab} ariaLabel="离线下载视图" />
    {!supported && <p className="text-sm" style={{ color: c.fgMuted }}>请在安卓 App 中下载音视频。</p>}
    {tab !== 'queue' && <Card c={c} className="p-4 sm:p-5 space-y-4">
      {filters}
      {catalogError && <div role="alert" className="flex gap-3 items-center text-sm"><span style={{ color: c.danger }}>{catalogError}</span><EnglishButton c={c} variant="secondary" onClick={() => setAttempt(value => value + 1)}>重试目录</EnglishButton></div>}
      {tab === 'add' ? <>
        {!catalog && !catalogError && <p className="text-sm" style={{ color: c.fgMuted }}>正在加载目录…</p>}
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={allSelected} disabled={!supported || !eligible.length} onChange={() => setSelected(previous => toggleDownloadSelection(previous, eligible))} style={{ accentColor: c.accent }} />全选当前结果（{eligible.length} 项可下载）</label>
          <EnglishButton c={c} variant="primary" disabled={!supported || !online || !chosen.length} onClick={downloadSelected}>下载 {chosen.length} 项</EnglishButton>
          {chosen.length > 0 && <p className="w-full text-xs" style={{ color: c.fgMuted }}>已选 {chosen.length} 项 · {chosen.some(item => !item.size) ? '大小待确认' : formatBytes(chosen.reduce((sum, item) => sum + (item.size ?? 0), 0))}</p>}
        </div>
        <div className="divide-y" style={{ borderColor: c.borderSub }}>{filtered.slice(0, limit).map(item => {
          const key = normalizeRemoteKey(item.remoteUrl); const record = cachedKeys.has(key); const state = queueByKey.get(key)?.status; const waiting = state === 'pending' || state === 'downloading';
          return <label key={item.id} className="flex gap-3 items-start py-3 text-sm"><input type="checkbox" className="mt-1 size-4 shrink-0" checked={!record && !waiting && selected.has(item.id)} disabled={!supported || record || waiting} onChange={() => toggle(item.id)} style={{ accentColor: c.accent }} /><span className="min-w-0"><span className="block break-words">{item.title}</span><span className="block mt-1 text-xs" style={{ color: record ? c.success : c.fgMuted }}>{record ? '已下载' : waiting ? state === 'downloading' ? '正在下载' : '等待下载' : state === 'failed' ? '下载失败 · 可重新选择' : item.size ? formatBytes(item.size) : ''}</span></span></label>;
        })}</div>
        {catalog && !filtered.length && <p className="py-6 text-center text-sm" style={{ color: c.fgMuted }}>没有匹配的下载内容。</p>}{more(filtered.length)}
      </> : <>
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm" style={{ color: c.fgMuted }}>{cached.length} 项已下载 · {formatBytes(cached.reduce((sum, item) => sum + item.bytes, 0))}</p><div className="flex gap-2"><EnglishButton c={c} variant="ghost" onClick={() => setProbeAttempt(value => value + 1)}>检查文件</EnglishButton><EnglishButton c={c} variant="secondary" disabled={!cached.length} onClick={() => { setManaging(value => !value); resetSelection(); }}>{managing ? '完成管理' : '管理'}</EnglishButton></div></div>
        {managing && <div className="flex flex-wrap items-center justify-between gap-2"><label className="flex gap-2 items-center min-h-11 text-sm"><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(library.map(item => item.localPath)))} style={{ accentColor: c.accent }} />全选当前结果（{library.length} 项）</label><EnglishButton c={c} variant="danger" disabled={!selectedCache.length} onClick={() => setConfirmation(selectedCache)}>删除 {selectedCache.length} 项</EnglishButton></div>}
        <div className="divide-y" style={{ borderColor: c.borderSub }}>{library.slice(0, limit).map(item => {
          const metadata = byKey.get(normalizeRemoteKey(item.remotePath)); const status = health[item.localPath]; const route = (metadata as { route?: string } | undefined)?.route;
          return <div key={item.localPath} className="flex gap-3 items-center py-3">
            {managing && <input type="checkbox" aria-label={`选择${item.title}`} checked={selected.has(item.localPath)} onChange={() => toggle(item.localPath)} style={{ accentColor: c.accent }} />}
            <div className="min-w-0 flex-1"><p className="text-sm break-words">{item.title}</p><p className="text-xs mt-1" style={{ color: status === 'missing' || status === 'corrupt' ? c.warning : c.fgMuted }}>{metadata?.groupTitle ? `${metadata.groupTitle} · ` : ''}{formatBytes(item.bytes)} · {status ? HEALTH_LABEL[status] : '正在检查文件…'}</p></div>
            {!managing && route && status === 'valid' && <Link to={route} className="min-h-11 inline-flex items-center rounded-xl px-3 text-sm" style={{ color: c.accent }} aria-label={`播放${item.title}`}>播放</Link>}
            {!managing && <EnglishButton c={c} variant="ghost" onClick={() => setConfirmation([item])} aria-label={`删除${item.title}`}>删除</EnglishButton>}
          </div>;
        })}</div>
        {!library.length && <p className="py-6 text-center text-sm" style={{ color: c.fgMuted }}>{cached.length ? '没有匹配的已下载文件。' : '还没有下载文件。'}</p>}{more(library.length)}
      </>}
    </Card>}
    {tab === 'queue' && <Card c={c} className="p-4 sm:p-5 space-y-4">
      {!work.length ? <p className="py-6 text-center text-sm" style={{ color: c.fgMuted }}>{completed ? '下载已完成，可在“已下载”中播放。' : '暂无下载任务。'}</p> : <>
        <div className="flex flex-wrap justify-between items-center gap-3"><p className="text-sm">{active ? '正在下载 1 项 · ' : ''}{pending} 项等待{failures.length ? ` · ${failures.length} 项失败` : ''}{completed ? ` · ${completed} 项完成` : ''}</p><div className="flex gap-2">{queue.paused ? <EnglishButton c={c} variant="primary" disabled={!supported || !online || !pending} onClick={() => offlineDownloadQueue.start()}>继续下载</EnglishButton> : <EnglishButton c={c} variant="secondary" onClick={() => offlineDownloadQueue.pause()}>暂停下载</EnglishButton>}{failures.length > 1 && <EnglishButton c={c} variant="secondary" disabled={!supported || !online} onClick={() => { offlineDownloadQueue.retryFailed(); offlineDownloadQueue.start(); }}>重试失败项</EnglishButton>}</div></div>
        {queue.paused && <p className="text-xs" role="status" style={{ color: c.fgMuted }}>{active ? '正在暂停：当前文件下载完成后停止后续下载。' : '队列已暂停。下载需要保持 App 在前台。'}</p>}
        {active && <div className="space-y-2 rounded-xl p-3" style={{ background: c.accentDim }}><p className="text-sm break-words">{active.title}</p><progress className="h-2 w-full" value={active.progress || undefined} max={100} aria-label="当前文件下载进度" style={{ accentColor: c.accent }} /><p className="text-xs" style={{ color: c.fgMuted }}>{active.progress > 0 ? `${active.progress}%` : '正在确认进度…'}</p></div>}
        <div className="divide-y" style={{ borderColor: c.borderSub }}>{work.slice(0, limit).map(item => <div key={item.remoteUrl} className="flex gap-3 items-center py-3"><div className="min-w-0 flex-1"><p className="text-sm break-words">{item.title}</p><p className="mt-1 text-xs break-words" style={{ color: item.status === 'failed' ? c.danger : c.fgMuted }}>{item.status === 'failed' ? item.error || '下载失败，请重试' : item.status === 'downloading' ? '正在下载' : '等待下载'}</p></div>{item.status === 'failed' && <EnglishButton c={c} variant="secondary" disabled={!supported || !online} onClick={() => { offlineDownloadQueue.retryFailed(item.remoteUrl); offlineDownloadQueue.start(); }}>重试</EnglishButton>}{item.status !== 'downloading' && <EnglishButton c={c} variant="ghost" aria-label={`移除${item.title}`} onClick={() => offlineDownloadQueue.remove(item.remoteUrl)}>移除</EnglishButton>}</div>)}</div>{more(work.length)}
      </>}
      {queue.storageError && <p className="text-sm" role="alert" style={{ color: c.warning }}>{queue.storageError}</p>}
    </Card>}
    {!online && <p className="text-sm" role="status" style={{ color: c.warning }}>当前无网络，联网后可手动继续下载。</p>}
    {notice && <p role="status" aria-live="polite" className="text-sm" style={{ color: c.fgMuted }}>{notice}</p>}
    {confirmation && <div ref={dialogRef} className="fixed inset-0 z-[100] grid place-items-center bg-black/40 p-4">
      <Card c={c} role="dialog" aria-modal="true" aria-labelledby="delete-cache-title" className="w-full max-w-sm p-5 space-y-4">
        <h3 id="delete-cache-title" className="font-semibold">删除 {confirmation.length} 项本地文件？</h3>
        <p className="text-sm break-words">{confirmation.slice(0, 3).map(item => item.title).join('、')}{confirmation.length > 3 ? '…' : ''}</p>
        <p className="text-sm" style={{ color: c.fgMuted }}>学习进度和笔记会保留。删除正在播放的文件会先停止播放，之后可重新下载。</p>
        <div className="flex justify-end gap-2">
          <EnglishButton c={c} variant="secondary" disabled={deleting} onClick={() => setConfirmation(null)} autoFocus>取消</EnglishButton>
          <EnglishButton c={c} variant="danger" disabled={deleting} onClick={() => void deleteConfirmed()}>{deleting ? '正在删除…' : '确认删除'}</EnglishButton>
        </div>
      </Card>
    </div>}
  </div>;
}
