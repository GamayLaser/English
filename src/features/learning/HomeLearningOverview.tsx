import { useCallback, useEffect, useMemo, useState } from "react";

import { MODULE_LABELS, summarizeLearning, type LearningEvent, type LearningModule, type LearningPeriod } from "@shared/learning";
import { Card, Modal } from "../../components/ui";
import { useSavedView } from "../navigation/studyHistory";
import { EnglishButton, EnglishSegmentedTabs } from "../../components/english/EnglishUi";
import { refreshLearningEvents } from "./learningStore";
import { useLearningSnapshot } from "./useStudyActivity";
import type { ThemeColors } from "../../types";

function duration(seconds:number) {
  if(seconds<60) return `${Math.floor(seconds)} 秒`;
  const minutes=Math.floor(seconds/60);
  return minutes<60?`${minutes} 分钟`:`${Math.floor(minutes/60)} 小时${minutes%60 ? ` ${minutes%60} 分钟` : ""}`;
}
const average = (value:number|null) => value===null?"—":String(value);

export default function HomeLearningOverview({c}:{c:ThemeColors}) {
  const snapshot=useLearningSnapshot();
  const [period,setPeriod]=useSavedView<LearningPeriod>("reports:period","week");
  const [now,setNow]=useState(Date.now);
  const [recordModule,setRecordModule]=useState<LearningModule|"all"|null>(null);
  const [recordLimit,setRecordLimit]=useState(18);
  const [expanded,setExpanded]=useState<LearningEvent|null>(null);
  const closeRecords=useCallback(()=>setRecordModule(null),[]);
  useEffect(()=>{
    const refresh=()=>{setNow(Date.now());void refreshLearningEvents();};
    const timer=window.setInterval(()=>setNow(Date.now()),15000);
    window.addEventListener("focus",refresh);
    return()=>{clearInterval(timer);window.removeEventListener("focus",refresh);};
  },[]);
  const summary=useMemo(()=>summarizeLearning(snapshot.events,now,period),[snapshot.events,now,period]);
  const recent=snapshot.events.filter(event=>event.kind==="assessment" && event.occurredAt>=summary.start && event.occurredAt<summary.end && event.occurredAt<=now && (!recordModule || recordModule==="all" || event.module===recordModule)).sort((a,b)=>b.occurredAt-a.occurredAt);
  const openRecords=(module:LearningModule|"all")=>{setExpanded(null);setRecordLimit(18);setRecordModule(module);};
  const translation=summary.modules.translation,writing=summary.modules.writing,listening=summary.modules.listening;
  const periodLabel=period==="week"?"本周":"本月";
  return <>
    <Card c={c} className="p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">学习统计</h2>
        <div>
          <EnglishSegmentedTabs c={c} ariaLabel="统计时间范围" value={period}
            tabs={[{id:"week",label:"本周"},{id:"month",label:"本月"}]}
            onChange={value=>{setPeriod(value as LearningPeriod);setRecordModule(null);}} />
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {[
          {label:"翻译练习",value:String(translation.assessments),unit:"句",hint:`${translation.needsImprovement} 句需改进`,module:"translation" as const},
          {label:"翻译通过率",value:translation.passRate===null?"—":String(translation.passRate),unit:translation.passRate===null?"":"%",hint:translation.assessments?"按首次评分统计":"暂无评分",module:"translation" as const},
          {label:"写作平均分",value:average(writing.averageScore),unit:writing.averageScore===null?"":"/100",hint:writing.assessments?`已评分 ${writing.assessments} 篇` :"暂无评分",module:"writing" as const},
          {label:"听力平均分",value:average(listening.averageScore),unit:listening.averageScore===null?"":"/100",hint:listening.assessments?`已提交 ${listening.assessments} 篇`:"暂无评分",module:"listening" as const},
        ].map(stat=><button key={stat.label} type="button" onClick={()=>openRecords(stat.module)} className="group rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--bg-subtle)] focus-visible:outline-2 cursor-pointer" style={{background:c.bg,borderColor:c.borderSub,outlineColor:c.accent}}>
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px]" style={{color:c.fgMuted}}>{periodLabel}{stat.label}</p>
            <span className="text-[11px] opacity-40 group-hover:opacity-100 transition-opacity" style={{color:c.accent}} aria-hidden="true">↗</span>
          </div>
          <p className="mt-2 text-[26px] leading-none font-semibold zen-tnum tracking-tight" style={{color:c.fg}}>{snapshot.ready?stat.value:"—"}<span className="ml-1 text-[11px] font-normal tracking-normal" style={{color:c.fgMuted}}>{stat.unit}</span></p>
          <p className="mt-2 text-[11px] truncate" style={{color:c.fgMuted}}>{stat.hint}</p>
        </button>)}
      </div>
      <div className="mt-4 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between" style={{borderColor:c.borderSub}}>
        <div className="flex flex-wrap items-center gap-2 text-xs" style={{color:c.fgMuted}}>
          {(["novel","shows","podcasts"] as const).map(module=><span key={module} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1" style={{background:c.inputBg}}>{MODULE_LABELS[module]} <b className="font-semibold zen-tnum" style={{color:c.fg}}>{duration(summary.modules[module].seconds)}</b></span>)}
          <span className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1" style={{background:c.accentDim,color:c.accent}}>合计 <b className="font-semibold zen-tnum">{duration(summary.seconds)}</b> · {summary.days} 天</span>
        </div>
        <button type="button" onClick={()=>openRecords("all")} className="inline-flex min-h-10 md:min-h-8 items-center text-left text-xs font-semibold cursor-pointer shrink-0 hover:opacity-80" style={{color:c.accent}}>查看全部练习记录 →</button>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed" style={{color:c.fgMuted}}>
        北京时间 · 周一至周日 · 按每篇首次评分统计。{snapshot.actorId===null?" 未登录的记录仅保存在当前设备。":snapshot.syncing?" 正在同步…":snapshot.pending.length?` ${snapshot.pending.length} 条记录待同步。`:""}
      </p>
      {snapshot.message && <p className="mt-1.5 text-[11px]" role="status" style={{color:c.fgMuted}}>{snapshot.message}</p>}
    </Card>

    <Modal c={c} open={recordModule!==null} onClose={closeRecords} label={`${periodLabel}练习记录`} maxWidthClassName="max-w-2xl">
      <div className="flex items-start justify-between gap-3"><div><h2 className="mt-1 text-lg font-semibold" style={{color:c.fg}}>{periodLabel}{recordModule && recordModule!=="all"?MODULE_LABELS[recordModule]:""}记录</h2></div><EnglishButton c={c} variant="ghost" onClick={()=>setRecordModule(null)}>关闭</EnglishButton></div>
      <p className="mt-2 text-xs" style={{color:c.fgMuted}}>共 {recent.length} 次独立练习，点击查看首次提交与反馈。</p>
      {recent.length===0?<p className="py-10 text-center text-sm" style={{color:c.fgMuted}}>这里还没有记录。完成一次批改，就会自动留下。</p>:<div className="mt-4 space-y-2">
        {recent.slice(0,recordLimit).map(event=><div key={event.id} className="rounded-xl border p-3" style={{borderColor:c.borderSub}}>
          <button type="button" className="flex w-full items-start justify-between gap-3 text-left cursor-pointer" onClick={()=>setExpanded(expanded?.id===event.id?null:event)} aria-expanded={expanded?.id===event.id}>
            <div className="min-w-0"><p className="text-[11px]" style={{color:c.fgMuted}}>{MODULE_LABELS[event.module]} · {new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(event.occurredAt)}{event.details?.kind==="review"?" · 复习":""}</p><p className="mt-1 line-clamp-2 text-sm font-medium" style={{color:c.fg}}>{event.title}</p></div>
            <span className="shrink-0 text-sm font-semibold tabular-nums" style={{color:event.verdict==="needs_improvement"?c.fgSub:c.accent}}>{event.score} 分</span>
          </button>
          {expanded?.id===event.id && <div className="mt-3 space-y-3 border-t pt-3 text-xs leading-relaxed" style={{borderColor:c.borderSub,color:c.fgSub}}><p>{event.verdict==="needs_improvement"?"这次有可以改进的地方。":"这次表达已通过。"}</p>{event.details?.prompt&&<p className="whitespace-pre-wrap"><b>题目</b><br/>{event.details.prompt}</p>}{event.details?.answer&&<p className="whitespace-pre-wrap"><b>我的作答</b><br/>{event.details.answer}</p>}{event.details?.feedback&&<p className="whitespace-pre-wrap"><b>反馈</b><br/>{event.details.feedback}</p>}{!event.details&&<p>这是一条较早的评分记录，没有保留完整作答。</p>}</div>}
        </div>)}
        {recent.length>recordLimit&&<EnglishButton c={c} variant="secondary" onClick={()=>setRecordLimit(value=>value+18)}>再看一些</EnglishButton>}
      </div>}
    </Modal>
  </>;
}
