import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { LEARNING_MODULES, MODULE_LABELS, MODULE_PATHS, dayKey, periodBounds, startOfLearningDay, summarizeLearning, type LearningEvent, type LearningModule, type LearningPeriod } from "@shared/learning";
import { Card, Modal } from "../../components/ui";
import { EnglishButton } from "../../components/english/EnglishUi";
import { navigationIcons } from "../../components/ui/navigationIcons";
import { loadWrongBook } from "../english/storage";
import { refreshLearningEvents } from "./learningStore";
import { useLearningSnapshot } from "./useStudyActivity";
import type { ThemeColors } from "../../types";

const ICON_KEYS = { novel:"reading", shows:"shows", podcasts:"podcasts", translation:"practice", writing:"writing", listening:"listening" } as const;
const COPY: Record<LearningModule,{en:string;hint:string;action:string;unit:string}> = {
  novel:{en:"READ",hint:"让故事带着你，自然读下去。",action:"开始阅读",unit:"阅读"},
  shows:{en:"WATCH",hint:"看一小段，听懂一句真实的英语。",action:"看看美剧",unit:"观看"},
  podcasts:{en:"LISTEN",hint:"给耳朵一点英语，走路时也可以。",action:"听听播客",unit:"收听"},
  translation:{en:"TRANSLATE",hint:"从一句开始，把想法说出来。",action:"练习一句",unit:"练习"},
  writing:{en:"WRITE",hint:"写下几句，也是一点新的进步。",action:"开始写作",unit:"练习"},
  listening:{en:"DICTATE",hint:"听一听，写下你听到的内容。",action:"练练听力",unit:"练习"},
};
function duration(seconds:number) {
  if(seconds<60) return `${Math.floor(seconds)} 秒`;
  const minutes=Math.floor(seconds/60);
  return minutes<60?`${minutes} 分钟`:`${Math.floor(minutes/60)} 小时${minutes%60 ? ` ${minutes%60} 分钟` : ""}`;
}
const average = (value:number|null) => value===null?"—":String(value);

export default function HomeLearningOverview({c}:{c:ThemeColors}) {
  const snapshot=useLearningSnapshot();
  const [period,setPeriod]=useState<LearningPeriod>("week");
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
  const week=useMemo(()=>summarizeLearning(snapshot.events,now,"week"),[snapshot.events,now]);
  const todayModules=useMemo(()=>{
    const start=startOfLearningDay(now);
    const events=snapshot.events.filter(event=>(event.endedAt??event.occurredAt)>=start).map(event=>event.kind==="activity"?{...event,occurredAt:Math.max(start,event.occurredAt)}:event);
    return summarizeLearning(events,now,"week").modules;
  },[snapshot.events,now]);
  const last=Object.values(snapshot.resume).filter(item=>item && MODULE_PATHS[item.module]).sort((a,b)=>b.at-a.at)[0];
  const recent=snapshot.events.filter(event=>event.kind==="assessment" && event.occurredAt>=summary.start && event.occurredAt<summary.end && event.occurredAt<=now && (!recordModule || recordModule==="all" || event.module===recordModule)).sort((a,b)=>b.occurredAt-a.occurredAt);
  const openRecords=(module:LearningModule|"all")=>{setExpanded(null);setRecordLimit(18);setRecordModule(module);};
  const translation=summary.modules.translation,writing=summary.modules.writing,listening=summary.modules.listening;
  const periodLabel=period==="week"?"本周":"本月";
  const today=week.today;
  return <>
    <Card c={c} className="overflow-hidden">
      <div className="relative p-5 sm:p-7" style={{background:`linear-gradient(115deg, ${c.card}, ${c.accentDim})`}}>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="type-caption font-semibold tracking-[.18em]" style={{color:c.accent}}>A LITTLE, EVERY DAY</p>
            <div className="mt-2 flex flex-wrap items-center gap-2.5">
              <h1 className="text-[25px] sm:text-[30px] font-semibold tracking-tight leading-tight" style={{color:c.fg}}>{snapshot.ready && today.done?"今天，已经学过了。":"今天，学一点就好。"}</h1>
              {snapshot.ready && today.done && <span role="status" className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{background:c.successDim,color:c.success}}>✓ 今日已完成</span>}
            </div>
            <p className="mt-2 text-[13px] leading-relaxed" style={{color:c.fgMuted}}>{today.done?"想继续的话，选一个感兴趣的内容，按自己的节奏来。":"任选一种方式，学满 1 分钟，或完成一次批改，就算今天的学习。"}</p>
          </div>
          <Link to={last?MODULE_PATHS[last.module]:"/reading"} className="shrink-0 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-[13px] font-semibold shadow-sm transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4" style={{background:c.accent,color:c.accentFg}}>
            {last?"继续上次学习":"从小说开始"}<span aria-hidden="true">→</span>
          </Link>
        </div>
        <div className="mt-5 flex flex-col gap-4 border-t pt-4 sm:flex-row sm:items-center sm:justify-between" style={{borderColor:c.borderSub}}>
          <div className="min-w-0 text-xs" style={{color:c.fgMuted}}>
            {snapshot.ready?<><span className="font-semibold" style={{color:c.fg}}>今天已学 {duration(today.seconds)}</span><span className="mx-2 opacity-40">·</span>{today.assessments>0?`完成 ${today.assessments} 次批改`:"读一分钟，也算数"}</>:"正在打开你的学习记录…"}
            {last && <p className="mt-1.5 max-w-[420px] truncate text-[11px]" title={last.title}>上次停在 · {MODULE_LABELS[last.module]} / {last.title}</p>}
          </div>
          <div className="flex items-center justify-between gap-4 sm:justify-end">
            <span className="shrink-0 text-[11px]" style={{color:c.fgMuted}}>本周学过 <b style={{color:c.fg}}>{snapshot.ready?week.days:"—"}</b> 天</span>
            <div className="flex gap-1.5" aria-label="本周学习记录，周一至周日">
              {Array.from({length:7},(_,index)=>{
                const date=periodBounds(now,"week").start+index*86400000,key=dayKey(date),done=week.daily[key]?.done,isToday=key===dayKey(now);
                return <span key={key} title={`${key}${done?" 已学过":""}`} aria-label={`${key}${done?" 已完成学习":""}`} className="grid size-7 place-items-center rounded-full text-[10px] font-medium" style={{background:done?c.accent:c.card,color:done?c.accentFg:c.fgMuted,border:`1px solid ${isToday?c.accent:c.borderSub}`}}>{done?"✓":["一","二","三","四","五","六","日"][index]}</span>;
              })}
            </div>
          </div>
        </div>
      </div>
    </Card>

    <section aria-labelledby="home-learning-entries">
      <div className="mb-3 flex items-baseline justify-between gap-3 px-0.5"><h2 id="home-learning-entries" className="text-sm font-semibold" style={{color:c.fg}}>想从哪里开始？</h2><p className="text-[11px]" style={{color:c.fgMuted}}>随意选一个，不用全部完成</p></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 sm:gap-4">
        {LEARNING_MODULES.map(module=>{
          const copy=COPY[module],resume=snapshot.resume[module],stats=todayModules[module],done=stats.seconds>=60||stats.assessments>0;
          return <Card key={module} c={c} hover className="h-full overflow-hidden">
            <Link to={MODULE_PATHS[module]} className="group flex h-full min-h-[172px] sm:min-h-[188px] flex-col p-3.5 sm:p-5 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-[-2px]" style={{outlineColor:c.accent}}>
              <div className="flex items-center justify-between gap-1.5">
                <span aria-hidden="true" className="grid size-8 sm:size-9 place-items-center rounded-xl" style={{background:c.accentDim,color:c.accent}}>{navigationIcons[ICON_KEYS[module]]}</span>
                <span className="text-[9px] sm:text-[10px] font-medium tracking-[.12em]" style={{color:done?c.success:c.fgMuted}}>{done?"✓ 今日已学过":copy.en}</span>
              </div>
              <h3 className="mt-3 text-[15px] sm:text-[17px] font-semibold" style={{color:c.fg}}>{MODULE_LABELS[module]}</h3>
              <p className="mt-1 line-clamp-2 min-h-[34px] text-[11px] sm:text-xs leading-relaxed" style={{color:c.fgMuted}} title={resume?.title}>{resume?.title??copy.hint}</p>
              <div className="mt-auto flex items-end justify-between gap-1 pt-3">
                <span className="text-[11px] sm:text-xs font-semibold" style={{color:c.accent}}>{resume?`继续${copy.unit}`:copy.action}<span className="inline-block pl-1 transition-transform group-hover:translate-x-0.5" aria-hidden="true">→</span></span>
                {snapshot.ready && (stats.assessments>0 || stats.seconds>0) && <span className="text-[10px] whitespace-nowrap" style={{color:c.fgMuted}}>{stats.assessments>0?`${stats.assessments} ${module==="translation"?"句":"篇"}`:duration(stats.seconds)}</span>}
              </div>
            </Link>
          </Card>;
        })}
      </div>
    </section>

    <Card c={c} className="p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-[10px] font-semibold tracking-[.16em]" style={{color:c.accent}}>YOUR LEARNING, OVER TIME</p><h2 className="mt-1 text-[17px] font-semibold" style={{color:c.fg}}>每一点，都在积累</h2></div>
        <div role="group" aria-label="统计时间范围" className="inline-flex gap-1 rounded-xl p-1" style={{background:c.inputBg}}>
          {(["week","month"] as const).map(value=><button key={value} type="button" aria-pressed={period===value} onClick={()=>{setPeriod(value);setRecordModule(null);}} className="rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors cursor-pointer" style={{background:period===value?c.card:"transparent",color:period===value?c.accent:c.fgMuted,boxShadow:period===value?"0 1px 3px rgba(0,0,0,.05)":undefined}}>{value==="week"?"本周":"本月"}</button>)}
        </div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {[
          {label:"翻译练习",value:String(translation.assessments),unit:"句",hint:`${translation.needsImprovement} 句需改进`,module:"translation" as const},
          {label:"翻译通过率",value:translation.passRate===null?"—":String(translation.passRate),unit:translation.passRate===null?"":"%",hint:translation.assessments?"每次作答，记一次结果":"练过一句，就会有记录",module:"translation" as const},
          {label:"写作平均分",value:average(writing.averageScore),unit:writing.averageScore===null?"":"/100",hint:writing.assessments?`已评分 ${writing.assessments} 篇` :"暂无评分",module:"writing" as const},
          {label:"听力平均分",value:average(listening.averageScore),unit:listening.averageScore===null?"":"/100",hint:listening.assessments?`已提交 ${listening.assessments} 篇`:"暂无评分",module:"listening" as const},
        ].map(stat=><button key={stat.label} type="button" onClick={()=>openRecords(stat.module)} className="rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--bg-subtle)] focus-visible:outline-2 cursor-pointer" style={{borderColor:c.borderSub,outlineColor:c.accent}}>
          <p className="text-[11px]" style={{color:c.fgMuted}}>{periodLabel}{stat.label}</p>
          <p className="mt-2 text-[27px] leading-none font-semibold tabular-nums tracking-tight" style={{color:c.fg}}>{snapshot.ready?stat.value:"—"}<span className="ml-1 text-[11px] font-normal tracking-normal" style={{color:c.fgMuted}}>{stat.unit}</span></p>
          <p className="mt-2.5 text-[10px]" style={{color:c.fgMuted}}>{stat.hint}<span className="float-right" aria-hidden="true">↗</span></p>
        </button>)}
      </div>
      <div className="mt-4 grid gap-4 border-t pt-4 sm:grid-cols-[1fr_auto]" style={{borderColor:c.borderSub}}>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs" style={{color:c.fgMuted}}>
          {(["novel","shows","podcasts"] as const).map(module=><span key={module}>{MODULE_LABELS[module]} <b className="ml-1 font-medium tabular-nums" style={{color:c.fg}}>{duration(summary.modules[module].seconds)}</b></span>)}
          <span>合计 <b className="ml-1 font-medium" style={{color:c.fg}}>{duration(summary.seconds)}</b><span className="mx-1.5 opacity-40">·</span>{summary.days} 天</span>
        </div>
        <button type="button" onClick={()=>openRecords("all")} className="text-left text-xs font-semibold cursor-pointer" style={{color:c.accent}}>查看练习记录 →</button>
      </div>
      <p className="mt-3 text-[10px] leading-relaxed" style={{color:c.fgMuted}}>北京时间 · 本周从周一开始 · 均分按每次独立练习的首次评分计算；同篇重评不重复计数。</p>
      <p className="mt-1 text-[10px] leading-relaxed" style={{color:c.fgMuted}}>时长从新版启用后记录；旧评分仅补入仍可恢复的历史，较早的数据可能不完整。{snapshot.actorId===null?" 未登录的记录仅保存在这台设备。":snapshot.syncing?" 正在同步…":snapshot.pending.length?` ${snapshot.pending.length} 条记录待同步。`:""}</p>
      {snapshot.message && <p className="mt-2 text-[11px]" role="status" style={{color:c.fgMuted}}>{snapshot.message}</p>}
    </Card>

    <nav aria-label="更多学习工具" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3 rounded-xl px-2 py-1">
      {[["/words","单词卡"],["/phrases","高频词组"],["/sentences","情景句子"],["/wrongbook",`错题本${snapshot.ready?` · ${loadWrongBook().filter(item=>item.lastVerdict!=="acceptable").length}`:""}`],["/reports","练习报告"],["/library","题库"]].map(([path,label])=><Link key={path} to={path} className="py-1 text-xs transition-opacity hover:opacity-70" style={{color:c.fgMuted}}>{label}</Link>)}
    </nav>

    <Modal c={c} open={recordModule!==null} onClose={closeRecords} label={`${periodLabel}练习记录`} maxWidthClassName="max-w-2xl">
      <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] tracking-widest" style={{color:c.accent}}>YOUR PRACTICE</p><h2 className="mt-1 text-lg font-semibold" style={{color:c.fg}}>{periodLabel}{recordModule && recordModule!=="all"?MODULE_LABELS[recordModule]:""}记录</h2></div><EnglishButton c={c} variant="ghost" onClick={()=>setRecordModule(null)}>关闭</EnglishButton></div>
      <p className="mt-2 text-xs" style={{color:c.fgMuted}}>共 {recent.length} 次独立练习，点击查看首次提交与反馈。</p>
      {recent.length===0?<p className="py-10 text-center text-sm" style={{color:c.fgMuted}}>这里还没有记录。完成一次批改，就会自动留下。</p>:<div className="mt-4 space-y-2">
        {recent.slice(0,recordLimit).map(event=><div key={event.id} className="rounded-xl border p-3" style={{borderColor:c.borderSub}}>
          <button type="button" className="flex w-full items-start justify-between gap-3 text-left cursor-pointer" onClick={()=>setExpanded(expanded?.id===event.id?null:event)} aria-expanded={expanded?.id===event.id}>
            <div className="min-w-0"><p className="text-[10px]" style={{color:c.fgMuted}}>{MODULE_LABELS[event.module]} · {new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(event.occurredAt)}{event.details?.kind==="review"?" · 复习":""}</p><p className="mt-1 line-clamp-2 text-sm font-medium" style={{color:c.fg}}>{event.title}</p></div>
            <span className="shrink-0 text-sm font-semibold tabular-nums" style={{color:event.verdict==="needs_improvement"?c.fgSub:c.accent}}>{event.score} 分</span>
          </button>
          {expanded?.id===event.id && <div className="mt-3 space-y-3 border-t pt-3 text-xs leading-relaxed" style={{borderColor:c.borderSub,color:c.fgSub}}><p>{event.verdict==="needs_improvement"?"这次有可以改进的地方。":"这次表达已通过。"}</p>{event.details?.prompt&&<p className="whitespace-pre-wrap"><b>题目</b><br/>{event.details.prompt}</p>}{event.details?.answer&&<p className="whitespace-pre-wrap"><b>我的作答</b><br/>{event.details.answer}</p>}{event.details?.feedback&&<p className="whitespace-pre-wrap"><b>反馈</b><br/>{event.details.feedback}</p>}{!event.details&&<p>这是一条较早的评分记录，没有保留完整作答。</p>}</div>}
        </div>)}
        {recent.length>recordLimit&&<EnglishButton c={c} variant="secondary" onClick={()=>setRecordLimit(value=>value+18)}>再看一些</EnglishButton>}
      </div>}
    </Modal>
  </>;
}
