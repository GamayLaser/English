import { useEffect, useLayoutEffect, useRef } from 'react';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { isAndroidApp, resolveApiUrl } from './nativeApp';
import { BackgroundPlayback, isNativeActivityPaused, playbackController as controller, reportPlaybackError } from './backgroundPlayback';
import type { PlaybackState, PlaybackTrack } from './backgroundPlaybackController';
import { loadOfflineCatalog } from '../media/offlineCatalog';
import { findOfflineMediaRecord, normalizeRemoteKey } from '../media/offlineMediaStore';
import { resolveMediaUrl } from '../media/mediaUrl';
import { attachPageMedia, getMini, minimize, type MobileTrack } from '../media/mobilePlayback';
import { isMobileViewport } from '../navigation/mobileDetail';

export interface BackgroundMediaOptions {
  source: string;
  nativePlaylist?: () => { tracks: PlaybackTrack[]; index: number };
  media: () => HTMLMediaElement | null;
  existingMedia?: () => HTMLMediaElement | null;
  track?: MobileTrack;
  loop?: {start:number;end:number};
  autoAdvance?: boolean;
  showVideo?: boolean;
  onComplete?: () => void;
  onRestore?: (state: Pick<PlaybackState, "playing" | "rate">) => void;
}
let playbackIntent=0;
async function playlist(source:string){
 const cached=findOfflineMediaRecord(source);const key=normalizeRemoteKey(cached?.remotePath??source);const catalog=await loadOfflineCatalog();
 const group=catalog.groups.find(g=>g.items.some(i=>normalizeRemoteKey(i.remoteUrl)===key));if(!group)throw new Error('播放目录中找不到此媒体，请更新 App');
 const tracks:PlaybackTrack[]=[];
 for(const item of group.items){
  const record=findOfflineMediaRecord(item.remoteUrl);
  if(!navigator.onLine&&!record)continue;
  if(record){try{const stat=await Filesystem.stat({path:record.localPath,directory:Directory.Data});if(stat.size<=0||stat.size!==record.bytes)continue;}catch{continue;}}
  if(!item.route||!item.progressKey)continue;
  tracks.push({id:item.id,title:item.title,subtitle:item.groupTitle,remoteUrl:item.remoteUrl,uri:record?.localUri??resolveApiUrl(resolveMediaUrl(item.remoteUrl)),route:item.route,progressKey:item.progressKey,...(item.artworkUri?{artworkUri:resolveApiUrl(item.artworkUri)}:{})});
 }
 const index=tracks.findIndex(i=>normalizeRemoteKey(i.remoteUrl)===key);if(index<0)throw new Error('缓存文件缺失或不完整，请重新下载');return {tracks,index};
}

// Only the page's course element gets this adapter. Never change HTMLMediaElement.prototype,
// word pronunciation clips, or the browser build. ExoPlayer is the only audio clock.
function bindControls(m:HTMLMediaElement, options:()=>BackgroundMediaOptions) {
  const source=options().source;
  const key=normalizeRemoteKey(findOfflineMediaRecord(source)?.remotePath ?? source);
  const video=m instanceof HTMLVideoElement;
  const raw=HTMLMediaElement.prototype;
  const time=Object.getOwnPropertyDescriptor(raw,'currentTime')!;
  const rate=Object.getOwnPropertyDescriptor(raw,'playbackRate')!;
  const originalMute=m.muted;
  let position=m.currentTime, speed=m.playbackRate, playing=false, ended=false;
  let pending=false, disposed=false, revision=0, active=false;
  let activeId='', completed=false;
  let lastSample=performance.now(), advancing=false;
  const matches=(s:PlaybackState)=>s.continuous && s.owner==='native' && key &&
    normalizeRemoteKey(s.items[s.index]?.remoteUrl??'')===key;
  const visible=()=>!isNativeActivityPaused() && document.visibilityState==='visible';
  const clock=()=>position+(advancing?Math.min(0.4,(performance.now()-lastSample)/1000)*speed:0);
  const emit=(name:string)=>m.dispatchEvent(new Event(name));
  const command=async(action:string, patch:Partial<Pick<PlaybackState,'position'|'loop'|'rate'>>={})=>{
    const s=controller.state;
    if(disposed||!matches(s))return;
    try {
      const next=await BackgroundPlayback.control({sessionId:s.sessionId,index:s.index,action,...patch});
      if(controller.accept(next))sync(next);
    } catch(error){reportPlaybackError(error);}
  };
  function syncPicture(){
    if(!video)return;
    // Only the muted picture follows native time. No seek, pause or play is echoed to audio.
    if(!visible()||!options().showVideo||!active){raw.pause.call(m);return;}
    if(m.readyState<1)return;
    if(Math.abs(rate.get!.call(m)-speed)>.01)rate.set!.call(m,speed);
    if(!m.seeking && Math.abs(time.get!.call(m)-clock())>.18)time.set!.call(m,clock());
    if(advancing){
      if(Object.getOwnPropertyDescriptor(raw,'paused')!.get!.call(m))void raw.play.call(m).catch(()=>{});
    }else raw.pause.call(m);
  }
  function sync(s:PlaybackState){
    if(disposed)return;
    if(active && activeId && !completed && s.completedId===activeId){
      completed=true;
      options().onComplete?.();
    }
    if(!matches(s)){
      if(active){
        active=false; advancing=false; playing=false;
        syncPicture();emit('pause');
      }
      return;
    }
    const first=!active, wasPlaying=playing;
    activeId=s.items[s.index].id;
    if(!s.completedId)completed=false;
    active=true;position=s.position;lastSample=performance.now();speed=s.rate;
    playing=s.playing;ended=!!s.ended;advancing=playing&&!s.buffering;
    syncPicture();
    if(!visible())return;
    if(first||playing!==wasPlaying)emit(playing?'play':'pause');
    options().onRestore?.(s);
    emit('timeupdate');
  }
  async function play(){
    if(disposed||!visible())return;
    if(matches(controller.state)&&!controller.state.error){
      if(!controller.state.playing)await command('play');
      return;
    }
    if(pending)return;
    pending=true;
    const intent=++playbackIntent, ticket=++revision, generation=controller.revision;
    try {
      const {tracks,index}=options().nativePlaylist?.() ?? await playlist(source);
      if(disposed||ticket!==revision||intent!==playbackIntent||generation!==controller.revision)return;
      const {loop,autoAdvance}=options();
      await controller.startNative(m,tracks,index,{loop,autoAdvance});
      sync(controller.state);
    }catch(error){reportPlaybackError(error);throw error;}
    finally{if(ticket===revision)pending=false;}
  }
  function pause(){
    ++revision;pending=false;
    if(matches(controller.state))void command('pause');
  }
  const wasRunning=!m.paused;
  raw.pause.call(m);
  m.muted=true;
  m.setAttribute('data-native-clock','');
  Object.defineProperties(m,{
    play:{configurable:true,value:play},
    pause:{configurable:true,value:pause},
    paused:{configurable:true,get:()=>!playing&&!pending},
    ended:{configurable:true,get:()=>ended},
    currentTime:{configurable:true,get:clock,set:(value:number)=>{
      if(!Number.isFinite(value)||value<0)return;
      position=value;lastSample=performance.now();ended=false;
      if(active)void command('seek',{position});
      else if(video&&m.readyState>=1)time.set!.call(m,value);
    }},
    playbackRate:{configurable:true,get:()=>speed,set:(value:number)=>{
      if(!Number.isFinite(value)||value<.25||value>4||Math.abs(speed-value)<.001)return;
      position=clock();lastSample=performance.now();speed=value;
      if(active)void command('rate',{rate:value});
    }}
  });
  const update=()=>sync(controller.state);
  window.addEventListener('background-playback-state',update);
  document.addEventListener('visibilitychange',update);
  m.addEventListener('loadedmetadata',update);
  update();
  if(wasRunning&&!active)void play().catch(()=>{});
  return {
    syncPicture,
    loop:()=>{
      const next=options().loop;
      if(active && (next || controller.state.loop))void command('loop',{loop:next});
    },
    dispose(){
      disposed=true;
      window.removeEventListener('background-playback-state',update);
      document.removeEventListener('visibilitychange',update);
      m.removeEventListener('loadedmetadata',update);
      raw.pause.call(m);
      for(const name of ['play','pause','paused','ended','currentTime','playbackRate'])Reflect.deleteProperty(m,name);
      m.removeAttribute('data-native-clock');
      m.muted=originalMute;
    }
  };
}

export function useBackgroundMedia(options:BackgroundMediaOptions){
  const latest=useRef(options);latest.current=options;
  const controls=useRef<ReturnType<typeof bindControls>|null>(null);
  useLayoutEffect(()=>{
    if (!options.source) return;
    if (!isAndroidApp()) {
      const { track, existingMedia, media } = options;
      if (!track) return;
      // Novel audio is created lazily, except when returning from the mini player.
      const element = existingMedia && getMini()?.track.route !== track.route ? existingMedia() : media();
      const detach = element && attachPageMedia(element, track, (playing, rate) => {
        latest.current.onRestore?.({ playing, rate });
      });
      return () => {
        detach?.();
        if (!isMobileViewport() || (latest.current.source && latest.current.source !== options.source)) return;
        const current = existingMedia ? existingMedia() : element;
        if (current) minimize(current, latest.current.track?.route === track.route ? latest.current.track : track);
      };
    }
    let bound:HTMLMediaElement|null=null;
    const bind=()=>{
      const m=latest.current.media();
      if(m===bound)return;
      controls.current?.dispose();
      bound=m;
      controls.current=m?bindControls(m,()=>latest.current):null;
    };
    bind();
    const timer=window.setInterval(bind,150);
    return ()=>{clearInterval(timer);controls.current?.dispose();controls.current=null;};
  },[options.source]);
  useEffect(()=>{controls.current?.loop();},[options.loop?.start,options.loop?.end]);
  useEffect(()=>{controls.current?.syncPicture();},[options.showVideo]);
}
