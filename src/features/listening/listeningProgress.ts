import { workspaceStorage } from "../persistence/privateWorkspaceStore";
import type { ListeningArticle } from "../english/types";
import type { ListeningEvaluation } from "./listeningTypes";
import { legacyLearningId } from "@shared/learning";
const key = "english:listening-progress-v2", last = "english:listening-last-article-v2", reports = "english:listening-reports-v2";
export interface ListeningProgress { draft: string; evaluation?: ListeningEvaluation; lastOpenedAt: number; learning?: { id: string; at?: number; firstScore?: number }; completed?: boolean }
export interface ListeningReport { article: ListeningArticle; draft: string; evaluation: ListeningEvaluation; completedAt: number; learningEventId?: string; learningAt?: number; learningScore?: number }
const map = (): Record<string, ListeningProgress> => { try { return JSON.parse(workspaceStorage.getItem(key) ?? "") || {}; } catch { return {}; } };
const put = (id: string, progress: ListeningProgress) => workspaceStorage.setItem(key, JSON.stringify({ ...map(), [id]: progress }));
export const loadListeningProgress = (id: string): ListeningProgress => {
  const progress = map()[id] ?? { draft: "", lastOpenedAt: 0 };
  if (!progress.learning && progress.draft) {
    const report = loadListeningReports().find(item => item.article.id === id && item.draft === progress.draft);
    if (report) return { ...progress, learning: { id: report.learningEventId ?? legacyLearningId("listening", id, report.completedAt), at: report.learningAt ?? report.completedAt, firstScore: report.learningScore ?? report.evaluation.totalScore } };
  }
  return progress;
};
export const saveListeningDraft = (id: string, draft: string) => {
  const previous = loadListeningProgress(id);
  const progress = { ...previous, draft, evaluation: undefined, lastOpenedAt: Date.now(), completed: false,
    learning: previous.completed ? { id: crypto.randomUUID() } : previous.learning ?? { id: crypto.randomUUID() } };
  put(id, progress); return progress;
};
export const saveListeningEvaluation = (id: string, evaluation: ListeningEvaluation) => {
  const previous = loadListeningProgress(id), now = Date.now();
  const progress = { ...previous, evaluation, lastOpenedAt: now, learning: { id: previous.learning?.id ?? crypto.randomUUID(), at: previous.learning?.at ?? now, firstScore: previous.learning?.firstScore ?? evaluation.totalScore } };
  put(id, progress); return progress;
};
export const loadLastListeningArticle = () => workspaceStorage.getItem(last);
export const saveLastListeningArticle = (id: string) => workspaceStorage.setItem(last, id);
export const loadListeningReports = (): ListeningReport[] => { try { return (JSON.parse(workspaceStorage.getItem(reports) ?? "") || []).sort((a: ListeningReport, b: ListeningReport) => b.completedAt - a.completedAt); } catch { return []; } };
export function saveListeningReport(article: ListeningArticle, progress: ListeningProgress, completedAt = Date.now()) {
  if (!progress.evaluation) return;
  const report: ListeningReport = { article, draft: progress.draft, evaluation: progress.evaluation, completedAt,
    learningEventId: progress.learning?.id, learningAt: progress.learning?.at, learningScore: progress.learning?.firstScore };
  workspaceStorage.setItem(reports, JSON.stringify([report, ...loadListeningReports().filter(item => !report.learningEventId || item.learningEventId !== report.learningEventId)].slice(0, 30)));
}
export const completeListeningGroup = ({ articles, article, progress, completedAt }: { articles: ListeningArticle[]; article: ListeningArticle; progress: ListeningProgress; completedAt: number }) => {
  saveListeningReport(article, progress, completedAt); put(article.id, { ...progress, completed: true });
  const index = articles.findIndex(item => item.id === article.id);
  return { nextArticleId: articles.length ? articles[(index + 1) % articles.length].id : null };
};
export const formatListeningReportTitle = (report: Pick<ListeningReport, "article" | "evaluation">) => `${report.article.title} · ${report.evaluation.totalScore} 分`;
