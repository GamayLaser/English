import { useEffect, useRef, useState } from "react";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { captureLearningOwner, isLearningOwnerCurrent, recordLearningAssessment } from "../features/learning/learningStore";
import { Link } from "react-router";
import { EnglishButton, EnglishEmptyState, EnglishPageHeader } from "../components/english/EnglishUi";
import { loadAiSettings } from "../features/english/aiSettings";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { playBrowserSpeech, stopBrowserSpeech } from "../features/vocab/vocabStore";
import { evaluateListening } from "../features/listening/listeningEvaluator";
import { loadListeningLibrary } from "../features/listening/listeningLibrary";
import {
  completeListeningGroup,
  loadLastListeningArticle,
  loadListeningProgress,
  saveLastListeningArticle,
  saveListeningDraft,
  saveListeningEvaluation,
  saveListeningReport,
} from "../features/listening/listeningProgress";
import type { ThemeColors } from "../types";
import { Card, SelectDropdown } from "../components/ui";

const countDictationWords = (value: string) =>
  value.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)?.length ?? 0;

function AudioVisualizerBars({ active, color }: { active: boolean; color: string }) {
  const barHeights = [40, 75, 55, 90, 60, 85, 45, 95, 65, 80, 50, 70];
  return (
    <div className="flex items-center gap-1 h-7 px-2 shrink-0" aria-hidden="true">
      {barHeights.map((h, i) => (
        <span
          key={i}
          className="w-1 rounded-full transition-all duration-300"
          style={{
            background: color,
            height: active ? `${h}%` : "18%",
            animation: active ? `pulse ${(i % 4) * 0.18 + 0.5}s ease-in-out infinite alternate` : "none",
            animationDelay: `${i * 0.06}s`,
            opacity: active ? 0.9 : 0.28,
          }}
        />
      ))}
    </div>
  );
}

const LEVEL_OPTIONS = [
  { value: "all", label: "全部难度" },
  { value: "basic", label: "基础" },
  { value: "intermediate", label: "进阶" },
  { value: "real", label: "真实场景" },
] as const;

const LEVEL_HINTS: Record<string, string> = {
  basic: "基础",
  intermediate: "进阶",
  real: "真实场景",
};

export default function ListeningPractice({ c }: { c: ThemeColors }) {
  const [articles] = useState(loadListeningLibrary);
  const [id, setId] = useState(() => {
    const saved = loadLastListeningArticle();
    if (saved && articles.some((a) => a.id === saved)) return saved;
    const firstPending = articles.find((a) => !loadListeningProgress(a.id).evaluation);
    return firstPending?.id ?? articles[0]?.id ?? "";
  });
  const [levelFilter, setLevelFilter] = useState<"all" | "basic" | "intermediate" | "real">("all");
  const filteredArticles = articles.filter((item) => levelFilter === "all" || item.level === levelFilter);
  const articlePool = filteredArticles.length ? filteredArticles : articles;
  const article = articlePool.find((item) => item.id === id) ?? articlePool[0];
  const [progress, setProgress] = useState(() =>
    article ? loadListeningProgress(article.id) : { draft: "", lastOpenedAt: 0 },
  );
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [instantChecked, setInstantChecked] = useState(false);
  const [message, setMessage] = useState("");
  const speechPlayingRef = useRef(false);
  useStudyActivity({ module: "listening", contentId: article?.id ?? "", title: article?.title ?? "", enabled: playing || Boolean(progress.draft.trim()) });
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const spaceToggleRef = useRef<() => boolean>(() => false);

  useEffect(() => {
    return registerSpacebarMedia(() => spaceToggleRef.current());
  }, []);

  useEffect(() => {
    return () => {
      stopBrowserSpeech();
      speechPlayingRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!article) return;
    saveLastListeningArticle(article.id);
    setProgress(loadListeningProgress(article.id));
    setPlaying(false);
    setShowTranscript(false);
    setInstantChecked(false);
    setMessage("");
    stopBrowserSpeech();
    speechPlayingRef.current = false;
  }, [article?.id]);

  if (!article) {
    return (
      <EnglishEmptyState
        c={c}
        title="还没有听写材料"
        description="题库里的听力原文会显示在这里。"
        action={<Link to="/library" className="text-sm font-medium underline">去题库添加</Link>}
      />
    );
  }

  const referenceWords: string[] =
    article.content.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*[.,!?;:]?/g) ?? [];
  const count = referenceWords.length;
  const words = progress.draft.includes("\u001f") ? progress.draft.split("\u001f") : (progress.draft.trim() ? progress.draft.trim().split(/\s+/) : []);

  const save = (nextWords: string[]) => {
    setProgress(saveListeningDraft(article.id, nextWords.join("\u001f")));
    setMessage("");
  };

  const change = (index: number, value: string) => {
    const hasTrailingSpace = /\s$/.test(value);
    const nextWords = Array.from({ length: count }, (_, wordIndex) => words[wordIndex] ?? "");
    const addedWords = value.trim().split(/\s+/).filter(Boolean);
    nextWords[index] = addedWords[0] ?? "";
    addedWords.slice(1).forEach((word, offset) => { if (index + offset + 1 < count) nextWords[index + offset + 1] = word; });
    save(nextWords.slice(0, count));
    if (addedWords.length > 1) {
      window.setTimeout(() => refs.current[Math.min(index + addedWords.length, count - 1)]?.focus(), 0);
    } else if (hasTrailingSpace && addedWords.length === 1 && index + 1 < count) {
      window.setTimeout(() => refs.current[index + 1]?.focus(), 0);
    }
  };

  const stop = () => {
    stopBrowserSpeech();
    speechPlayingRef.current = false;
    setPlaying(false);
  };

  async function play() {
    if (speechPlayingRef.current) {
      stop();
      return;
    }
    setMessage("");
    try {
      speechPlayingRef.current = true;
      setPlaying(true);
      await playBrowserSpeech(article.content, 1);
      speechPlayingRef.current = false;
      setPlaying(false);
    } catch (error) {
      speechPlayingRef.current = false;
      setPlaying(false);
      setMessage(error instanceof Error ? error.message : "朗读失败，请重试。");
    }
  }

  spaceToggleRef.current = () => {
    if (playing) stop();
    else void play();
    return true;
  };

  async function score() {
    if (!words.some((w) => w.trim())) {
      setMessage("请先完成默写后再提交评分。");
      return;
    }

    const settings = loadAiSettings();

    setBusy(true);
    const owner = captureLearningOwner();
    try {
      const evaluation = await evaluateListening({ settings, article, dictation: words.filter(Boolean).join(" ") });
      if (!isLearningOwnerCurrent(owner)) return;
      const next = saveListeningEvaluation(article.id, evaluation);
      setProgress(next); saveListeningReport(article, next);
      recordLearningAssessment({ id: next.learning!.id, module: "listening", contentId: article.id, title: article.title,
        occurredAt: next.learning!.at!, score: next.learning!.firstScore!, verdict: next.learning!.firstScore! >= 60 ? "acceptable" : "needs_improvement",
        details: { prompt: article.content, answer: words.filter(Boolean).join(" "), feedback: "feedback" in evaluation ? String(evaluation.feedback) : "" } }, owner);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "评分失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container-focus flex flex-col gap-3 sm:gap-5 pb-8 zen-page-enter">
      <EnglishPageHeader
        c={c}
        eyebrow="LISTENING DICTATION"
        title={article.title}
        description="听朗读逐词默写；空格或输入完一词自动跳下一格。"
        aside={
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
            {articles.length > 1 && (
              <div className="flex items-center gap-2 min-w-0">
                <SelectDropdown
                  c={c}
                  value={levelFilter}
                  ariaLabel="筛选听力难度"
                  options={[...LEVEL_OPTIONS]}
                  className="shrink-0 w-[112px] sm:w-[118px]"
                  onChange={(nextLevel) => {
                    const typed = nextLevel as typeof levelFilter;
                    setLevelFilter(typed);
                    const matching = articles.filter((item) => typed === "all" || item.level === typed);
                    if (matching.length && !matching.some((item) => item.id === article.id)) {
                      const nextPending = matching.find((item) => !loadListeningProgress(item.id).evaluation);
                      setId((nextPending ?? matching[0]).id);
                    }
                  }}
                />
                <SelectDropdown
                  c={c}
                  value={article.id}
                  ariaLabel="选择听力原文"
                  searchable={articlePool.length > 6}
                  searchPlaceholder="搜索文章标题…"
                  align="right"
                  className="min-w-0 flex-1 sm:w-[216px]"
                  options={articlePool.map((item) => ({
                    value: item.id,
                    label: item.title,
                    hint: loadListeningProgress(item.id).evaluation ? "已评分" : LEVEL_HINTS[item.level],
                  }))}
                  onChange={(nextId) => setId(nextId)}
                />
              </div>
            )}
            <div className="flex items-center justify-between sm:justify-start gap-2">
              <AudioVisualizerBars active={playing} color={c.accent} />
              <EnglishButton
                variant={playing ? "danger" : "primary"}
                c={c}
                onClick={() => (playing ? stop() : void play())}
                className="flex-1 sm:flex-none justify-center"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {playing ? (
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  ) : (
                    <polygon points="6 4 20 12 6 20 6 4" />
                  )}
                </svg>
                {playing ? "停止朗读" : "朗读原文"}
              </EnglishButton>
            </div>
          </div>
        }
      />

      <Card c={c} className="p-3.5 sm:p-5 md:p-8">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-semibold" style={{ color: c.fg }}>
              你的默写
            </h3>
            <p className="mt-1 text-xs sm:text-sm" style={{ color: c.fgMuted }}>
              每条下划线填写一个单词，输入空格自动跳下一格。
            </p>
          </div>
          <span className="shrink-0 rounded-xl px-2.5 py-1 text-xs sm:text-[13px] font-semibold tabular-nums" style={{ background: c.inputBg, color: c.fgMuted }}>
            {countDictationWords(progress.draft)} / {count} 词
          </span>
        </div>

        <div className="mt-4 sm:mt-7 flex flex-wrap gap-x-2.5 gap-y-4 sm:gap-x-5 sm:gap-y-7 py-1">
          {referenceWords.map((reference, index) => {
            const standardWord = reference.replace(/[.,!?;:]/g, "");
            const currentWord = showTranscript ? standardWord : words[index] ?? "";
            const charCount = Math.max(4, standardWord.length, currentWord.length);
            const punctuation = reference.match(/[.,!?;:]+$/)?.[0];
            const isMatched = currentWord.trim().toLowerCase() === standardWord.toLowerCase();
            const underlineColor = instantChecked
              ? isMatched
                ? c.success
                : c.danger
              : c.accent;

            return (
              <span
                key={index}
                className="inline-flex items-end gap-1 max-w-full"
              >
                <input
                  ref={(node) => {
                    refs.current[index] = node;
                  }}
                  value={currentWord}
                  readOnly={showTranscript}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint={index === count - 1 ? "done" : "next"}
                  onChange={(event) => {
                    setInstantChecked(false);
                    change(index, event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === " ") {
                      event.preventDefault();
                      refs.current[index + 1]?.focus();
                    } else if (event.key === "Backspace" && !currentWord && index > 0) {
                      event.preventDefault();
                      refs.current[index - 1]?.focus();
                    } else if (event.key === "ArrowLeft" && event.currentTarget.selectionStart === 0 && index > 0) {
                      event.preventDefault();
                      refs.current[index - 1]?.focus();
                    } else if (
                      event.key === "ArrowRight" &&
                      event.currentTarget.selectionEnd === currentWord.length &&
                      index + 1 < count
                    ) {
                      event.preventDefault();
                      refs.current[index + 1]?.focus();
                    }
                  }}
                  className="bg-transparent px-2 pb-1.5 sm:pb-2 text-base sm:text-[20px] leading-normal font-serif text-center outline-none max-w-full"
                  style={{
                    width: `calc(${charCount}ch + 1.25rem)`,
                    minWidth: "3.25rem",
                    boxSizing: "border-box",
                    border: "none",
                    backgroundImage: `linear-gradient(90deg, ${underlineColor}, ${instantChecked ? underlineColor : c.fgMuted})`,
                    backgroundPosition: "left bottom",
                    backgroundRepeat: "no-repeat",
                    backgroundSize: "100% 2px",
                    color: instantChecked ? (isMatched ? c.success : c.danger) : c.fg,
                  }}
                  aria-label={`第 ${index + 1} 个默写单词`}
                />
                {punctuation && (
                  <span className="pb-1.5 sm:pb-2 text-sm sm:text-base" style={{ color: c.fg }}>
                    {punctuation}
                  </span>
                )}
              </span>
            );
          })}
        </div>

        {message && (
          <p className="mt-4 text-xs sm:text-sm" style={{ color: c.danger }}>
            {message}
          </p>
        )}

        {instantChecked && (
          <div
            className="mt-4 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2"
            style={{ background: c.inputBg, border: `1px solid ${c.borderSub}` }}
          >
            <span style={{ color: c.fg }}>
              即时拼写核对：正确{" "}
              <b style={{ color: c.success }}>
                {referenceWords.filter((ref, idx) => (words[idx] ?? "").trim().toLowerCase() === ref.replace(/[.,!?;:]/g, "").toLowerCase()).length}
              </b>{" "}
              / {count} 词（标绿正确，标红可对照原文修改）
            </span>
          </div>
        )}

        <div className="mt-5 sm:mt-7 grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end gap-2 sm:gap-3">
          <EnglishButton
            variant="secondary"
            c={c}
            onClick={() => setInstantChecked((v) => !v)}
          >
            {instantChecked ? "隐藏拼写核对" : "即时核对拼写"}
          </EnglishButton>
          <EnglishButton
            variant="secondary"
            c={c}
            onClick={() => setShowTranscript((value) => !value)}
          >
            {showTranscript ? "隐藏原文" : "显示原文"}
          </EnglishButton>
          <EnglishButton variant="primary" c={c} disabled={busy} onClick={() => void score()} className="col-span-2 sm:w-auto">
            {busy ? "AI 正在解析…" : "AI 深度解析与评分"}
          </EnglishButton>
        </div>

        {progress.evaluation && (
          <section className="mt-6 border-t pt-6" style={{ borderColor: c.borderSub }}>
            <div className="flex justify-between">
              <h3 style={{ color: c.fg }}>AI 听力解析</h3>
              <b style={{ color: c.accent }}>{progress.evaluation.totalScore} 分</b>
            </div>
            <p className="mt-4 text-sm" style={{ color: c.fgSub }}>
              {progress.evaluation.feedback}
            </p>
            <h4 className="mt-5 text-sm font-semibold" style={{ color: c.fg }}>
              标准原文
            </h4>
            <p className="mt-2 leading-relaxed" style={{ color: c.fg }}>
              {progress.evaluation.transcript}
            </p>
            <div className="mt-5 flex justify-end">
              <EnglishButton
                variant="primary"
                c={c}
                onClick={() => {
                  const nextArticleId = completeListeningGroup({
                    articles: articlePool,
                    article,
                    progress: { ...progress, draft: words.filter(Boolean).join(" ") },
                    completedAt: Date.now(),
                  }).nextArticleId;
                  if (nextArticleId) setId(nextArticleId);
                  else setMessage("🎉 全部听力原文已完成！");
                }}
              >
                完成本组并进入下一组
              </EnglishButton>
            </div>
          </section>
        )}
      </Card>
    </div>
  );
}

