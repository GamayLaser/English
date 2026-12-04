import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import path from 'node:path';
import { mkdtemp,writeFile,unlink,rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
const data=new Map(), workspace=new Map();
globalThis.localStorage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key),key:index=>[...data.keys()][index]??null,get length(){return data.size;}};
globalThis.window={addEventListener(){}};
globalThis.__learningWorkspace={getItem:key=>workspace.get(key)??null,setItem:(key,value)=>workspace.set(key,String(value))};
const built=await build({stdin:{contents:'export * from "./src/features/learning/learningStore.ts"; export * from "./src/features/writing/writingProgress.ts"; export * from "./src/features/listening/listeningProgress.ts";',resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false,alias:{'@shared':path.resolve('shared')},plugins:[{name:'workspace-fixture',setup(b){b.onResolve({filter:/privateWorkspaceStore$/},()=>({path:'workspace',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const workspaceStorage=globalThis.__learningWorkspace;',loader:'js'}));}}]});
const directory=await mkdtemp(path.join(tmpdir(),'cadence-learning-')),file=path.join(directory,'store.mjs');await writeFile(file,built.outputFiles[0].text);
const store=await import(pathToFileURL(file).href);
after(async()=>{store.setLearningUser(undefined);await unlink(file);await rmdir(directory);});
const grade=(id,score=70)=>({id,kind:'assessment',module:'writing',contentId:'topic',title:'Topic',occurredAt:Date.now(),score,verdict:'acceptable'});
const response=body=>({ok:true,json:async()=>body});
function reset(actor=null){store.setLearningUser(undefined);data.clear();workspace.clear();globalThis.fetch=async()=>response({events:[],nextCursor:null});store.setLearningUser(actor);}

test('guest learning is local and never sent as a signed-in user',async()=>{
 reset();let calls=0;globalThis.fetch=async()=>{calls++;return response({});};
 store.recordLearningEvent(grade('guest-grade'));await store.flushLearningEvents();
 assert.equal(store.learningSnapshot().events.length,1);assert.equal(calls,0);
});
test('switching accounts hides old records and rejects an old asynchronous result',()=>{
 reset();store.recordLearningEvent(grade('old-grade'));const old=store.captureLearningOwner();
 store.setLearningUser('another-user');store.recordLearningAssessment(grade('late-grade'),old);
 assert.equal(store.learningSnapshot().events.length,0);assert.equal(store.learningSnapshot().actorId,'another-user');
});
test('failed synchronization retains the pending record in its own account',async()=>{
 reset('owner');await store.refreshLearningEvents();globalThis.fetch=async()=>{throw new Error('offline');};
 store.recordLearningEvent(grade('pending'));await store.flushLearningEvents();
 assert.equal(store.learningSnapshot().pending.length,1);
 store.setLearningUser(null);assert.equal(store.learningSnapshot().events.length,0);
 store.setLearningUser('owner');assert.equal(store.learningSnapshot().pending[0].id,'pending');
});
test('a checkpoint extended while uploading is not removed by an older acknowledgement',async()=>{
 reset('owner');await store.refreshLearningEvents();let done;
 globalThis.fetch=()=>new Promise(resolve=>{done=()=>resolve(response({ok:true}));});
 const start=Date.now()-60000;
 const activity={id:'interval',kind:'activity',module:'novel',contentId:'chapter',title:'Chapter',occurredAt:start,endedAt:start+15000};
 store.recordLearningEvent(activity);const job=store.flushLearningEvents(true);await Promise.resolve();
 store.recordLearningEvent({...activity,endedAt:start+30000});
 // One keepalive batch tests exactly the old acknowledgement, not a follow-up.
 done();await job;
 assert.equal(store.learningSnapshot().pending[0].endedAt,start+30000);
});
test('network responses from a previous account cannot populate the new account',async()=>{
 reset('old-user');await store.refreshLearningEvents();let done;
 globalThis.fetch=()=>new Promise(resolve=>{done=()=>resolve(response({events:[grade('old-cloud')],nextCursor:null}));});
 const job=store.refreshLearningEvents();await Promise.resolve();store.setLearningUser(null);done();await job;
 assert.equal(store.learningSnapshot().events.length,0);
});
test('regrading a writing attempt does not replace its first score',()=>{
 reset();store.recordLearningEvent(grade('same',60));store.recordLearningEvent(grade('same',100));
 assert.equal(store.learningSnapshot().events.length,1);assert.equal(store.learningSnapshot().events[0].score,60);
});
test('two offline tabs preserve both outboxes after reload and acknowledge without resurrection',async()=>{
 reset('same-user');await store.refreshLearningEvents();globalThis.fetch=async()=>{throw new Error('offline');};
 const second=await import(pathToFileURL(file).href+'?second');second.setLearningUser('same-user');
 store.recordLearningEvent(grade('tab-a'));second.recordLearningEvent(grade('tab-b'));
 store.setLearningUser(undefined);second.setLearningUser(undefined);
 store.setLearningUser('same-user');assert.deepEqual(store.learningSnapshot().pending.map(e=>e.id).sort(),['tab-a','tab-b']);
 globalThis.fetch=async()=>response({ok:true});await store.flushLearningEvents();
 store.setLearningUser(undefined);store.setLearningUser('same-user');assert.equal(store.learningSnapshot().pending.length,0);
});
test('old writing and listening drafts keep the imported first score when regraded',async()=>{
 reset();
 const evaluation={totalScore:70,scores:{content:20,grammar:20,vocabulary:15,structure:15},feedback:'Good',strengths:[],improvements:[],revisedWriting:'Revised'};
 for(const module of ['writing','listening']){
   const content={id:`old-${module}`,title:'Old topic',prompt:'Prompt'};
   workspace.set(`english:${module}-reports-v2`,JSON.stringify([{[module==='writing'?'topic':'article']:content,draft:'same draft',evaluation,completedAt:1000}]));
   workspace.set(`english:${module}-progress-v2`,JSON.stringify({[content.id]:{draft:'same draft',evaluation,lastOpenedAt:1100}}));
 }
 store.setLearningUser(undefined);store.setLearningUser(null);await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(store.learningSnapshot().events.length,2);
 for(const module of ['writing','listening']){
   const contentId=`old-${module}`;
   const progress=module==='writing'?store.saveWritingEvaluation(contentId,{...evaluation,totalScore:90}):store.saveListeningEvaluation(contentId,{...evaluation,totalScore:90});
   store.recordLearningAssessment({id:progress.learning.id,module,contentId,title:'Old topic',occurredAt:progress.learning.at,score:progress.learning.firstScore,verdict:'acceptable'},store.captureLearningOwner());
 }
 assert.equal(store.learningSnapshot().events.length,2);assert.deepEqual(store.learningSnapshot().events.map(e=>e.score),[70,70]);
});
test('a full local cache retains in-memory pending records and still uploads them',async()=>{
 reset('quota-user');await store.refreshLearningEvents();
 const original=localStorage.setItem;let posts=0;
 localStorage.setItem=(key,value)=>{if(key.startsWith('cadence:learning-outbox'))throw new Error('QuotaExceededError');original(key,value);};
 try{
   globalThis.fetch=async(url,options)=>{if(options?.method==='POST')posts++;return response({ok:true});};
   store.recordLearningEvent(grade('quota-grade'));
   assert.equal(store.learningSnapshot().pending.length,1);
   await store.flushLearningEvents();assert.equal(posts,1);assert.equal(store.learningSnapshot().pending.length,0);
 }finally{localStorage.setItem=original;}
});
