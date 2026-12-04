import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints:['shared/learning.ts'], bundle:true, platform:'node', format:'esm',write:false });
const { summarizeLearning, periodBounds, dayKey, mergeIntervals, ActivityClock } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const at=s=>Date.parse(s);
const now=at('2026-12-04T12:00:00+08:00');
const activity=(id,start,end,module='novel')=>({id,kind:'activity',module,contentId:'test',title:'Test',occurredAt:at(start),endedAt:at(end)});
const assessment=(id,module,time,score=80,verdict='acceptable')=>({id,kind:'assessment',module,contentId:'test',title:'Test',occurredAt:at(time),score,verdict});

test('calendar uses Beijing midnight, Monday weeks and natural months',()=>{
 assert.equal(dayKey(at('2026-12-03T16:00:00Z')),'2026-12-04');
 assert.equal(periodBounds(now,'week').start,at('2026-11-30T00:00:00+08:00'));
 assert.equal(periodBounds(now,'month').start,at('2026-12-01T00:00:00+08:00'));
 assert.equal(periodBounds(now,'month').end,at('2027-01-01T00:00:00+08:00'));
});
test('a minute of reading completes today without completing six modules',()=>{
 const s=summarizeLearning([activity('a','2026-12-04T09:00:00+08:00','2026-12-04T09:01:00+08:00')],now,'week');
 assert.equal(s.today.done,true); assert.equal(s.today.seconds,60); assert.equal(s.days,1);
 assert.equal(s.modules.writing.assessments,0); assert.equal(s.modules.podcasts.seconds,0);
});
test('less than a full minute is not rounded up into daily completion',()=>{
 const s=summarizeLearning([activity('a','2026-12-04T09:00:00+08:00','2026-12-04T09:00:59.900+08:00')],now,'week');
 assert.equal(s.today.done,false);
});
test('overlapping tabs and simultaneous modules do not double total time',()=>{
 const s=summarizeLearning([
 activity('a','2026-12-04T09:00:00+08:00','2026-12-04T09:01:00+08:00'),
 activity('b','2026-12-04T09:00:00+08:00','2026-12-04T09:01:00+08:00'),
 activity('c','2026-12-04T09:00:30+08:00','2026-12-04T09:01:30+08:00','podcasts')],now,'week');
 assert.equal(s.seconds,90); assert.equal(s.modules.novel.seconds,60);assert.equal(s.modules.podcasts.seconds,60);
});
test('activity crossing midnight splits into the correct learning days',()=>{
 const s=summarizeLearning([activity('a','2026-12-03T23:59:30+08:00','2026-12-04T00:00:30+08:00')],now,'week');
 assert.equal(s.daily['2026-12-03'].seconds,30);assert.equal(s.today.seconds,30);assert.equal(s.today.done,false);
});
test('failed answers still complete today and count as one improvement, not issue count',()=>{
 const s=summarizeLearning([assessment('a','translation','2026-12-04T10:00:00+08:00',45,'needs_improvement')],now,'week');
 assert.equal(s.today.done,true);assert.equal(s.modules.translation.assessments,1);assert.equal(s.modules.translation.needsImprovement,1);assert.equal(s.modules.translation.passRate,0);
});
test('retries and regrading keep the first score of a practice',()=>{
 const s=summarizeLearning([assessment('a','writing','2026-12-04T10:00:00+08:00',60),assessment('a','writing','2026-12-04T10:00:00+08:00',100),assessment('b','writing','2026-12-04T11:00:00+08:00',80)],now,'month');
 assert.equal(s.modules.writing.assessments,2);assert.equal(s.modules.writing.averageScore,70);
});
test('week/month boundaries exclude outside results and no results mean no score',()=>{
 const list=[assessment('a','writing','2026-11-30T10:00:00+08:00',20),assessment('b','writing','2026-12-01T10:00:00+08:00',80)];
 assert.equal(summarizeLearning(list,now,'week').modules.writing.averageScore,50);
 assert.equal(summarizeLearning(list,now,'month').modules.writing.averageScore,80);
 assert.equal(summarizeLearning([],now,'month').modules.writing.averageScore,null);
});
test('activity checkpoint retries extend an interval rather than duplicating it',()=>{
 const first=activity('a','2026-12-04T09:00:00+08:00','2026-12-04T09:00:15+08:00');
 const last={...first,endedAt:first.occurredAt+60000};
 assert.equal(summarizeLearning([first,last],now,'week').seconds,60);
 assert.deepEqual(mergeIntervals([[0,10],[5,20],[30,40]]),[[0,20],[30,40]]);
});
test('clock excludes hidden/paused periods and long suspended-timer gaps',()=>{
 const events=[];let id=0;
 const clock=new ActivityClock({module:'novel',contentId:'chapter',title:'Chapter'},e=>events.push(e),()=>`clock-${++id}`);
 for(let t=0;t<=30000;t+=1000)clock.sample(t,true);
 clock.sample(31000,false);
 clock.sample(90000,true);
 for(let t=91000;t<=120000;t+=1000)clock.sample(t,true);
 clock.sample(180000,true);clock.stop();
 const s=summarizeLearning(events,200000,'month');
 assert.equal(s.seconds,60);
 assert.ok(events.every(e=>e.endedAt-e.occurredAt<=60000));
});
test('clock emits only API fields even when the hook supplies media options',()=>{
 const events=[];
 const clock=new ActivityClock({module:'novel',contentId:'chapter',title:'Chapter',enabled:true,background:false,media:()=>null},e=>events.push(e),()=> 'clock');
 for(let t=0;t<=15000;t+=1000)clock.sample(t,true);
 assert.deepEqual(Object.keys(events[0]).sort(),['contentId','endedAt','id','kind','module','occurredAt','title']);
});
