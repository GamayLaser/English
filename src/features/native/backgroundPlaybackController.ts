import type { NativeActivityInterval } from './backgroundPlaybackLearning';
export interface PlaybackTrack { id:string; title:string; subtitle?:string; uri:string; remoteUrl:string; artworkUri?:string; route:string; progressKey:string; duration?:number }
export interface PlaybackState { sessionId:string; items:PlaybackTrack[]; index:number; position:number; duration:number; playing:boolean; rate:number; owner:'web'|'native'; loop?:{start:number;end:number}; autoAdvance?:boolean; error?:string; sequence:number; activityIntervals?:NativeActivityInterval[] }
export type StateInput = Omit<PlaybackState,'owner'|'sequence'>;
export interface PlaybackBridge { setState(state:StateInput):Promise<PlaybackState>; enterBackground(input:{sessionId:string}):Promise<PlaybackState>; takeForeground(input:{sessionId:string}):Promise<PlaybackState>; getState():Promise<PlaybackState>; stop(input:{sessionId?:string}):Promise<unknown> }
export interface PlaybackMedia { currentTime:number; duration:number; playbackRate:number; paused:boolean; pause():void; play():Promise<void> }
export const idlePlayback = ():PlaybackState => ({sessionId:'',items:[],index:-1,position:0,duration:0,playing:false,rate:1,owner:'web',sequence:0});
/** Serial bridge writes and a generation token keep late asynchronous responses from reviving old players. */
export class PlaybackController {
 state=idlePlayback(); media:PlaybackMedia|null=null; private generation=0; private queue:Promise<unknown>=Promise.resolve();
 get revision(){return this.generation;}
 constructor(private bridge:PlaybackBridge, private onSession:(state:PlaybackState)=>void=()=>{}, private onSnapshot:(state:PlaybackState)=>void=()=>{}){}
 private serial<T>(work:()=>Promise<T>):Promise<T>{ const result=this.queue.then(work);this.queue=result.catch(()=>{});return result; }
 accept(s:PlaybackState){if(s.sessionId!==this.state.sessionId || s.sequence<this.state.sequence)return false;this.state=s;if(s.owner==='native'&&this.media){const old=this.media;this.media=null;old.pause();}this.onSnapshot(s);return true;}
 hydrate(s:PlaybackState){if(!this.state.sessionId){this.state=s;this.onSnapshot(s);}}
 async start(media:PlaybackMedia,items:PlaybackTrack[],index:number,options:Pick<PlaybackState,'loop'|'autoAdvance'>={}){
  const generation=++this.generation;const previous=this.state.sessionId;const old=this.media;this.media=null;old?.pause();this.media=media;
  this.state={...idlePlayback(),sessionId:`web-${Date.now()}-${generation}-${Math.random().toString(36).slice(2)}`,items,index,position:media.currentTime,duration:Number.isFinite(media.duration)?media.duration:0,rate:media.playbackRate,playing:true,autoAdvance:false,...options};
  const state=this.state;this.onSession(state);
  return this.serial(async()=>{if(previous){const stopped=await this.bridge.stop({sessionId:previous});if(stopped&&typeof stopped==='object')this.onSnapshot(stopped as PlaybackState);}if(generation!==this.generation)return;this.accept(await this.bridge.setState(state));});
 }
 async mirror(media:PlaybackMedia,options:Pick<PlaybackState,'loop'|'autoAdvance'>={}){
  if(this.media!==media||this.state.owner!=='web')return;
  const generation=this.generation;
  this.state={...this.state,position:media.currentTime,duration:Number.isFinite(media.duration)?media.duration:0,rate:media.playbackRate,playing:!media.paused,...options};const state=this.state;
  return this.serial(async()=>{if(generation!==this.generation||this.state.owner!=='web')return;this.accept(await this.bridge.setState(state));});
 }
 async detach(media:PlaybackMedia,logical=false){
  if(this.media!==media||this.state.owner==='native'||!this.state.sessionId)return this.state;
  // Use last mirrored logical play intent: Android can pause WebView before JS visibility callbacks.
  const generation=this.generation;const state={...this.state,position:logical?this.state.position:media.currentTime,rate:logical?this.state.rate:media.playbackRate};this.state={...state,owner:'native'};media.pause();this.media=null;
  return this.serial(async()=>{if(generation!==this.generation)return this.state;await this.bridge.setState(state);const native=await this.bridge.enterBackground({sessionId:state.sessionId});if(generation===this.generation)this.accept(native);return this.state;});
 }
 async attach(media:PlaybackMedia,id:string){
  if(this.state.owner!=='native'||this.state.items[this.state.index]?.id!==id)return false;
  const generation=this.generation;const sessionId=this.state.sessionId;
  return this.serial(async()=>{if(generation!==this.generation)return false;const s=await this.bridge.takeForeground({sessionId});if(generation!==this.generation||s.sessionId!==sessionId||s.items[s.index]?.id!==id)return false;this.accept(s);this.media=media;media.currentTime=s.position;media.playbackRate=s.rate;if(s.playing)await media.play();else media.pause();return true;});
 }
 async stop(){const sessionId=this.state.sessionId;++this.generation;const old=this.media;this.media=null;old?.pause();this.state=idlePlayback();const stopped=await this.serial(()=>this.bridge.stop({sessionId}));if(stopped&&typeof stopped==='object')this.onSnapshot(stopped as PlaybackState);}
}
