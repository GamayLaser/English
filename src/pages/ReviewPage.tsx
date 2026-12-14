import { useSavedView } from "../features/navigation/studyHistory";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import type { VocabEntry } from "@shared/schemas";
import { REVIEW_GRADE_LABELS, describeNextInterval, type ReviewGrade } from "@shared/spacedRepetition";
import { Card } from "../components/ui";
import { EnglishButton, EnglishEmptyState, EnglishFilterTabs, EnglishPageHeader } from "../components/english/EnglishUi";
import { REVIEW_KIND_LABELS, gradeReviewItem, loadDueReviewQueue, todayReviewedCount, type ReviewItem } from "../features/review/reviewStore";
import { loadAllVocabEntries, loadCategoryEntries, loadVocabIndex, speakVocabText } from "../features/vocab/vocabStore";
import type { ThemeColors } from "../types";

type Filter = "all" | "vocab" | "sentence" | "wrong";
const FILTERS = [{ id: "all", label: "全部" }, { id: "vocab", label: "生词/词组" }, { id: "sentence", label: "句子" }, { id: "wrong", label: "错题" }] as const;
const matches = (item: ReviewItem, filter: Filter) => filter === "all" || (filter === "vocab" ? item.kind === "word" || item.kind === "phrase" : filter === "sentence" ? item.kind === "sentence" : item.kind === "wrong" || item.kind === "ai-writing");

function highlight(text: string, word: string, c: ThemeColors) {
  const index = word ? text.toLowerCase().indexOf(word.toLowerCase()) : -1;
  if (index < 0) return text;
  return <>{text.slice(0, index)}<mark className="rounded px-0.5" style={{ background: c.accentDim, color: c.accent }}>{text.slice(index, index + word.length)}</mark>{text.slice(index + word.length)}</>;
}

export default function ReviewPage({ c }: { c: ThemeColors }) {
  const [entries, setEntries] = useState<Map<string, VocabEntry> | undefined>();
  const [version, setVersion] = useState(0);
  const [filter, setFilter] = useSavedView<Filter>("review:filter","all");
  const [revealed, setRevealed] = useState(false);
  const [done, setDone] = useState(() => todayReviewedCount());

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const index = await loadVocabIndex();
        const [all, sentences] = await Promise.all([loadAllVocabEntries(index), loadCategoryEntries("sentences").catch(() => [] as VocabEntry[])]);
        const map = new Map<string, VocabEntry>();
        for (const entry of [...all, ...sentences]) { map.set(entry.id, entry); for (const legacy of entry.legacyIds ?? []) if (!map.has(legacy)) map.set(legacy, entry); }
        if (active) setEntries(map);
      } catch { if (active) setEntries(new Map()); }
    })();
    return () => { active = false; };
  }, []);

  const queue = useMemo(() => loadDueReviewQueue({ vocabEntries: entries }), [entries, version]);
  const visible = queue.filter((item) => matches(item, filter));
  const current = visible[0];
  const now = Date.now();

  useEffect(() => setRevealed(false), [current?.id]);

  function grade(value: ReviewGrade) {
    if (!current) return;
    gradeReviewItem(current, value);
    setDone(todayReviewedCount());
    setVersion((v) => v + 1);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!current || (event.target as HTMLElement | null)?.closest("input,textarea,button,a")) return;
      if (event.key === " " && !revealed) { event.preventDefault(); setRevealed(true); }
      else if (revealed && (event.key === "1" || event.key === "2" || event.key === "3")) grade((["forgot", "fuzzy", "know"] as const)[Number(event.key) - 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const counts = { all: queue.length, vocab: queue.filter((i) => matches(i, "vocab")).length, sentence: queue.filter((i) => matches(i, "sentence")).length, wrong: queue.filter((i) => matches(i, "wrong")).length };

  return <div className="container-page flex flex-col gap-3 pb-8 zen-page-enter sm:gap-4">
    <EnglishPageHeader c={c} title="今日复习"
      aside={<span className="inline-flex h-9 items-center rounded-xl px-3 text-xs font-semibold zen-tnum" style={{ background: c.inputBg, color: c.accent }}>今日已复习 {done} · 待复习 {queue.length}</span>}>
      <EnglishFilterTabs c={c} ariaLabel="复习类型" value={filter} onChange={(v) => setFilter(v as Filter)} tabs={FILTERS.map((f) => ({ id: f.id, label: f.label + " " + counts[f.id] }))} />
    </EnglishPageHeader>

    {!current ? <EnglishEmptyState c={c} title={queue.length ? "这一类已经复习完了" : "今天的复习都完成了"} description=""
      action={queue.length ? <button type="button" className="min-h-11 text-sm font-semibold text-accent" onClick={()=>setFilter("all")}>查看全部待复习</button> : <Link to="/today" className="inline-flex min-h-10 md:min-h-8 items-center text-sm font-semibold" style={{ color: c.accent }}>回到今日 →</Link>} /> :
    <Card c={c} data-testid="review-card">
      <div className="p-4 sm:p-8 flex flex-col items-center text-center gap-3 min-h-[260px]">
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          <span className="rounded-md px-1.5 py-0.5 font-medium" style={{ background: c.accentDim, color: c.accent }}>{REVIEW_KIND_LABELS[current.kind]}</span>
          {current.sourceLabel && <span className="truncate max-w-[260px]" style={{ color: c.fgMuted }}>{current.sourceLabel}</span>}
          <span className="zen-tnum" style={{ color: c.fgMuted }}>剩余 {visible.length}</span>
        </div>
        <div className="flex items-center gap-2">
          <p lang={current.frontLang} className={(current.front.length > 60 ? "text-lg sm:text-xl" : "text-2xl sm:text-3xl") + " font-bold leading-snug break-words"} style={{ color: c.fg }}>{current.front}</p>
          {current.frontLang === "en" && <button type="button" aria-label="播放发音" title="播放发音" onClick={() => speakVocabText(current.front, 0.9)} className="grid size-8 shrink-0 place-items-center rounded-lg cursor-pointer" style={{ background: "var(--bg-subtle)", color: c.accent }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg></button>}
        </div>
        {!revealed ? <EnglishButton variant="secondary" c={c} className="mt-4" onClick={() => setRevealed(true)}>显示答案 <span className="opacity-50 text-[11px]">空格</span></EnglishButton> : <>
          <p lang={current.frontLang === "en" ? "zh" : "en"} className="max-w-xl whitespace-pre-wrap text-base leading-relaxed" style={{ color: c.fgSub }}>{current.back || "（暂无释义）"}</p>
          {current.context && <div className="w-full max-w-xl rounded-xl p-3 text-left text-sm leading-relaxed" style={{ background: c.inputBg, border: "1px solid " + c.borderSub, color: c.fgSub }}>
            <p className="mb-1 text-[11px] font-semibold" style={{ color: c.fgMuted }}>原句语境</p>
            <p lang="en">{highlight(current.context, current.frontLang === "en" ? current.front : "", c)}</p>
          </div>}
          {current.route && <Link to={current.route} state={{sourceText:current.context, sourceExcerpt:current.front}} className="text-xs font-semibold" style={{ color: c.accent }}>回到原文 / 原题 →</Link>}
          <div className="mt-2 grid w-full max-w-md grid-cols-3 gap-2">
            {(["forgot", "fuzzy", "know"] as const).map((g, i) => <button key={g} type="button" onClick={() => grade(g)} className="rounded-xl border px-2 py-2.5 text-sm font-semibold cursor-pointer transition-opacity hover:opacity-90"
              style={{ background: g === "know" ? c.successDim : g === "forgot" ? c.dangerDim : c.warningDim, color: g === "know" ? c.success : g === "forgot" ? c.danger : c.warning, borderColor: c.borderSub }}>
              {REVIEW_GRADE_LABELS[g]}<span className="block text-[11px] font-normal opacity-80 zen-tnum">{describeNextInterval(current.state, g, now)} 后 · {i + 1}</span>
            </button>)}
          </div>
        </>}
      </div>
    </Card>}
  </div>;
}
