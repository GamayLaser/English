import { useState } from "react";
import type { ThemeColors } from "../types";
import { EnglishPageHeader } from "../components/english/EnglishUi";
import { useSavedView } from "../features/navigation/studyHistory";
import { fonts, spacing, family } from "../features/reading/readingOptions";
import { READING_FONT_SIZES } from "../features/reading/typography";
import { loadDailyGoals, saveDailyGoals } from "../features/goals/goalsStore";

function Options({ title, options, index, choose }: {title:string; options:string[]; index:number; choose:(n:number)=>void}) {
  return <fieldset>
    <legend className="mb-2 text-sm font-medium">{title}</legend>
    <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
      {options.map((label,i)=><button key={label} type="button" aria-pressed={index===i}
        style={title==="字体"?{fontFamily:family(i)}:undefined}
        className={`min-h-11 rounded-lg text-[13px] ${index===i?"bg-card text-accent shadow-sm":"text-muted-fg"}`}
        onClick={()=>choose(i)}>{label}</button>)}
    </div>
  </fieldset>;
}

export default function PreferencesPage({ c }: { c:ThemeColors }) {
  const [font,setFont] = useSavedView("font",0);
  const [size,setSize] = useSavedView("size",0);
  const [gap,setGap] = useSavedView("line",1);
  const [goals,setGoals] = useState(loadDailyGoals);
  const [reviews,setReviews] = useState(String(goals.reviews));
  return <div className="mx-auto max-w-xl space-y-5 zen-page-enter">
    <EnglishPageHeader title="学习偏好" c={c} />
    <div lang="en" className="rounded-2xl bg-[var(--bg-paper)] px-5 py-4" style={{fontFamily:family(font),fontSize:READING_FONT_SIZES[size]?.size,lineHeight:spacing[gap],fontWeight:400}}>
      A little rain fell on the quiet street. Across the river, the first lights came on.
    </div>
    <Options title="字号" options={READING_FONT_SIZES.map(s=>s.label)} index={size} choose={setSize}/>
    <Options title="字体" options={fonts} index={font} choose={setFont}/>
    <Options title="行距" options={["紧凑","标准","宽松"]} index={gap} choose={setGap}/>
    <div className="space-y-3 border-t border-border-sub pt-4 text-sm">
      <h2 className="font-semibold">复习设置</h2>
      <label className="flex items-center gap-2">每日复习目标
        <input type="number" min={0} max={500} className="ml-auto w-20 rounded-xl bg-card p-2 text-center" value={reviews}
          onChange={e=>{const value=e.target.value;setReviews(value);if(value!=="" && e.target.validity.valid) setGoals(saveDailyGoals({...goals,reviews:Number(value)}));}}
          onBlur={()=>setReviews(String(goals.reviews))}/> 条
      </label>
      <label className="flex min-h-11 items-center justify-between">每日提醒
        <input type="checkbox" className="size-5 accent-[var(--accent-primary)]" checked={goals.reminderEnabled}
          onChange={e=>setGoals(saveDailyGoals({...goals,reminderEnabled:e.target.checked}))}/>
      </label>
      {goals.reminderEnabled && <label className="flex items-center justify-between">提醒时间（北京时间）
        <input type="time" className="rounded-xl bg-card p-2" value={goals.reminderTime} onChange={e=>setGoals(saveDailyGoals({...goals,reminderTime:e.target.value}))}/>
      </label>}
    </div>
  </div>;
}
