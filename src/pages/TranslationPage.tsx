import { captureLearningOwner, isLearningOwnerCurrent, recordLearningAssessment } from "../features/learning/learningStore";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { AutoAdvance, DiffFeedbackCard } from "../components/english/DiffFeedbackCard";
import { ERROR_LABELS } from "../components/english/RadarScoreCard";
import { Button, SelectDropdown } from "../components/ui";
import { loadUserChunks } from "../features/chunks/chunksStore";
import { loadAiSettings } from "../features/english/aiSettings";
import { evaluateTranslation } from "../features/english/deepseekEvaluator";
import { recordSentenceAttempt } from "../features/english/learningStats";
import { AUTO_ADVANCE_MS, shouldAutoAdvance, shouldFocusAnswerInput } from "../features/english/practiceFlow";
import { createPracticeSet, createWrongBookSet, type PracticeDirectionMode } from "../features/english/practiceScheduler";
import { loadSentenceLibrary } from "../features/english/sentenceLibrary";
import {
  clearTranslationPracticeSession,
  loadSchedulerHistory,
  loadTranslationPracticeSession,
  loadWrongBook,
  saveSchedulerHistory,
  saveTranslationPracticeSession,
  upsertWrongBookItem,
  type TranslationPracticeSession,
} from "../features/english/storage";
import type { Evaluation, PracticeQuestion } from "../features/english/types";
import type { ThemeColors } from "../types";

type PracticeSourceFilter = "smart" | "chunks" | "builtin";

function buildQuestionBatch(directionMode: PracticeDirectionMode = "zh2en", sourceFilter: PracticeSourceFilter = "smart") {
  const history = loadSchedulerHistory();
  const baseQuestions = createPracticeSet({
    library: loadSentenceLibrary(),
    wrongBook: loadWrongBook(),
    ...history,
    directionMode,
  });
  const chunkQuestions: PracticeQuestion[] = loadUserChunks()
    .filter((ch) => !ch.mastered && ch.en.trim() && ch.zh.trim())
    .slice(0, sourceFilter === "chunks" ? 20 : 3)
    .map((ch, idx) => ({
      sentence: { id: `chunk:${ch.id}`, en: ch.en, zh: ch.zh, source: "imported" },
      direction: directionMode === "en2zh" ? "en2zh" : directionMode === "mixed" && idx % 2 === 1 ? "en2zh" : "zh2en",
      kind: "review" as const,
      previousIssues: [],
    }));

  const questions =
    sourceFilter === "chunks" && chunkQuestions.length > 0
      ? chunkQuestions
      : sourceFilter === "smart" && chunkQuestions.length > 0
        ? [...chunkQuestions, ...baseQuestions.slice(0, Math.max(1, baseQuestions.length - chunkQuestions.length))]
        : baseQuestions;
  saveSchedulerHistory({
    groupsCreated: history.groupsCreated + 1,
    reviewsAssigned: history.reviewsAssigned + questions.filter((item) => item.kind === "review").length,
  });
  return questions;
}

function createSession(directionMode: PracticeDirectionMode = "zh2en", sourceFilter: PracticeSourceFilter = "smart"): TranslationPracticeSession {
  return { questions: buildQuestionBatch(directionMode, sourceFilter), index: 0, answer: "", attempts: [], evaluation: null };
}

function loadOrCreateSession(): TranslationPracticeSession {
  const session = loadTranslationPracticeSession();
  if (session && session.questions.length > 0 && session.index < session.questions.length) return session;
  clearTranslationPracticeSession();
  return createSession();
}

export default function TranslationPage({ c }: { c: ThemeColors }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const wrongIdParam = searchParams.get("wrongId");
  const sourceParam = searchParams.get("source");
  const [practice, setPractice] = useState<TranslationPracticeSession>(loadOrCreateSession);
  const { questions, index, answer, evaluation, attempts } = practice;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [holdAdvance, setHoldAdvance] = useState(false);
  const [directionMode, setDirectionMode] = useState<PracticeDirectionMode>("zh2en");
  const [sourceFilter, setSourceFilter] = useState<PracticeSourceFilter>("smart");
  const answerInputRef = useRef<HTMLTextAreaElement>(null);
  const current = questions[index];
  useStudyActivity({ module: "translation", contentId: current?.sentence.id ?? "", title: current?.sentence.en ?? "", enabled: Boolean(answer.trim()) });

  useEffect(() => {
    if (!wrongIdParam) return;
    const wrongItem = loadWrongBook().find((item) => item.sentence.id === wrongIdParam);
    if (wrongItem) {
      const targetQuestion: PracticeQuestion = {
        sentence: wrongItem.sentence,
        kind: "review",
        direction: "zh2en",
        previousIssues: wrongItem.latestAttempt?.evaluation.issues ?? [],
      };
      const history = loadSchedulerHistory();
      const base = createPracticeSet({
        library: loadSentenceLibrary(),
        wrongBook: loadWrongBook(),
        ...history,
        directionMode: "zh2en",
      }).filter((q) => q.sentence.id !== wrongIdParam);
      replacePractice({
        questions: [targetQuestion, ...base],
        index: 0,
        answer: "",
        attempts: [],
        evaluation: null,
      });
      setMessage("");
    }
    setSearchParams({}, { replace: true });
  }, [wrongIdParam]);

  useEffect(() => {
    if (sourceParam !== "wrongbook") return;
    const wrongQuestions = createWrongBookSet(loadWrongBook(), "zh2en");
    if (wrongQuestions.length > 0) {
      replacePractice({ questions: wrongQuestions, index: 0, answer: "", attempts: [], evaluation: null });
      setMessage(`优先安排错题本中的 ${wrongQuestions.length} 道待复习题。`);
    }
    setSearchParams({}, { replace: true });
  }, [sourceParam]);

  function replacePractice(next: TranslationPracticeSession) {
    setPractice(next);
    saveTranslationPracticeSession(next);
  }

  async function submit() {
    if (!current) return;
    const settings = loadAiSettings();
    if (!answer.trim()) {
      setMessage("请输入翻译后再提交。");
      return;
    }
    setBusy(true);
    setMessage("");
    const owner = captureLearningOwner();
    try {
      const result: Evaluation = await evaluateTranslation({ settings, question: current, answer });
      if (!isLearningOwnerCurrent(owner)) return;
      const attempt = { question: current, answer, evaluation: result, completedAt: Date.now(), learningEventId: crypto.randomUUID() };
      recordLearningAssessment({ id: attempt.learningEventId, module: "translation", contentId: current.sentence.id, title: current.sentence.en,
        occurredAt: attempt.completedAt, score: result.score, verdict: result.verdict, details: { prompt: current.direction === "en2zh" ? current.sentence.en : current.sentence.zh, answer, feedback: result.feedback, kind: current.kind } }, owner);
      replacePractice({ ...practice, attempts: [...attempts, attempt].slice(-50), evaluation: result });
      recordSentenceAttempt(current.sentence.id, result.score, attempt.completedAt);
      const isChunkItem = current.sentence.id.startsWith("chunk:");
      if (result.verdict === "needs_improvement" || (current.kind === "review" && !isChunkItem)) {
        upsertWrongBookItem(attempt);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "模型请求失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  function next() {
    if (index + 1 >= questions.length) {
      const nextBatch = buildQuestionBatch(directionMode, sourceFilter);
      replacePractice({
        ...practice,
        questions: nextBatch,
        index: 0,
        answer: "",
        evaluation: null,
      });
    } else {
      replacePractice({ ...practice, index: index + 1, answer: "", evaluation: null });
    }
    setMessage("");
  }

  function switchSettings(nextDir = directionMode, nextSource = sourceFilter) {
    replacePractice({
      ...createSession(nextDir, nextSource),
      attempts,
    });
    setMessage("");
  }

  useEffect(() => {
    setHoldAdvance(false);
  }, [index, questions]);

  useEffect(() => {
    if (!evaluation || holdAdvance || !shouldAutoAdvance(evaluation.verdict)) return;
    const timer = window.setTimeout(next, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [evaluation, index, holdAdvance]);

  useEffect(() => {
    if (!shouldFocusAnswerInput({ view: "practice", hasEvaluation: Boolean(evaluation), finished: false })) return;
    const frame = window.requestAnimationFrame(() => answerInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [index, evaluation]);

  function onAnswerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || busy || evaluation || !answer.trim()) return;
    event.preventDefault();
    void submit();
  }

  const prompt = current.direction === "en2zh" ? current.sentence.en : current.sentence.zh;

  return (
    <div className="container-focus space-y-2.5 sm:space-y-4 pb-8 zen-page-enter">
      {/* Slim Top Control Bar */}
      <div
        className="mx-auto flex w-full max-w-[720px] flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-2xl border p-2 sm:px-3.5 sm:py-2"
        style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
      >
        <div
          role="tablist"
          aria-label="翻译方向模式"
          className="grid grid-cols-3 sm:flex items-center gap-1 rounded-xl p-0.5 w-full sm:w-auto"
          style={{ background: c.inputBg }}
        >
          {(
            [
              ["zh2en", "汉译英"],
              ["en2zh", "英译汉"],
              ["mixed", "混合"],
            ] as const
          ).map(([id, label]) => {
            const active = directionMode === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  if (id === directionMode) return;
                  setDirectionMode(id);
                  switchSettings(id, sourceFilter);
                }}
                className="rounded-lg px-2.5 py-1.5 sm:py-1 text-xs font-medium text-center whitespace-nowrap cursor-pointer transition-colors"
                style={{
                  background: active ? c.card : "transparent",
                  color: active ? c.fg : c.fgMuted,
                  border: `1px solid ${active ? c.border : "transparent"}`,
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
          <SelectDropdown
            c={c}
            value={sourceFilter}
            ariaLabel="选择语料来源"
            align="right"
            className="flex-1 min-w-0 sm:flex-none sm:w-[132px]"
            buttonClassName="!h-8 !rounded-lg !text-xs"
            options={[
              { value: "smart", label: "智能调度" },
              { value: "chunks", label: "语块本优先" },
              { value: "builtin", label: "内置句库" },
            ]}
            onChange={(next) => {
              const s = next as PracticeSourceFilter;
              if (s === sourceFilter) return;
              setSourceFilter(s);
              switchSettings(directionMode, s);
            }}
          />
          <span
            className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-semibold zen-tnum shrink-0"
            style={{ background: c.inputBg, color: c.accent }}
          >
            已答 {attempts.length} 题
          </span>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2.5 sm:gap-3.5">
        <div
          data-testid="translation-prompt"
          className="relative overflow-hidden rounded-2xl border px-3.5 py-3.5 sm:px-6 sm:py-5 text-center"
          style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
        >
          <div className="mb-1.5 flex items-center justify-center gap-2">
            <span className="text-[11px] font-semibold tracking-[0.14em]" style={{ color: c.accent }}>
              {current.direction === "en2zh" ? "EN → ZH" : "ZH → EN"}
            </span>
            {current.kind === "review" && (
              <span className="rounded-md px-1.5 py-0.5 text-[11px] font-medium" style={{ background: c.accentDim, color: c.accent }}>
                错题复习
              </span>
            )}
            {current.kind === "review" && current.previousIssues.length > 0 && (
              <span className="text-[11px] truncate" style={{ color: c.fgMuted }}>
                · {current.previousIssues.map((item) => ERROR_LABELS[item.category]).join("、")}
              </span>
            )}
          </div>
          <p
            data-testid="translation-prompt-text"
            className="mx-auto w-full break-words text-2xl sm:text-3xl md:text-[34px] font-bold leading-snug tracking-tight"
            style={{ color: c.fg }}
          >
            {prompt}
          </p>
        </div>

        {!evaluation ? (
          <>
            <div className="w-full rounded-2xl border p-3 sm:p-4 md:p-5 zen-card" style={{ borderColor: "var(--border-subtle)" }}>
              {/* Top Action Bar inside Input Box so mobile keyboard never covers Submit */}
              <div className="mb-2 flex items-center justify-between gap-2">
                <label htmlFor="translation-answer" className="text-xs sm:text-sm font-semibold" style={{ color: c.fg }}>
                  你的译文
                </label>
                <Button
                  type="button"
                  variant="primary"
                  c={c}
                  aria-label="提交翻译"
                  disabled={busy || !answer.trim()}
                  onClick={() => void submit()}
                  className="h-8 px-3.5 text-xs font-semibold"
                >
                  {busy ? "提交中…" : "提交译文"}
                </Button>
              </div>
              <textarea
                id="translation-answer"
                data-testid="translation-answer"
                aria-label="你的翻译"
                rows={2}
                ref={answerInputRef}
                value={answer}
                onChange={(event) => replacePractice({ ...practice, answer: event.target.value })}
                onKeyDown={onAnswerKeyDown}
                placeholder="在这里输入你的译文…"
                className="w-full resize-y rounded-xl border px-3 py-2 text-sm sm:text-base leading-relaxed outline-none transition focus:border-[var(--accent-primary)] focus:ring-4 focus:ring-[var(--accent-primary)]/15 min-h-[72px] md:min-h-[112px]"
                style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg, caretColor: c.accent }}
              />
            </div>
            {message && <p className="text-xs sm:text-sm" style={{ color: c.danger }}>{message}</p>}
          </>
        ) : (
          <>
            <DiffFeedbackCard c={c} answer={answer} evaluation={evaluation} />
            {shouldAutoAdvance(evaluation.verdict) && !holdAdvance ? (
              <AutoAdvance c={c} onStay={() => setHoldAdvance(true)} />
            ) : (
              <Button type="button" variant="primary" c={c} className="self-center" onClick={next}>
                下一题
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
