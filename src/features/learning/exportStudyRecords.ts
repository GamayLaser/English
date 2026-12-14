import { learningSnapshot } from "./learningStore";
import { workspaceStorage } from "../persistence/privateWorkspaceStore";
import { flushPlaybackPosition } from "../media/playbackProgress";

// Only learning records. Account, connection and application settings stay on the device.
const recordNames = [
  "my-chunks-v1", "vocab-bookmarked-v1", "vocab-mastered-v1", "vocab-context-v1",
  "review-schedule-v1", "review-log-v1", "daily-goals-v1", "wrongbook-v3", "reports-v3",
  "writing-progress-v2", "writing-reports-v2", "listening-progress-v2", "listening-reports-v2",
  "reading-progress-v2", "reading-reports-v2", "translation-session-v1", "media-progress-v1",
  "course-completed-v1:american-english", "course-completed-v1:englishpod", "media-annotations-v1",
  "scheduler-history-v2", "completed-podcasts-v1", "view-v2:recent", "learning-resume-v1",
];

export function exportStudyRecords() {
  flushPlaybackPosition();
  const records: Record<string,unknown> = {};
  for (const name of recordNames) {
    const value = workspaceStorage.getItem("english:" + name);
    if (value == null) continue;
    try { records[name] = JSON.parse(value); } catch { records[name] = value; }
  }
  const exportedAt = new Date().toISOString();
  const data = { version:1, exportedAt, records, events:learningSnapshot().events };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  const a = document.createElement("a");
  a.href = url;
  a.download = "Cadence-" + exportedAt.slice(0,10) + ".json";
  a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}
