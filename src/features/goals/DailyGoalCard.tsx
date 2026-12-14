import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { computeDailyGoalProgress, computeStreak, type DailyGoals } from "@shared/learningGoals";
import { Modal } from "../../components/ui";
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

export default function DailyGoalCard({ c }: { c: ThemeColors }) {
  const { ready, goals, progress, streak, now } = useDailyGoalState();
  const [editing, setEditing] = useState(false);
  const [dueCount, setDueCount] = useState(0);
  useEffect(() => { setDueCount(loadDueReviewQueue().length); }, [now]);
  return <>
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">今日学习</h1>
        <button className="inline-flex min-h-10 items-center gap-1.5 text-xs text-muted-fg" onClick={() => setEditing(true)}>
          <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24"><path d="M3 7h4m4 0h10M3 17h11m4 0h3"/><circle cx="9" cy="7" r="2.5"/><circle cx="16" cy="17" r="2.5"/></svg>设置目标
        </button>
      </div>
      <div className="flex items-center justify-between">
        <div className="zen-tnum text-sm text-muted-fg"><strong className="text-3xl font-semibold text-accent">{ready ? progress.minutes.done : "—"}</strong>{goals.minutes ? " / " + goals.minutes : ""} 分钟</div>
        <Link to="/review" className="rounded-full bg-info-dim px-4 py-3 text-[13px] font-semibold text-accent">今日复习{dueCount > 0 ? " · " + dueCount : ""} ›</Link>
      </div>
      <div role="progressbar" aria-label="今日学习进度" aria-valuenow={progress.overall} className="h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]">
        <div className="h-full rounded-full bg-accent transition-all" style={{width:progress.overall+"%"}}/>
      </div>
      <div className="flex justify-between text-xs text-muted-fg">
        <span>连续 {streak.current} 天</span><span>复习 {progress.reviews.done}{goals.reviews ? " / "+goals.reviews : ""} 条</span><span>练习 {progress.exercises.done}{goals.exercises ? " / "+goals.exercises : ""} 题</span>
      </div>
    </section>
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
      <div><h3 className="type-title mt-0.5" style={{ color: c.fg }}>每日学习目标</h3></div>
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
