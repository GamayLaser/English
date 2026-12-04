import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { EnglishButton, EnglishEmptyState, EnglishFilterTabs, EnglishPageHeader } from "../components/english/EnglishUi";
import { Card, Modal, SearchField } from "../components/ui";
import { uiFieldClassName, uiFieldStyle } from "../components/ui/styles";
import {
  addUserChunk,
  getDueUserChunks,
  loadUserChunks,
  recordUserChunkReview,
  removeUserChunk,
  restoreUserChunk,
  toggleUserChunkMastered,
  type ChunkSource,
  type UserChunk,
} from "../features/chunks/chunksStore";
import { speakVocabText } from "../features/vocab/vocabStore";
import type { ThemeColors } from "../types";

type StatusFilter = "all" | "pending" | "mastered";
type SourceFilter = "all" | "novel" | "podcast" | "shows" | "card" | "translator";

function SpeakerIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    </svg>
  );
}

function sourceBucket(source: ChunkSource): Exclude<SourceFilter, "all"> {
  if (source === "reading" || source === "novel") return "novel";
  if (source === "show" || source === "shows") return "shows";
  if (source === "podcast") return "podcast";
  if (source === "translator") return "translator";
  return "card";
}

const SOURCE_LABELS: Record<SourceFilter, string> = {
  all: "全部来源",
  novel: "小说",
  podcast: "播客",
  shows: "美剧",
  card: "词卡",
  translator: "翻译",
};

export default function ChunksPage({ c }: { c: ThemeColors }) {
  const navigate = useNavigate();
  const [tick, setTick] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [query, setQuery] = useState("");
  const [removedChunk, setRemovedChunk] = useState<UserChunk | null>(null);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewQueue, setReviewQueue] = useState<UserChunk[]>([]);
  const [reviewIdx, setReviewIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [newEn, setNewEn] = useState("");
  const [newZh, setNewZh] = useState("");
  const [newContext, setNewContext] = useState("");

  useEffect(() => {
    const refresh = () => setTick((t) => t + 1);
    window.addEventListener("workspace:stats-updated", refresh);
    return () => window.removeEventListener("workspace:stats-updated", refresh);
  }, []);

  void tick;
  const chunks = loadUserChunks();
  const dueChunks = getDueUserChunks();

  const counts = useMemo(() => {
    let mastered = 0;
    const bySource: Record<Exclude<SourceFilter, "all">, number> = {
      novel: 0,
      podcast: 0,
      shows: 0,
      card: 0,
      translator: 0,
    };
    for (const ch of chunks) {
      if (ch.mastered) mastered++;
      bySource[sourceBucket(ch.source)]++;
    }
    return {
      total: chunks.length,
      mastered,
      pending: chunks.length - mastered,
      due: dueChunks.length,
      bySource,
    };
  }, [chunks, dueChunks.length]);

  const filteredChunks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chunks.filter((ch) => {
      if (statusFilter === "pending" && ch.mastered) return false;
      if (statusFilter === "mastered" && !ch.mastered) return false;
      if (sourceFilter !== "all" && sourceBucket(ch.source) !== sourceFilter) return false;
      if (q) {
        const hay = `${ch.en} ${ch.zh} ${ch.context ?? ""} ${ch.sourceRef ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [chunks, statusFilter, sourceFilter, query]);

  function startChunkReview() {
    const sourcePool = sourceFilter === "all" ? chunks : chunks.filter((ch) => sourceBucket(ch.source) === sourceFilter);
    const duePool = sourcePool.filter((ch) => !ch.mastered && (ch.nextReviewAt ?? 0) <= Date.now());
    const list = duePool.length > 0 ? duePool : sourcePool.filter((ch) => !ch.mastered);
    if (!list.length) return;
    setReviewQueue(list.slice(0, 15));
    setReviewIdx(0);
    setRevealed(false);
    setReviewOpen(true);
  }

  function handleAddChunk(e: FormEvent) {
    e.preventDefault();
    if (!newEn.trim()) return;
    addUserChunk({
      en: newEn.trim(),
      zh: newZh.trim(),
      context: newContext.trim() || undefined,
      source: "card",
    });
    setNewEn("");
    setNewZh("");
    setNewContext("");
    setAddOpen(false);
    setTick((t) => t + 1);
  }

  const activeReviewChunk = reviewQueue[reviewIdx] ?? null;
  const unmasteredInView = filteredChunks.filter((ch) => !ch.mastered).length;

  return (
    <div className="max-w-6xl mx-auto space-y-4 pb-8 zen-page-enter">
      <EnglishPageHeader
        c={c}
        eyebrow="MY CHUNKS · 个人语块本"
        title="我的语块本"
        description="集中管理你在小说、播客、美剧与词卡中收藏的地道表达，支持按来源筛选与间隔重复回译复习。"
        aside={
          <>
            {counts.pending > 0 && (
              <EnglishButton variant="primary" c={c} onClick={startChunkReview}>
                开始语块复习 ({dueChunks.length || counts.pending})
              </EnglishButton>
            )}
            <EnglishButton variant="secondary" c={c} onClick={() => setAddOpen(true)}>
              + 新增语块
            </EnglishButton>
          </>
        }
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {[
            { label: "累计收藏", value: counts.total, color: c.fg },
            { label: "待复习", value: counts.due, color: c.accent },
            { label: "未掌握", value: counts.pending, color: c.fgSub },
            { label: "已掌握", value: counts.mastered, color: c.success },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl px-3 py-2.5"
              style={{ background: c.bg, border: `1px solid ${c.borderSub}` }}
            >
              <p className="text-[11px]" style={{ color: c.fgMuted }}>{stat.label}</p>
              <p className="mt-0.5 text-xl font-bold zen-tnum" style={{ color: stat.color }}>{stat.value}</p>
            </div>
          ))}
        </div>
      </EnglishPageHeader>

      {removedChunk && (
        <div
          className="flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-sm"
          style={{ background: c.card, border: `1px solid ${c.borderSub}`, color: c.fg }}
        >
          <span>已移除「{removedChunk.en.slice(0, 48)}」</span>
          <button
            type="button"
            className="font-semibold cursor-pointer"
            style={{ color: c.accent }}
            onClick={() => {
              restoreUserChunk(removedChunk);
              setRemovedChunk(null);
              setTick((value) => value + 1);
            }}
          >
            撤销
          </button>
        </div>
      )}

      {chunks.length === 0 ? (
        <EnglishEmptyState
          c={c}
          title="还没有收藏语块"
          description="去「小说」划词收藏、或在「播客」「美剧」「词卡」里点收藏，地道表达就会自动汇总到这里。"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <EnglishButton variant="primary" c={c} onClick={() => navigate("/reading")}>
                去读小说收集
              </EnglishButton>
              <EnglishButton variant="secondary" c={c} onClick={() => setAddOpen(true)}>
                手动添加一条
              </EnglishButton>
            </div>
          }
        />
      ) : (
        <Card c={c}>
          <div className="p-3.5 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <EnglishFilterTabs
                c={c}
                ariaLabel="语块掌握状态"
                value={statusFilter}
                onChange={(v) => setStatusFilter(v as StatusFilter)}
                tabs={[
                  { id: "all", label: `全部 (${counts.total})` },
                  { id: "pending", label: `未掌握 (${counts.pending})` },
                  { id: "mastered", label: `已掌握 (${counts.mastered})` },
                ]}
              />
              <SearchField
                c={c}
                value={query}
                onChange={setQuery}
                label="搜索语块"
                placeholder="搜索英文、中文或出处…"
                className="sm:max-w-[260px]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "novel", "podcast", "shows", "card", "translator"] as SourceFilter[]).map((src) => {
                const count = src === "all" ? counts.total : counts.bySource[src];
                if (src !== "all" && count === 0) return null;
                const active = sourceFilter === src;
                return (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setSourceFilter(src)}
                    className="rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors"
                    style={
                      active
                        ? { background: c.accentDim, color: c.accent }
                        : { background: c.inputBg, color: c.fgMuted }
                    }
                  >
                    {SOURCE_LABELS[src]} ({count})
                  </button>
                );
              })}
              {unmasteredInView > 0 && sourceFilter !== "all" && (
                <button
                  type="button"
                  onClick={startChunkReview}
                  className="ml-auto text-xs font-semibold cursor-pointer"
                  style={{ color: c.accent }}
                >
                  仅复习本来源 ({unmasteredInView}) →
                </button>
              )}
            </div>

            {filteredChunks.length === 0 ? (
              <p className="py-10 text-center text-sm" style={{ color: c.fgMuted }}>
                没有符合筛选条件的语块
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredChunks.map((chunk) => {
                  const bucket = sourceBucket(chunk.source);
                  return (
                    <div
                      key={chunk.id}
                      className="rounded-xl p-4 flex flex-col justify-between gap-3"
                      style={{ background: c.bg, border: `1px solid ${c.borderSub}` }}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-[15px] font-semibold leading-snug break-words" style={{ color: c.fg }} lang="en">
                            {chunk.en}
                          </p>
                          <button
                            type="button"
                            onClick={() => speakVocabText(chunk.en, 0.9)}
                            className="grid size-7 shrink-0 place-items-center rounded-full cursor-pointer"
                            style={{ background: c.accentDim, color: c.accent }}
                            aria-label="朗读语块"
                          >
                            <SpeakerIcon />
                          </button>
                        </div>
                        {chunk.zh && (
                          <p className="mt-1.5 text-xs leading-relaxed" style={{ color: c.fgSub }}>
                            {chunk.zh}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span
                            className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{ background: c.inputBg, color: c.fgMuted }}
                          >
                            {SOURCE_LABELS[bucket]}
                          </span>
                          {chunk.context && (
                            <span className="text-[11px] truncate max-w-full" style={{ color: c.fgMuted }} title={chunk.context}>
                              {chunk.context}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: c.borderSub }}>
                        <button
                          type="button"
                          onClick={() => toggleUserChunkMastered(chunk.id)}
                          className="rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                          style={{
                            background: chunk.mastered ? c.successDim : c.inputBg,
                            color: chunk.mastered ? c.success : c.fgMuted,
                          }}
                        >
                          {chunk.mastered ? "已掌握 ✓" : "标记掌握"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            removeUserChunk(chunk.id);
                            setRemovedChunk(chunk);
                            setTick((value) => value + 1);
                          }}
                          className="text-[11px] cursor-pointer hover:opacity-80"
                          style={{ color: c.fgMuted }}
                        >
                          移除
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Recall Review Modal */}
      <Modal c={c} open={reviewOpen} onClose={() => setReviewOpen(false)} label="个人语块回译复习" maxWidthClassName="max-w-lg">
        {reviewIdx >= reviewQueue.length ? (
          <div className="py-6 text-center space-y-4">
            <p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>REVIEW DONE</p>
            <h3 className="type-page" style={{ color: c.fg }}>本轮语块复习完成</h3>
            <p className="type-secondary" style={{ color: c.fgMuted }}>已按记忆曲线自动安排下次复习时间。</p>
            <EnglishButton c={c} variant="primary" onClick={() => setReviewOpen(false)}>返回语块本</EnglishButton>
          </div>
        ) : activeReviewChunk ? (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium zen-tnum" style={{ color: c.fgMuted }}>
                {reviewIdx + 1} / {reviewQueue.length}
              </span>
              <EnglishButton c={c} variant="ghost" onClick={() => setReviewOpen(false)}>退出</EnglishButton>
            </div>

            <div className="rounded-2xl p-6 text-center space-y-3" style={{ background: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}>
              <p className="text-xs font-semibold" style={{ color: c.accent }}>
                {activeReviewChunk.zh ? "看中文，试着开口说出英文" : "听音写英文：先听一遍，再把这句写出来"}
              </p>
              <h3 className="text-xl font-bold" style={{ color: "var(--text-primary)" }}>
                {activeReviewChunk.zh || "这一句没有中文，先听发音回忆英文。"}
              </h3>
              {!activeReviewChunk.zh && !revealed && (
                <button
                  type="button"
                  onClick={() => speakVocabText(activeReviewChunk.en, 0.9)}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer"
                  style={{ background: c.accentDim, color: c.accent }}
                >
                  听这一句
                </button>
              )}
              {activeReviewChunk.context && (
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  出处：{activeReviewChunk.context}
                </p>
              )}

              {revealed && (
                <div className="pt-4 mt-4 border-t space-y-2" style={{ borderColor: "var(--border-subtle)" }}>
                  <p className="text-2xl font-bold" style={{ color: "var(--accent-primary)" }} lang="en">
                    {activeReviewChunk.en}
                  </p>
                  <button
                    type="button"
                    onClick={() => speakVocabText(activeReviewChunk.en, 0.9)}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer"
                    style={{ background: c.accentDim, color: c.accent }}
                  >
                    重听发音
                  </button>
                </div>
              )}
            </div>

            {!revealed ? (
              <EnglishButton
                c={c}
                variant="primary"
                className="w-full"
                onClick={() => {
                  setRevealed(true);
                  speakVocabText(activeReviewChunk.en, 0.9);
                }}
              >
                查看英文并朗读
              </EnglishButton>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <EnglishButton
                  c={c}
                  variant="secondary"
                  onClick={() => {
                    recordUserChunkReview(activeReviewChunk.id, false);
                    setRevealed(false);
                    setReviewIdx((i) => i + 1);
                  }}
                >
                  没记住，再练练
                </EnglishButton>
                <EnglishButton
                  c={c}
                  variant="primary"
                  onClick={() => {
                    recordUserChunkReview(activeReviewChunk.id, true);
                    setRevealed(false);
                    setReviewIdx((i) => i + 1);
                  }}
                >
                  记住了 ✓
                </EnglishButton>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Quick Add Chunk Modal */}
      <Modal c={c} open={addOpen} onClose={() => setAddOpen(false)} label="新增个人语块" maxWidthClassName="max-w-md">
        <form onSubmit={handleAddChunk} className="space-y-4">
          <h3 className="text-base font-semibold" style={{ color: c.fg }}>
            新增一条语块
          </h3>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium" style={{ color: c.fgSub }}>英文表达 *</label>
            <input
              required
              value={newEn}
              onChange={(e) => setNewEn(e.target.value)}
              placeholder="例如：get the hang of it"
              className={uiFieldClassName()}
              style={uiFieldStyle(c)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium" style={{ color: c.fgSub }}>中文释义</label>
            <input
              value={newZh}
              onChange={(e) => setNewZh(e.target.value)}
              placeholder="例如：摸到门道，掌握窍门"
              className={uiFieldClassName()}
              style={uiFieldStyle(c)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium" style={{ color: c.fgSub }}>出处备注（选填）</label>
            <input
              value={newContext}
              onChange={(e) => setNewContext(e.target.value)}
              placeholder="例如：日常口语 / 第 3 集"
              className={uiFieldClassName()}
              style={uiFieldStyle(c)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <EnglishButton type="button" variant="ghost" c={c} onClick={() => setAddOpen(false)}>取消</EnglishButton>
            <EnglishButton type="submit" variant="primary" c={c}>保存语块</EnglishButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
