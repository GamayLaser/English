import { useState } from "react";
import { useNavigate } from "react-router";
import { EnglishPageHeader } from "../components/english/EnglishUi";
import { ERROR_LABELS } from "../components/english/RadarScoreCard";
import { Button, Card } from "../components/ui";
import { loadWrongBook, removeWrongBookItem, saveWrongBook } from "../features/english/storage";
import type { WrongBookItem } from "../features/english/types";
import { speakVocabText } from "../features/vocab/vocabStore";
import type { ThemeColors } from "../types";

export default function WrongbookPage({
  c,
  onStartPractice,
}: {
  c: ThemeColors;
  onStartPractice?: () => void;
}) {
  const navigate = useNavigate();
  const [rawItems, setRawItems] = useState<WrongBookItem[]>(() => loadWrongBook());
  const items: WrongBookItem[] = [...rawItems].sort(
    (a, b) => b.wrongCount - a.wrongCount || (a.lastReviewedAt || 0) - (b.lastReviewedAt || 0),
  );
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showPassed, setShowPassed] = useState(false);
  const [removedItem, setRemovedItem] = useState<WrongBookItem | null>(null);
  const pending = items.filter((item) => item.lastVerdict !== "acceptable");
  const visible = showPassed ? items : pending;
  const goPractice = onStartPractice ?? (() => navigate("/practice?source=wrongbook"));

  function handleRemove(item: WrongBookItem) {
    setRawItems(removeWrongBookItem(item.sentence.id));
    setRemovedItem(item);
  }

  function undoRemove() {
    if (!removedItem) return;
    const next = [removedItem, ...loadWrongBook().filter((item) => item.sentence.id !== removedItem.sentence.id)];
    saveWrongBook(next);
    setRawItems(next);
    setRemovedItem(null);
  }

  return (
    <div className="container-focus space-y-3.5 sm:space-y-5 pb-8 zen-page-enter">
      <EnglishPageHeader
        c={c}
        eyebrow="REVIEW QUEUE"
        title="错题本"
        description="默认只显示还没通过的题。开始强化后，这一组全部来自错题本。"
        aside={
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <span
              className="rounded-xl px-2.5 py-1.5 text-xs font-semibold zen-tnum"
              style={{ background: c.inputBg, color: c.fgMuted }}
            >
              待复习 {pending.length} 题
            </span>
            {items.length > pending.length && (
              <Button type="button" variant="secondary" c={c} onClick={() => setShowPassed((v) => !v)} className="text-xs px-2.5 py-1.5">
                {showPassed ? "隐藏已通过" : `已通过 ${items.length - pending.length}`}
              </Button>
            )}
            <Button type="button" variant="primary" c={c} onClick={goPractice} className="ml-auto sm:ml-0 text-xs sm:text-sm">
              开始错题强化
            </Button>
          </div>
        }
      />

      {removedItem && (
        <div className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm" style={{ background: c.inputBg, color: c.fg }}>
          <span className="min-w-0 truncate">已移出「{removedItem.sentence.en}」</span>
          <Button type="button" variant="secondary" c={c} onClick={undoRemove} className="shrink-0">撤销</Button>
        </div>
      )}

      {visible.length === 0 ? (
        <Card c={c}>
          <p className="py-12 text-center text-sm" style={{ color: c.fgMuted }}>
            还没有需要复习的题目。
          </p>
        </Card>
      ) : (
        <div className="space-y-2.5 sm:space-y-3">
          {visible.map((item) => {
            const isOpen = expandedId === item.sentence.id;
            return (
              <Card key={item.sentence.id} c={c} className="p-3.5 sm:p-5 space-y-2.5 sm:space-y-3">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <p
                      className="text-[15px] sm:text-base font-bold leading-snug break-words"
                      style={{ color: "var(--text-primary)" }}
                      lang="en"
                    >
                      {item.sentence.en}
                    </p>
                    <p className="mt-1 text-xs sm:text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                      {item.sentence.zh}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => speakVocabText(item.sentence.en, 0.9)}
                    className="grid size-8 shrink-0 place-items-center rounded-lg cursor-pointer transition-colors"
                    style={{ background: c.accentDim, color: c.accent }}
                    aria-label="朗读句子"
                    title="朗读句子"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
                    </svg>
                  </button>
                </div>

                {item.latestAttempt && (
                  <div
                    className="rounded-xl px-3 py-2 text-xs space-y-1 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:gap-2"
                    style={{ background: "var(--bg-subtle)" }}
                  >
                    <p className="line-through opacity-75 break-words" style={{ color: "var(--text-muted)" }}>
                      原答：{item.latestAttempt.answer}
                    </p>
                    <span className="hidden sm:inline" style={{ color: "var(--text-muted)" }}>→</span>
                    <p className="font-semibold break-words" style={{ color: "var(--accent-primary)" }}>
                      参考：{item.latestAttempt.evaluation.acceptedTranslations[0] || item.sentence.en}
                    </p>
                  </div>
                )}

                {item.latestAttempt && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {item.latestAttempt.evaluation.issues.map((issue, idx) => (
                        <span
                          key={idx}
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}
                        >
                          {ERROR_LABELS[issue.category]}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : item.sentence.id)}
                      className="text-xs font-medium cursor-pointer ml-auto"
                      style={{ color: c.accent }}
                    >
                      {isOpen ? "收起解析" : "展开解析"}
                    </button>
                  </div>
                )}

                {item.latestAttempt && isOpen && (
                  <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                    {item.latestAttempt.evaluation.feedback}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: "var(--border-subtle)" }}>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[11px] font-medium zen-tnum"
                    style={{ background: "var(--bg-subtle)", color: "var(--text-muted)" }}
                  >
                    错 {item.wrongCount} 次 · 复习 {item.reviewCount} 次
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      variant="secondary"
                      c={c}
                      className="h-7 sm:h-8 px-2.5 text-xs"
                      onClick={() =>
                        onStartPractice
                          ? onStartPractice()
                          : navigate(`/practice?wrongId=${encodeURIComponent(item.sentence.id)}`)
                      }
                    >
                      强化
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      c={c}
                      className="h-7 sm:h-8 px-2 text-xs"
                      onClick={() => handleRemove(item)}
                    >
                      移出
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
