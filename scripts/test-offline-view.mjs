import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const directory = await mkdtemp(path.join(tmpdir(), 'offline-view-'));
after(() => rm(directory, { recursive: true, force: true }));
const compiled = await build({ entryPoints: ['src/features/media/offlineView.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const file = path.join(directory, 'view.mjs'); await writeFile(file, compiled.outputFiles[0].text);
const { eligibleDownloads, selectedDownloads, toggleDownloadSelection, cacheHealthFromStatError, cacheHealthFromSize } = await import(pathToFileURL(file).href);
const items = Array.from({ length: 61 }, (_, i) => ({ id: String(i), remoteUrl: `/novels/vol-1/${i}.mp3`, title: `Chapter ${i}`, module: 'novels' }));
test('select all includes eligible matching items beyond visible load-more page', () => {
  const eligible = eligibleDownloads(items, new Set(['/novels/vol-1/0.mp3']), [{ ...items[1], status: 'pending' }]);
  const selected = toggleDownloadSelection(new Set(), eligible);
  assert.equal(selected.size, 59);
  assert.equal(selected.has('60'), true);
  assert.deepEqual(selectedDownloads(items.slice(40), selected).map(x => x.id), items.slice(40).map(x => x.id));
  assert.equal(toggleDownloadSelection(selected, eligible).size, 0);
});
test('selection cannot enqueue entries outside the current filtered eligible results', () => {
  const selected = new Set(['0', '1', '60']);
  assert.deepEqual(selectedDownloads(items.slice(1, 3), selected).map(x => x.id), ['1']);
});
test('only definite file-not-found errors mark missing; generic probe failures retain unknown health', () => {
  assert.equal(cacheHealthFromStatError({ code: 'OS-PLUG-FILE-0008' }), 'unverified');
  assert.equal(cacheHealthFromStatError({ message: 'File does not exist' }), 'missing');
  assert.equal(cacheHealthFromStatError({ message: 'Permission denied' }), 'unverified');
  assert.equal(cacheHealthFromSize(100, 100), 'valid');
  assert.equal(cacheHealthFromSize(0, 100), 'corrupt');
  assert.equal(cacheHealthFromSize(90, 100), 'corrupt');
});
