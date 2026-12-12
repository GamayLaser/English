import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import path from 'node:path';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// Client-side helpers for the login gate and signed media URLs. Pure functions only.
const compiled = await build({
  stdin: {
    contents: 'export * from "./src/features/media/mediaTicketState"; export { safeRedirectPath } from "./src/app/authSession"; export { normalizePlaybackRate, nextPlaybackRate } from "./src/features/media/playbackRates"; export { withDataVersion } from "./src/features/data/dataVersion";',
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
  alias: { '@shared': path.resolve('shared') },
});
const dir = await mkdtemp(path.join(tmpdir(), 'cadence-core-client-'));
const file = path.join(dir, 'client.mjs');
await writeFile(file, compiled.outputFiles[0].text);
after(() => rm(dir, { recursive: true, force: true }));
const m = await import(pathToFileURL(file).href);

test('post-login redirect only accepts in-app paths', () => {
  assert.equal(m.safeRedirectPath('/shows?id=3'), '/shows?id=3');
  assert.equal(m.safeRedirectPath(encodeURIComponent('/podcasts')), '/podcasts');
  for (const bad of [null, '', 'https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/login', '/', '%E0%A4%A']) {
    assert.equal(m.safeRedirectPath(bad), '/today', String(bad));
  }
});

test('media URLs stay unchanged unless the server requires media auth', () => {
  m.setMediaAuthRequired(false);
  m.setMediaTicket({ uid: 'u1', exp: Math.floor(Date.now() / 1000) + 3600, sig: 'abc' });
  assert.equal(m.signMediaUrl('/api/media/podcasts/a.mp3'), '/api/media/podcasts/a.mp3');
});

test('signed media URLs carry uid/exp/sig and leave other URLs alone', () => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  m.setMediaAuthRequired(true);
  m.setMediaTicket({ uid: 'u1', exp, sig: 'abc' });
  assert.equal(m.signMediaUrl('/api/media/podcasts/a.mp3'), '/api/media/podcasts/a.mp3?uid=u1&exp=' + exp + '&sig=abc');
  assert.equal(m.signMediaUrl('https://riverains.top/api/media/shows/x.mp4?sig=old'), 'https://riverains.top/api/media/shows/x.mp4?sig=abc&uid=u1&exp=' + exp);
  assert.equal(m.signMediaUrl('https://cdn.example.com/shows/x.mp4'), 'https://cdn.example.com/shows/x.mp4');
  assert.equal(m.signMediaUrl('file:///data/offline.mp3'), 'file:///data/offline.mp3');
  m.setMediaTicket({ uid: 'u1', exp: Math.floor(Date.now() / 1000) - 1, sig: 'abc' });
  assert.equal(m.signMediaUrl('/api/media/podcasts/a.mp3'), '/api/media/podcasts/a.mp3', 'expired tickets are not attached');
  m.setMediaAuthRequired(false); m.setMediaTicket(null);
});

test('playback rate helpers tolerate float drift', () => {
  assert.equal(m.normalizePlaybackRate('1.25'), 1.25);
  assert.equal(m.normalizePlaybackRate('2'), 1);
  assert.equal(m.nextPlaybackRate(0.9000001), 1);
  assert.equal(m.nextPlaybackRate(1.5), 0.75);
});

test('data URLs get a version suffix', () => {
  assert.match(m.withDataVersion('/offline/catalog.json'), /\?dv=/);
  assert.match(m.withDataVersion('/a.json?v=1'), /\?v=1&dv=/);
});
