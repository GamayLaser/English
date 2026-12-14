import type { NativeActivityInterval } from './backgroundPlaybackLearning';
export interface PlaybackTrack { id:string; title:string; subtitle?:string; uri:string; remoteUrl:string; artworkUri?:string; route:string; progressKey:string; duration?:number }
export interface PlaybackState { sleepRemainingMs?:number; sleepAtEnd?:boolean; sessionId:string; continuous?:boolean; completedId?:string; ended?:boolean; endedSessionId?:string; items:PlaybackTrack[]; index:number; position:number; duration:number; playing:boolean; buffering?:boolean; rate:number; owner:'web'|'native'; loop?:{start:number;end:number}; autoAdvance?:boolean; error?:string; sequence:number; activityIntervals?:NativeActivityInterval[] }
export type StateInput = Omit<PlaybackState,'owner'|'sequence'>;
export interface PlaybackBridge { startNative(state:StateInput):Promise<PlaybackState>; setState(state:StateInput):Promise<PlaybackState>; enterBackground(input:{sessionId:string}):Promise<PlaybackState>; takeForeground(input:{sessionId:string}):Promise<PlaybackState>; getState():Promise<PlaybackState>; stop(input:{sessionId?:string}):Promise<unknown> }
export interface PlaybackMedia { currentTime:number; duration:number; playbackRate:number; paused:boolean; pause():void; play():Promise<void> }
export const idlePlayback = ():PlaybackState => ({sessionId:'',items:[],index:-1,position:0,duration:0,playing:false,rate:1,owner:'web',sequence:0});
/** Serial bridge writes and a generation token keep late asynchronous responses from reviving old players. */
export class PlaybackController {
 state=idlePlayback(); media:PlaybackMedia|null=null; private generation=0; private queue:Promise<unknown>=Promise.resolve(); private navigationTransactions=0; private pausedHandoff:{id:string;media:PlaybackMedia}|null=null;
 get revision(){return this.generation;}
 get canAttach(){return this.navigationTransactions===0;}
 constructor(private bridge:PlaybackBridge, private onSession:(state:PlaybackState)=>void=()=>{}, private onSnapshot:(state:PlaybackState)=>void=()=>{}){}
 private serial<T>(work:()=>Promise<T>):Promise<T>{ const result=this.queue.then(work);this.queue=result.catch(()=>{});return result; }
 accept(s:PlaybackState){const terminal=s.sessionId===''&&Boolean(this.state.sessionId)&&s.endedSessionId===this.state.sessionId;if((s.sessionId!==this.state.sessionId&&!terminal) || s.sequence<this.state.sequence)return false;if(terminal)++this.generation;if(terminal||s.owner==='native')this.pausedHandoff=null;this.state=s;if((s.owner==='native'||terminal)&&this.media){const old=this.media;this.media=null;old.pause();}this.onSnapshot(s);return true;}
 hydrate(s:PlaybackState){if(!this.state.sessionId){this.state=s;this.onSnapshot(s);}}
 pauseForHandoff(sessionId:string){
  if(sessionId!==this.state.sessionId||this.state.owner!=='web')return null;
  ++this.generation;const media=this.media;if(media)this.pausedHandoff={id:sessionId,media};this.media=null;
  if(media){this.state={...this.state,position:media.currentTime,rate:media.playbackRate};media.pause();}
  return {sessionId,position:this.state.position,rate:this.state.rate,paused:media?media.paused:true};
 }
 async resumeCancelledHandoff(id:string){
  const pending=this.pausedHandoff;
  if(!pending||pending.id!==id||this.state.sessionId!==id||this.state.owner!=='web')return false;
  this.pausedHandoff=null;this.media=pending.media;
  if(this.state.playing)await pending.media.play();return true;
 }
 async startNative(media:PlaybackMedia,items:PlaybackTrack[],index:number,options:Pick<PlaybackState,'loop'|'autoAdvance'>){
  const generation=++this.generation;
  this.pausedHandoff=null;
  this.media=null;
  const state:PlaybackState={...idlePlayback(),sessionId:crypto.randomUUID?.() ?? `native-${Date.now()}-${generation}`,continuous:true,owner:'native',
   items,index,position:media.currentTime,duration:Number.isFinite(media.duration)?media.duration:0,
   rate:media.playbackRate,playing:true,...options};
  const previous=this.state;
  this.state=state;
  this.onSession(state);
  return this.serial(async()=>{
   if(generation!==this.generation)return;
   try {
    const started=await this.bridge.startNative(state);
    if(generation===this.generation)this.accept(started);
   } catch(error) {
    if(generation===this.generation)this.state=previous;
    throw error;
   }
  });
 }
 async start(media:PlaybackMedia,items:PlaybackTrack[],index:number,options:Pick<PlaybackState,'loop'|'autoAdvance'>={}){
  this.pausedHandoff=null;const generation=++this.generation;const previous=this.state.sessionId;const old=this.media;this.media=null;old?.pause();this.media=media;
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
  if(this.state.continuous||!this.canAttach||this.state.owner!=='native'||this.state.items[this.state.index]?.id!==id)return false;
  const generation=this.generation;const sessionId=this.state.sessionId;
  return this.serial(async()=>{if(generation!==this.generation||!this.canAttach)return false;const s=await this.bridge.takeForeground({sessionId});if(generation!==this.generation||s.sessionId!==sessionId||s.owner!=='web'||s.items[s.index]?.id!==id)return false;this.accept(s);this.media=media;media.currentTime=s.position;media.playbackRate=s.rate;if(s.playing)await media.play();else media.pause();return true;});
 }
 async navigate(action:'next'|'previous',command:(action:'next'|'previous')=>Promise<PlaybackState>){
  const sessionId=this.state.sessionId;const generation=this.generation;this.navigationTransactions++;
  try{
   if(this.media)await this.detach(this.media);
   if(generation!==this.generation||this.state.sessionId!==sessionId)return undefined;
   const state=await command(action);
   if(generation!==this.generation||state.sessionId!==sessionId)return undefined;
   this.accept(state);return this.state;
  }finally{this.navigationTransactions--;}
 }
 async stop(){this.pausedHandoff=null;const sessionId=this.state.sessionId;++this.generation;const old=this.media;this.media=null;old?.pause();this.state=idlePlayback();const stopped=await this.serial(()=>this.bridge.stop({sessionId}));if(stopped&&typeof stopped==='object')this.onSnapshot(stopped as PlaybackState);}
}
