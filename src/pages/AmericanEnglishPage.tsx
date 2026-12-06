import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Card, SelectDropdown } from "../components/ui";
import { EnglishButton, EnglishPageHeader } from "../components/english/EnglishUi";
import { CATEGORIES, COURSE_CATALOGUE, ENGLISHPOD_CATALOGUE, loadCourseIndex, STATUS_LABELS, type CourseEntry } from "../features/americanEnglish/course";
import { useCourseLesson } from "../features/americanEnglish/useCourse";
import CourseAudio from "../features/americanEnglish/CourseAudio";
import type { ThemeColors } from "../types";

export default function AmericanEnglishPage({ c, englishPod = false }: { c: ThemeColors; englishPod?: boolean }) {
  const catalogue = englishPod ? ENGLISHPOD_CATALOGUE : COURSE_CATALOGUE;
  const categories = CATEGORIES.map(item => ({ ...item, count: catalogue.filter(entry => entry.category === item.value).length })).filter(item => item.count > 0);
  const [params, setParams] = useSearchParams();
  const selected = catalogue.find(item => item.id === params.get("lesson")) ?? catalogue[0];
  const [entries, setEntries] = useState<CourseEntry[]>(catalogue);
  const [indexError, setIndexError] = useState("");
  const [revision, setRevision] = useState(0);
  const { lesson, loading, error, retry } = useCourseLesson(selected.id);
  useEffect(() => {
    const controller = new AbortController();
    loadCourseIndex(controller.signal, englishPod).then(data => { setEntries(data); setIndexError(""); }).catch(e => { if (!controller.signal.aborted) setIndexError(e.message); });
    return () => controller.abort();
  }, [revision, englishPod]);
  const pool = entries.filter(item => item.category === selected.category);
  const ready = entries.filter(item => item.status === "ready").length;
  const refresh = () => { setRevision(value => value + 1); retry(); };
  return <div className="container-focus space-y-5 pb-8 zen-page-enter">
    <EnglishPageHeader c={c} eyebrow={englishPod ? "ENGLISHPOD DIALOGUES" : "AMERICAN ENGLISH"} title={englishPod ? "EnglishPod 对话" : "美语从头学"} description={englishPod ? "听情景对话原音，逐句练习与听写；完整讲解请到播客中学习。" : "从入门到高级，听原声、读英文，点击任意一句反复练习。"} />
    <Card c={c} className="p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap gap-2" aria-label="课程类别">
        {categories.map(category => <EnglishButton key={category.value} c={c} variant={selected.category === category.value ? "primary" : "secondary"}
          onClick={() => { const first = entries.find(item => item.category === category.value); if (first) setParams({ lesson: first.id }); }}>{category.label} · {category.count}</EnglishButton>)}
      </div>
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <SelectDropdown c={c} value={selected.id} ariaLabel={englishPod ? "选择 EnglishPod 对话" : "选择美语从头学课程"} searchable options={pool.map(item => ({ value: item.id, label: item.title, hint: STATUS_LABELS[item.status ?? "pending"] }))} onChange={id => setParams({ lesson: id })} className="w-full sm:w-80" />
        <p className="text-xs sm:ml-auto" style={{ color: c.fgMuted }}>{ready} / {catalogue.length} 课可学习</p>
        <EnglishButton c={c} variant="secondary" onClick={refresh}>刷新课程</EnglishButton>
      </div>
      {indexError && <p role="alert" className="text-sm" style={{ color: c.danger }}>{indexError}</p>}
    </Card>
    <Card c={c} className="p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <h2 className="text-lg font-semibold" style={{ color: c.fg }}>{selected.title}</h2>
        {lesson && <Link className="text-sm underline underline-offset-4" style={{ color: c.accent }} to={`/listening?lesson=${lesson.id}`}>用这课练听写 →</Link>}
      </div>
      {loading && <p className="py-8 text-center text-sm" style={{ color: c.fgMuted }}>正在加载课程…</p>}
      {error && <div className="py-8 text-center space-y-3"><p role="status" className="text-sm" style={{ color: c.fgMuted }}>{entries.find(item => item.id === selected.id)?.status === "needs-review" ? "这课有待复核的文本或时间边界，通过检查后开放学习。" : error}</p><EnglishButton c={c} variant="secondary" onClick={refresh}>重试加载</EnglishButton></div>}
      {lesson && <CourseAudio key={lesson.id} lesson={lesson} c={c} />}
    </Card>
  </div>;
}
