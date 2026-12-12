import { useEffect, useState } from "react";
import { Link } from "react-router";
import { shouldShowGoalReminder } from "@shared/learningGoals";
import { dayKey, startOfLearningDay } from "@shared/learning";
import { useDailyGoalState } from "./DailyGoalCard";
import { dismissReminderToday, loadReminderDismissedDay, loadReminderNotifiedDay, markReminderNotified } from "./goalsStore";
import type { ThemeColors } from "../../types";

/** Gentle in-app reminder bar; optional local Notification only when the user opted in and granted permission. */
export default function GoalReminder({ c }: { c: ThemeColors }) {
  const { ready, goals, progress, now } = useDailyGoalState();
  const [dismissed, setDismissed] = useState(loadReminderDismissedDay);
  const show = ready && shouldShowGoalReminder(goals, progress, now, dismissed);

  useEffect(() => {
    if (!ready || !goals.reminderEnabled || !goals.notify || progress.met || typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted" || loadReminderNotifiedDay() === dayKey(Date.now())) return;
    const [h, m] = goals.reminderTime.split(":").map(Number);
    const delay = startOfLearningDay(Date.now()) + (h * 60 + m) * 60_000 - Date.now();
    if (delay < -6 * 3_600_000) return;
    const timer = window.setTimeout(() => {
      try { new Notification("Cadence 今日目标", { body: "今天的学习目标还差一点，花几分钟复习一下吧。", tag: "cadence-daily-goal" }); markReminderNotified(); } catch { /* unsupported context */ }
    }, Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [ready, goals, progress.met]);

  if (!show) return null;
  const left = [!progress.minutes.met && "学习 " + (progress.minutes.target - progress.minutes.done) + " 分钟", !progress.reviews.met && "复习 " + (progress.reviews.target - progress.reviews.done) + " 条", !progress.exercises.met && "练习 " + (progress.exercises.target - progress.exercises.done) + " 题"].filter(Boolean).join("、");
  return <div role="status" className="container-page mb-3">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs" style={{ background: c.accentDim, borderColor: c.borderSub, color: c.fgSub }}>
      <span>今天还差 {left} 就完成目标了，不急，慢慢来。</span>
      <span className="flex items-center gap-3">
        <Link to="/review" className="font-semibold" style={{ color: c.accent }}>去复习 →</Link>
        <button type="button" className="cursor-pointer" style={{ color: c.fgMuted }} onClick={() => { dismissReminderToday(); setDismissed(dayKey(Date.now())); }}>今天不再提醒</button>
      </span>
    </div>
  </div>;
}
