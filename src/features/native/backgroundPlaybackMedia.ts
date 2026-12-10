import { useEffect, useRef } from 'react';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { isAndroidApp, resolveApiUrl } from './nativeApp';
import { isNativeActivityPaused, playbackController as controller, reportPlaybackError } from './backgroundPlayback';
import { registerPlaybackMedia, unregisterPlaybackMedia } from './mediaRegistry';
import type { PlaybackState, PlaybackTrack } from './backgroundPlaybackController';
import { loadOfflineCatalog } from '../media/offlineCatalog';
import { findOfflineMediaRecord, normalizeRemoteKey } from '../media/offlineMediaStore';
import { resolveMediaUrl } from '../media/mediaUrl';
export interface BackgroundMediaOptions { source:string; media:()=>HTMLMediaElement|null; loop?:{start:number;end:number}; autoAdvance?:boolean; onRestore?:(state:PlaybackState)=>void }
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
/** Binds existing DOM controls without creating a second media element or autoplaying hydration. */
export function useBackgroundMedia(options:BackgroundMediaOptions){
 const latest=useRef(options);latest.current=options;
 useEffect(()=>{
  if(!isAndroidApp()||!options.source)return;
  let disposed=false;let bound:HTMLMediaElement|null=null;let remove=()=>{};let ticket=0;let restoring=false;
  const restored=async()=>{
   const pagePaused=(window as Window&{__cadenceActivityPaused?:boolean}).__cadenceActivityPaused;
   if(restoring||!controller.canAttach||document.visibilityState!=='visible'||isNativeActivityPaused()||pagePaused)return;
   const m=latest.current.media();if(!m||m.readyState<1)return;
   const s=controller.state;const track=s.items[s.index];const record=findOfflineMediaRecord(options.source);const key=normalizeRemoteKey(record?.remotePath??options.source);
   if(s.owner!=='native'||normalizeRemoteKey(track?.remoteUrl??'')!==key)return;
   restoring=true;
   try{if(await controller.attach(m,track.id)){latest.current.onRestore?.(controller.state);m.dispatchEvent(new Event('timeupdate'));}}finally{restoring=false;}
  };
  const bind=()=>{
   const m=latest.current.media();if(m===bound)return;if(bound){unregisterPlaybackMedia(bound);void controller.detach(bound,true).catch(reportPlaybackError);remove();}bound=m;if(!m)return;registerPlaybackMedia(m);
   const play=async()=>{
    if(isNativeActivityPaused()||(window as Window&{__cadenceActivityPaused?:boolean}).__cadenceActivityPaused||document.visibilityState==='hidden'||controller.state.owner==='native'){m.pause();return;}
    if(restoring)return;const current=++ticket;
    if(controller.media===m&&controller.state.owner==='web'){await controller.mirror(m,{loop:latest.current.loop,autoAdvance:latest.current.autoAdvance??false});return;}
    const intent=++playbackIntent;const revision=controller.revision;m.pause();try{m.muted=false;}catch{}
    try{const {tracks,index}=await playlist(options.source);if(disposed||current!==ticket||intent!==playbackIntent||revision!==controller.revision)return;await controller.start(m,tracks,index,{loop:latest.current.loop,autoAdvance:latest.current.autoAdvance??false});if(disposed||current!==ticket||intent!==playbackIntent)return;restoring=true;try{await m.play();}finally{restoring=false;}}catch(e){reportPlaybackError(e);}
   };
   let lastPositionMirror=0;
   const mirror=(event:Event)=>{
    if(restoring||disposed||document.visibilityState==='hidden')return;
    // Progress ticks must not cross the bridge. Seeks and loops stay on this element.
    if(event.type==='timeupdate'&&Date.now()-lastPositionMirror<2000)return;
    lastPositionMirror=Date.now();
    void controller.mirror(m,{loop:latest.current.loop,autoAdvance:latest.current.autoAdvance??false}).catch(reportPlaybackError);
   };
   const onPlay=()=>{void play().catch(reportPlaybackError);};const onReady=()=>{void restored().catch(reportPlaybackError);};
   m.addEventListener('play',onPlay);for(const e of ['pause','seeked','ratechange','timeupdate'])m.addEventListener(e,mirror);m.addEventListener('loadedmetadata',onReady);
   remove=()=>{m.removeEventListener('play',onPlay);for(const e of ['pause','seeked','ratechange','timeupdate'])m.removeEventListener(e,mirror);m.removeEventListener('loadedmetadata',onReady);};
   onReady();if(!m.paused&&controller.media!==m)onPlay();
  };
  // Novel audio is created imperatively; the interval also finds a player prepared after metadata arrives.
  bind();const timer=window.setInterval(bind,100);
  const syncNative=(event:Event)=>{
    const s=(event as CustomEvent<PlaybackState>).detail;
    if(s.owner!=='native')return;
    const m=latest.current.media();if(!m)return;
    // Do not seek/play this element while native audio is playing. A background seek reopens the file and takes focus back.
    try{m.muted=true;}catch{}
    if(!m.paused)m.pause();
  };
  const state=()=>{bind();void restored().catch(reportPlaybackError);};
  window.addEventListener('background-playback-state',syncNative);
  window.addEventListener('background-playback-state',state);window.addEventListener('background-media-created',bind);
  return ()=>{disposed=true;++ticket;clearInterval(timer);window.removeEventListener('background-playback-state',syncNative);window.removeEventListener('background-playback-state',state);window.removeEventListener('background-media-created',bind);remove();if(bound){unregisterPlaybackMedia(bound);void controller.detach(bound,true).catch(reportPlaybackError);}};
 },[options.source]);
 useEffect(()=>{const m=options.media();if(m)void controller.mirror(m,{loop:options.loop,autoAdvance:options.autoAdvance??false}).catch(reportPlaybackError);},[options.loop?.start,options.loop?.end]);
}
