import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = await mkdtemp(path.join(tmpdir(), 'cadence-update-client-'));
after(() => rm(directory, { recursive: true, force: true }));
const built = await build({ entryPoints: ['src/features/native/appUpdateClient.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const file = path.join(directory, 'client.mjs');
await writeFile(file, built.outputFiles[0].text);
const { AppUpdateClient, fetchLatestAndroidRelease } = await import(pathToFileURL(file).href);
const release = { schemaVersion: 1, applicationId: 'com.gamay.english', versionCode: 20, versionName: '1.2.0', apkUrl: 'https://riverains.top/api/app-updates/releases/Cadence-1.2.0.apk', size: 2048, sha256: 'a'.repeat(64), signerSha256: 'b'.repeat(64), minAndroidSdk: 26, publishedAt: '2026-12-09T00:00:00Z', releaseNotes: ['新增应用内更新'] };
const installed = { applicationId: release.applicationId, versionCode: 19, versionName: '1.1.0', signerSha256: release.signerSha256, sdkInt: 34, canInstallPackages: false };
function harness(native = true) {
  const calls = []; let info = { ...installed }; let finish, fail; const listeners = new Map();
  const bridge = {
    getInfo: async () => { calls.push('info'); return info; },
    downloadUpdate: value => { calls.push(['download', value]); return new Promise((resolve, reject) => { finish = () => { info = { ...info, downloadedVersionCode: release.versionCode, downloadedSha256: release.sha256 }; resolve({ ready: true, versionCode: release.versionCode, versionName: release.versionName }); }; fail = reject; }); },
    cancelDownload: async () => { calls.push('cancel'); },
    installUpdate: async () => { calls.push('install'); return { launched: info.canInstallPackages, permissionRequired: !info.canInstallPackages }; },
    openInstallSettings: async () => { calls.push('settings'); },
    addListener: async (name, callback) => { listeners.set(name, callback); return { remove: async () => { calls.push('remove'); listeners.delete(name); } }; },
  };
  const client = new AppUpdateClient({ native, bridge, loadRelease: async () => { calls.push('metadata'); return release; } });
  const transferId = () => calls.filter(Array.isArray).at(-1)?.[1].transferId ?? info.downloadTransferId;
  return { client, calls, bridge, get info() { return info; }, set info(value) { info = value; }, finish: () => finish(), fail: value => fail(value), progress: value => listeners.get('downloadProgress')?.({ transferId: transferId(), ...value }), terminal: value => listeners.get('downloadStateChanged')?.({ transferId: transferId(), ...value }) };
}
test('metadata request is uncached, abortable, unauthenticated and rejects untrusted APK URLs', async () => {
  let request;
  const result = await fetchLatestAndroidRelease({ resolveUrl: value => `https://fixture.invalid${value}`, fetcher: async (...args) => { request = args; return new Response(JSON.stringify(release)); } });
  assert.equal(result.versionCode, 20); assert.equal(request[0], 'https://fixture.invalid/api/app-updates/latest');
  assert.equal(request[1].cache, 'no-store'); assert.ok(request[1].signal instanceof AbortSignal); assert.equal(request[1].credentials, 'omit');
  await assert.rejects(fetchLatestAndroidRelease({ fetcher: async () => new Response('', { status: 503 }) }), /尚未发布/);
  await assert.rejects(fetchLatestAndroidRelease({ fetcher: async () => new Response(JSON.stringify({ ...release, apkUrl: 'https://evil.invalid/file.apk' })) }), /更新信息/);
  await assert.rejects(fetchLatestAndroidRelease({ timeoutMs: 5, fetcher: (_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))) }), /超时/);
});
test('initial read never checks or downloads; explicit check detects release and versionCode prevents downgrade', async () => {
  const h = harness(); await h.client.refreshInfo(); assert.deepEqual(h.calls, ['info']); assert.equal(h.client.getSnapshot().status, 'idle');
  await h.client.check(); assert.equal(h.client.getSnapshot().status, 'available'); assert.equal(h.calls.some(x => Array.isArray(x)), false);
  h.info = { ...installed, versionCode: 21 }; await h.client.check(); assert.equal(h.client.getSnapshot().status, 'current');
});
test('web checks display release only and never invokes native methods', async () => {
  const h = harness(false); await h.client.refreshInfo(); await h.client.check(); await h.client.download(); await h.client.install();
  assert.deepEqual(h.calls, ['metadata']); assert.equal(h.client.getSnapshot().status, 'web'); assert.equal(h.client.getSnapshot().installed, null);
});
test('incompatible signatures and SDK stop before any download or install', async () => {
  for (const replacement of [{ signerSha256: 'c'.repeat(64) }, { sdkInt: 25 }]) {
    const h = harness(); h.info = { ...installed, ...replacement }; await h.client.check(); await h.client.download(); await h.client.install();
    assert.equal(h.client.getSnapshot().status, 'incompatible'); assert.equal(h.calls.some(x => Array.isArray(x) || x === 'install'), false);
  }
});
test('download progress, failure retry, cancellation and completion require explicit actions', async () => {
  const h = harness(); const detach = await h.client.attachProgress(); await h.client.check();
  const first = h.client.download(); h.progress({ received: 1024, total: 2048, percent: 50 }); assert.equal(h.client.getSnapshot().progress.percent, 50);
  h.fail(new Error('network')); await first; assert.equal(h.client.getSnapshot().status, 'downloadError');
  const second = h.client.download(); await h.client.cancel(); h.fail(new Error('cancelled')); await second; assert.equal(h.client.getSnapshot().status, 'available');
  const third = h.client.download(); h.finish(); await third; assert.equal(h.client.getSnapshot().status, 'ready'); assert.equal(h.calls.includes('install'), false);
  await detach(); assert.equal(h.calls.includes('remove'), true); assert.equal(h.calls.filter(x => x === 'cancel').length, 1);
});
test('matching verified download restores install; permission return refreshes without auto-installing', async () => {
  const h = harness(); h.info = { ...installed, downloadedVersionCode: 20, downloadedSha256: release.sha256 }; await h.client.check();
  assert.equal(h.client.getSnapshot().status, 'ready'); await h.client.install(); assert.equal(h.client.getSnapshot().status, 'permission');
  await h.client.openInstallSettings(); h.info = { ...h.info, canInstallPackages: true }; await h.client.refreshInfo();
  assert.equal(h.client.getSnapshot().status, 'ready'); assert.equal(h.calls.filter(x => x === 'install').length, 1);
  await h.client.install(); assert.equal(h.client.getSnapshot().status, 'launched');
  h.info = { ...h.info, versionCode: 20 }; await h.client.refreshInfo(); assert.equal(h.client.getSnapshot().status, 'current');
});
test('stale downloaded hash never enables installation and check disposal aborts metadata request', async () => {
  const h = harness(); h.info = { ...installed, downloadedVersionCode: 20, downloadedSha256: 'f'.repeat(64) }; await h.client.check(); await h.client.install(); assert.equal(h.calls.includes('install'), false);
  let signal; const client = new AppUpdateClient({ native: false, bridge: h.bridge, loadRelease: value => { signal = value; return new Promise((_resolve, reject) => value.addEventListener('abort', () => reject(new Error('abort')))); } });
  const pending = client.check(); client.cancelCheck(); await pending; assert.equal(signal.aborted, true); assert.equal(client.getSnapshot().status, 'idle');
});
test('reloaded ongoing download restores progress and final verified event enables installation', async () => {
  const h = harness(); h.info = { ...installed, downloadingVersionCode: 20, downloadTransferId: 'restored-transfer', downloadReceived: 1024, downloadTotal: 2048, downloadPercent: 50 };
  await h.client.check(); assert.equal(h.client.getSnapshot().status, 'downloading'); assert.equal(h.client.getSnapshot().progress.percent, 50);
  const detach = await h.client.attachProgress(); h.info = { ...installed, downloadedVersionCode: 20, downloadedSha256: release.sha256 };
  h.terminal({ status: 'ready', versionCode: 20, sha256: release.sha256, transferId: 'restored-transfer' }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.client.getSnapshot().status, 'ready'); await detach(); assert.equal(h.calls.includes('cancel'), false);
});
test('terminal events ignore old versions and hashes; reloaded cancellation and error restore retry', async () => {
  const h = harness(); h.info = { ...installed, downloadingVersionCode: 20, downloadTransferId: 'restored-transfer' }; await h.client.check(); const detach = await h.client.attachProgress();
  h.terminal({ status: 'cancelled', versionCode: 19 }); assert.equal(h.client.getSnapshot().status, 'downloading');
  h.terminal({ status: 'ready', versionCode: 20, sha256: 'f'.repeat(64) }); await new Promise(resolve => setImmediate(resolve)); assert.equal(h.client.getSnapshot().status, 'downloading');
  h.terminal({ status: 'error', versionCode: 20 }); assert.equal(h.client.getSnapshot().status, 'downloadError');
  await h.client.refreshInfo(); h.terminal({ status: 'cancelled', versionCode: 20 }); assert.equal(h.client.getSnapshot().status, 'available'); await detach();
});
test('deferred native cancellation blocks retry until cleanup and stale same-version events cannot hit the new attempt', async () => {
  const h = harness(); await h.client.check(); const detach = await h.client.attachProgress();
  const first = h.client.download(); const firstId = h.calls.filter(Array.isArray).at(-1)[1].transferId;
  assert.equal(typeof firstId, 'string'); assert.ok(firstId.length > 0);
  let releaseCancel; h.bridge.cancelDownload = options => { assert.equal(options.transferId, firstId); return new Promise(resolve => { releaseCancel = resolve; }); };
  const cancellation = h.client.cancel(); assert.equal(h.client.getSnapshot().status, 'cancelling');
  h.terminal({ status: 'cancelled', versionCode: 20, transferId: firstId }); assert.equal(h.client.getSnapshot().status, 'cancelling');
  await h.client.download(); await h.client.check(); assert.equal(h.calls.filter(Array.isArray).length, 1);
  await h.client.refreshInfo(); assert.equal(h.client.getSnapshot().status, 'cancelling');
  h.fail(new Error('old download cancelled')); await first; assert.equal(h.client.getSnapshot().status, 'cancelling');
  releaseCancel(); await cancellation; assert.equal(h.client.getSnapshot().status, 'available');
  const second = h.client.download(); const secondId = h.calls.filter(Array.isArray).at(-1)[1].transferId; assert.notEqual(secondId, firstId);
  for (const status of ['cancelled', 'error', 'ready']) h.terminal({ status, versionCode: 20, transferId: firstId, sha256: release.sha256 });
  h.progress({ transferId: firstId, received: 2048, total: 2048, percent: 100 });
  h.progress({ transferId: undefined, received: 2048, total: 2048, percent: 100 });
  assert.equal(h.client.getSnapshot().status, 'downloading'); assert.equal(h.client.getSnapshot().progress.percent, 0);
  h.progress({ transferId: secondId, received: 1024, total: 2048, percent: 50 }); assert.equal(h.client.getSnapshot().progress.percent, 50);
  h.finish(); await second; assert.equal(h.client.getSnapshot().status, 'ready'); await detach();
});
test('focus during pending check does not reset checking state, cancellation restores previous status', async () => {
  const h = harness(); let resolveMetadata;
  const client = new AppUpdateClient({ native: true, bridge: h.bridge, loadRelease: () => new Promise(resolve => { resolveMetadata = resolve; }) });
  const pending = client.check(); await client.refreshInfo(); assert.equal(client.getSnapshot().status, 'checking');
  resolveMetadata(release); await pending; assert.equal(client.getSnapshot().status, 'available');
  h.info = { ...installed, versionCode: 20 }; await client.refreshInfo(); assert.equal(client.getSnapshot().status, 'current');
  const second = client.check(); client.cancelCheck(); assert.equal(client.getSnapshot().status, 'current'); resolveMetadata(release); await second;
});
test('production adapter registers AppUpdate and uses the resolved public endpoint without automatic I/O', async () => {
  const h = harness(); globalThis.__appUpdateBridge = h.bridge; let request;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => { request = args; return new Response(JSON.stringify(release)); };
  try {
    const adapter = await build({ entryPoints: ['src/features/native/appUpdate.ts'], bundle: true, platform: 'node', format: 'esm', write: false, plugins: [{ name: 'native-fixture', setup(build) {
      build.onResolve({ filter: /^@capacitor\/core$/ }, () => ({ path: 'capacitor', namespace: 'fixture' }));
      build.onResolve({ filter: /\/nativeApp$/ }, () => ({ path: 'nativeApp', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'capacitor' ? `export const Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' }; export function registerPlugin(name) { globalThis.__appUpdateBridgeName = name; return globalThis.__appUpdateBridge; }` : `export const resolveApiUrl = path => 'https://fixture.invalid' + path;` }));
    } }] });
    const file = path.join(directory, 'adapter.mjs'); await writeFile(file, adapter.outputFiles[0].text);
    const { appUpdateClient, isAndroidApp } = await import(pathToFileURL(file).href);
    assert.equal(isAndroidApp, true); assert.equal(globalThis.__appUpdateBridgeName, 'AppUpdate'); assert.deepEqual(h.calls, []); assert.equal(request, undefined);
    await appUpdateClient.check(); assert.equal(appUpdateClient.getSnapshot().status, 'available'); assert.equal(request[0], 'https://fixture.invalid/api/app-updates/latest');
  } finally { globalThis.fetch = previousFetch; delete globalThis.__appUpdateBridge; delete globalThis.__appUpdateBridgeName; }
});
