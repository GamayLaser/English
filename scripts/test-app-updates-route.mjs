import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import path from 'node:path';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// The public route uses only a temporary media directory, never website config.
const compiled = await build({
  entryPoints: ['worker/index.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
  alias: { '@shared': path.resolve('shared') },
  external: ['hono', 'hono/*', 'drizzle-orm', 'drizzle-orm/*', 'mysql2', 'mysql2/*'],
});
const temporaryDirectory = await mkdtemp(path.join(process.cwd(), '.app-updates-route-test-'));
const modulePath = path.join(temporaryDirectory, 'app.mjs');
await writeFile(modulePath, compiled.outputFiles[0].text);
const { default: app } = await import(pathToFileURL(modulePath).href);
const mediaRoot = await mkdtemp(path.join(tmpdir(), 'cadence-updates-media-'));
after(async () => {
  await rm(temporaryDirectory, { recursive: true, force: true });
  await rm(mediaRoot, { recursive: true, force: true });
});
let fixtureId = 0;
async function fixture(manifest) {
  const root = path.join(mediaRoot, String(++fixtureId));
  await mkdir(path.join(root, 'app-updates', 'releases'), { recursive: true });
  await writeFile(path.join(root, 'app-updates', 'releases', 'Cadence-1.2.3.apk'), '0123456789');
  if (manifest !== undefined) await writeFile(path.join(root, 'app-updates', 'latest.json'),
    typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  return (route = '/latest', init = {}) => app.request(`https://english.test/api/app-updates${route}`, init, { MEDIA_ROOT: root });
}
const release = {
  schemaVersion: 1, applicationId: 'com.gamay.english', versionCode: 7, versionName: '1.2.3',
  apkUrl: 'https://riverains.top/api/app-updates/releases/Cadence-1.2.3.apk',
  size: 10, sha256: 'A'.repeat(64), signerSha256: 'B'.repeat(64), minAndroidSdk: 26,
  publishedAt: '2026-12-09T00:00:00.000Z', releaseNotes: ['支持应用内更新'],
};

test('latest validates and normalizes release metadata with no-store, without authentication', async () => {
  const request = await fixture(release);
  const response = await request();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const body = await response.json();
  assert.equal(body.versionCode, 7);
  assert.equal(body.apkUrl, 'https://riverains.top/api/app-updates/releases/Cadence-1.2.3.apk');
  assert.equal(body.sha256, 'a'.repeat(64));
  assert.equal(body.signerSha256, 'b'.repeat(64));
});

test('latest fails closed for missing, broken, invalid or mismatched metadata without leaking paths', async () => {
  for (const manifest of [undefined, '{', {}, { ...release, size: 0 },
    { ...release, apkUrl: 'https://evil.test/update.apk' }, { ...release, versionName: '1.2.4' }]) {
    const response = await (await fixture(manifest))();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const body = await response.json();
    assert.match(body.error, /[\u4e00-\u9fff]/);
    assert.ok(!JSON.stringify(body).includes(mediaRoot));
  }
});

test('latest HEAD keeps status and cache policy without a body, including unavailable releases', async () => {
  for (const [manifest, status] of [[release, 200], [undefined, 503]]) {
    const response = await (await fixture(manifest))('/latest', { method: 'HEAD' });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), '');
  }
});

test('APK GET and HEAD expose exact bytes, length and immutable caching', async () => {
  const request = await fixture(release);
  for (const method of ['GET', 'HEAD']) {
    const response = await request('/releases/Cadence-1.2.3.apk', { method, headers: { Origin: 'https://localhost' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Type'), 'application/vnd.android.package-archive');
    assert.equal(response.headers.get('Content-Length'), '10');
    assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
    assert.match(response.headers.get('Cache-Control'), /immutable/);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://localhost');
    assert.equal(await response.text(), method === 'HEAD' ? '' : '0123456789');
  }
});

test('APK supports bounded, open-ended and suffix ranges, including HEAD', async () => {
  const request = await fixture(release);
  for (const [range, body, contentRange] of [
    ['bytes=2-5', '2345', 'bytes 2-5/10'], ['bytes=8-', '89', 'bytes 8-9/10'],
    ['bytes=-3', '789', 'bytes 7-9/10'], ['bytes=8-99', '89', 'bytes 8-9/10'],
    ['bytes=-99', '0123456789', 'bytes 0-9/10'],
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const response = await request('/releases/Cadence-1.2.3.apk', { method, headers: { Range: range } });
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('Content-Range'), contentRange);
      assert.equal(response.headers.get('Content-Length'), String(body.length));
      assert.equal(await response.text(), method === 'HEAD' ? '' : body);
    }
  }
});

test('APK rejects unsatisfiable, malformed, multi-part and unsafe integer ranges', async () => {
  const request = await fixture(release);
  for (const range of ['bytes=10-', 'bytes=5-2', 'bytes=-0', 'bytes=-', 'bytes=a-b',
    'bytes=0-1,3-4', 'items=0-1', 'bytes=9007199254740993-', 'bytes=0-9007199254740993']) {
    const response = await request('/releases/Cadence-1.2.3.apk', { headers: { Range: range } });
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('Content-Range'), 'bytes */10');
    assert.equal(await response.text(), '');
  }
});

test('APK downloads reject traversal, encoded separators, unfinished files and arbitrary names', async () => {
  const request = await fixture(release);
  for (const route of ['/releases/.list', '/releases/latest.json', '/releases/Cadence-1.2.3.apk.part',
    '/releases/Cadence-1.2.apk', '/releases/Cadence-1.2.3.apk/extra',
    '/releases/%2e%2e%2flatest.json', '/releases/%252e%252e%252flatest.json',
    '/releases/%2e%2e%5clatest.json', '/releases/Cadence-1.2.3.apk%00', '/releases/%ZZ',
    '/releases/%43adence-1.2.3.apk']) {
    const response = await request(route);
    assert.ok([400, 404].includes(response.status), `${route}: ${response.status}`);
    assert.ok(!(await response.text()).includes(mediaRoot));
  }
  assert.equal((await request('/releases/Cadence-9.9.9.apk')).status, 404);
});
