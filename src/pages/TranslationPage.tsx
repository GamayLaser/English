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
import { createPracticeSet, createWrongBookSet, type PracticeDirectionMode } from "../features/english/practiceScheduler";
import { loadSentenceLibrary } from "../features/english/sentenceLibrary";
import {
  buildTranslationQuestionBatch,
  normalizeTranslationSourceFilter,
  sentenceDifficulty,
  type TranslationSourceFilter,
} from "../features/english/translationBatch";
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
  if (session && session.questions.length > 0 && session.index < session.questions.length) return session;
  clearTranslationPracticeSession();
  return createSession("en2zh", "wrongbook");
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
  const [answerFocused, setAnswerFocused] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<TranslationSourceFilter>("wrongbook");
  const [sentencePool, setSentencePool] = useState<Sentence[]>(() => loadSentenceLibrary());
  const [sentenceEntries, setSentenceEntries] = useState<VocabEntry[]>([]);
  const answerInputRef = useRef<HTMLTextAreaElement>(null);
  const exerciseRef = useRef<HTMLDivElement>(null);
  const questionAnchorRef = useRef<HTMLDivElement>(null);
  const questionPinRef = useRef<{ top: number; left: number; width: number; maxHeight: number; spacer: number } | null>(null);
  const [questionPin, setQuestionPin] = useState<{ top: number; left: number; width: number; maxHeight: number; spacer: number } | null>(null);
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
  const entryMap = useMemo(() => new Map(sentenceEntries.map((entry) => [entry.id, entry])), [sentenceEntries]);
  const currentDifficulty = useMemo(() => {
    if (!current || activeAiExercise) return null;
    return sentenceDifficulty(current.sentence, entryMap);
  }, [current, activeAiExercise, entryMap]);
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
      const nextBatch = buildTranslationQuestionBatch(directionMode, sourceFilter, sentencePool, sentenceEntries, loadSeenSentenceIds());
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
    setAnswerFocused(false);
    questionPinRef.current = null;
    setQuestionPin(null);
  }, [index, questions]);

  useLayoutEffect(() => {
    if (evaluation || !answerFocused) {
      questionPinRef.current = null;
      setQuestionPin(null);
      return;
    }
    const anchor = questionAnchorRef.current;
    const exercise = exerciseRef.current;
    if (!anchor || !exercise) return;
    let align = true;
    const place = () => {
      const desktop = window.matchMedia("(min-width: 1024px)").matches;
      const viewport = window.visualViewport;
      const top = (desktop ? 56 : 0) + (viewport?.offsetTop ?? 0);
      const visibleBottom = (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
      const maxHeight = Math.max(96, visibleBottom - top - 156);
      const column = exercise.getBoundingClientRect();
      const card = anchor.querySelector<HTMLElement>(".translation-question");
      const natural = card?.scrollHeight ?? 0;
      const spacer = Math.min(natural || maxHeight, maxHeight);
      const next = { top, left: column.left, width: column.width, maxHeight, spacer };
      const prev = questionPinRef.current;
      const same = prev
        && Math.abs(prev.top - next.top) < 1
        && Math.abs(prev.left - next.left) < 1
        && Math.abs(prev.width - next.width) < 1
        && Math.abs(prev.maxHeight - next.maxHeight) < 1
        && Math.abs(prev.spacer - next.spacer) < 1;
      if (!same) {
        questionPinRef.current = next;
        setQuestionPin(next);
      }
      if (!align) return;
      align = false;
      const alignToTop = () => {
        const nextTop = (window.matchMedia("(min-width: 1024px)").matches ? 56 : 0) + (window.visualViewport?.offsetTop ?? 0);
        const delta = anchor.getBoundingClientRect().top - nextTop;
        if (Math.abs(delta) > 2) window.scrollBy(0, delta);
      };
      alignToTop();
      requestAnimationFrame(alignToTop);
    };
    place();
    const card = anchor.querySelector(".translation-question");
    const observer = new ResizeObserver(() => place());
    if (card) observer.observe(card);
    const viewport = window.visualViewport;
    window.addEventListener("resize", place);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [answerFocused, evaluation, current?.sentence.id, current?.direction]);

  useEffect(() => {
    if (evaluation) setAnswerFocused(false);
  }, [evaluation]);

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
      panel.dataset.keyboard = "open";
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

  const emptyPracticeHint =
    sourceFilter === "chunks"
      ? { title: "还没有可练的收藏", description: "在词卡、句子或阅读里先加入个人收藏，并确保未标记为已掌握；也可以改选「错题巩固」或「自适应刷句」。" }
      : sourceFilter === "wrongbook"
        ? { title: "错题本是空的", description: "提交需要改进的翻译后会自动收录；也可以先用「自适应刷句」按难度练句库。" }
        : { title: "暂时没有合适的题目", description: "请稍后重试，或切换其他出题方式。" };

  const settingsTrigger = (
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
                已答 {attempts.length} 题
              </span>
            )}
            {settingsTrigger}
          </div>
        }
      />

      {!current ? (
        aiMode ? (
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
        ) : (
          <EnglishEmptyState
            c={c}
            title={emptyPracticeHint.title}
            description={emptyPracticeHint.description}
            action={
              sourceFilter === "chunks" ? (
                <Link to="/chunks">
                  <EnglishButton c={c} variant="primary">去个人收藏</EnglishButton>
                </Link>
              ) : undefined
            }
          />
        )
      ) : (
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
        {/* 题面：作答聚焦时整卡固定在顶栏下，避免被卷出可视区域 */}
        <div ref={questionAnchorRef} style={questionPin ? { height: questionPin.spacer } : undefined}>
        <Card
          c={c}
          data-testid="translation-prompt"
          className={`translation-question relative z-0 ${questionPin ? "is-pinned" : ""}`}
          style={questionPin ? {
            position: "fixed",
            zIndex: 25,
            top: questionPin.top,
            left: questionPin.left,
            width: questionPin.width,
            maxHeight: questionPin.maxHeight,
            overflowY: "auto",
          } : undefined}
        >
          <div className={`translation-question-body flex flex-col justify-center px-4 text-center sm:px-8 ${questionPin ? "py-3 sm:py-4" : "py-5 sm:py-8"}`}>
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
        </div>

        {/* 作答与反馈 */}
        <div className={`flex flex-col gap-3 sm:gap-4 ${evaluation ? "relative z-10" : ""}`}>
          {!evaluation ? (
            <>
              <Card c={c} className="translation-entry overflow-hidden">
                <div className="p-3 sm:p-5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <label htmlFor="translation-answer" className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>
                      你的译文
                    </label>
                    <span className="text-[11px] zen-tnum" style={{ color: c.fgMuted }}>
                      Enter 提交 · Shift+Enter 换行
                    </span>
                  </div>
                  <div
                    onClick={() => answerInputRef.current?.focus()}
                    className="translation-field flex min-h-[112px] md:min-h-[128px] w-full cursor-text items-center justify-center rounded-2xl border px-4 py-3 transition-all focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-primary)]/20"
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
                      onFocus={() => setAnswerFocused(true)}
                      onBlur={() => setAnswerFocused(false)}
                      onKeyDown={onAnswerKeyDown}
                      placeholder="在这里输入你的译文…"
                      className={`w-full resize-none overflow-hidden bg-transparent text-center outline-none placeholder:font-normal placeholder:opacity-45 ${TRANSLATION_ANSWER_TEXT_CLASS}`}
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
              <div className="translation-feedback-scroll">
                <DiffFeedbackCard c={c} answer={answer} evaluation={evaluation} answerTextClassName={TRANSLATION_ANSWER_TEXT_CLASS} />
              </div>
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
      )}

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
              <EnglishSegmentedTabs
                c={c}
                ariaLabel="语料来源"
                value={sourceFilter}
                onChange={(next) => {
                  const s = normalizeTranslationSourceFilter(next);
                  if (s === sourceFilter) return;
                  setSourceFilter(s);
                  switchSettings(directionMode, s);
                }}
                tabs={[
                  { id: "wrongbook", label: "错题巩固" },
                  { id: "chunks", label: "专练收藏" },
                  { id: "adaptive", label: "自适应刷句" },
                ]}
              />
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
