import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';

const read = async relative => JSON.parse(await readFile(new URL(`../public/${relative}`, import.meta.url), 'utf8'));
test('offline catalog covers the full public learning libraries with unique remote files and ids', async () => {
  const catalog = await read('offline/catalog.json');
  const groups = catalog.groups;
  const items = groups.flatMap(group => group.items);
  assert.equal(catalog.version, 1);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  assert.equal(new Set(items.map(item => item.remoteUrl)).size, items.length);
  assert.equal(groups.filter(group => group.module === 'novels').length, 6);
  assert.equal(items.filter(item => item.groupId.startsWith('american-english-')).length, (await read('american-english/index.json')).lessons.filter(item => item.audioUrl).length);
  assert.equal(items.filter(item => item.groupId.startsWith('englishpod-')).length, (await read('englishpod/index.json')).lessons.filter(item => item.audioUrl).length);
  assert.equal(items.filter(item => item.module === 'shows').length, (await read('shows/index.json')).videos.length);
  assert.equal(groups.find(group => group.id === 'podcasts-daily').items.length, (await read('podcast-data/index.json')).episodes.length);
  assert.equal(groups.find(group => group.id === 'podcasts-englishpod').items.length, (await read('englishpod/podcasts.json')).episodes.length);
  assert.ok(items.every(item => item.remoteUrl.startsWith('/') && !item.remoteUrl.startsWith('/api/media') && (!('size' in item) || item.size > 0)));
});
