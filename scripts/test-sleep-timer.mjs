import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["src/features/media/sleepTimer.ts"], platform: "node", format:"esm", bundle:true, write:false,
  plugins:[{name:"devices", setup(builder) {
    builder.onResolve({filter:/playbackProgress|nativeApp|backgroundPlayback/}, args => ({path:args.path,namespace:"stub"}));
    builder.onLoad({filter:/.*/,namespace:"stub"}, () => ({contents:`
      export const isAndroidApp = () => globalThis.android;
      export const BackgroundPlayback = {setSleepTimer: async value => { globalThis.requests.push(value); }};
      export const reportPlaybackError = () => {};
      export const rememberPlaybackPosition = (id,seconds) => { globalThis.saved = [id,seconds]; };
      export const flushPlaybackPosition = () => {};
    `}));
  }}],
});
const timer = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
class Media extends EventTarget {
  volume = 0.8;
  playbackRate = 1;
  currentTime = 30;
  duration = 60;
  paused = false;
  hasAttribute() { return false; }
  pause() { this.paused = true; }
  sample() { this.dispatchEvent(new Event("timeupdate")); }
}

function setup(t) {
  let now = 10000;
  let tick;
  t.mock.method(Date, "now", () => now);
  globalThis.window = {setInterval: fn => {tick=fn; return 1;},clearInterval:()=>{tick=undefined;}};
  globalThis.requests = [];
  globalThis.android = false;
  const media = new Media();
  timer.watchSleepMedia(media,"first");
  t.after(() => {
    timer.setSleepTimer(0,false);
    timer.releaseSleepMedia(media);
    for (const name of ["window","android","requests","saved"]) delete globalThis[name];
  });
  return {media, advance:ms=>{now+=ms;tick?.();}};
}

for (const minutes of [10,20,30,60]) {
  test(minutes + " minutes includes pauses and preserves the original volume",t=>{
    const {media,advance} = setup(t);
    timer.setSleepTimer(minutes);
    assert.equal(timer.timerLabel(),minutes + ":00");
    media.pause();
    advance(minutes * 60000 - 5000);
    assert.equal(timer.timerLabel(),"0:05");
    assert.equal(media.volume,0.4);
    media.paused=false;
    advance(5000);
    assert.equal(timer.timerMode(),0);
    assert.equal(media.paused,true);
    assert.equal(media.volume,0.8);
    assert.deepEqual(globalThis.saved,["first",30]);
    assert.equal(timer.sleepAfterTrack(media),true);
  });
}
test("switching tracks preserves the deadline, replacing or cancelling restores volume",t=>{
  const {media,advance} = setup(t);
  timer.setSleepTimer(10);
  advance(300000);
  assert.equal(timer.sleepAfterTrack(media),false);
  const next = new Media();
  timer.watchSleepMedia(next,"next");
  advance(295000);
  assert.equal(next.volume,0.4);
  timer.setSleepTimer(20);
  assert.equal(next.volume,0.8);
  advance(1195000);
  timer.setSleepTimer(0);
  advance(10000);
  assert.equal(next.volume,0.8);
  assert.equal(next.paused,false);
  timer.releaseSleepMedia(next);
});
test("end mode uses playback rate, handles seeks and blocks auto-next once",t=>{
  const {media} = setup(t);
  timer.setSleepTimer("end");
  media.currentTime=50;
  media.playbackRate=2;
  media.sample();
  assert.equal(media.volume,0.4);
  media.currentTime=10;
  media.sample();
  assert.equal(media.volume,0.8);
  media.currentTime=60;
  media.sample();
  assert.equal(timer.sleepAfterTrack(media),true);
  assert.equal(media.volume,0.8);
  assert.equal(timer.sleepAfterTrack(media),false);
  assert.equal(timer.timerMode(),0);
});
test("a web expiration must not cancel Android's pending native pause", t=>{
  const {advance} = setup(t);
  globalThis.android=true;
  timer.setSleepTimer(10);
  advance(601000);
  assert.deepEqual(globalThis.requests,[{deadline:610000,atEnd:false}]);
});
