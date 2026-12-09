import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const storage = new Map();
const originalFetch = globalThis.fetch;
// Metadata requests are always isolated; these tests must never reach a website.
globalThis.fetch = async (url, options) => {
  assert.ok(String(url).startsWith('https://example.test/'));
  assert.equal(options?.method, 'HEAD');
  return new Response(null, { headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '1024' } });
};
after(() => { globalThis.fetch = originalFetch; });
globalThis.window = { localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }, dispatchEvent() {} };
globalThis.__offlineFiles = {
  addListener: async () => ({ remove: async () => {} }), mkdir: async () => {},
  stat: async () => ({ size: 1024 }), getUri: async ({ path }) => ({ uri: `file:///${path}` }),
  rename: async () => {}, deleteFile: async () => {},
};
const compiled = await build({ entryPoints: ['src/features/media/offlineMediaStore.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'native-files', setup(builder) {
    builder.onResolve({ filter: /^@capacitor\/core$/ }, () => ({ path: 'core', namespace: 'fixture' }));
    builder.onResolve({ filter: /^@capacitor\/filesystem$/ }, () => ({ path: 'files', namespace: 'fixture' }));
    builder.onResolve({ filter: /nativeApp$/ }, () => ({ path: 'native', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: path === 'core'
      ? 'export const Capacitor = { convertFileSrc: url => `local:${url}` };'
      : path === 'native' ? 'export const isNativeApp = () => true; export const resolveApiUrl = url => /^https?:/.test(url) ? url : `https://example.test${url}`;'
      : 'export const Directory = { Data: "DATA" }; export const Filesystem = globalThis.__offlineFiles;' }));
  } }],
});
const directory = await mkdtemp(path.join(tmpdir(), 'cadence-offline-media-'));
after(() => rm(directory, { recursive: true, force: true }));
const file = path.join(directory, 'media.mjs'); await writeFile(file, compiled.outputFiles[0].text);
const media = await import(pathToFileURL(file).href);
const input = (url, id = 'shared-id') => ({ id, title: 'Test', module: 'novels', remoteUrl: url });

test('raw media downloads via media endpoint and is playable from either spelling', async () => {
  storage.clear(); let actual;
  __offlineFiles.downloadFile = async args => { actual = args; return {}; };
  await media.downloadMediaForOffline(input('/novels/vol-1/a.mp3'));
  assert.equal(actual.url, 'https://example.test/api/media/novels/vol-1/a.mp3');
  assert.equal(media.findOfflineMediaRecord('/api/media/novels/vol-1/a.mp3').remotePath, '/novels/vol-1/a.mp3');
  assert.ok(media.getOfflineMediaUri('/novels/vol-1/a.mp3').startsWith('local:file:'));
  const localUrl = media.getOfflineMediaUri('/novels/vol-1/a.mp3');
  assert.equal(media.findOfflineMediaRecord(localUrl).remotePath, '/novels/vol-1/a.mp3');
  await media.downloadMediaForOffline(input(localUrl));
  await media.removeOfflineMedia(localUrl);
  assert.equal(media.listOfflineMedia().length, 0);
});

test('same display ids and sanitized names cannot overwrite different cached remote files', async () => {
  storage.clear(); __offlineFiles.downloadFile = async () => ({});
  const a = await media.downloadMediaForOffline(input('/novels/vol-1/a.mp3'));
  const b = await media.downloadMediaForOffline(input('/novels/vol-2/a.mp3'));
  assert.notEqual(a.localPath, b.localPath);
  assert.equal(media.listOfflineMedia().length, 2);
});

test('failed partial downloads are deleted and never recorded as cached', async () => {
  storage.clear(); const deleted = [];
  __offlineFiles.downloadFile = async () => { throw new Error('network failure'); };
  __offlineFiles.deleteFile = async args => deleted.push(args.path);
  await assert.rejects(media.downloadMediaForOffline(input('/novels/vol-1/bad.mp3')), /network failure/);
  assert.ok(deleted.length >= 1); assert.ok(deleted.every(file => file.includes('.part-')));
  assert.equal(media.listOfflineMedia().length, 0);
});

test('concurrent requests for the same canonical file share one transfer', async () => {
  storage.clear(); let calls = 0, finish;
  __offlineFiles.downloadFile = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const a = media.downloadMediaForOffline(input('/novels/vol-1/concurrent.mp3'));
  const b = media.downloadMediaForOffline(input('/api/media/novels/vol-1/concurrent.mp3'));
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  finish({}); await Promise.all([a, b]); assert.equal(calls, 1);
});

test('unknown media sizes are explicitly unknown', () => {
  assert.equal(media.formatBytes(0), '大小待确认');
});

test('zero byte downloads never become cached', async () => {
  storage.clear(); __offlineFiles.downloadFile = async () => ({});
  const originalStat = __offlineFiles.stat;
  __offlineFiles.stat = async () => ({ size: 0 });
  await assert.rejects(media.downloadMediaForOffline(input('/novels/vol-1/empty.mp3')), /文件为空/);
  __offlineFiles.stat = originalStat;
  assert.equal(media.listOfflineMedia().length, 0);
});

test('download URLs keep percent encoding for movie names with spaces', async () => {
  storage.clear(); let actual;
  __offlineFiles.downloadFile = async args => { actual = args.url; return {}; };
  await media.downloadMediaForOffline(input('/shows/Example%20Movie.mp4'));
  assert.equal(actual, 'https://example.test/api/media/shows/Example%20Movie.mp4');
  assert.ok(media.findOfflineMediaRecord('/shows/Example Movie.mp4'));
});

test('nonempty truncated media cannot be finalized or recorded as cached', async (t) => {
  storage.clear(); const renamed = [], deleted = [];
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {
    headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '100' },
  }));
  t.mock.method(__offlineFiles, 'downloadFile', async () => ({}));
  t.mock.method(__offlineFiles, 'stat', async () => ({ size: 5 }));
  t.mock.method(__offlineFiles, 'rename', async args => renamed.push(args));
  t.mock.method(__offlineFiles, 'deleteFile', async args => deleted.push(args.path));
  await assert.rejects(media.downloadMediaForOffline({ ...input('/novels/vol-1/truncated.mp3'), size: 100 }), /大小|长度|完整/);
  assert.equal(renamed.length, 0);
  assert.equal(media.listOfflineMedia().length, 0);
  assert.ok(deleted.some(file => file.endsWith('.part-download')));
});

test('HTML responses cannot be downloaded as cached audio', async (t) => {
  storage.clear(); let transfers = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': '1024' },
  }));
  t.mock.method(__offlineFiles, 'downloadFile', async () => { transfers++; return {}; });
  await assert.rejects(media.downloadMediaForOffline(input('/novels/vol-1/html.mp3')), /媒体|HTML|网页|音视频/i);
  assert.equal(transfers, 0);
  assert.equal(media.listOfflineMedia().length, 0);
});

test('unknown response length is rejected when no transfer length can confirm completeness', async (t) => {
  storage.clear();
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { headers: { 'Content-Type': 'audio/mpeg' } }));
  t.mock.method(__offlineFiles, 'downloadFile', async () => ({}));
  await assert.rejects(media.downloadMediaForOffline(input('/novels/vol-1/unknown-length.mp3')), /大小|长度|确认|完整/);
  assert.equal(media.listOfflineMedia().length, 0);
});

function seedCache(ids) {
  storage.clear();
  storage.set('english:offline-media-v1', JSON.stringify(ids.map(id => ({
    id, title: id, module: 'novels', remotePath: `/novels/vol-1/${id}.mp3`,
    localPath: `offline-media/novels/${id}.mp3`, localUri: `file:///offline-media/novels/${id}.mp3`,
    bytes: 1024, downloadedAt: 0,
  }))));
}

test('deleting cached media preserves a download that finishes during filesystem deletion', async (t) => {
  seedCache(['old']); let finishDelete;
  t.mock.method(__offlineFiles, 'deleteFile', async ({ path }) => {
    if (path === 'offline-media/novels/old.mp3') await new Promise(resolve => { finishDelete = resolve; });
  });
  t.mock.method(__offlineFiles, 'downloadFile', async () => ({}));
  const removing = media.removeOfflineMedia('/novels/vol-1/old.mp3');
  assert.equal(typeof finishDelete, 'function');
  await media.downloadMediaForOffline(input('/novels/vol-1/new.mp3', 'new'));
  assert.deepEqual(media.listOfflineMedia().map(item => item.id), ['new', 'old']);
  finishDelete(); await removing;
  assert.deepEqual(media.listOfflineMedia().map(item => item.id), ['new']);
});

test('concurrent cache deletions cannot restore another deleted record', async (t) => {
  seedCache(['first', 'second']); const completions = [];
  t.mock.method(__offlineFiles, 'deleteFile', () => new Promise(resolve => completions.push(resolve)));
  const first = media.removeOfflineMedia('/novels/vol-1/first.mp3');
  const second = media.removeOfflineMedia('/novels/vol-1/second.mp3');
  assert.equal(completions.length, 2);
  completions[0](); await first;
  completions[1](); await second;
  assert.equal(media.listOfflineMedia().length, 0);
});

test('failed HEAD metadata cannot start a media transfer', async (t) => {
  storage.clear(); let transfers = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  t.mock.method(__offlineFiles, 'downloadFile', async () => { transfers++; return {}; });
  await assert.rejects(media.downloadMediaForOffline(input('/novels/vol-1/missing.mp3')), /404/);
  assert.equal(transfers, 0);
  assert.equal(media.listOfflineMedia().length, 0);
});

test('known catalog length permits complete media when HEAD omits content length', async (t) => {
  storage.clear();
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { headers: { 'Content-Type': 'audio/mpeg' } }));
  t.mock.method(__offlineFiles, 'downloadFile', async () => ({}));
  const record = await media.downloadMediaForOffline({ ...input('/novels/vol-1/catalog-length.mp3'), size: 1024 });
  assert.equal(record.bytes, 1024);
  assert.equal(media.listOfflineMedia().length, 1);
});

test('changed remote size requires refreshed catalog before starting a transfer', async (t) => {
  storage.clear(); let transfers = 0;
  t.mock.method(__offlineFiles, 'downloadFile', async () => { transfers++; return {}; });
  await assert.rejects(media.downloadMediaForOffline({ ...input('/novels/vol-1/updated.mp3'), size: 100 }), /更新|目录|大小|长度/);
  assert.equal(transfers, 0);
  assert.equal(media.listOfflineMedia().length, 0);
});

test('filesystem deletion failure preserves the existing cache record', async (t) => {
  seedCache(['kept']);
  t.mock.method(__offlineFiles, 'deleteFile', async () => { throw new Error('simulated disk failure'); });
  await assert.rejects(media.removeOfflineMedia('/novels/vol-1/kept.mp3'), /disk failure/);
  assert.deepEqual(media.listOfflineMedia().map(item => item.id), ['kept']);
});

test('confirmed missing cache removes only target metadata and preserves concurrent arrivals', async (t) => {
  seedCache(['missing', 'kept']); let failDelete;
  t.mock.method(__offlineFiles, 'deleteFile', () => new Promise((_, reject) => { failDelete = reject; }));
  const removal = media.removeOfflineMedia('/novels/vol-1/missing.mp3');
  const records = media.listOfflineMedia();
  storage.set('english:offline-media-v1', JSON.stringify([...records, { ...records[1], id: 'new', localPath: 'offline-media/novels/new.mp3', remotePath: '/novels/vol-1/new.mp3' }]));
  failDelete(new Error('File does not exist'));
  await removal;
  assert.deepEqual(media.listOfflineMedia().map(x => x.id), ['kept', 'new']);
});

test('unknown filesystem code does not clear cache metadata', async (t) => {
  seedCache(['unknown', 'kept']);
  t.mock.method(__offlineFiles, 'deleteFile', async () => { throw { code: 'OS-PLUG-FILE-0008', message: 'Permission denied' }; });
  await assert.rejects(media.removeOfflineMedia('/novels/vol-1/unknown.mp3'));
  assert.deepEqual(media.listOfflineMedia().map(x => x.id), ['unknown', 'kept']);
});

test('clear all preserves newly completed downloads and records whose deletion failed', async (t) => {
  seedCache(['deleted', 'kept']); let finishDelete;
  t.mock.method(__offlineFiles, 'deleteFile', async ({ path }) => {
    if (path === 'offline-media/novels/deleted.mp3') await new Promise(resolve => { finishDelete = resolve; });
    if (path === 'offline-media/novels/kept.mp3') throw new Error('simulated disk failure');
  });
  t.mock.method(__offlineFiles, 'downloadFile', async () => ({}));
  const clearing = media.clearAllOfflineMedia();
  assert.equal(typeof finishDelete, 'function');
  await media.downloadMediaForOffline(input('/novels/vol-1/new-during-clear.mp3', 'new'));
  const rejected = assert.rejects(clearing, /失败|disk failure/);
  finishDelete(); await rejected;
  assert.deepEqual(media.listOfflineMedia().map(item => item.id).sort(), ['kept', 'new']);
});
