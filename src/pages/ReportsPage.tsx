import { useState } from "react";
import { EnglishPageHeader, EnglishSegmentedTabs } from "../components/english/EnglishUi";
import { Button, Card } from "../components/ui";
import { loadUserChunks } from "../features/chunks/chunksStore";
import { formatListeningReportTitle, loadListeningReports } from "../features/listening/listeningProgress";
import { formatWritingReportTitle, loadWritingReports, type WritingReport } from "../features/writing/writingProgress";
import type { ThemeColors } from "../types";

const HISTORY_PAGE_SIZE = 5;

function HistoryPager({ page, total, onChange, c }: { page: number; total: number; onChange: (page: number) => void; c: ThemeColors }) {
  const pages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  if (pages <= 1) return null;
  const visible =
    pages <= 7
      ? Array.from({ length: pages }, (_, index) => index)
      : Array.from(new Set([0, 1, page - 1, page, page + 1, pages - 2, pages - 1]))
          .filter((item) => item >= 0 && item < pages)
          .sort((a, b) => a - b);
  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 border-t pt-4" style={{ borderColor: c.borderSub }} aria-label="历史报告分页">
      <p className="text-xs" style={{ color: c.fgMuted }}>第 {page + 1} / {pages} 页 · 共 {total} 条</p>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onChange(page - 1)} disabled={page === 0} className="rounded-lg px-3 py-2 text-xs disabled:opacity-40 cursor-pointer" style={{ background: c.card, color: c.fg }}>上一页</button>
        {visible.map((item, index) => (
          <span key={item} className="flex items-center gap-1">
            {index > 0 && item - visible[index - 1] > 1 && <span className="px-1 text-xs" style={{ color: c.fgMuted }}>…</span>}
            <button type="button" onClick={() => onChange(item)} className="min-w-8 rounded-lg px-2 py-2 text-xs font-semibold cursor-pointer" style={{ background: item === page ? c.accent : c.card, color: item === page ? c.accentFg : c.fg }}>{item + 1}</button>
          </span>
        ))}
        <button type="button" onClick={() => onChange(page + 1)} disabled={page === pages - 1} className="rounded-lg px-3 py-2 text-xs disabled:opacity-40 cursor-pointer" style={{ background: c.card, color: c.fg }}>下一页</button>
      </div>
    </nav>
  );
}

function HistoryDetailHeader({ title, subtitle, onBack, c }: { title: string; subtitle: string; onBack: () => void; c: ThemeColors }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-base font-semibold break-words" style={{ color: c.fg }}>{title}</h2>
        <p className="mt-1 text-xs sm:text-sm" style={{ color: c.fgMuted }}>{subtitle}</p>
      </div>
      <Button type="button" variant="secondary" c={c} onClick={onBack} className="shrink-0">返回列表</Button>
    </div>
  );
}

function ListeningReportHistory({ c }: { c: ThemeColors }) {
  const reports = loadListeningReports();
  const [page, setPage] = useState(0);
  const [selectedAt, setSelectedAt] = useState<number | null>(null);
  const selected = reports.find((report) => report.completedAt === selectedAt);
  if (selected) {
    return (
      <Card c={c}>
        <div className="p-4 sm:p-6 md:p-8">
          <HistoryDetailHeader title={formatListeningReportTitle(selected)} subtitle={new Date(selected.completedAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })} onBack={() => setSelectedAt(null)} c={c} />
          <div className="mt-4 sm:mt-5 space-y-4 sm:space-y-5">
            <section>
              <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>我的默写</p>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed" style={{ color: c.fg }}>{selected.draft}</p>
            </section>
            <section className="rounded-xl p-3.5 sm:p-4" style={{ background: c.inputBg }}>
              <p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>标准原文</p>
              <p className="mt-2 text-sm leading-relaxed" style={{ color: c.fgSub }}>{selected.evaluation.transcript}</p>
            </section>
          </div>
        </div>
      </Card>
    );
  }
  const visibleReports = reports.slice(page * HISTORY_PAGE_SIZE, (page + 1) * HISTORY_PAGE_SIZE);
  return (
    <Card c={c}>
      <div className="p-4 sm:p-6 md:p-8">
        <h2 className="text-base font-semibold" style={{ color: c.fg }}>听力记录</h2>
        <p className="mt-1 text-xs sm:text-sm" style={{ color: c.fgMuted }}>分页保存每次听力默写，可单独查看标准原文和评分。</p>
        {reports.length === 0 ? (
          <p className="py-10 text-center text-sm" style={{ color: c.fgMuted }}>完成一组听力练习后，这里会留下评分记录。</p>
        ) : (
          <>
            <div className="mt-4 sm:mt-5 space-y-2.5 sm:space-y-3">
              {visibleReports.map((report) => (
                <button type="button" key={report.completedAt} onClick={() => setSelectedAt(report.completedAt)} className="flex w-full items-center justify-between gap-3 rounded-xl p-3.5 sm:p-4 text-left cursor-pointer" style={{ background: c.inputBg, border: `1px solid ${c.borderSub}` }}>
                  <div className="min-w-0">
                    <p className="text-sm sm:text-base font-semibold truncate" style={{ color: c.fg }}>{formatListeningReportTitle(report)}</p>
                    <p className="mt-1 text-xs" style={{ color: c.fgMuted }}>{new Date(report.completedAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })}</p>
                  </div>
                  <span className="shrink-0 text-xs sm:text-sm font-medium" style={{ color: c.accent }}>查看详情</span>
                </button>
              ))}
            </div>
            <div className="mt-5"><HistoryPager page={page} total={reports.length} onChange={setPage} c={c} /></div>
          </>
        )}
      </div>
    </Card>
  );
}

function WritingReportHistory({ c }: { c: ThemeColors }) {
  const reports = loadWritingReports();
  const [page, setPage] = useState(0);
  const [selectedAt, setSelectedAt] = useState<number | null>(null);
  const selected = reports.find((report) => report.completedAt === selectedAt);
  if (selected) return <WritingReportDetail report={selected} onBack={() => setSelectedAt(null)} c={c} />;
  const visibleReports = reports.slice(page * HISTORY_PAGE_SIZE, (page + 1) * HISTORY_PAGE_SIZE);
  return (
    <Card c={c}>
      <div className="p-4 sm:p-6 md:p-8">
        <h2 className="text-base font-semibold" style={{ color: c.fg }}>写作记录</h2>
        <p className="mt-1 text-xs sm:text-sm" style={{ color: c.fgMuted }}>每次完成一篇作文都会归档，分页浏览后可进入独立详情。</p>
        {reports.length === 0 ? (
          <p className="py-10 text-center text-sm" style={{ color: c.fgMuted }}>完成一组写作练习后，这里会留下评分记录。</p>
        ) : (
          <>
            <div className="mt-4 sm:mt-5 space-y-2.5 sm:space-y-3">
              {visibleReports.map((report) => (
                <button type="button" key={`${report.topic.id}-${report.completedAt}`} onClick={() => setSelectedAt(report.completedAt)} className="flex w-full items-center justify-between gap-3 rounded-xl p-3.5 sm:p-4 text-left cursor-pointer" style={{ background: c.inputBg, border: `1px solid ${c.borderSub}` }}>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate" style={{ color: c.fg }}>{formatWritingReportTitle(report)}</p>
                    <p className="mt-1 text-xs" style={{ color: c.fgMuted }}>{new Date(report.completedAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })}</p>
                  </div>
                  <span className="shrink-0 text-xs sm:text-sm font-medium" style={{ color: c.accent }}>查看详情</span>
                </button>
              ))}
            </div>
            <div className="mt-5"><HistoryPager page={page} total={reports.length} onChange={setPage} c={c} /></div>
          </>
        )}
      </div>
    </Card>
  );
}

function WritingReportDetail({ report, onBack, c }: { report: WritingReport; onBack: () => void; c: ThemeColors }) {
  const scores: Array<[string, number]> = [["内容", report.evaluation.scores.content], ["语法", report.evaluation.scores.grammar], ["词汇", report.evaluation.scores.vocabulary], ["结构", report.evaluation.scores.structure]];
  return (
    <Card c={c}>
      <div className="p-4 sm:p-6 md:p-8">
        <HistoryDetailHeader title={formatWritingReportTitle(report)} subtitle={new Date(report.completedAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })} onBack={onBack} c={c} />
        <div className="mt-4 sm:mt-5 space-y-4 sm:space-y-5">
          <section><p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>写作任务</p><p className="mt-2 text-sm leading-relaxed" style={{ color: c.fgSub }}>{report.topic.prompt}</p></section>
          <section><p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>我的作文</p><p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed" style={{ color: c.fg }}>{report.draft}</p></section>
          <section><p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>四项评分</p><div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">{scores.map(([label, score]) => <div key={label} className="rounded-xl px-3 py-2" style={{ background: c.inputBg }}><p className="text-xs" style={{ color: c.fgMuted }}>{label}</p><p className="mt-1 text-base font-semibold tabular-nums" style={{ color: c.fg }}>{score}/25</p></div>)}</div></section>
          <section><p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>AI 解析</p><p className="mt-2 text-sm leading-relaxed" style={{ color: c.fgSub }}>{report.evaluation.feedback}</p></section>
          <section className="rounded-xl p-3.5 sm:p-4" style={{ background: c.inputBg }}><p className="text-xs font-semibold tracking-wide" style={{ color: c.fgMuted }}>参考润色稿</p><p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed" style={{ color: c.fg }}>{report.evaluation.revisedWriting}</p></section>
        </div>
      </div>
    </Card>
  );
}

export default function ReportsPage({ c }: { c: ThemeColors }) {
  const [historyTab, setHistoryTab] = useState<"listening" | "writing">("listening");
  const tabs = [
    { id: "listening", label: "听力报告" },
    { id: "writing", label: "写作报告" },
  ] as const;

  const writingReports = loadWritingReports();
  const listeningReports = loadListeningReports();
  const chunksCount = loadUserChunks().length;

  return (
    <div className="container-focus space-y-3.5 sm:space-y-5 pb-8 zen-page-enter">
      <EnglishPageHeader
        c={c}
        eyebrow="LEARNING REPORTS"
        title="历史报告"
        description="按模块归档听写与写作练习的得分、AI 解析与详细记录。"
      >
        <EnglishSegmentedTabs
          tabs={[...tabs]}
          value={historyTab}
          onChange={(value) => setHistoryTab(value as typeof historyTab)}
          ariaLabel="历史报告类型"
          c={c}
        />
      </EnglishPageHeader>

      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        <Card c={c} className="px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[11px] sm:text-xs" style={{ color: "var(--text-muted)" }}>听力报告</p>
          <p className="type-title zen-tnum mt-0.5" style={{ color: "var(--text-primary)" }}>{listeningReports.length} 篇</p>
        </Card>
        <Card c={c} className="px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[11px] sm:text-xs" style={{ color: "var(--text-muted)" }}>写作报告</p>
          <p className="type-title zen-tnum mt-0.5" style={{ color: "var(--accent-primary)" }}>{writingReports.length} 篇</p>
        </Card>
        <Card c={c} className="px-3 py-2.5 sm:px-4 sm:py-3">
          <p className="text-[11px] sm:text-xs" style={{ color: "var(--text-muted)" }}>个人语块库</p>
          <p className="type-title zen-tnum mt-0.5" style={{ color: "var(--text-primary)" }}>{chunksCount} 条</p>
        </Card>
      </div>

      {historyTab === "listening" ? (
        <ListeningReportHistory c={c} />
      ) : (
        <WritingReportHistory c={c} />
      )}
    </div>
  );
}
