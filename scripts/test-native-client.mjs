import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const storage = new Map();
globalThis.window = { localStorage: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
} };
globalThis.__nativeClient = true;
const compiled = await build({
  stdin: { contents: 'export * from "./src/features/native/nativeApp"; export { api } from "./src/lib/api";', resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'native-platform', setup(builder) {
    builder.onResolve({ filter: /^@capacitor\/core$/ }, () => ({ path: 'capacitor', namespace: 'test' }));
    builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const Capacitor = { isNativePlatform: () => globalThis.__nativeClient, getPlatform: () => globalThis.__nativePlatform ?? "android" };' }));
  } }],
});
const directory = await mkdtemp(path.join(tmpdir(), 'cadence-native-client-'));
const file = path.join(directory, 'client.mjs');
await writeFile(file, compiled.outputFiles[0].text);
const client = await import(pathToFileURL(file).href);
after(() => rm(directory, { recursive: true, force: true }));

test('Android-only features stay hidden in a phone browser and other native platforms', () => {
  globalThis.__nativeClient = false; globalThis.__nativePlatform = 'android';
  assert.equal(client.isAndroidApp(), false);
  globalThis.__nativeClient = true; globalThis.__nativePlatform = 'ios';
  assert.equal(client.isAndroidApp(), false);
  globalThis.__nativePlatform = 'android';
  assert.equal(client.isAndroidApp(), true);
});

test('an APK with no manual server configuration connects to the production website', () => {
  storage.clear(); globalThis.__nativeClient = true;
  assert.equal(client.resolveApiUrl('/api/auth/me'), 'https://riverains.top/api/auth/me');
  assert.equal(client.resolveApiUrl('/api/media/shows/example.mp4'), 'https://riverains.top/api/media/shows/example.mp4');
});

test('website requests remain same-origin and native custom origins are respected', () => {
  storage.clear(); globalThis.__nativeClient = false;
  assert.equal(client.resolveApiUrl('/api/auth/me'), '/api/auth/me');
  globalThis.__nativeClient = true;
  client.setApiOrigin('https://example.test/');
  assert.equal(client.resolveApiUrl('/api/auth/me'), 'https://example.test/api/auth/me');
  assert.equal(client.resolveApiUrl('https://media.example.test/file.mp3'), 'https://media.example.test/file.mp3');
});

test('native login persists the returned session for subsequent requests and clears it on logout', async () => {
  storage.clear(); globalThis.__nativeClient = true;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(url.endsWith('/login')
      ? { user: { id: 'test-user' }, token: 'fixture-session' }
      : url.endsWith('/logout') ? { ok: true } : { user: { id: 'test-user' } }), { headers: { 'Content-Type': 'application/json' } });
  };
  await client.api.auth.login('TestUser', 'fixture-password');
  await client.api.auth.me();
  assert.equal(calls[0].url, 'https://riverains.top/api/auth/login');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer fixture-session');
  await client.api.auth.logout();
  assert.equal(client.getNativeAuthToken(), '');
});

test('changing the configured server does not carry the previous session to another server', () => {
  storage.clear(); globalThis.__nativeClient = true;
  client.setNativeAuthToken('fixture-session');
  client.setApiOrigin('https://other.example.test');
  assert.equal(client.getNativeAuthToken(), '');
});
