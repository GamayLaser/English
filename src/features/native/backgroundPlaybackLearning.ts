import type { LearningEvent, LearningModule } from '@shared/learning';
import type { PlaybackTrack } from './backgroundPlaybackController';
export interface NativeActivityInterval {id:string;progressKey:string;occurredAt:number;endedAt:number}
export function nativeActivityEvents(intervals:NativeActivityInterval[],tracks:PlaybackTrack[],since:number):LearningEvent[]{
 const metadata=new Map(tracks.map(t=>[t.progressKey,t]));const events:LearningEvent[]=[];
 for(const i of intervals){
  if(!/^[a-zA-Z0-9:_-]{1,96}$/.test(i.id)||!Number.isInteger(i.occurredAt)||!Number.isInteger(i.endedAt)||i.occurredAt<since||i.endedAt<=i.occurredAt||i.endedAt-i.occurredAt>60000)continue;
  const t=metadata.get(i.progressKey);if(!t)continue;
  const split=i.progressKey.indexOf(':');const prefix=i.progressKey.slice(0,split);const module:LearningModule|undefined=prefix==='novel'?'novel':prefix==='podcast'?'podcasts':prefix==='course'?'listening':prefix==='show'?'shows':undefined;
  if(module)events.push({id:i.id,kind:'activity',module,contentId:i.progressKey.slice(split+1).slice(0,255),title:t.title.slice(0,255),occurredAt:i.occurredAt,endedAt:i.endedAt});
 }
 return events;
}
