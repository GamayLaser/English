import { useVisit } from "../features/navigation/studyHistory";
import { captureLearningOwner, isLearningOwnerCurrent, recordLearningAssessment } from "../features/learning/learningStore";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { useEffect, useMemo, useRef, useState } from "react";
import { planTargetDifficulty, tagsFromTranslationErrors, type AdaptivePreference } from "@shared/adaptiveDifficulty";
import type { GeneratedExercise } from "@shared/aiExercise";
import AdaptivePanel from "../features/adaptive/AdaptivePanel";
import { buildGenerateRequest, loadAbilityProfile, loadAdaptivePreference, loadCurrentExercise, NEEDS_REVIEW_SCORE, recordAdaptiveAttempt, saveAdaptivePreference, saveCurrentExercise } from "../features/adaptive/adaptiveStore";
import { requestAiExercise } from "../features/adaptive/aiExerciseClient";
import { useSearchParams } from "react-router";
import type { VocabEntry } from "@shared/schemas";
import { AutoAdvance, DiffFeedbackCard } from "../components/english/DiffFeedbackCard";
import { EnglishPageHeader, EnglishSegmentedTabs } from "../components/english/EnglishUi";
import { ERROR_LABELS } from "../components/english/RadarScoreCard";
import { Button, Card, Modal, SelectDropdown, ZenCheckbox } from "../components/ui";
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
import { loadCategoryEntries, loadVocabProgress, saveVocabMastered } from "../features/vocab/vocabStore";
import { workspaceStorage } from "../features/persistence/privateWorkspaceStore";
import { hydrateLegacySentenceChunks, hydrateSentenceQuestions, toPracticeSentence } from "../features/vocab/sentenceTranslations";
import type { Evaluation, PracticeQuestion, Sentence } from "../features/english/types";
import type { ThemeColors } from "../types";

type PracticeSourceFilter = "smart" | "chunks" | "random";

const AI_QUESTION_PREFIX = "ai-";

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

function buildQuestionBatch(
  directionMode: PracticeDirectionMode = "en2zh",
  sourceFilter: PracticeSourceFilter = "smart",
  sentencePool: Sentence[] = loadSentenceLibrary(),
  sentenceEntries: VocabEntry[] = [],
) {
  const seen = loadSeenSentenceIds();
  const hasZhPool = sentencePool.filter((s) => Boolean(s.zh?.trim()));
  const basePool = directionMode === "en2zh" ? sentencePool : hasZhPool.length > 0 ? hasZhPool : loadSentenceLibrary();
  const unseenPool = basePool.filter((s) => !seen.has(s.id));
  const activePool = unseenPool.length >= 20 ? unseenPool : basePool;

  const history = loadSchedulerHistory();
  const baseQuestions = createPracticeSet({
    library: activePool,
    wrongBook: sourceFilter === "random" ? [] : loadWrongBook(),
    ...history,
    directionMode,
  });

  const chunkQuestions: PracticeQuestion[] = hydrateLegacySentenceChunks(loadUserChunks(), sentenceEntries)
    .filter((ch) => !ch.mastered && ch.en.trim() && (directionMode === "en2zh" || ch.zh.trim()))
    .slice(0, sourceFilter === "chunks" ? 20 : 3)
    .map((ch, idx) => ({
      sentence: { id: `chunk:${ch.id}`, en: ch.en, zh: ch.zh || ch.en, source: "imported" },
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

function createSession(
  directionMode: PracticeDirectionMode = "en2zh",
  sourceFilter: PracticeSourceFilter = "smart",
  sentencePool?: Sentence[],
  sentenceEntries: VocabEntry[] = [],
): TranslationPracticeSession {
  return { questions: buildQuestionBatch(directionMode, sourceFilter, sentencePool, sentenceEntries), index: 0, answer: "", attempts: [], evaluation: null };
}

function loadOrCreateSession(): TranslationPracticeSession {
  resetLegacyTranslationStateOnce();
  const session = loadTranslationPracticeSession();
  if (session && session.questions.length > 0 && session.index < session.questions.length) return session;
  clearTranslationPracticeSession();
  return createSession("en2zh", "smart");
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
  const [directionMode, setDirectionMode] = useState<PracticeDirectionMode>("en2zh");
  const [showHint, setShowHint] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<PracticeSourceFilter>("smart");
  const [sentencePool, setSentencePool] = useState<Sentence[]>(() => loadSentenceLibrary());
  const [sentenceEntries, setSentenceEntries] = useState<VocabEntry[]>([]);
  const answerInputRef = useRef<HTMLTextAreaElement>(null);
  const exerciseRef = useRef<HTMLDivElement>(null);
  const current = questions[index];
  const [aiMode, setAiMode] = useState(() => Boolean(current?.sentence.id.startsWith(AI_QUESTION_PREFIX)));
  const [aiExercise, setAiExercise] = useState<GeneratedExercise | null>(() => loadCurrentExercise("translation"));
  const [aiPreference, setAiPreference] = useState<AdaptivePreference>(loadAdaptivePreference);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiVersion, setAiVersion] = useState(0);
  const aiProfile = useMemo(() => loadAbilityProfile("translation"), [aiMode, aiVersion]);
  const aiPlan = useMemo(() => planTargetDifficulty(aiProfile, aiPreference), [aiProfile, aiPreference]);
  const activeAiExercise = aiExercise && current?.sentence.id === AI_QUESTION_PREFIX + aiExercise.id ? aiExercise : null;
  useVisit("/practice", "翻译", "");
  useStudyActivity({ module: "translation", contentId: current?.sentence.id ?? "", title: current?.sentence.en ?? "", enabled: Boolean(answer.trim()) });

  useEffect(() => {
    let active = true;
    loadCategoryEntries("sentences")
      .then((entries) => {
        if (!active || !entries.length) return;
        const mapped = entries.map(toPracticeSentence).filter((item): item is Sentence => item !== null);
        if (!mapped.length) return;
        setSentenceEntries(entries);
        setSentencePool(mapped);
        setPractice((prev) => {
          const isInitialBuiltIn = prev.questions.every((q) => q.sentence.id.startsWith("greetings-"));
          if (!isInitialBuiltIn || prev.attempts.length > 0) {
            const before = hydrateSentenceQuestions(prev.questions.slice(0, prev.index), entries, loadUserChunks());
            const pending = hydrateSentenceQuestions(prev.questions.slice(prev.index), entries, loadUserChunks());
            if (!pending.length) return { ...createSession(directionMode, sourceFilter, mapped, entries), attempts: prev.attempts };
            const changed = pending[0].sentence.id !== prev.questions[prev.index]?.sentence.id || pending[0].sentence.en !== prev.questions[prev.index]?.sentence.en;
            return {
              ...prev,
              questions: [...before, ...pending],
              index: before.length,
              ...(changed ? { answer: "", evaluation: null } : {}),
            };
          }
          const fresh = createSession(directionMode, sourceFilter, mapped, entries);
          saveTranslationPracticeSession(fresh);
          return fresh;
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!wrongIdParam) return;
    const wrongItem = loadWrongBook().find((item) => item.sentence.id === wrongIdParam);
    if (wrongItem) {
      const targetQuestion: PracticeQuestion = {
        sentence: sentencePool.find((item) => item.id === wrongItem.sentence.id) ?? wrongItem.sentence,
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
        questions: hydrateSentenceQuestions([targetQuestion, ...base], sentenceEntries, loadUserChunks()),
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
    const wrongQuestions = hydrateSentenceQuestions(createWrongBookSet(loadWrongBook(), "zh2en"), sentenceEntries, loadUserChunks());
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
      recordSeenSentenceId(current.sentence.id);
      const isChunkItem = current.sentence.id.startsWith("chunk:") || current.sentence.id.startsWith(AI_QUESTION_PREFIX);
      if (activeAiExercise) {
        const weakTags = [...new Set([...tagsFromTranslationErrors(result.errorTags), ...(result.verdict === "needs_improvement" ? activeAiExercise.reinforces : [])])];
        recordAdaptiveAttempt({
          id: activeAiExercise.id, type: "translation", direction: activeAiExercise.direction, title: activeAiExercise.title, prompt: activeAiExercise.prompt,
          reference: activeAiExercise.reference, difficulty: activeAiExercise.difficulty, score: result.score, verdict: result.verdict, weakTags,
          knowledgePoints: activeAiExercise.knowledgePoints, answer, feedback: result.feedback, needsReview: result.verdict === "needs_improvement" || result.score < NEEDS_REVIEW_SCORE,
          learningEventId: attempt.learningEventId, at: attempt.completedAt, exercise: activeAiExercise,
        });
        setAiVersion((value) => value + 1);
      }
      if (result.score >= 100 && !isChunkItem) {
        const vocabProgress = loadVocabProgress();
        if (!vocabProgress.mastered.has(current.sentence.id)) {
          const nextMastered = new Set(vocabProgress.mastered);
          nextMastered.add(current.sentence.id);
          saveVocabMastered(nextMastered);
        }
      }
      if (result.verdict === "needs_improvement" || (current.kind === "review" && !isChunkItem)) {
        upsertWrongBookItem(attempt);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "模型请求失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function generateAiQuestion(preference = aiPreference) {
    if (aiBusy) return;
    setAiBusy(true);
    setAiError("");
    try {
      const direction = directionMode === "mixed" ? (Math.random() < 0.5 ? "zh2en" : "en2zh") : directionMode;
      const { request } = buildGenerateRequest("translation", direction, preference);
      const exercise = await requestAiExercise(request);
      saveCurrentExercise("translation", exercise);
      setAiExercise(exercise);
      replacePractice({ questions: [questionFromExercise(exercise)], index: 0, answer: "", attempts, evaluation: null });
      setMessage("");
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "AI 出题失败，请稍后重试");
    } finally {
      setAiBusy(false);
    }
  }

  function toggleAiMode() {
    if (aiMode) {
      setAiMode(false);
      setAiError("");
      switchSettings(directionMode, sourceFilter);
      return;
    }
    setAiMode(true);
    if (aiExercise && !questions.some((q) => q.sentence.id === AI_QUESTION_PREFIX + aiExercise.id && attempts.some((a) => a.question.sentence.id === q.sentence.id))) {
      replacePractice({ questions: [questionFromExercise(aiExercise)], index: 0, answer: "", attempts, evaluation: null });
    } else {
      void generateAiQuestion();
    }
  }

  function next() {
    if (aiMode) {
      void generateAiQuestion();
      return;
    }
    if (index + 1 >= questions.length) {
      const nextBatch = buildQuestionBatch(directionMode, sourceFilter, sentencePool, sentenceEntries);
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
      ...createSession(nextDir, nextSource, sentencePool, sentenceEntries),
      attempts,
    });
    setMessage("");
  }

  useEffect(() => {
    setHoldAdvance(false);
  }, [index, questions]);

  useEffect(() => {
    if (!evaluation || holdAdvance || aiMode || !shouldAutoAdvance(evaluation.verdict)) return;
    const timer = window.setTimeout(next, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [evaluation, index, holdAdvance, aiMode]);

  useEffect(() => {
    const panel = exerciseRef.current;
    const input = answerInputRef.current;
    if (!panel || !input || evaluation) return;
    // Android WebView may resize the window. Mobile Safari can pan the visual
    // viewport instead. Use the visible rectangle for both cases.
    const viewport = window.visualViewport;
    let fullHeight = window.innerHeight;
    let frame = 0;
    const update = () => {
      const height = viewport?.height ?? window.innerHeight;
      const focused = document.activeElement === input;
      if (!focused && !panel.hasAttribute("data-keyboard")) fullHeight = window.innerHeight;
      const shrunk = Math.max(window.innerHeight, fullHeight) - height > 90;
      if (!shrunk || (!focused && !panel.hasAttribute("data-keyboard")) || (viewport?.scale ?? 1) > 1.05) {
        panel.removeAttribute("data-keyboard");
        if (!shrunk) fullHeight = window.innerHeight;
        return;
      }
      panel.dataset.keyboard = height < 260 && window.innerWidth >= 480 ? "wide" : "open";
      panel.style.setProperty("--visible-height", height + "px");
      panel.style.setProperty("--visible-top", (viewport?.offsetTop ?? 0) + "px");
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    input.addEventListener("focus", schedule);
    window.addEventListener("resize", schedule);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      panel.removeAttribute("data-keyboard");
      input.removeEventListener("focus", schedule);
      window.removeEventListener("resize", schedule);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
    };
  }, [evaluation, Boolean(current)]);

  useEffect(() => {
    if (!shouldFocusAnswerInput({ view: "practice", hasEvaluation: Boolean(evaluation), finished: false })) return;
    const frame = window.requestAnimationFrame(() => answerInputRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [index, evaluation]);

  useEffect(() => {
    const el = answerInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [answer, index, evaluation]);

  function onAnswerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || busy || evaluation || !answer.trim()) return;
    event.preventDefault();
    void submit();
  }

  if (!current) return null;
  const prompt = current.direction === "en2zh" ? current.sentence.en : current.sentence.zh;

  return (
    <div className="container-page flex flex-col gap-3 pb-8 sm:gap-4">
      <EnglishPageHeader
        c={c}
        title="翻译"
        aside={
          <div className="flex items-center gap-2">
            <span
              className="inline-flex h-9 items-center justify-center rounded-xl px-3 text-xs font-semibold zen-tnum"
              style={{ background: c.inputBg, color: c.accent }}
            >
              已答 {attempts.length} 题
            </span>
            <Button
              type="button"
              variant="secondary"
              c={c}
              aria-haspopup="dialog"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen(true)}
              className="!h-9 !min-h-0 !rounded-xl !px-3 !text-xs font-semibold"
            >
              设置
            </Button>
          </div>
        }
      />


      <div className="flex w-full flex-col gap-3 sm:gap-4">
        {aiMode && (
          <AdaptivePanel
            c={c}
            profile={aiProfile}
            plan={aiPlan}
            preference={aiPreference}
            exercise={activeAiExercise}
            busy={aiBusy}
            error={aiError}
            onPreference={(value) => { setAiPreference(value); saveAdaptivePreference(value); }}
            onGenerate={() => void generateAiQuestion()}
          />
        )}
        <div ref={exerciseRef} className="translation-exercise flex min-w-0 flex-col gap-3 sm:gap-4">
        {/* 题面 */}
        <Card c={c} data-testid="translation-prompt" className="translation-question sticky top-[env(safe-area-inset-top)] z-20 lg:top-[calc(56px+env(safe-area-inset-top))]">
          <div className="flex min-h-[120px] sm:min-h-[168px] flex-col justify-center px-4 py-5 text-center sm:px-8 sm:py-10">
            <div className="mb-2 flex flex-wrap items-center justify-center gap-2">
              <span className="text-xs font-semibold tracking-[0.14em]" style={{ color: c.accent }}>
                {current.direction === "en2zh" ? "EN → ZH" : "ZH → EN"}
              </span>
              {current.kind === "review" && (
                <span className="rounded-md px-1.5 py-0.5 text-xs font-medium" style={{ background: c.accentDim, color: c.accent }}>
                  错题复习
                </span>
              )}
              {activeAiExercise && (
                <span className="rounded-md px-1.5 py-0.5 text-xs font-medium zen-tnum" style={{ background: c.accentDim, color: c.accent }} title={activeAiExercise.difficultyExplanation.join("；")}>
                  AI · 难度 {activeAiExercise.difficulty}
                </span>
              )}
              {current.kind === "review" && current.previousIssues.length > 0 && (
                <span className="truncate text-xs" style={{ color: c.fgMuted }}>
                  · {current.previousIssues.map((item) => ERROR_LABELS[item.category]).join("、")}
                </span>
              )}
            </div>
            <p
              data-testid="translation-prompt-text"
              className="mx-auto w-full break-words text-2xl font-bold leading-snug tracking-tight sm:text-3xl"
              style={{ color: c.fg }}
            >
              {prompt}
            </p>
            {showHint && activeAiExercise?.hint && !evaluation && (
              <p className="mt-3 text-xs" style={{ color: c.fgMuted }}>提示：{activeAiExercise.hint}</p>
            )}
          </div>
        </Card>

        {/* 作答与反馈 */}
        <div className="flex flex-col gap-3 sm:gap-4">
          {!evaluation ? (
            <>
              <Card c={c} className="translation-entry overflow-hidden">
                <div className="p-4 sm:p-6">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <label htmlFor="translation-answer" className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>
                      你的译文
                    </label>
                    <span className="text-[11px] zen-tnum" style={{ color: c.fgMuted }}>
                      Enter 提交 · Shift+Enter 换行
                    </span>
                  </div>
                  <div
                    onClick={() => answerInputRef.current?.focus()}
                    className="translation-field flex min-h-[124px] md:min-h-[148px] w-full cursor-text items-center justify-center rounded-2xl border px-5 py-4 transition-all focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-primary)]/20"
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
                      ref={answerInputRef}
                      value={answer}
                      onChange={(event) => replacePractice({ ...practice, answer: event.target.value })}
                      onKeyDown={onAnswerKeyDown}
                      placeholder="在这里输入你的译文…"
                      className="w-full resize-none overflow-hidden bg-transparent text-center text-2xl font-bold leading-snug tracking-tight sm:text-3xl outline-none placeholder:font-normal placeholder:opacity-45"
                      style={{ color: c.fg, caretColor: c.accent }}
                    />
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <button type="button" className="dismiss-keyboard hidden min-h-10 shrink-0 px-2 text-xs text-muted-fg"
                      onClick={() => {
                        answerInputRef.current?.blur();
                        exerciseRef.current?.removeAttribute("data-keyboard");
                      }}>收起键盘</button>
                    <p className="min-w-0 text-xs [overflow-wrap:anywhere]" style={{ color: message ? c.danger : c.fgMuted }}>
                      {message || ""}
                    </p>
                    <Button
                      type="button"
                      variant="primary"
                      c={c}
                      aria-label="提交翻译"
                      onMouseDown={event => event.preventDefault()}
                      disabled={busy || !answer.trim()}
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
              <DiffFeedbackCard c={c} answer={answer} evaluation={evaluation} />
              {shouldAutoAdvance(evaluation.verdict) && !holdAdvance && !aiMode ? (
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

      <Modal c={c} open={settingsOpen} onClose={() => setSettingsOpen(false)} label="翻译设置" maxWidthClassName="max-w-md">
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base font-semibold" style={{ color: c.fg, fontFamily: "var(--font-serif)" }}>翻译设置</h3>
            <Button type="button" variant="ghost" c={c} className="!min-h-0 !h-9 !px-2 text-sm" onClick={() => setSettingsOpen(false)}>完成</Button>
          </div>

          <section className="space-y-2">
            <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>翻译方向</p>
            <EnglishSegmentedTabs
              c={c}
              ariaLabel="翻译方向模式"
              value={directionMode}
              onChange={(next) => {
                const id = next as PracticeDirectionMode;
                if (id === directionMode) return;
                setDirectionMode(id);
                if (!aiMode) switchSettings(id, sourceFilter);
              }}
              tabs={[
                { id: "zh2en", label: "汉译英" },
                { id: "en2zh", label: "英译汉" },
                { id: "mixed", label: "混合" },
              ]}
            />
          </section>

          <section className="space-y-2">
            <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>出题方式</p>
            <EnglishSegmentedTabs c={c} ariaLabel="出题方式" value={aiMode ? "ai" : "manual"}
              tabs={[{id:"ai",label:"AI 出题"},{id:"manual",label:"自选"}]}
              onChange={() => toggleAiMode()} />
            {!aiMode && (
              <div className="pt-1">
                <SelectDropdown
                  c={c}
                  value={sourceFilter}
                  ariaLabel="选择语料来源"
                  className="min-w-0 w-full"
                  buttonClassName="!h-11 !min-h-0 !w-full !rounded-xl !text-sm"
                  options={[
                    { value: "smart", label: "每日推荐" },
                    { value: "chunks", label: "专练收藏" },
                    { value: "random", label: "随机刷句" },
                  ]}
                  onChange={(next) => {
                    const s = next as PracticeSourceFilter;
                    if (s === sourceFilter) return;
                    setSourceFilter(s);
                    switchSettings(directionMode, s);
                  }}
                />
              </div>
            )}
          </section>

          <section className="space-y-2">
            <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>显示</p>
            <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 cursor-pointer" style={{ background: c.inputBg }}>
              <span className="text-sm" style={{ color: c.fg }}>显示提示</span>
              <ZenCheckbox checked={showHint} aria-label="显示提示" onChange={setShowHint} />
            </label>
          </section>
        </div>
      </Modal>
    </div>
  );
}
