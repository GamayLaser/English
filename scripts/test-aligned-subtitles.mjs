import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
const result=await build({entryPoints:['src/features/video/srtParser.ts'],bundle:true,format:'esm',write:false});
const {parseSubtitles}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('reviewed units keep separate seek positions instead of merging recap with dialogue',()=>{
 const text='1\n00:00:01,200 --> 00:00:02,700\nPreviously on Young Sheldon...\n\n2\n00:00:02,830 --> 00:00:05,700\nYou know Mr. Rosenbloom?\n';
 const cues=parseSubtitles(text,{aligned:true});assert.equal(cues.length,2);assert.equal(cues[1].startSec,2.83);
});
test('reviewed text preserves actual time expressions and music notation',()=>{
 const text='1\n00:00:01,000 --> 00:00:02,000\nAt 10:15 tomorrow morning.\n\n2\n00:00:03,000 --> 00:00:04,000\n♪ I am a mighty little man\n';
 const cues=parseSubtitles(text,{aligned:true});assert.equal(cues[0].en,'At 10:15 tomorrow morning.');assert.ok(cues[1].en.startsWith('♪'));
});
test('existing library retains its legacy sentence merging by default',()=>{
 const text='1\n00:00:01,000 --> 00:00:02,000\nI would like\n\n2\n00:00:02,100 --> 00:00:03,000\nsome tea.\n';
 assert.equal(parseSubtitles(text).length,1);
});
