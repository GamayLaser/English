import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dir = await mkdtemp(path.join(tmpdir(), 'playback-'));
after(() => rm(dir, {recursive:true, force:true}));
const result = await build({entryPoints:['src/features/native/backgroundPlaybackController.ts'], bundle:true, platform:'node', format:'esm', write:false});
await writeFile(path.join(dir,'controller.mjs'), result.outputFiles[0].text);
const { PlaybackController } = await import('file:///' + path.join(dir,'controller.mjs').replaceAll('\\','/'));
const learningCompiled = await build({entryPoints:['src/features/native/backgroundPlaybackLearning.ts'],bundle:true,platform:'node',format:'esm',write:false});
await writeFile(path.join(dir,'learning.mjs'),learningCompiled.outputFiles[0].text);
const {nativeActivityEvents}=await import('file:///' + path.join(dir,'learning.mjs').replaceAll('\\','/'));
const item = id => ({id,title:id,uri:'https://example.test/'+id,remoteUrl:'/'+id,route:'/shows?item='+id,progressKey:'shows:'+id});
function fixture(onSnapshot = () => {}) {
 let state = null; const calls=[];
 const bridge={setState:async s => (calls.push('mirror'),state={...s,owner:'web',sequence:0}),enterBackground:async () => (calls.push('native'),state={...state,owner:'native',sequence:1}),takeForeground:async () => (calls.push('web'),state={...state,owner:'web',sequence:state.sequence+1}),stop:async () => {calls.push('stop');},getState:async()=>state};
 const c=new PlaybackController(bridge, undefined, onSnapshot); const m={currentTime:12,duration:100,playbackRate:1.5,paused:false,pause(){calls.push('pause');this.paused=true;},async play(){calls.push('play');this.paused=false;}};
 return {c,m,calls,bridge};
}
test('handoff pauses DOM before native while retaining logical playing/rate/loop',async()=>{
 const {c,m,calls}=fixture();await c.start(m,[item('a'),item('b')],0,{loop:{start:10,end:15}});const s=await c.detach(m);
 assert.equal(s.playing,true);assert.equal(s.rate,1.5);assert.deepEqual(s.loop,{start:10,end:15});assert.ok(calls.indexOf('pause')<calls.indexOf('native'));
});
test('foreground restores only matching ready media and latest native position',async()=>{
 const {c,m,bridge}=fixture();await c.start(m,[item('a')],0);await c.detach(m); const native={...c.state,position:44,sequence:3};c.accept(native);bridge.takeForeground=async()=>({...native,owner:'web',sequence:4});
 assert.equal(await c.attach(m,'wrong'),false);assert.equal(await c.attach(m,'a'),true);assert.equal(m.currentTime,44);assert.equal(m.paused,false);
});
test('old session events and cleanup never replace/stop new playback',async()=>{
 const {c,m,calls}=fixture();await c.start(m,[item('a')],0);const old=c.state;const other={...m};await c.start(other,[item('b')],0);const id=c.state.sessionId;
 c.accept({...old,owner:'native',sequence:100});await c.detach(m);assert.equal(c.state.sessionId,id);assert.equal(c.state.items[0].id,'b');assert.equal(calls.filter(x=>x==='native').length,0);
});
test('native ownership ignores stale web mirror and preserves next-track snapshots',async()=>{
 const {c,m}=fixture();await c.start(m,[item('a'),item('b')],0);await c.detach(m);c.accept({...c.state,index:1,position:7,sequence:5});await c.mirror(m);assert.equal(c.state.index,1);assert.equal(await c.attach(m,'a'),false);
 c.accept({...c.state,index:0,sequence:4});assert.equal(c.state.index,1);
});
test('native learning maps original keys, excludes other-owner and malformed wallclock intervals',()=>{
 const tracks=[{...item('a'),progressKey:'novel:vol-1-001'}, {...item('b'),progressKey:'course:beginner-001'}];
 const intervals=[{id:'native-1',progressKey:'novel:vol-1-001',occurredAt:1000,endedAt:4000},{id:'old-owner',progressKey:'course:beginner-001',occurredAt:1,endedAt:1000},{id:'bad',progressKey:'novel:vol-1-001',occurredAt:4000,endedAt:90000}];
 const events=nativeActivityEvents(intervals,tracks,1000);assert.equal(events.length,1);assert.deepEqual(events[0],{id:'native-1',kind:'activity',module:'novel',contentId:'vol-1-001',title:'a',occurredAt:1000,endedAt:4000});
});
test('native lifecycle ownership immediately silences and releases the DOM player',async()=>{
 const {c,m}=fixture();await c.start(m,[item('a')],0);c.accept({...c.state,owner:'native',sequence:2});assert.equal(m.paused,true);assert.equal(c.media,null);
});
test('new-session start suppresses the old pause listener mirror',async()=>{
 const {c,m,calls}=fixture();await c.start(m,[item('a')],0);m.pause=function(){this.paused=true;void c.mirror(this);};const other={...m};await c.start(other,[item('b')],0);assert.equal(c.state.items[0].id,'b');assert.equal(calls.filter(x=>x==='mirror').length,2);
});

test('speed and seek mirrors retain loop configuration across handoff',async()=>{
 const {c,m}=fixture();await c.start(m,[item('a')],0,{loop:{start:10,end:15}});m.playbackRate=.75;m.currentTime=14;await c.mirror(m);const s=await c.detach(m);assert.equal(s.position,14);assert.equal(s.rate,.75);assert.deepEqual(s.loop,{start:10,end:15});
});
test('reload hydrates without starting playback until the matching page is ready',async()=>{
 const {c,m,calls}=fixture();c.hydrate({sessionId:'restored',items:[item('a')],index:0,position:25,duration:100,rate:2,playing:true,owner:'native',sequence:8});assert.equal(c.media,null);assert.equal(calls.includes('play'),false);assert.equal(await c.attach(m,'unrelated'),false);
});

test('route cleanup preserves mirrored position when React has already changed the DOM source',async()=>{
 const {c,m}=fixture();await c.start(m,[item('a')],0);m.currentTime=0;const state=await c.detach(m,true);assert.equal(state.position,12);assert.equal(state.playing,true);
});
test('web next suppresses foreground reclaim throughout native handoff and command',async()=>{
 const {c,m,bridge}=fixture();await c.start(m,[item('a'),item('b')],0);const original=bridge.enterBackground;let tried=false;
 bridge.enterBackground=async args=>{const state=await original(args);c.accept(state);tried=true;assert.equal(await c.attach(m,'a'),false);return state;};
 const state=await c.navigate('next',async()=>{assert.equal(c.state.owner,'native');return {...c.state,index:1,position:0,sequence:4};});
 assert.equal(tried,true);assert.equal(state.items[state.index].id,'b');assert.equal(c.canAttach,true);
});
test('correlated terminal snapshots clear only their own current session and retain journal credit',async()=>{
 const credited=[];const {c,m}=fixture(s=>credited.push(...(s.activityIntervals??[])));await c.start(m,[item('a')],0);const old=c.state.sessionId;
 const interval={id:'native-final',progressKey:'shows:a',occurredAt:1000,endedAt:2000};
 assert.equal(c.accept({sessionId:'',endedSessionId:old,items:[],index:-1,position:0,duration:0,playing:false,rate:1,owner:'web',sequence:10,activityIntervals:[interval]}),true);assert.equal(c.state.sessionId,'');assert.deepEqual(credited,[interval]);
 await c.start(m,[item('b')],0);assert.equal(c.accept({sessionId:'',endedSessionId:old,items:[],index:-1,position:0,duration:0,playing:false,rate:1,owner:'web',sequence:99}),false);assert.equal(c.state.items[0].id,'b');
});

test('terminal snapshots invalidate queued mirrors before they can revive stopped native audio',async()=>{
 const {c,m,calls}=fixture();await c.start(m,[item('a')],0);const old=c.state.sessionId;const writes=calls.filter(x=>x==='mirror').length;
 const pending=c.mirror(m);
 assert.equal(c.accept({sessionId:'',endedSessionId:old,items:[],index:-1,position:0,duration:0,playing:false,rate:1,owner:'web',sequence:10}),true);
 await pending;
 assert.equal(calls.filter(x=>x==='mirror').length,writes);assert.equal(c.state.sessionId,'');assert.equal(c.media,null);
});

test('pause acknowledgement covers detached novel audio without erasing play intent or sending stale mirrors',async()=>{
 const {c,m,calls}=fixture();await c.start(m,[item('a')],0);const id=c.state.sessionId;
 m.currentTime=27;m.pause=function(){this.paused=true;void c.mirror(this);};const queued=c.mirror(m);const writes=calls.filter(x=>x==='mirror').length;
 const sample=c.pauseForHandoff(id);await queued;
 assert.deepEqual(sample,{sessionId:id,position:27,rate:1.5,paused:true});assert.equal(m.paused,true);assert.equal(c.state.playing,true);assert.equal(c.media,null);assert.equal(calls.filter(x=>x==='mirror').length,writes);
 assert.equal(c.pauseForHandoff('old-session'),null);
});

test('refused foreground claim never restarts DOM audio while native retains ownership',async()=>{
 const {c,m,bridge}=fixture();await c.start(m,[item('a')],0);await c.detach(m);const native={...c.state,sequence:5};bridge.takeForeground=async()=>native;
 assert.equal(await c.attach(m,'a'),false);assert.equal(m.paused,true);assert.equal(c.media,null);assert.equal(c.state.owner,'native');
});

test('cancelled pause acknowledgement restores its matching foreground player, never a newer session',async()=>{
 const {c,m}=fixture();await c.start(m,[item('a')],0);const id=c.state.sessionId;c.pauseForHandoff(id);
 assert.equal(await c.resumeCancelledHandoff(id),true);assert.equal(m.paused,false);assert.equal(c.media,m);
 c.pauseForHandoff(id);await c.start({...m},[item('b')],0);assert.equal(await c.resumeCancelledHandoff(id),false);assert.equal(c.state.items[0].id,'b');
});

test('pause acknowledgement silences orphan registered media beside the session player',async()=>{
 const registryCompiled=await build({entryPoints:['src/features/native/mediaRegistry.ts'],bundle:true,platform:'node',format:'esm',write:false});
 await writeFile(path.join(dir,'registry.mjs'),registryCompiled.outputFiles[0].text);
 const {registerPlaybackMedia,unregisterPlaybackMedia,silenceAllWebMedia}=await import('file:///' + path.join(dir,'registry.mjs').replaceAll('\\','/'));
 const {c,m}=fixture();await c.start(m,[item('a')],0);const id=c.state.sessionId;
 const orphan={currentTime:9,duration:30,playbackRate:1,paused:false,muted:false,pause(){this.paused=true;},async play(){this.paused=false;}};
 registerPlaybackMedia(/** @type {any} */(orphan));
 const sample=c.pauseForHandoff(id);
 assert.equal(sample.paused,true);assert.equal(m.paused,true);assert.equal(orphan.paused,true);assert.equal(orphan.muted,true);
 unregisterPlaybackMedia(/** @type {any} */(orphan));
 assert.equal(silenceAllWebMedia().paused,true);
});

test('silenceAllWebMedia stays unpaused when one registered player refuses to pause',async()=>{
 const registryCompiled=await build({entryPoints:['src/features/native/mediaRegistry.ts'],bundle:true,platform:'node',format:'esm',write:false});
 await writeFile(path.join(dir,'registry-stuck.mjs'),registryCompiled.outputFiles[0].text);
 const {registerPlaybackMedia,unregisterPlaybackMedia,silenceAllWebMedia}=await import('file:///' + path.join(dir,'registry-stuck.mjs').replaceAll('\\','/'));
 const stuck={paused:false,currentTime:0,playbackRate:1,muted:false,pause(){}};
 registerPlaybackMedia(/** @type {any} */(stuck));
 assert.equal(silenceAllWebMedia().paused,false);
 unregisterPlaybackMedia(/** @type {any} */(stuck));
});
