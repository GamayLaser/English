import { mobileAnswerLayout, useTranslationDock } from "../features/english/useTranslationDock";
import { useCadenceDismiss } from "../features/navigation/cadenceBackStack";
import { useVisit } from "../features/navigation/studyHistory";
import { captureLearningOwner, isLearningOwnerCurrent, recordLearningAssessment } from "../features/learning/learningStore";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { planTargetDifficulty, tagsFromTranslationErrors, type AdaptivePreference } from "@shared/adaptiveDifficulty";
import type { GeneratedExercise } from "@shared/aiExercise";
import AdaptivePanel from "../features/adaptive/AdaptivePanel";
import { buildGenerateRequest, loadAbilityProfile, loadAdaptivePreference, loadCurrentExercise, NEEDS_REVIEW_SCORE, recordAdaptiveAttempt, saveAdaptivePreference, saveCurrentExercise } from "../features/adaptive/adaptiveStore";
import { requestAiExercise } from "../features/adaptive/aiExerciseClient";
import { Link, useSearchParams } from "react-router";
import type { VocabEntry } from "@shared/schemas";
import { AutoAdvance, DiffFeedbackCard } from "../components/english/DiffFeedbackCard";
import { EnglishButton, EnglishEmptyState, EnglishPageHeader, EnglishSegmentedTabs } from "../components/english/EnglishUi";
import { Button, Card, Modal, ZenCheckbox } from "../components/ui";
import { loadUserChunks } from "../features/chunks/chunksStore";
import { loadAiSettings } from "../features/english/aiSettings";
import { evaluateTranslation } from "../features/english/deepseekEvaluator";
import { recordSentenceAttempt } from "../features/english/learningStats";
import { AUTO_ADVANCE_MS, shouldAutoAdvance, shouldFocusAnswerInput } from "../features/english/practiceFlow";
import { createWrongBookSet, type PracticeDirectionMode } from "../features/english/practiceScheduler";
import { loadSentenceLibrary } from "../features/english/sentenceLibrary";
import {
  buildTranslationQuestionBatch,
  normalizeTranslationSourceFilter,
  sentenceDifficulty,
  type TranslationSourceFilter,
} from "../features/english/translationBatch";
import {
  clearTranslationPracticeSession,
  loadTranslationPracticeSession,
  loadWrongBook,
  saveSchedulerHistory,
  saveTranslationPracticeSession,
  upsertWrongBookItem,
  type TranslationPracticeSession,
  type TranslationOptions,
} from "../features/english/storage";
import { loadCategoryEntries, loadVocabProgress, saveVocabMastered } from "../features/vocab/vocabStore";
import { workspaceStorage } from "../features/persistence/privateWorkspaceStore";
import { hydrateSentenceQuestions, toPracticeSentence } from "../features/vocab/sentenceTranslations";
import type { Evaluation, PracticeQuestion, Sentence } from "../features/english/types";
import type { ThemeColors } from "../types";

const AI_QUESTION_PREFIX = "ai-";
const TRANSLATION_PROMPT_TEXT_CLASS = "translation-prompt-text font-bold tracking-tight";
const TRANSLATION_ANSWER_TEXT_CLASS = "translation-answer-text font-semibold tracking-tight";

function questionFromExercise(exercise: GeneratedExercise): PracticeQuestion {
  const zh2en = exercise.direction === "zh2en";
  return {
    sentence: { id: AI_QUESTION_PREFIX + exercise.id, en: zh2en ? exercise.reference : exercise.prompt, zh: zh2en ? exercise.prompt : exercise.reference, source: "imported" },
    direction: exercise.direction,
    kind: "fresh",
    previousIssues: [],
  };
}

const TRANSLATION_RESET_FLAG = "english:translation-reset-v3";
const SEEN_SENTENCES_KEY = "english:translation-seen-ids-v3";

function loadSeenSentenceIds(): Set<string> {
  try {
    const raw = JSON.parse(workspaceStorage.getItem(SEEN_SENTENCES_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function recordSeenSentenceId(id: string) {
  const seen = loadSeenSentenceIds();
  seen.add(id);
  const arr = [...seen];
  if (arr.length > 9500) arr.splice(0, arr.length - 9500);
  workspaceStorage.setItem(SEEN_SENTENCES_KEY, JSON.stringify(arr));
}

function resetLegacyTranslationStateOnce() {
  if (typeof window === "undefined") return;
  if (workspaceStorage.getItem(TRANSLATION_RESET_FLAG)) return;
  clearTranslationPracticeSession();
  saveSchedulerHistory({ groupsCreated: 0, reviewsAssigned: 0 });
  workspaceStorage.removeItem(SEEN_SENTENCES_KEY);
  workspaceStorage.setItem(TRANSLATION_RESET_FLAG, "1");
}

function createSession(
  directionMode: PracticeDirectionMode = "en2zh",
  sourceFilter: TranslationSourceFilter = "wrongbook",
  sentencePool?: Sentence[],
  sentenceEntries: VocabEntry[] = [],
): TranslationPracticeSession {
  return {
    questions: buildTranslationQuestionBatch(
      directionMode,
      sourceFilter,
      sentencePool ?? loadSentenceLibrary(),
      sentenceEntries,
      loadSeenSentenceIds(),
    ),
    index: 0,
    answer: "",
    attempts: [],
    evaluation: null,
  };
}

function loadOrCreateSession(): TranslationPracticeSession {
  resetLegacyTranslationStateOnce();
  const session = loadTranslationPracticeSession();
  if (session && session.index < session.questions.length) return session;
  if (session?.options && !session.questions.length) {
    const { aiMode, directionMode, sourceFilter } = session.options;
    return aiMode ? session : { ...session, questions: createSession(directionMode, sourceFilter).questions };
  }
  clearTranslationPracticeSession();
  return createSession("en2zh", loadWrongBook().some(item => item.lastVerdict !== "acceptable") ? "wrongbook" : "adaptive");
}

function restoreOptions(session: TranslationPracticeSession): TranslationOptions {
  const question = session.questions[session.index];
  const source = question?.sentence.id.startsWith("chunk:") ? "chunks" : question?.kind === "review" ? "wrongbook" : "adaptive";
  const mixed = session.questions.some(q => q.direction !== question?.direction);
  return session.options ?? {
    directionMode: mixed ? "mixed" : question?.direction ?? "en2zh",
    sourceFilter: source,
    aiMode: question?.kind === "fresh" && question.sentence.id.startsWith(AI_QUESTION_PREFIX),
    showHint: false,
    autoAdvance: !mobileAnswerLayout(),
  };
}

export default function TranslationPage({ c }: { c: ThemeColors }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const wrongIdParam = searchParams.get("wrongId");
  const sourceParam = searchParams.get("source");
  const [practice, setPractice] = useState(() => {
    const session = loadOrCreateSession();
    return { ...session, options: restoreOptions(session) };
  });
  const { questions, index, answer, evaluation, attempts } = practice;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [holdAdvance, setHoldAdvance] = useState(false);
  const { directionMode, sourceFilter, aiMode, showHint, autoAdvance } = practice.options;
  const [draft, setDraft] = useState<TranslationOptions | null>(null);
  const settingsOpen = draft !== null;
  const [answerFocused, setAnswerFocused] = useState(false);
  const pendingRequest = useRef<AbortController | null>(null);
  useEffect(() => () => pendingRequest.current?.abort(), []);
  useEffect(() => { saveTranslationPracticeSession(practice); }, [practice]);
  const [sentencePool, setSentencePool] = useState<Sentence[]>(() => loadSentenceLibrary());
  const [sentenceEntries, setSentenceEntries] = useState<VocabEntry[]>([]);
  const answerInputRef = useRef<HTMLTextAreaElement>(null);
  const exerciseRef = useRef<HTMLDivElement>(null);
  const current = questions[index];
  const editing = answerFocused && !evaluation && Boolean(current);
  useTranslationDock(exerciseRef, editing);
  useCadenceDismiss(editing && mobileAnswerLayout(), () => answerInputRef.current?.blur());
  const [aiExercise, setAiExercise] = useState<GeneratedExercise | null>(() => loadCurrentExercise("translation"));
  const [aiPreference, setAiPreference] = useState<AdaptivePreference>(loadAdaptivePreference);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const aiProfile = useMemo(() => loadAbilityProfile("translation"), [aiMode, attempts]);
  const aiPlan = useMemo(() => planTargetDifficulty(aiProfile, aiPreference), [aiProfile, aiPreference]);
  const activeAiExercise = aiMode && aiExercise && current?.sentence.id === AI_QUESTION_PREFIX + aiExercise.id ? aiExercise : null;
  const entryMap = useMemo(() => new Map(sentenceEntries.map((entry) => [entry.id, entry])), [sentenceEntries]);
  const currentDifficulty = useMemo(() => {
    if (!current || activeAiExercise) return null;
    return sentenceDifficulty(current.sentence, entryMap);
  }, [current, activeAiExercise, entryMap]);
  useVisit("/practice", "翻译", "");
  useStudyActivity({ module: "translation", contentId: current?.sentence.id ?? "", title: current?.sentence.en ?? "", enabled: !evaluation && Boolean(answer.trim()) });

  useEffect(() => {
    let active = true;
    loadCategoryEntries("sentences")
      .then((entries) => {
        if (!active || !entries.length) return;
        const mapped = entries.map(toPracticeSentence).filter((item): item is Sentence => item !== null);
        if (!mapped.length) return;
        setSentenceEntries(entries);
        setSentencePool(mapped);
        if (pendingRequest.current || (answerInputRef.current && document.activeElement === answerInputRef.current && mobileAnswerLayout())) return;
        setPractice((prev) => {
          if (prev.options.aiMode || prev.answer || prev.evaluation) return prev;
          const { directionMode, sourceFilter } = prev.options;
          const fallback = sourceFilter === "adaptive" && prev.questions.every(q => q.sentence.id.startsWith("greetings-"));
          const pending = fallback ? [] : hydrateSentenceQuestions(prev.questions.slice(prev.index), entries, loadUserChunks());
          if (!pending.length) {
            const fresh = createSession(directionMode, sourceFilter, mapped, entries);
            return { ...prev, questions: fresh.questions, index: 0 };
          }
          return { ...prev, questions: [...prev.questions.slice(0, prev.index), ...pending] };
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!wrongIdParam && sourceParam !== "wrongbook") return;
    pendingRequest.current?.abort();
    const items = loadWrongBook();
    const target = items.find(item => item.sentence.id === wrongIdParam);
    const mode = target?.latestAttempt?.question.direction ?? directionMode;
    const review = createWrongBookSet(items.filter(item => item !== target && item.lastVerdict !== "acceptable"), mode);
    if (target) review.unshift({
      sentence: target.sentence,
      kind: "review",
      direction: target.latestAttempt?.question.direction ?? (mode === "mixed" ? "zh2en" : mode),
      previousIssues: target.latestAttempt?.evaluation.issues ?? [],
    });
    setPractice(prev => ({
      options: { ...prev.options, directionMode: mode, sourceFilter: "wrongbook", aiMode: false },
      questions: hydrateSentenceQuestions(review, sentenceEntries, loadUserChunks()),
      index: 0, answer: "", attempts: [], evaluation: null,
    }));
    setMessage("");
    setSearchParams({}, { replace: true });
  }, [wrongIdParam, sourceParam]);

  async function submit() {
    if (!current || pendingRequest.current || evaluation) return;
    const settings = loadAiSettings();
    if (!answer.trim()) {
      setMessage("请输入翻译后再提交。");
      return;
    }
    const controller = new AbortController();
    pendingRequest.current = controller;
    setBusy(true);
    setMessage("");
    const owner = captureLearningOwner();
    try {
      const result: Evaluation = await evaluateTranslation({ settings, question: current, answer, rubric: activeAiExercise?.rubric, signal: controller.signal });
      if (controller.signal.aborted || !isLearningOwnerCurrent(owner)) return;
      const attempt = { question: current, answer, evaluation: result, completedAt: Date.now(), learningEventId: crypto.randomUUID() };
      recordLearningAssessment({ id: attempt.learningEventId, module: "translation", contentId: current.sentence.id, title: current.sentence.en,
        occurredAt: attempt.completedAt, score: result.score, verdict: result.verdict, details: { prompt: current.direction === "en2zh" ? current.sentence.en : current.sentence.zh, answer, feedback: result.feedback, kind: current.kind } }, owner);
      setPractice({ ...practice, answeredCount: (practice.answeredCount ?? attempts.length) + 1, attempts: [...attempts, attempt].slice(-50), evaluation: result });
      recordSentenceAttempt(current.sentence.id, result.score, attempt.completedAt);
      recordSeenSentenceId(current.sentence.id);
      const outsideVocabulary = current.sentence.id.startsWith("chunk:") || current.sentence.id.startsWith(AI_QUESTION_PREFIX);
      if (activeAiExercise) {
        const weakTags = tagsFromTranslationErrors(result.errorTags);
        recordAdaptiveAttempt({
          id: activeAiExercise.id, type: "translation", direction: activeAiExercise.direction, title: activeAiExercise.title, prompt: activeAiExercise.prompt,
          reference: activeAiExercise.reference, difficulty: activeAiExercise.difficulty, score: result.score, verdict: result.verdict, weakTags,
          knowledgePoints: activeAiExercise.knowledgePoints, answer, feedback: result.feedback, needsReview: result.verdict === "needs_improvement" || result.score < NEEDS_REVIEW_SCORE,
          learningEventId: attempt.learningEventId, at: attempt.completedAt, exercise: activeAiExercise,
        });
      }
      if (result.verdict === "acceptable" && result.score >= 100 && !outsideVocabulary) {
        const vocabProgress = loadVocabProgress();
        if (!vocabProgress.mastered.has(current.sentence.id)) {
          const nextMastered = new Set(vocabProgress.mastered);
          nextMastered.add(current.sentence.id);
          saveVocabMastered(nextMastered);
        }
      }
      if (result.verdict === "needs_improvement" || loadWrongBook().some(item => item.sentence.id === current.sentence.id)) {
        upsertWrongBookItem(attempt);
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "模型请求失败，请重试。");
    } finally {
      pendingRequest.current = null;
      setBusy(false);
    }
  }

  async function generateAiQuestion() {
    if (pendingRequest.current) return;
    if (!evaluation && answer.trim() && !window.confirm("换题会清空当前译文，确定换题吗？")) return;
    const controller = new AbortController();
    pendingRequest.current = controller;
    const owner = captureLearningOwner();
    setAiBusy(true);
    setAiError("");
    try {
      const direction = directionMode === "mixed" ? (current?.direction === "zh2en" ? "en2zh" : "zh2en") : directionMode;
      const { request } = buildGenerateRequest("translation", direction, aiPreference);
      if (activeAiExercise) {
        request.recentPrompts = [...new Set([activeAiExercise.prompt.slice(0, 240), ...(request.recentPrompts ?? [])])].slice(0, 12);
      }
      const exercise = await requestAiExercise(request, fetch, controller.signal);
      if (controller.signal.aborted || !isLearningOwnerCurrent(owner)) return;
      if (exercise.type !== "translation" || exercise.direction !== direction) throw new Error("出题方向不符，请重新生成。");
      saveCurrentExercise("translation", exercise);
      setAiExercise(exercise);
      setPractice({ ...practice, questions: [questionFromExercise(exercise)], index: 0, answer: "", evaluation: null });
      setMessage("");
    } catch (error) {
      if (!controller.signal.aborted) setAiError(error instanceof Error ? error.message : "AI 出题失败，请稍后重试");
    } finally {
      pendingRequest.current = null;
      setAiBusy(false);
    }
  }

  function applySettings() {
    if (!draft || pendingRequest.current) return;
    const changed = draft.directionMode !== directionMode || draft.sourceFilter !== sourceFilter || draft.aiMode !== aiMode;
    if (changed && !evaluation && answer.trim() && !window.confirm("切换练习会清空当前译文，确定切换吗？")) return;
    if (changed) {
      const questions = draft.aiMode ? [] : createSession(draft.directionMode, draft.sourceFilter, sentencePool, sentenceEntries).questions;
      setPractice({ ...practice, options: draft, questions, index: 0, answer: "", evaluation: null });
      setMessage("");
      setAiError("");
    } else {
      setPractice({ ...practice, options: draft });
    }
    setDraft(null);
  }

  function next() {
    if (aiMode) {
      void generateAiQuestion();
      return;
    }
    if (index + 1 >= questions.length) {
      const nextBatch = buildTranslationQuestionBatch(directionMode, sourceFilter, sentencePool, sentenceEntries, loadSeenSentenceIds());
      setPractice({
        ...practice,
        questions: nextBatch,
        index: 0,
        answer: "",
        evaluation: null,
      });
    } else {
      setPractice({ ...practice, index: index + 1, answer: "", evaluation: null });
    }
    setMessage("");
  }

  useEffect(() => {
    const panel = exerciseRef.current;
    if (!panel || !mobileAnswerLayout()) return;
    const target = evaluation ? panel.querySelector(".translation-feedback-scroll") : panel;
    if (!target) return;
    const { top } = target.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight * 0.6) target.scrollIntoView({ block: "start" });
  }, [current?.sentence.id, evaluation, index]);

  useEffect(() => {
    setHoldAdvance(false);
    if (evaluation || !current) setAnswerFocused(false);
  }, [current?.sentence.id, index, evaluation]);

  useEffect(() => {
    if (!evaluation || !autoAdvance || settingsOpen || holdAdvance || aiMode || !shouldAutoAdvance(evaluation.verdict)) return;
    const timer = window.setTimeout(next, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [evaluation, index, holdAdvance, aiMode, autoAdvance, settingsOpen, sentenceEntries]);

  useEffect(() => {
    if (settingsOpen || mobileAnswerLayout() || !shouldFocusAnswerInput({ view: "practice", hasEvaluation: Boolean(evaluation), finished: false })) return;
    const frame = window.requestAnimationFrame(() => answerInputRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [index, evaluation, current?.sentence.id, settingsOpen]);

  useLayoutEffect(() => {
    const el = answerInputRef.current;
    if (CSS.supports("field-sizing", "content")) return;
    if (!el) return;
    if (answerFocused && mobileAnswerLayout()) {
      el.style.height = "100%";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [answer, index, evaluation, answerFocused]);

  function onAnswerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || busy || evaluation || !answer.trim()) return;
    event.preventDefault();
    void submit();
  }

  const emptyPracticeHint =
    sourceFilter === "chunks"
      ? { title: "还没有可练的收藏", description: "请选择同时有英文和中文释义、尚未掌握的收藏，也可以改选「自适应刷句」。" }
      : sourceFilter === "wrongbook"
        ? { title: "暂时没有待复习的错题", description: "提交需要改进的翻译后会自动收录；也可以先用「自适应刷句」按难度练句库。" }
        : { title: "暂时没有合适的题目", description: "请稍后重试，或切换其他出题方式。" };

  const settingsTrigger = (
    <Button
      type="button"
      variant="secondary"
      c={c}
      aria-haspopup="dialog"
      aria-expanded={settingsOpen}
      disabled={busy || aiBusy}
      onClick={() => setDraft(practice.options)}
      className="!h-9 !min-h-0 !rounded-xl !px-3 !text-xs font-semibold"
    >
      设置
    </Button>
  );

  const prompt = current ? (current.direction === "en2zh" ? current.sentence.en : current.sentence.zh) : "";

  return (
    <div className="container-page flex flex-col gap-3 pb-8 sm:gap-4">
      <EnglishPageHeader
        c={c}
        title="翻译"
        aside={
          <div className="flex items-center gap-2">
            {current && (
              <span
                className="inline-flex h-9 items-center justify-center rounded-xl px-3 text-xs font-semibold zen-tnum"
                style={{ background: c.inputBg, color: c.accent }}
              >
                已答 {practice.answeredCount ?? attempts.length} 题
              </span>
            )}
            {settingsTrigger}
          </div>
        }
      />

      {aiMode && (
          <AdaptivePanel
            c={c}
            profile={aiProfile}
            plan={aiPlan}
            preference={aiPreference}
            exercise={activeAiExercise}
            busy={aiBusy || busy}
            error={aiError}
            onPreference={(value) => { setAiPreference(value); saveAdaptivePreference(value); }}
            onGenerate={() => void generateAiQuestion()}
          />
      )}
      {!current ? (
        !aiMode && (
          <EnglishEmptyState
            c={c}
            title={emptyPracticeHint.title}
            description={emptyPracticeHint.description}
            action={
              sourceFilter === "chunks" ? (
                <Link to="/chunks">
                  <EnglishButton c={c} variant="primary">去个人收藏</EnglishButton>
                </Link>
              ) : sourceFilter === "wrongbook" ? (
                <EnglishButton c={c} variant="primary" onClick={() => {
                  const options: TranslationOptions = { ...practice.options, sourceFilter: "adaptive" };
                  setPractice({ ...practice, options, questions: createSession(directionMode, "adaptive", sentencePool, sentenceEntries).questions, index: 0 });
                }}>继续练习新句</EnglishButton>
              ) : undefined
            }
          />
        )
      ) : (
      <div className="w-full">
        <div ref={exerciseRef} className="translation-exercise flex min-w-0 flex-col gap-3 sm:gap-4">
        <Card
          c={c}
          data-testid="translation-prompt"
          className="translation-question relative z-0"
          data-long={prompt.length > (current.direction === "en2zh" ? 90 : 44) || undefined}
        >
          <div className="translation-question-body flex flex-col justify-center px-4 py-5 text-center sm:px-8 sm:py-8">
            <div className="mb-2 flex flex-wrap items-center justify-center gap-2">
              <span className="text-xs font-semibold tracking-[0.14em]" style={{ color: c.accent }}>
                {current.direction === "en2zh" ? "EN → ZH" : "ZH → EN"}
              </span>
              {current.kind === "review" && (
                <span className="rounded-md px-1.5 py-0.5 text-xs font-medium" style={{ background: c.accentDim, color: c.accent }}>
                  {sourceFilter === "chunks" ? "个人收藏" : "错题复习"}
                </span>
              )}
              {activeAiExercise && (
                <span className="rounded-md px-1.5 py-0.5 text-xs font-medium zen-tnum" style={{ background: c.accentDim, color: c.accent }} title={activeAiExercise.difficultyExplanation.join("；")}>
                  AI · 难度 {activeAiExercise.difficulty}
                </span>
              )}
              {currentDifficulty != null && !activeAiExercise && (
                <span className="rounded-md px-1.5 py-0.5 text-xs font-medium zen-tnum" style={{ background: c.accentDim, color: c.accent }}>
                  难度 {currentDifficulty}
                </span>
              )}
            </div>
            <p
              data-testid="translation-prompt-text"
              className={`mx-auto w-full break-words ${TRANSLATION_PROMPT_TEXT_CLASS}`}
              style={{ color: c.fg }}
            >
              {prompt}
            </p>
            {showHint && activeAiExercise?.hint && !evaluation && (
              <p className="mt-3 text-xs" style={{ color: c.fgMuted }}>提示：{activeAiExercise.hint}</p>
            )}
          </div>
        </Card>

        {/* 作答与反馈：聚焦时整列贴在输入法上方，译文卡片底边抵住键盘 */}
        <div className={`translation-answer-pane flex min-h-0 flex-col gap-3 sm:gap-4 ${evaluation ? "relative z-10" : ""}`}>
          {!evaluation ? (
            <>
              <Card c={c} className="translation-entry min-h-0 overflow-hidden">
                <div className="translation-editor flex min-h-0 flex-1 flex-col p-3 sm:p-5">
                  <div className="translation-label mb-2 flex items-center justify-between gap-2">
                    <label htmlFor="translation-answer" className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>
                      你的译文
                    </label>
                    <span className="hidden lg:block text-[11px] zen-tnum" style={{ color: c.fgMuted }}>
                      Enter 提交 · Shift+Enter 换行
                    </span>
                  </div>
                  <div
                    onClick={() => answerInputRef.current?.focus({ preventScroll: true })}
                    className="translation-field flex min-h-[88px] w-full flex-1 cursor-text items-center justify-center rounded-2xl border px-4 py-3 transition-all focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-primary)]/20"
                    style={{
                      background: c.bg,
                      borderColor: c.borderSub,
                      boxShadow: "inset 0 1px 2px rgba(0, 0, 0, 0.04)",
                    }}
                  >
                    <textarea
                      id="translation-answer"
                      data-testid="translation-answer"
                      aria-label="你的翻译"
                      rows={1}
                      enterKeyHint="done"
                      ref={answerInputRef}
                      value={answer}
                      readOnly={busy || aiBusy}
                      onChange={(event) => {
                        if (message) setMessage("");
                        setPractice({ ...practice, answer: event.target.value });
                      }}
                      onFocus={() => setAnswerFocused(true)}
                      onBlur={() => setAnswerFocused(false)}
                      onKeyDown={onAnswerKeyDown}
                      placeholder="在这里输入你的译文…"
                      className={`w-full resize-none overflow-y-auto bg-transparent text-center outline-none placeholder:font-normal placeholder:opacity-45 ${TRANSLATION_ANSWER_TEXT_CLASS}`}
                      style={{ color: c.fg, caretColor: c.accent }}
                    />
                  </div>
                  <div className="translation-actions mt-4 flex items-center justify-between gap-3">
                    <button type="button" className="dismiss-keyboard hidden min-h-10 shrink-0 px-2 text-xs text-muted-fg"
                      onMouseDown={event => event.preventDefault()} onClick={() => answerInputRef.current?.blur()}>收起键盘</button>
                    <p role="status" className="min-w-0 text-xs [overflow-wrap:anywhere]" style={{ color: message ? c.danger : c.fgMuted }}>
                      {message || ""}
                    </p>
                    <Button
                      type="button"
                      variant="primary"
                      c={c}
                      aria-label="提交翻译"
                      onMouseDown={event => event.preventDefault()}
                      disabled={busy || aiBusy || !answer.trim()}
                      onClick={() => void submit()}
                      className="shrink-0 font-semibold px-5"
                    >
                      {busy ? "提交中…" : "提交译文"}
                    </Button>
                  </div>
                </div>
              </Card>
            </>
          ) : (
            <>
              <div className="translation-feedback-scroll" aria-live="polite">
                <DiffFeedbackCard englishSource={current.direction === "en2zh" ? prompt : undefined} c={c} answer={answer} evaluation={evaluation} answerTextClassName={TRANSLATION_ANSWER_TEXT_CLASS} />
              </div>
              {autoAdvance && shouldAutoAdvance(evaluation.verdict) && !holdAdvance && !aiMode ? (
                <AutoAdvance c={c} onStay={() => setHoldAdvance(true)} />
              ) : (
                <Button type="button" variant="primary" c={c} className="self-center" disabled={aiBusy} onClick={next}>
                  {aiMode ? (aiBusy ? "正在出题…" : "下一道 AI 题") : "下一题"}
                </Button>
              )}
            </>
          )}
        </div>
        </div>
      </div>
      )}

      {draft && <Modal c={c} open={settingsOpen} onClose={() => setDraft(null)} label="翻译设置" maxWidthClassName="max-w-md">
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base font-semibold" style={{ color: c.fg, fontFamily: "var(--font-serif)" }}>翻译设置</h3>
            <Button type="button" variant="ghost" c={c} className="!min-h-0 !h-9 !px-2 text-sm" onClick={applySettings}>完成</Button>
          </div>

          <section className="space-y-2">
            <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>翻译方向</p>
            <EnglishSegmentedTabs
              c={c}
              ariaLabel="翻译方向模式"
              value={draft.directionMode}
              onChange={(next) => setDraft({ ...draft, directionMode: next as PracticeDirectionMode })}
              tabs={[
                { id: "zh2en", label: "汉译英" },
                { id: "en2zh", label: "英译汉" },
                { id: "mixed", label: "混合" },
              ]}
            />
          </section>

          <section className="space-y-2">
            <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>出题方式</p>
            <EnglishSegmentedTabs c={c} ariaLabel="出题方式" value={draft.aiMode ? "ai" : "manual"}
              tabs={[{id:"ai",label:"AI 出题"},{id:"manual",label:"自选"}]}
              onChange={(value) => setDraft({ ...draft, aiMode: value === "ai" })} />
            {!draft.aiMode && (
              <EnglishSegmentedTabs
                c={c}
                ariaLabel="语料来源"
                value={draft.sourceFilter}
                onChange={(value) => setDraft({ ...draft, sourceFilter: normalizeTranslationSourceFilter(value) })}
                tabs={[
                  { id: "wrongbook", label: "错题巩固" },
                  { id: "chunks", label: "专练收藏" },
                  { id: "adaptive", label: "自适应刷句" },
                ]}
              />
            )}
          </section>

          <section className="space-y-2">
            <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>练习偏好</p>
            {draft.aiMode ? <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 cursor-pointer" style={{ background: c.inputBg }}>
              <span className="text-sm" style={{ color: c.fg }}>显示提示</span>
              <ZenCheckbox checked={draft.showHint} aria-label="显示提示" onChange={showHint => setDraft({ ...draft, showHint })} />
            </label> : <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 cursor-pointer" style={{ background: c.inputBg }}>
              <span className="text-sm" style={{ color: c.fg }}>答对后 2 秒自动进入下一题</span>
              <ZenCheckbox checked={draft.autoAdvance} aria-label="自动下一题" onChange={autoAdvance => setDraft({ ...draft, autoAdvance })} />
            </label>}
          </section>
        </div>
      </Modal>}
    </div>
  );
}
