import { useVisit, useSavedView, savedView, saveView } from "../features/navigation/studyHistory";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStudyActivity } from "../features/learning/useStudyActivity";
import { captureLearningOwner, isLearningOwnerCurrent, recordLearningAssessment } from "../features/learning/learningStore";
import { Link, useSearchParams } from "react-router";
import { CATEGORIES } from "../features/americanEnglish/course";
import { useCourseLesson } from "../features/americanEnglish/useCourse";
import CourseAudio from "../features/americanEnglish/CourseAudio";
import { dictationWords, stripDictationIntroText } from "../features/listening/dictationWords";
import { EnglishButton, EnglishEmptyState, EnglishPageHeader, EnglishSegmentedTabs } from "../components/english/EnglishUi";
import { loadAiSettings } from "../features/english/aiSettings";
import { registerSpacebarMedia } from "../features/media/spacebarPlayback";
import { playBrowserSpeech, stopBrowserSpeech } from "../features/vocab/vocabStore";
import { evaluateListening } from "../features/listening/listeningEvaluator";
import { listeningCategory, listeningOrigin, loadListeningLibrary } from "../features/listening/listeningLibrary";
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
import { Button, Card, Modal, SelectDropdown } from "../components/ui";

const countDictationWords = (value: string) =>
  dictationWords(value).length;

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
  { value: "all", label: "全部类别" },
  ...CATEGORIES.map(item => ({ value: item.value, label: item.label })),
] as const;

const LEVEL_HINTS: Record<string, string> = {
  starter: "入门",
  beginner: "初级",
  intermediate: "中级",
  advanced: "高级",
};

function englishPodGroupOf(id: string): string {
  const m = /(\d{4})$/.exec(id);
  if (!m) return "all";
  const n = Number(m[1]);
  const start = Math.floor((n - 1) / 20) * 20 + 1;
  return `ep-${start}`;
}

const ENGLISHPOD_GROUP_OPTIONS = Array.from({ length: 19 }, (_, idx) => {
  const start = idx * 20 + 1;
  const end = Math.min(365, start + 19);
  return {
    value: `ep-${start}`,
    label: `${String(start).padStart(3, "0")}–${String(end).padStart(3, "0")}`,
  };
});

export default function ListeningPractice({ c }: { c: ThemeColors }) {
  const [params] = useSearchParams();
  const [articles] = useState(loadListeningLibrary);
  const [id, setId] = useState(() => {
    const requested = params.get("lesson");
    if (requested && articles.some(a => a.id === requested)) return requested;
    const saved = loadLastListeningArticle();
    if (saved && articles.some((a) => a.id === saved)) return saved;
    const firstPending = articles.find((a) => !loadListeningProgress(a.id).evaluation);
    return firstPending?.id ?? articles[0]?.id ?? "";
  });
  const [originFilter, setOriginFilter] = useState(() => {
    const current = articles.find(item => item.id === id) ?? articles[0];
    if (!current) return "all";
    return savedView<string>("listening:origin","") === "all" ? "all" : listeningOrigin(current);
  });
  const [levelFilter, setLevelFilter] = useState(() => {
    const current = articles.find(item => item.id === id);
    if (!current) return "all";
    const level = originFilter === "englishpod" ? englishPodGroupOf(id) : listeningCategory(current);
    return savedView<string>("listening:level","all") === level ? level : "all";
  });
  useEffect(()=>{
    saveView("listening:origin",originFilter);
    saveView("listening:level",levelFilter);
  },[originFilter,levelFilter]);
  const originArticles = articles.filter(item => originFilter === "all" || listeningOrigin(item) === originFilter);
  const filteredArticles = originArticles.filter((item) => {
    if (levelFilter === "all") return true;
    if (originFilter === "englishpod") return englishPodGroupOf(item.id) === levelFilter;
    return listeningCategory(item) === levelFilter;
  });
  const articlePool = filteredArticles;
  const baseArticle = articlePool.find((item) => item.id === id) ?? articlePool[0];
  const course = useCourseLesson(baseArticle?.courseId);
  const dictationLines = useMemo(() => {
    if (course.lesson?.cues?.length) {
      return course.lesson.cues
        .map((cue) => stripDictationIntroText(cue.text))
        .filter((text) => text.length > 0 && dictationWords(text).length > 0);
    }
    const raw = baseArticle?.content ?? "";
    return raw
      .split(/\r?\n/)
      .map((line) => stripDictationIntroText(line))
      .filter((line) => line.length > 0 && dictationWords(line).length > 0);
  }, [course.lesson, baseArticle?.content]);
  const article = baseArticle ? { ...baseArticle, content: dictationLines.join("\n") } : undefined;
  const [progress, setProgress] = useState(() =>
    article ? loadListeningProgress(article.id) : { draft: "", lastOpenedAt: 0 },
  );
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [instantChecked, setInstantChecked] = useState(true);
  const [message, setMessage] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dictationRate, setDictationRate] = useSavedView("listening:dictationRate", "1");
  const speechPlayingRef = useRef(false);
  useVisit("/listening", article?.title ?? "", article?.id);
  useStudyActivity({ module: "listening", contentId: article?.id ?? "", title: article?.title ?? "", enabled: playing || Boolean(progress.draft.trim()) });
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  useEffect(() => {
    const index = savedView("dictation:" + id, -1);
    if (index < 0) return;
    const frame = requestAnimationFrame(() => refs.current[index]?.scrollIntoView({block:"center"}));
    return () => cancelAnimationFrame(frame);
  }, [id, course.lesson?.id]);
  const spaceToggleRef = useRef<() => boolean>(() => false);

  useEffect(() => {
    if (!article?.courseId) return registerSpacebarMedia(() => spaceToggleRef.current());
  }, [article?.courseId]);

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
        description="请选择赖世雄或 EnglishPod 课程进行听写练习。"
        action={<Link to="/american-english" className="text-sm font-medium underline">去选择课程</Link>}
      />
    );
  }

  const sentenceGroups = (() => {
    let cursor = 0;
    return dictationLines.map((line, lineIdx) => {
      const lineWords = dictationWords(line);
      const startIndex = cursor;
      cursor += lineWords.length;
      return {
        sentenceNumber: lineIdx + 1,
        startIndex,
        words: lineWords,
      };
    });
  })();
  const referenceWords = sentenceGroups.flatMap((group) => group.words);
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
    if (!article || article.courseId) return;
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
    if (!article || !article.content.trim()) return;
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
    <div className="container-page flex flex-col gap-3 sm:gap-5 pb-8 zen-page-enter">
      <EnglishPageHeader
        c={c}
        title="听写"
        aside={
          <div className="flex w-full min-w-0 flex-col gap-2 lg:flex-row lg:items-center lg:justify-end">
            <div className="flex min-w-0 flex-1 items-center gap-2">
            {articles.length > 1 && (
              <SelectDropdown
                c={c}
                value={article.id}
                ariaLabel="选择听力原文"
                searchable={articlePool.length > 6}
                searchPlaceholder="搜索文章标题…"
                align="right"
                mobilePresentation="sheet"
                className="min-w-0 flex-1 lg:max-w-sm"
                options={articlePool.map((item) => ({
                  value: item.id,
                  keywords: item.title,
                  label: item.title.replace(/[（(][^（）()]*[\u4e00-\u9fff][^（）()]*[）)]/g, "").trim(),
                  hint: loadListeningProgress(item.id).evaluation ? "已评分" : LEVEL_HINTS[listeningCategory(item)],
                }))}
                onChange={(nextId) => setId(nextId)}
              />
            )}
            <EnglishButton variant="secondary" c={c} className="!h-10 shrink-0 whitespace-nowrap px-3 text-xs sm:text-sm" onClick={() => setSettingsOpen(true)}>
              设置
            </EnglishButton>
            </div>
            {!article.courseId && (
              <div className="flex w-full items-center gap-2 lg:w-auto">
                <AudioVisualizerBars active={playing} color={c.accent} />
                <EnglishButton
                  variant={playing ? "danger" : "primary"}
                  c={c}
                  onClick={() => (playing ? stop() : void play())}
                  className="flex-1 sm:flex-none justify-center"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {playing ? <rect x="6" y="6" width="12" height="12" rx="2" /> : <polygon points="6 4 20 12 6 20 6 4" />}
                  </svg>
                  {playing ? "停止朗读" : "朗读原文"}
                </EnglishButton>
              </div>
            )}
          </div>
        }
      />

      {article.courseId && (
        <Card c={c} className="p-3 sm:p-4" style={{ background: c.card }}>
          {course.loading && <p className="text-sm" style={{ color: c.fgMuted }}>正在加载课程原音与文本…</p>}
          {course.error && (
            <div className="space-y-3">
              <p role="status" className="text-sm" style={{ color: c.fgMuted }}>{course.error}</p>
              <EnglishButton c={c} variant="secondary" onClick={course.retry}>重试加载</EnglishButton>
              <Link to={article.courseId.startsWith("englishpod-") ? "/englishpod" : "/american-english"} className="ml-3 text-sm underline">查看课程制作状态</Link>
            </div>
          )}
          {course.lesson && (
            <CourseAudio
              key={course.lesson.id}
              c={c}
              lesson={course.lesson}
              transcript={false}
              showSleepTimer={false}
              showSpeedPicker={false}
              playbackRate={dictationRate}
              onPlayingChange={setPlaying}
            />
          )}
        </Card>
      )}

      <Modal c={c} open={settingsOpen} onClose={() => setSettingsOpen(false)} label="听写设置" maxWidthClassName="max-w-md">
        <div className="space-y-4">
          <h3 className="text-base font-semibold" style={{ color: c.fg }}>听写设置</h3>
          {articles.length > 1 && (
            <>
              <section className="space-y-2">
                <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>听写来源</p>
                <EnglishSegmentedTabs
                  c={c}
                  ariaLabel="筛选听写来源"
                  value={originFilter}
                  onChange={(value) => {
                    setOriginFilter(value);
                    setLevelFilter("all");
                    if (value !== "all" && article && listeningOrigin(article) !== value) {
                      const next = articles.find((item) => listeningOrigin(item) === value);
                      if (next) setId(next.id);
                    }
                  }}
                  tabs={[
                    { id: "all", label: "全部" },
                    { id: "american-english", label: "赖世雄" },
                    { id: "englishpod", label: "EnglishPod" },
                    ...(articles.some((item) => item.source === "imported") ? [{ id: "imported", label: "导入" }] : []),
                  ]}
                />
              </section>
              {originFilter === "englishpod" ? (
                <SelectDropdown
                  c={c}
                  value={levelFilter}
                  ariaLabel="筛选 EnglishPod 集数"
                  className="w-full"
                  searchable
                  searchPlaceholder="搜索集数范围…"
                  options={[{ value: "all", label: "全部 1-365" }, ...ENGLISHPOD_GROUP_OPTIONS]}
                  onChange={(nextLevel) => {
                    setLevelFilter(nextLevel);
                    const matching = originArticles.filter((item) => nextLevel === "all" || englishPodGroupOf(item.id) === nextLevel);
                    if (matching.length && article && !matching.some((item) => item.id === article.id)) {
                      const nextPending = matching.find((item) => !loadListeningProgress(item.id).evaluation);
                      setId((nextPending ?? matching[0]).id);
                    }
                  }}
                />
              ) : (
                <section className="space-y-2">
                  <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>难度类别</p>
                  <EnglishSegmentedTabs
                    c={c}
                    ariaLabel="筛选听写类别"
                    value={levelFilter}
                    onChange={(nextLevel) => {
                      setLevelFilter(nextLevel);
                      const matching = originArticles.filter((item) => nextLevel === "all" || listeningCategory(item) === nextLevel);
                      if (matching.length && article && !matching.some((item) => item.id === article.id)) {
                        const nextPending = matching.find((item) => !loadListeningProgress(item.id).evaluation);
                        setId((nextPending ?? matching[0]).id);
                      }
                    }}
                    tabs={LEVEL_OPTIONS.filter((option) => option.value === "all" || originArticles.some((item) => listeningCategory(item) === option.value)).map((option) => ({
                      id: option.value,
                      label: option.value === "all" ? "全部" : option.label,
                    }))}
                  />
                </section>
              )}
            </>
          )}
          <section className="space-y-2">
            <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>播放倍速</p>
            <EnglishSegmentedTabs
              c={c}
              ariaLabel="播放倍速"
              value={dictationRate}
              onChange={setDictationRate}
              tabs={[0.75, 1, 1.25, 1.5].map((rate) => ({ id: String(rate), label: `${rate}×` }))}
            />
          </section>
          <Button c={c} variant="primary" className="w-full min-h-11" onClick={() => setSettingsOpen(false)}>完成</Button>
        </div>
      </Modal>
      {(!article.courseId || course.lesson) && <Card c={c} className="p-3.5 sm:p-5 md:p-8">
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
          {sentenceGroups.map((group) =>
            group.words.map((reference, wordIdx) => {
              const index = group.startIndex + wordIdx;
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
                  {wordIdx === 0 && (
                    <span
                      className="text-[11px] font-medium tabular-nums select-none pb-1 opacity-55 mr-0.5"
                      style={{ color: c.fgMuted }}
                    >
                      {group.sentenceNumber}
                    </span>
                  )}
                  <input
                  ref={(node) => {
                    refs.current[index] = node;
                  }}
                  value={currentWord}
                  onFocus={() => saveView("dictation:" + id, index)}
                  readOnly={showTranscript}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint={index === count - 1 ? "done" : "next"}
                  onChange={(event) => {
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
          }))}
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
      </Card>}
    </div>
  );
}

