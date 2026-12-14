import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Hono } from 'hono';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';

async function compile(entryPoints, options = {}) {
  const result = await build({entryPoints, bundle:true, platform:'node', format:'cjs', packages:'external', write:false, ...options});
  const module = {exports:{}};
  new Function('module','require',result.outputFiles[0].text)(module,createRequire(import.meta.url));
  return module.exports;
}

test('published articles stream partial audio and never expose unrelated media or the SPA',async t=>{
  const dir = await mkdtemp(path.join(tmpdir(),'article-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const rev = 'abcde01234567890';
  await mkdir(path.join(dir,'articles',rev,'audio'),{recursive:true});
  await writeFile(path.join(dir,'articles','index.json'),'{"articles":[]}');
  await writeFile(path.join(dir,'articles',rev,'audio','ART0002.mp3'),'0123456789');
  const {articleFiles}=await compile(['server/articleFiles.ts']);
  const app = new Hono();
  app.get('/article-data/*',articleFiles(dir));
  app.get('*', c=>c.text('fallback'));
  assert.deepEqual(await (await app.request('/article-data/index.json?feed=1')).json(),{articles:[]});
  const response = await app.request('/article-data/audio/ART0002.mp3?v='+rev,{headers:{Range:'bytes=2-5'}});
  assert.equal(response.status,206);
  assert.equal(response.headers.get('Content-Range'),'bytes 2-5/10');
  assert.equal(await response.text(),'2345');
  for (const url of ['audio/ART9999.mp3?v='+rev,'audio/ART0002.mp3?v=../','other.json','articles/ART0002.json?v='+rev])
    assert.equal((await app.request('/article-data/'+url)).status,404);
});

const mock = {name:'android',setup(build){
  build.onResolve({filter:/\/(nativeApp|mediaUrl|playbackRates|privateWorkspaceStore)$/},()=>({path:'device',namespace:'mock'}));
  build.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:
    'export const isAndroidApp=()=>true, resolveApiUrl=p=>"https://example.test"+p, resolveMediaUrl=resolveApiUrl, workspaceStorage={},loadStoredPlaybackRate=()=>1;'}));
}};

test('Android compares one manifest, uses packaged unchanged data and falls back on network error',async t=>{
  const calls=[];
  const fetcher = t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    if(url.endsWith('revisions.json'))return Response.json({schema:1,revisions:{shows:'a'.repeat(16),offline:'b'.repeat(16)}});
    if(url.includes('broken') && url.startsWith('https:')) throw new Error('no connection');
    return Response.json({url});
  });
  const {contentFetch} = await compile(['src/features/data/contentFetch.ts'],{plugins:[mock],define:{__CADENCE_REVISIONS__:JSON.stringify({shows:'a'.repeat(16),offline:'c'.repeat(16)})}});
  const actual=await Promise.all(['/shows/index.json','/offline/catalog.json','/offline/broken.json'].map(p=>contentFetch(p).then(r=>r.json())));
  assert.deepEqual(actual.map(x=>x.url),['/shows/index.json','https://example.test/offline/catalog.json?content='+'b'.repeat(16),'/offline/broken.json']);
  assert.equal(calls.filter(x=>x.endsWith('revisions.json')).length,1);
  assert.equal(fetcher.mock.calls[0].arguments[1].credentials,'omit');
});

test('article refresh picks up edited cues and playlist, recovers from invalid feeds',async t=>{
  const item={id:'ART0002',file:'ART0002.json',number:2,wordCount:2,title:'Daily',titleZh:'日常',category:'日常',level:'1-10',
    audioUrl:'/article-data/audio/ART0002.mp3',revision:'a'.repeat(16)};
  const cache=new Map();
  const old=globalThis.caches;
  globalThis.caches={open:async()=>({match:async key=>cache.get(key)?.clone(),put:async(key,r)=>{cache.set(key,r);}})};
  t.after(()=>{globalThis.caches=old;});
  t.mock.method(globalThis,'fetch',async url=>{
    assert.ok(url.startsWith('https://example.test/article-data/'));
    if(url.includes('index.json'))return Response.json({articles:[item]});
    return Response.json({...item,cues:[{text:item.revision,startSec:0,endSec:1}]});
  });
  const store=await compile(['src/features/articles/articleStore.ts'],{plugins:[mock]});
  await store.loadArticleIndex();
  assert.equal((await store.loadArticle(item.file)).cues[0].text,'a'.repeat(16));
  item.revision='b'.repeat(16);
  const updated=await store.loadArticleIndex(true);
  assert.equal((await store.loadArticle(item.file)).cues[0].text,item.revision);
  const {tracks}=store.articlePlaylist(updated.articles,0);
  assert.equal(tracks[0].uri,'https://example.test'+item.audioUrl+'?v='+item.revision);
  item.audioUrl='https://unrelated.test/other.mp3';
  assert.deepEqual(await store.loadArticleIndex(true),updated);
});
