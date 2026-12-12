import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { computeDailyGoalProgress, computeStreak, type DailyGoals, type GoalMetric } from "@shared/learningGoals";
import { Card, Modal } from "../../components/ui";
import { EnglishButton } from "../../components/english/EnglishUi";
import { useLearningSnapshot } from "../learning/useStudyActivity";
import { loadDueReviewQueue, loadReviewLog } from "../review/reviewStore";
import { loadDailyGoals, notificationSupported, requestReminderPermission, saveDailyGoals } from "./goalsStore";
import type { ThemeColors } from "../../types";

function useWorkspaceTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((value) => value + 1);
    const timer = window.setInterval(bump, 30_000);
    window.addEventListener("workspace:stats-updated", bump);
    window.addEventListener("focus", bump);
    return () => { clearInterval(timer); window.removeEventListener("workspace:stats-updated", bump); window.removeEventListener("focus", bump); };
  }, []);
  return tick;
}

export function useDailyGoalState() {
  const snapshot = useLearningSnapshot();
  const tick = useWorkspaceTick();
  return useMemo(() => {
    const now = Date.now();
    const goals = loadDailyGoals();
    const reviewLog = loadReviewLog();
    return { ready: snapshot.ready, goals, progress: computeDailyGoalProgress({ events: snapshot.events, reviewLog, goals, now }), streak: computeStreak({ events: snapshot.events, reviewLog, now }), now };
  }, [snapshot.events, snapshot.ready, tick]);
}

function Ring({ c, value }: { c: ThemeColors; value: number }) {
  const r = 26, len = 2 * Math.PI * r;
  return <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={"今日目标完成 " + value + "%"}>
    <circle cx="32" cy="32" r={r} fill="none" stroke={c.borderSub} strokeWidth="6" />
    <circle cx="32" cy="32" r={r} fill="none" stroke={c.accent} strokeWidth="6" strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - value / 100)} transform="rotate(-90 32 32)" style={{ transition: "stroke-dashoffset .4s" }} />
    <text x="32" y="36" textAnchor="middle" fontSize="13" fontWeight="600" fill={c.fg}>{value}%</text>
  </svg>;
}

function Bar({ c, label, unit, m }: { c: ThemeColors; label: string; unit: string; m: GoalMetric }) {
  return <div className="min-w-0">
    <div className="flex items-baseline justify-between gap-2 text-[11px]"><span style={{ color: c.fgMuted }}>{label}</span><span className="zen-tnum font-semibold" style={{ color: m.met ? c.success : c.fg }}>{m.done}<span className="font-normal" style={{ color: c.fgMuted }}> / {m.target} {unit}</span></span></div>
    <div className="mt-1 h-1.5 overflow-hidden rounded-full" style={{ background: c.inputBg }}><div className="h-full rounded-full transition-all" style={{ width: Math.round(m.ratio * 100) + "%", background: m.met ? c.success : c.accent }} /></div>
  </div>;
}

export default function DailyGoalCard({ c }: { c: ThemeColors }) {
  const { ready, goals, progress, streak } = useDailyGoalState();
  const [editing, setEditing] = useState(false);
  const [dueCount, setDueCount] = useState(0);
  const tick = useWorkspaceTick();
  useEffect(() => { setDueCount(loadDueReviewQueue().length); }, [tick]);
  return <>
    <Card c={c} className="p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3.5 sm:w-56 sm:shrink-0">
          <Ring c={c} value={ready ? progress.overall : 0} />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-[.16em]" style={{ color: c.accent }}>DAILY GOAL</p>
            <p className="mt-0.5 text-sm font-semibold" style={{ color: c.fg }}>{progress.met ? "今日目标已达成" : "今日目标"}</p>
            <p className="mt-0.5 text-[11px] zen-tnum" style={{ color: c.fgMuted }}>连续学习 <b style={{ color: c.fg }}>{streak.current}</b> 天 · 最长 {streak.best} 天</p>
          </div>
        </div>
        <div className="grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Bar c={c} label="学习时长" unit="分钟" m={progress.minutes} />
          <Bar c={c} label="复习条数" unit="条" m={progress.reviews} />
          <Bar c={c} label="练习题数" unit="题" m={progress.exercises} />
        </div>
        <div className="flex items-center gap-2 sm:flex-col sm:items-stretch">
          <Link to="/review" className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-opacity hover:opacity-90 md:min-h-0" style={{ background: c.accent, color: c.accentFg }}>今日复习{dueCount > 0 ? " · " + dueCount : ""}</Link>
          <EnglishButton variant="secondary" c={c} className="flex-1 text-xs" onClick={() => setEditing(true)}>设置目标</EnglishButton>
        </div>
      </div>
    </Card>
    {editing && <GoalSettingsModal c={c} goals={goals} onClose={() => setEditing(false)} />}
  </>;
}

function GoalSettingsModal({ c, goals, onClose }: { c: ThemeColors; goals: DailyGoals; onClose: () => void }) {
  const [draft, setDraft] = useState(goals);
  const [note, setNote] = useState("");
  const field = (key: "minutes" | "reviews" | "exercises", label: string, unit: string, max: number) =>
    <label className="block text-xs" style={{ color: c.fgMuted }}>{label}
      <div className="mt-1 flex items-center gap-2"><input type="number" min={0} max={max} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })}
        className="w-full rounded-xl px-3 py-2 text-sm outline-none" style={{ background: c.inputBg, border: "1px solid " + c.inputBorder, color: c.fg }} /><span className="shrink-0">{unit}</span></div>
    </label>;
  async function toggleNotify(checked: boolean) {
    if (!checked) { setDraft({ ...draft, notify: false }); return; }
    const granted = await requestReminderPermission();
    setDraft({ ...draft, notify: granted });
    setNote(granted ? "" : "浏览器未允许通知，仍会在打开应用时显示站内提醒。");
  }
  return <Modal c={c} open onClose={onClose} label="设置每日目标">
    <div className="space-y-4">
      <div><p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>DAILY GOAL</p><h3 className="type-title mt-0.5" style={{ color: c.fg }}>每日学习目标</h3></div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {field("minutes", "学习时长", "分钟", 600)}{field("reviews", "复习条数", "条", 500)}{field("exercises", "练习题数", "题", 200)}
      </div>
      <div className="rounded-xl p-3 space-y-2.5" style={{ background: c.inputBg, border: "1px solid " + c.borderSub }}>
        <label className="flex items-center justify-between gap-3 text-sm" style={{ color: c.fg }}>每日提醒（北京时间）
          <input type="checkbox" checked={draft.reminderEnabled} onChange={(e) => setDraft({ ...draft, reminderEnabled: e.target.checked })} />
        </label>
        {draft.reminderEnabled && <>
          <input type="time" value={draft.reminderTime} onChange={(e) => setDraft({ ...draft, reminderTime: e.target.value || draft.reminderTime })} className="rounded-lg px-2.5 py-1.5 text-sm" style={{ background: c.card, border: "1px solid " + c.inputBorder, color: c.fg }} />
          {notificationSupported() && <label className="flex items-center justify-between gap-3 text-xs" style={{ color: c.fgSub }}>同时发送浏览器本地通知（可选）
            <input type="checkbox" checked={draft.notify} onChange={(e) => void toggleNotify(e.target.checked)} />
          </label>}
          <p className="text-[11px]" style={{ color: c.fgMuted }}>到点后如果还没达标，打开应用时会看到一条温和的提醒，不会反复打扰。</p>
        </>}
        {note && <p className="text-[11px]" style={{ color: c.warning }}>{note}</p>}
      </div>
      <div className="flex justify-end gap-2"><EnglishButton variant="ghost" c={c} onClick={onClose}>取消</EnglishButton><EnglishButton variant="primary" c={c} onClick={() => { saveDailyGoals(draft); onClose(); }}>保存</EnglishButton></div>
    </div>
  </Modal>;
}
