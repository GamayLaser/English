import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = await mkdtemp(path.join(tmpdir(), 'playback-route-'));
after(() => rm(dir, {recursive:true, force:true}));
const result = await build({entryPoints:['src/features/native/playbackRouteRequest.ts'],bundle:true,platform:'node',format:'esm',write:false});
const file=path.join(dir,'request.mjs');await writeFile(file,result.outputFiles[0].text);
const {PlaybackRouteRequest}=await import(pathToFileURL(file).href);
test('deep link A is consumed once, manual B stays selected, subsequent URL C selects C',()=>{
 const requests=new PlaybackRouteRequest();const items=[{id:'A'},{id:'B'},{id:'C'}];
 let selected=requests.take('item=A',items)?.id;assert.equal(selected,'A');selected='B';
 const repeated=requests.take('item=A',items);if(repeated)selected=repeated.id;assert.equal(selected,'B');
 selected=requests.take('item=C',items)?.id;assert.equal(selected,'C');assert.equal(requests.take('item=C',[...items]),undefined);
});
test('route waits for index metadata and does not select or autoplay unrelated hydration',()=>{
 const requests=new PlaybackRouteRequest();assert.equal(requests.take('item=A',[]),undefined);
 assert.equal(requests.take('item=A',[{id:'A'}])?.id,'A');assert.equal(requests.take('',[{id:'B'}]),undefined);
 assert.equal(requests.take('item=A',[{id:'A'}])?.id,'A');
});
