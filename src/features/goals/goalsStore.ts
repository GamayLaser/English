import { dayKey } from "@shared/learning";
import { normalizeDailyGoals, type DailyGoals } from "@shared/learningGoals";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";

const GOALS_KEY = "english:daily-goals-v1";
const DISMISS_KEY = "cadence:goal-reminder-dismissed-v1";
const NOTIFIED_KEY = "cadence:goal-reminder-notified-v1";

export function loadDailyGoals(): DailyGoals {
  try { return normalizeDailyGoals(JSON.parse(workspaceStorage.getItem(GOALS_KEY) ?? "null")); } catch { return normalizeDailyGoals(null); }
}

export function saveDailyGoals(goals: DailyGoals): DailyGoals {
  const normalized = normalizeDailyGoals(goals);
  workspaceStorage.setItem(GOALS_KEY, JSON.stringify(normalized));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("workspace:stats-updated"));
  return normalized;
}

function localGet(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function localSet(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* private mode */ } }

export const loadReminderDismissedDay = () => localGet(DISMISS_KEY);
export const dismissReminderToday = (now = Date.now()) => localSet(DISMISS_KEY, dayKey(now));
export const loadReminderNotifiedDay = () => localGet(NOTIFIED_KEY);
export const markReminderNotified = (now = Date.now()) => localSet(NOTIFIED_KEY, dayKey(now));

export function notificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export async function requestReminderPermission(): Promise<boolean> {
  if (!notificationSupported()) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try { return (await Notification.requestPermission()) === "granted"; } catch { return false; }
}
