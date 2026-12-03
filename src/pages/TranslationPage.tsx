import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { AutoAdvance, DiffFeedbackCard, PracticeCompletedCard } from "../components/english/DiffFeedbackCard";
import { ERROR_LABELS } from "../components/english/RadarScoreCard";
import { Button } from "../components/ui";
import { loadUserChunks } from "../features/chunks/chunksStore";
import { loadAiSettings } from "../features/english/aiSettings";
import { evaluateTranslation } from "../features/english/deepseekEvaluator";
import { recordSentenceAttempt } from "../features/english/learningStats";
import { AUTO_ADVANCE_MS, shouldAutoAdvance, shouldFocusAnswerInput } from "../features/english/practiceFlow";
import { createPracticeSet, createWrongBookSet, type PracticeDirectionMode } from "../features/english/practiceScheduler";
import { loadSentenceLibrary } from "../features/english/sentenceLibrary";
import {
  clearTranslationPracticeSession,
  loadReports,
  loadSchedulerHistory,
  loadTranslationPracticeSession,
  loadWrongBook,
  saveReports,
  saveSchedulerHistory,
  saveTranslationPracticeSession,
  upsertWrongBookItem,
  type TranslationPracticeSession,
} from "../features/english/storage";
import type { Evaluation, PracticeQuestion } from "../features/english/types";
import type { ThemeColors } from "../types";

type PracticeSourceFilter = "smart" | "chunks" | "builtin";

function createGroup(directionMode: PracticeDirectionMode = "zh2en", sourceFilter: PracticeSourceFilter = "smart") {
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

function confirmRestart(hasProgress: boolean) {
  return !hasProgress || window.confirm("切换会重新开始本组，当前作答不会保留。继续吗？");
}

function createSession(directionMode: PracticeDirectionMode = "zh2en", sourceFilter: PracticeSourceFilter = "smart"): TranslationPracticeSession {
  return { questions: createGroup(directionMode, sourceFilter), index: 0, answer: "", attempts: [], evaluation: null };
}

function loadOrCreateSession(): TranslationPracticeSession {
  const session = loadTranslationPracticeSession();
  if (session && session.questions.length > 0 && session.index < session.questions.length) return session;
  clearTranslationPracticeSession();
  return createSession();
}

export default function TranslationPage({ c }: { c: ThemeColors }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const wrongIdParam = searchParams.get("wrongId");
  const sourceParam = searchParams.get("source");
  const [practice, setPractice] = useState<TranslationPracticeSession>(loadOrCreateSession);
  const { questions, index, answer, evaluation, attempts } = practice;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [holdAdvance, setHoldAdvance] = useState(false);
  const [finished, setFinished] = useState(false);
  const [directionMode, setDirectionMode] = useState<PracticeDirectionMode>("zh2en");
  const [sourceFilter, setSourceFilter] = useState<PracticeSourceFilter>("smart");
  const [micActive, setMicActive] = useState(false);
  const answerInputRef = useRef<HTMLTextAreaElement>(null);
  const micRef = useRef<{ stop: () => void } | null>(null);
  const current = questions[index];

  function stopMic() {
    if (micRef.current) {
      try {
        micRef.current.stop();
      } catch {}
      micRef.current = null;
    }
    setMicActive(false);
  }

  useEffect(() => () => stopMic(), []);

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
      setFinished(false);
      setMessage("");
    }
    setSearchParams({}, { replace: true });
  }, [wrongIdParam]);

  useEffect(() => {
    if (sourceParam !== "wrongbook") return;
    const questions = createWrongBookSet(loadWrongBook(), "zh2en");
    if (questions.length > 0) {
      replacePractice({ questions, index: 0, answer: "", attempts: [], evaluation: null });
      setFinished(false);
      setMessage(`本组 ${questions.length} 题全部来自错题本。`);
    }
    setSearchParams({}, { replace: true });
  }, [sourceParam]);

  const hasSpeech =
    typeof window !== "undefined" &&
    Boolean((window as unknown as Record<string, unknown>).SpeechRecognition || (window as unknown as Record<string, unknown>).webkitSpeechRecognition);

  function replacePractice(next: TranslationPracticeSession) {
    setPractice(next);
    saveTranslationPracticeSession(next);
  }

  const accepted = attempts.filter((item) => item.evaluation.verdict === "acceptable").length;
  const tags = useMemo(
    () =>
      attempts
        .flatMap((item) => item.evaluation.errorTags)
        .reduce<Record<string, number>>((all, tag) => ({ ...all, [tag]: (all[tag] ?? 0) + 1 }), {}),
    [attempts],
  );

  async function submit() {
    if (!current) return;
    const settings = loadAiSettings();
    if (!answer.trim()) {
      setMessage("请输入翻译后再提交。");
      return;
    }
    stopMic();
    setBusy(true);
    setMessage("");
    try {
      const result: Evaluation = await evaluateTranslation({ settings, question: current, answer });
      const attempt = { question: current, answer, evaluation: result, completedAt: Date.now() };
      replacePractice({ ...practice, attempts: [...attempts, attempt], evaluation: result });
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
    stopMic();
    if (index === questions.length - 1) {
      saveReports([{ date: new Date().toLocaleDateString("zh-CN"), attempts, createdAt: Date.now() }, ...loadReports()]);
      clearTranslationPracticeSession();
      setFinished(true);
      return;
    }
    replacePractice({ ...practice, index: index + 1, answer: "", evaluation: null });
    setMessage("");
  }

  function restart(nextDir = directionMode, nextSource = sourceFilter) {
    stopMic();
    replacePractice(createSession(nextDir, nextSource));
    setFinished(false);
    setMessage("");
  }

  useEffect(() => {
    setHoldAdvance(false);
  }, [index]);

  useEffect(() => {
    if (!evaluation || holdAdvance || !shouldAutoAdvance(evaluation.verdict)) return;
    const timer = window.setTimeout(next, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [evaluation, index, holdAdvance]);

  useEffect(() => {
    if (!shouldFocusAnswerInput({ view: "practice", hasEvaluation: Boolean(evaluation), finished })) return;
    const frame = window.requestAnimationFrame(() => answerInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [index, evaluation, finished]);

  function toggleVoiceAnswer() {
    if (micActive) {
      micRef.current?.stop();
      setMicActive(false);
      return;
    }
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as
      | (new () => {
          lang: string;
          interimResults: boolean;
          onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
          onerror: (() => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
        })
      | undefined;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = current.direction === "zh2en" ? "en-US" : "zh-CN";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const text = e.results?.[0]?.[0]?.transcript?.trim();
      if (text) replacePractice({ ...practice, answer: answer ? `${answer} ${text}` : text });
    };
    rec.onerror = () => setMicActive(false);
    rec.onend = () => setMicActive(false);
    micRef.current = rec;
    setMicActive(true);
    rec.start();
  }

  function onAnswerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || busy || evaluation || !answer.trim()) return;
    event.preventDefault();
    void submit();
  }

  if (finished) {
    return (
      <div className="container-focus pb-8">
        <PracticeCompletedCard
          c={c}
          total={questions.length}
          accepted={accepted}
          tags={tags}
          attempts={attempts}
          onRestart={() => restart()}
          onWrongBook={() => navigate("/wrongbook")}
        />
      </div>
    );
  }

  const prompt = current.direction === "en2zh" ? current.sentence.en : current.sentence.zh;

  return (
    <div className="container-focus space-y-2.5 sm:space-y-4 pb-8 zen-page-enter">
      {/* Slim Top Control Bar */}
      <div
        className="mx-auto flex w-full max-w-[720px] flex-wrap items-center justify-between gap-2 rounded-2xl border px-2.5 py-2 sm:px-3.5"
        style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
      >
        <div
          role="tablist"
          aria-label="翻译方向模式"
          className="flex items-center gap-1 rounded-xl p-0.5"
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
                  if (id === directionMode || !confirmRestart(attempts.length > 0 || answer.trim().length > 0)) return;
                  setDirectionMode(id);
                  restart(id, sourceFilter);
                }}
                className="rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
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

        <div className="flex items-center gap-2 ml-auto">
          <select
            value={sourceFilter}
            onChange={(e) => {
              const s = e.target.value as PracticeSourceFilter;
              if (s === sourceFilter || !confirmRestart(attempts.length > 0 || answer.trim().length > 0)) return;
              setSourceFilter(s);
              restart(directionMode, s);
            }}
            className="h-7 sm:h-8 rounded-lg border px-2 text-xs font-medium outline-none"
            style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg }}
            aria-label="选择语料来源"
          >
            <option value="smart">智能调度</option>
            <option value="chunks">语块本优先</option>
            <option value="builtin">内置句库</option>
          </select>
          <span
            className="rounded-lg px-2 py-1 text-xs font-semibold zen-tnum shrink-0"
            style={{ background: c.inputBg, color: c.accent }}
          >
            {index + 1}/{questions.length}
          </span>
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2.5 sm:gap-3.5">
        <div
          data-testid="translation-prompt"
          className="relative overflow-hidden rounded-2xl border px-3.5 py-3 sm:px-6 sm:py-5 text-center"
          style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
        >
          <div className="mb-1.5 flex items-center justify-center gap-2">
            <span className="text-[11px] font-semibold tracking-[0.14em]" style={{ color: c.accent }}>
              {current.direction === "en2zh" ? "EN → ZH" : "ZH → EN"}
            </span>
            {current.kind === "review" && (
              <span className="rounded-md px-1.5 py-0.5 text-[11px] font-medium" style={{ background: c.accentDim, color: c.accent }}>
                复习
              </span>
            )}
            {current.kind === "review" && current.previousIssues.length > 0 && (
              <span className="text-[11px] truncate" style={{ color: c.fgMuted }}>
                · {current.previousIssues.map((item) => ERROR_LABELS[item.category]).join("、")}
              </span>
            )}
          </div>
          <p data-testid="translation-prompt-text" className="mx-auto w-full break-words text-base sm:text-xl font-semibold leading-snug" style={{ color: c.fg }}>
            {prompt}
          </p>
        </div>

        {!evaluation ? (
          <>
            <div className="w-full rounded-2xl border p-3 sm:p-4 md:p-5 zen-card" style={{ borderColor: "var(--border-subtle)" }}>
              {/* Top Action Bar inside Input Box so mobile keyboard never covers Submit / Mic */}
              <div className="mb-2 flex items-center justify-between gap-2">
                <label htmlFor="translation-answer" className="text-xs sm:text-sm font-semibold" style={{ color: c.fg }}>
                  你的译文
                </label>
                <div className="flex items-center gap-1.5">
                  {hasSpeech && (
                    <button
                      type="button"
                      onClick={toggleVoiceAnswer}
                      className="inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-medium cursor-pointer transition-colors"
                      style={
                        micActive
                          ? { background: c.dangerDim, color: c.danger }
                          : { background: c.inputBg, color: c.fgSub, border: `1px solid ${c.borderSub}` }
                      }
                      aria-label={micActive ? "停止口译录音" : "语音口译输入"}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                        <path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3M8 22h8" />
                      </svg>
                      <span>{micActive ? "停止" : "语音"}</span>
                    </button>
                  )}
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
                placeholder={hasSpeech ? "在此输入译文，或点右上角「语音」口译输入…" : "在这里输入你的译文…"}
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
                {index === questions.length - 1 ? "完成练习" : "下一题"}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
