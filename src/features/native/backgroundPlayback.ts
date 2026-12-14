import { captureLearningOwner, isLearningOwnerCurrent, learningSnapshot, recordLearningEvent, subscribeLearning } from '../learning/learningStore';
import { nativeActivityEvents } from './backgroundPlaybackLearning';
import type { PlaybackTrack } from './backgroundPlaybackController';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isAndroidApp } from './nativeApp';
import { PlaybackController, type PlaybackBridge, type PlaybackState } from './backgroundPlaybackController';
import { flushPlaybackPosition, rememberPlaybackPosition } from '../media/playbackProgress';
import { saveLastNovelChapterId } from '../novel/novelStore';
import { saveLastPodcastId } from '../podcast/podcastStore';
import { saveLastArticleId } from '../articles/articleStore';
interface NativeBridge extends PlaybackBridge {
 setSleepTimer(options:{deadline:number;atEnd:boolean}):Promise<unknown>;
 addListener(event:'sleepExpired',callback:()=>void):Promise<PluginListenerHandle>;
 addListener(event:'playbackState',callback:(state:PlaybackState)=>void):Promise<PluginListenerHandle>;
 addListener(event:'playbackCommand',callback:(event:{sessionId:string;action:string;position?:number})=>void):Promise<PluginListenerHandle>;
 addListener(event:'openPlayback',callback:(event:{route:string})=>void):Promise<PluginListenerHandle>;
 addListener(event:'appPaused',callback:()=>void):Promise<PluginListenerHandle>;
 addListener(event:'appResumed',callback:(state:PlaybackState)=>void):Promise<PluginListenerHandle>;
 consumeOpenRequest():Promise<{route?:string}>;
 control(options:{sessionId:string;index:number;action:string;position?:number;rate?:number;loop?:PlaybackState['loop']}):Promise<PlaybackState>;
 command(options:{action:string;position?:number}):Promise<unknown>;
}
export const BackgroundPlayback = registerPlugin<NativeBridge>('BackgroundPlayback');
const LEARNING_OWNER_KEY='cadence:native-playback-owner-v1';
let sessionLearning: {actor:string|null;since:number;tracks:PlaybackTrack[]}|null=null;
let learningOwner:number|undefined;
const creditedEnds=new Map<string,number>();
function registerSession(s:PlaybackState){
 const snapshot=learningSnapshot();if(!snapshot.ready)return;
 if(!sessionLearning||sessionLearning.actor!==snapshot.actorId)sessionLearning={actor:snapshot.actorId??null,since:Date.now(),tracks:[]};
 learningOwner=captureLearningOwner();
 const tracks=new Map(sessionLearning.tracks.map(t=>[t.progressKey,t]));for(const t of s.items)tracks.set(t.progressKey,t);sessionLearning.tracks=[...tracks.values()];
 try{localStorage.setItem(LEARNING_OWNER_KEY,JSON.stringify({...sessionLearning,tracks:sessionLearning.tracks.map(({progressKey,title})=>({progressKey,title}))}));}catch{}
}
function creditActivity(s:PlaybackState){
 if(learningOwner===undefined||!sessionLearning||!isLearningOwnerCurrent(learningOwner)||sessionLearning.actor!==learningSnapshot().actorId)return;
 for(const event of nativeActivityEvents(s.activityIntervals??[],sessionLearning.tracks,sessionLearning.since)){if((creditedEnds.get(event.id)??0)>=(event.endedAt??0))continue;recordLearningEvent(event,learningOwner);creditedEnds.set(event.id,event.endedAt??0);}
}
export const playbackController = new PlaybackController(BackgroundPlayback,registerSession,creditActivity);
export function getActivePlaybackRemoteUrl():string|null {const s=playbackController.state;return s.items[s.index]?.remoteUrl??null;}
export async function stopPlayback(){if(isAndroidApp())await playbackController.stop();}
export function allowedPlaybackRoute(route:string){return /^\/(reading|shows|podcasts|articles|american-english|englishpod)(?:[?#]|$)/.test(route);}
let lastSavedTrack = "";
function saveProgress(s:PlaybackState){
 const track=s.items[s.index];if(!track)return;
 rememberPlaybackPosition(track.progressKey,s.position);
 if(!s.playing || s.ended)flushPlaybackPosition();
 if (lastSavedTrack === s.sessionId + ":" + track.progressKey) return;
 lastSavedTrack = s.sessionId + ":" + track.progressKey;
 if(track.progressKey.startsWith('novel:'))saveLastNovelChapterId(track.progressKey.slice(6));
 if(track.progressKey.startsWith('podcast:'))saveLastPodcastId(track.progressKey.slice(8));
 if(track.progressKey.startsWith('article:'))saveLastArticleId(track.progressKey.slice(8));
}
let lastError='';
let activityPaused=false;
/** True from Activity onPause until onResume. The page must not reclaim audio during this gap. */
export function isNativeActivityPaused(){return activityPaused;}
export function reportPlaybackError(error:unknown){lastError=error instanceof Error?error.message:String(error);if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('background-playback-error',{detail:lastError}));}
/** Install after workspace activation. Importing this bridge has no DOM/storage side effects. */
export function bootstrapBackgroundPlayback(navigate:(route:string)=>void){
 if(!isAndroidApp())return ()=>{};
 const page=window as Window&{__cadencePauseForNative?:(id:string)=>ReturnType<PlaybackController['pauseForHandoff']>};
 const pauseForNative=(id:string)=>playbackController.pauseForHandoff(id);
 page.__cadencePauseForNative=pauseForNative;
 let lastVisibleTrack="";
 let disposed=false;const handles:PluginListenerHandle[]=[];
 const initialActor=learningSnapshot().actorId;
 sessionLearning=null;learningOwner=undefined;creditedEnds.clear();
 try{const saved=JSON.parse(localStorage.getItem(LEARNING_OWNER_KEY)??'null');if(saved&&saved.actor===initialActor&&Array.isArray(saved.tracks)&&Number.isFinite(saved.since)){sessionLearning=saved;learningOwner=captureLearningOwner();}}catch{}
 const unsubscribe=subscribeLearning(()=>{
  if(learningSnapshot().actorId===initialActor&&learningSnapshot().ready)return;
  sessionLearning=null;learningOwner=undefined;try{localStorage.removeItem(LEARNING_OWNER_KEY);}catch{};void stopPlayback().catch(reportPlaybackError);
 });
 const open=(route?:string)=>{if(!disposed&&route&&allowedPlaybackRoute(route))navigate(route);};
 const listen=async()=>{
  handles.push(await BackgroundPlayback.addListener('playbackState',s=>{
   const before=playbackController.state;
   if(!playbackController.accept(s))return;
   saveProgress(s);if(s.error)reportPlaybackError(s.error);
   const route=s.items[s.index]?.route;if(route&&(!s.continuous||s.index!==before.index)&&s.owner==='native'&&!activityPaused&&document.visibilityState==='visible'&&location.pathname===route.split('?')[0]&&location.pathname+location.search!==route)open(route);
   if(!activityPaused && document.visibilityState==='visible') lastVisibleTrack=s.items[s.index]?.id??'';
   window.dispatchEvent(new CustomEvent('background-playback-state',{detail:s}));
  }));
  handles.push(await BackgroundPlayback.addListener('openPlayback',e=>open(e.route)));
  handles.push(await BackgroundPlayback.addListener('appPaused',()=>{activityPaused=true;}));
  handles.push(await BackgroundPlayback.addListener('appResumed',()=>{activityPaused=false;reclaim();}));
  handles.push(await BackgroundPlayback.addListener('playbackCommand',e=>{
   const c=playbackController;if(e.sessionId!==c.state.sessionId||c.state.owner!=='web')return;
   const m=c.media;if(e.action==='stop'){void stopPlayback();return;}
   if(e.action==='play'&&m)void m.play().catch(reportPlaybackError);
   if(e.action==='pause')m?.pause();
   if(e.action==='seek'&&m&&Number.isFinite(e.position))m.currentTime=Math.max(0,e.position!);
   if(e.action==='next'||e.action==='previous'){
    const i=c.state.index+(e.action==='next'?1:-1);const track=c.state.items[i];if(!track)return;
    void c.navigate(e.action,async action=>{await BackgroundPlayback.command({action});return BackgroundPlayback.getState();}).then(s=>{if(!s)return;saveProgress(s);open(s.items[s.index]?.route);window.dispatchEvent(new CustomEvent('background-playback-state',{detail:s}));}).catch(reportPlaybackError);
   }
  }));
  const state=await BackgroundPlayback.getState();playbackController.hydrate(state);saveProgress(state);
  window.dispatchEvent(new CustomEvent('background-playback-state',{detail:playbackController.state}));
  const request=await BackgroundPlayback.consumeOpenRequest();open(request.route);
  if(disposed)for(const h of handles)void h.remove();
 };
 function reclaim(){void BackgroundPlayback.getState().then(async s=>{playbackController.hydrate(s);playbackController.accept(s);saveProgress(s);if(s.owner==='web'&&!activityPaused&&document.visibilityState==='visible')await playbackController.resumeCancelledHandoff(s.sessionId);const route=s.items[s.index]?.route;if(route&&s.owner==='native'&&(!s.continuous||lastVisibleTrack!==s.items[s.index]?.id)&&location.pathname===route.split('?')[0]&&location.pathname+location.search!==route)open(route);lastVisibleTrack=s.items[s.index]?.id??'';window.dispatchEvent(new CustomEvent('background-playback-state',{detail:s}));}).catch(reportPlaybackError);}
 void listen().catch(reportPlaybackError);
 const visibility=()=>{
  // Activity onPause already hands off on Android; a second detach races with native audio focus.
  if(document.visibilityState==='hidden'){if(!isAndroidApp()){const m=playbackController.media;if(m)void playbackController.detach(m).catch(reportPlaybackError);}}
  else if(!activityPaused) reclaim();
 };
 document.addEventListener('visibilitychange',visibility);
 return ()=>{disposed=true;if(page.__cadencePauseForNative===pauseForNative)delete page.__cadencePauseForNative;unsubscribe();document.removeEventListener('visibilitychange',visibility);for(const h of handles)void h.remove();};
}
