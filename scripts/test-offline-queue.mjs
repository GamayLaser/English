import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = await mkdtemp(path.join(tmpdir(), 'cadence-offline-queue-'));
after(() => rm(directory, { recursive: true, force: true }));
const compiled = await build({ entryPoints: ['src/features/media/offlineQueue.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const file = path.join(directory, 'queue.mjs');
await writeFile(file, compiled.outputFiles[0].text);
const { OfflineQueue } = await import(pathToFileURL(file).href);
const item = (id, remoteUrl = `/novels/vol-1/${id}.mp3`) => ({ id, title: id, module: 'novels', remoteUrl });
const tick = () => new Promise(resolve => setImmediate(resolve));
test('storage exhaustion stops subsequent files until explicit retry', async () => {
  const h = harness(); h.queue.enqueue([item('one'), item('two')]); h.queue.start();
  h.pending[0].reject(new Error('ENOSPC: No space left on device')); await tick();
  assert.deepEqual(h.calls, ['one']);
  assert.equal(h.queue.getSnapshot().paused, true);
  assert.equal(h.queue.getSnapshot().items[1].status, 'pending');
});

test('network loss during a transfer stops following files even if connectivity returns', async () => {
  const h = harness(); h.queue.enqueue([item('one'), item('two')]); h.queue.start();
  h.pending[0].reject(new Error('Network connection lost')); await tick();
  assert.deepEqual(h.calls, ['one']);
  assert.equal(h.queue.getSnapshot().paused, true);
});

test('native structured storage errors stop remaining transfers and preserve their message', async () => {
  const h = harness(); h.queue.enqueue([item('one'), item('two')]); h.queue.start();
  h.pending[0].reject({ code: 'ENOSPC', message: 'Storage unavailable' }); await tick();
  assert.deepEqual(h.calls, ['one']);
  assert.equal(h.queue.getSnapshot().items[0].error, 'Storage unavailable');
});
function harness(saved = []) {
  const pending = [], calls = [], cached = new Set();
  let persisted;
  const deps = {
    load: () => saved, save: value => { persisted = structuredClone(value); },
    isCached: url => cached.has(url), isOnline: () => true,
    download: (entry, progress) => new Promise((resolve, reject) => { calls.push(entry.id); pending.push({ resolve, reject, progress }); }),
  };
  return { queue: new OfflineQueue(deps), deps, calls, pending, cached, get persisted() { return persisted; } };
}

test('enqueue is inert; canonical paths deduplicate and cached files are skipped; transfers run serially', async () => {
  const h = harness(); h.cached.add('/novels/vol-1/cached.mp3');
  h.queue.enqueue([item('one'), item('duplicate', '/api/media/novels/vol-1/one.mp3'), item('two'), item('cached')]);
  assert.equal(h.calls.length, 0);
  assert.equal(h.queue.getSnapshot().items.length, 3);
  h.queue.start();
  assert.deepEqual(h.calls, ['one']);
  h.pending[0].progress(40);
  assert.equal(h.queue.getSnapshot().items[0].progress, 40);
  h.pending[0].resolve(); await tick();
  assert.deepEqual(h.calls, ['one', 'two']);
  h.pending[1].resolve(); await tick();
  assert.deepEqual(h.queue.getSnapshot().items.map(x => x.status), ['done', 'done', 'skipped']);
});

test('pause lets the current transfer finish and start resumes only the remaining files', async () => {
  const h = harness(); h.queue.enqueue([item('one'), item('two')]); h.queue.start(); h.queue.pause();
  h.pending[0].resolve(); await tick();
  assert.deepEqual(h.calls, ['one']);
  assert.equal(h.queue.getSnapshot().paused, true);
  h.queue.start(); assert.deepEqual(h.calls, ['one', 'two']);
  h.pending[1].resolve(); await tick();
});

test('a failed transfer does not loop, remaining files continue and explicit retry handles failures', async () => {
  const h = harness(); h.queue.enqueue([item('bad'), item('good')]); h.queue.start();
  h.pending[0].reject(new Error('HTTP 404')); await tick();
  assert.deepEqual(h.calls, ['bad', 'good']);
  assert.equal(h.queue.getSnapshot().items[0].error, 'HTTP 404');
  h.pending[1].resolve(); await tick();
  h.queue.retryFailed(); assert.equal(h.calls.length, 2);
  h.queue.start(); assert.deepEqual(h.calls, ['bad', 'good', 'bad']);
  h.pending[2].resolve(); await tick();
  assert.equal(h.queue.getSnapshot().items[0].status, 'done');
});

test('reload recovers interrupted work as paused; cache is checked again immediately before download', async () => {
  const h = harness(); h.queue.enqueue([item('one'), item('two')]); h.queue.start();
  const restored = harness(h.persisted);
  assert.equal(restored.calls.length, 0);
  assert.equal(restored.queue.getSnapshot().paused, true);
  assert.equal(restored.queue.getSnapshot().items[0].status, 'pending');
  restored.cached.add('/novels/vol-1/one.mp3'); restored.queue.start();
  assert.deepEqual(restored.calls, ['two']);
  restored.pending[0].resolve(); h.pending[0].resolve(); h.queue.pause(); await tick();
});

test('offline start pauses pending work without retrying or starting a transfer', () => {
  const h = harness(); h.deps.isOnline = () => false;
  h.queue.enqueue([item('one')]); h.queue.start();
  assert.equal(h.calls.length, 0);
  assert.equal(h.queue.getSnapshot().paused, true);
  assert.equal(h.queue.getSnapshot().items[0].status, 'pending');
});

test('completed queue entries can be selected again after the cached file was removed', async () => {
  const h = harness(); h.queue.enqueue([item('one')]); h.queue.start();
  h.pending[0].resolve(); await tick();
  h.queue.enqueue([item('one')]);
  assert.equal(h.queue.getSnapshot().items.length, 1);
  assert.equal(h.queue.getSnapshot().items[0].status, 'pending');
  assert.equal(h.calls.length, 1);
});
