import { matchesTerms, searchText } from "../components/ui/searchText";
import { ResetFilters } from "../components/ui/SearchField";
import { useSavedView } from "../features/navigation/studyHistory";
import { useEffect, useMemo, useState } from "react";
import { chunkRoute, loadVocabContexts } from "../features/review/reviewStore";
import { Link, useNavigate } from "react-router";
import { EnglishButton, EnglishEmptyState, EnglishFilterTabs, EnglishLoadMore, EnglishPageHeader } from "../components/english/EnglishUi";
import { Card, Modal, SearchField } from "../components/ui";
import {
  getDueUserChunks,
  loadUserChunks,
  recordUserChunkReview,
  removeUserChunk,
  restoreUserChunk,
  toggleUserChunkMastered,
  type ChunkSource,
  type UserChunk,
} from "../features/chunks/chunksStore";
import { loadCategoryEntries, speakVocabText } from "../features/vocab/vocabStore";
import { hydrateLegacySentenceChunks } from "../features/vocab/sentenceTranslations";
import type { VocabEntry } from "@shared/schemas";
import type { ThemeColors } from "../types";

type StatusFilter = "all" | "pending" | "mastered";
type SourceFilter = "all" | "novel" | "podcast" | "article" | "shows" | "card" | "translator";

function SpeakerIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    </svg>
  );
}

function MasteredIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

function sourceBucket(source: ChunkSource): Exclude<SourceFilter, "all"> {
  if (source === "reading" || source === "novel") return "novel";
  if (source === "show" || source === "shows") return "shows";
  if (source === "podcast") return "podcast";
  if (source === "article") return "article";
  if (source === "translator") return "translator";
  return "card";
}

const SOURCE_LABELS: Record<SourceFilter, string> = {
  all: "全部来源",
  novel: "小说",
  podcast: "播客",
  article: "文章",
  shows: "影视",
  card: "词卡",
  translator: "翻译",
};

export default function ChunksPage({ c }: { c: ThemeColors }) {
  const navigate = useNavigate();
  const [tick, setTick] = useState(0);
  const [sentenceEntries, setSentenceEntries] = useState<VocabEntry[]>([]);
  const [statusFilter, setStatusFilter] = useSavedView<StatusFilter>("chunks:status","all");
  const [sourceFilter, setSourceFilter] = useSavedView<SourceFilter>("chunks:source","all");
  const [chunkLimit, setChunkLimit] = useState(24);
  const [query, setQuery] = useSavedView("chunks:query","");
  const [removedChunk, setRemovedChunk] = useState<UserChunk | null>(null);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewQueue, setReviewQueue] = useState<UserChunk[]>([]);
  const [reviewIdx, setReviewIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    let active = true;
    loadCategoryEntries("sentences").then((entries) => { if (active) setSentenceEntries(entries); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const refresh = () => setTick((t) => t + 1);
    window.addEventListener("workspace:stats-updated", refresh);
    return () => window.removeEventListener("workspace:stats-updated", refresh);
  }, []);

  const contexts = useMemo(loadVocabContexts, [tick]);
  const chunks = hydrateLegacySentenceChunks(loadUserChunks(), sentenceEntries);
  const dueChunks = getDueUserChunks();

  const counts = useMemo(() => {
    let mastered = 0;
    const bySource: Record<Exclude<SourceFilter, "all">, number> = {
      novel: 0,
      podcast: 0,
      article: 0,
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
    const q = searchText(query);
    return chunks.filter((ch) => {
      if (statusFilter === "pending" && ch.mastered) return false;
      if (statusFilter === "mastered" && !ch.mastered) return false;
      if (sourceFilter !== "all" && sourceBucket(ch.source) !== sourceFilter) return false;
      if (q) {
        const hay = searchText(`${ch.en} ${ch.zh} ${ch.context ?? ""} ${ch.sourceRef ?? ""}`);
        if (!matchesTerms(hay, q)) return false;
      }
      return true;
    });
  }, [chunks, statusFilter, sourceFilter, query]);
  useEffect(() => { setChunkLimit(24); }, [statusFilter, sourceFilter, query]);
  const visibleChunks = filteredChunks.slice(0, chunkLimit);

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

  const activeReviewChunk = reviewQueue[reviewIdx] ?? null;
  const unmasteredInView = filteredChunks.filter((ch) => !ch.mastered).length;

  return (
    <div className="container-page space-y-4 pb-8 zen-page-enter">
      <EnglishPageHeader
        c={c}
        title="收藏夹"
        aside={
          counts.pending > 0 ? (
            <EnglishButton variant="primary" c={c} onClick={startChunkReview}>
              开始复习 ({dueChunks.length || counts.pending})
            </EnglishButton>
          ) : undefined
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
              <p className="text-xs" style={{ color: c.fgMuted }}>{stat.label}</p>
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
          <span className="min-w-0 [overflow-wrap:anywhere]">已移除「{removedChunk.en.slice(0, 48)}」</span>
          <button
            type="button"
            className="shrink-0 font-semibold cursor-pointer"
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
          title="还没有收藏"
          description="去「小说」划词收藏、或在「播客」「影视」「词卡」里点收藏，地道表达就会自动汇总到这里。"
          action={
            <EnglishButton variant="primary" c={c} onClick={() => navigate("/reading")}>
              去读小说收集
            </EnglishButton>
          }
        />
      ) : (
        <Card c={c} className="collection-panel min-w-0">
          <div className="p-3.5 sm:p-5 space-y-4">
            <EnglishFilterTabs c={c} ariaLabel="收藏掌握状态" segmented value={statusFilter}
              onChange={id=>setStatusFilter(id as StatusFilter)}
              tabs={[{id:"all",label:"全部 " + counts.total},{id:"pending",label:"未掌握 " + counts.pending},{id:"mastered",label:"已掌握 " + counts.mastered}]} />
            <div className="flex items-center gap-1">
              <SearchField c={c} value={query} onChange={setQuery} label="搜索收藏" placeholder="搜索英文、中文或出处" />
              {(query || sourceFilter !== "all" || statusFilter !== "all") &&
                <ResetFilters onClick={()=>{setQuery("");setStatusFilter("all");setSourceFilter("all");}} />}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <EnglishFilterTabs c={c} ariaLabel="收藏来源" value={sourceFilter}
                onChange={id=>setSourceFilter(id as SourceFilter)}
                tabs={(Object.keys(SOURCE_LABELS) as SourceFilter[]).filter(id=>id==="all" || counts.bySource[id] || id===sourceFilter)
                  .map(id=>({id,label:SOURCE_LABELS[id] + " " + (id==="all" ? counts.total : counts.bySource[id])}))} />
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
                没有符合筛选条件的收藏
              </p>
            ) : (
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {visibleChunks.map((chunk) => {
                  const bucket = sourceBucket(chunk.source);
                  const original = chunkRoute(chunk, contexts[chunk.en.trim().toLowerCase()]);
                  return (
                    <div
                      key={chunk.id}
                      className="min-w-0 rounded-xl p-3 sm:p-4 flex flex-col justify-between gap-3 [overflow-wrap:anywhere]"
                      style={{ background: c.bg, border: `1px solid ${c.borderSub}` }}
                    >
                      <div>
                        <p className="text-[15px] font-semibold leading-snug" style={{ color: c.fg }} lang="en">
                          {chunk.en}
                        </p>
                        {chunk.zh && (
                          <p className="mt-1.5 text-xs leading-relaxed" style={{ color: c.fgSub }}>
                            {chunk.zh}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: c.borderSub }}>
                        <div className="flex flex-1 basis-28 flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className="rounded-md px-1.5 py-0.5 text-xs font-semibold shrink-0"
                            style={{ background: c.inputBg, color: c.fgMuted }}
                          >
                            {SOURCE_LABELS[bucket]}
                          </span>
                          {original && <Link to={original} state={{sourceText:chunk.context, sourceExcerpt:chunk.en}} className="py-2 text-xs font-medium text-accent">回到原文 ›</Link>}
                          {chunk.context && (
                            <span className="text-xs truncate max-w-full" style={{ color: c.fgMuted }} title={chunk.context}>
                              {chunk.context}
                            </span>
                          )}
                        </div>
                        <div className="ml-auto flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => speakVocabText(chunk.en, 0.9)}
                            className="vocab-audio-btn"
                            aria-label="朗读收藏"
                            title="朗读收藏"
                          >
                            <SpeakerIcon />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleUserChunkMastered(chunk.id)}
                            className={`vocab-action-btn ${chunk.mastered ? "mastered" : ""}`}
                            title={chunk.mastered ? "取消掌握" : "标记为已掌握"}
                            aria-label={chunk.mastered ? "取消掌握" : "标记为已掌握"}
                          >
                            <MasteredIcon />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              removeUserChunk(chunk.id);
                              setRemovedChunk(chunk);
                              setTick((value) => value + 1);
                            }}
                            className="vocab-action-btn"
                            title="移除收藏"
                            aria-label="移除收藏"
                          >
                            <TrashIcon />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <EnglishLoadMore c={c} shown={visibleChunks.length} total={filteredChunks.length} onMore={() => setChunkLimit((value) => value + 24)} />
          </div>
        </Card>
      )}

      {/* Recall Review Modal */}
      <Modal c={c} open={reviewOpen} onClose={() => setReviewOpen(false)} label="个人收藏回译复习" maxWidthClassName="max-w-lg">
        {reviewIdx >= reviewQueue.length ? (
          <div className="py-6 text-center space-y-4">
            <p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>REVIEW DONE</p>
            <h3 className="type-page" style={{ color: c.fg }}>本轮收藏复习完成</h3>
            <p className="type-secondary" style={{ color: c.fgMuted }}>已按记忆曲线自动安排下次复习时间。</p>
            <EnglishButton c={c} variant="primary" onClick={() => setReviewOpen(false)}>返回我的收藏</EnglishButton>
          </div>
        ) : activeReviewChunk ? (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium zen-tnum" style={{ color: c.fgMuted }}>
                {reviewIdx + 1} / {reviewQueue.length}
              </span>
              <EnglishButton c={c} variant="ghost" onClick={() => setReviewOpen(false)}>退出</EnglishButton>
            </div>

            <div className="min-w-0 [overflow-wrap:anywhere] rounded-2xl p-4 sm:p-6 text-center space-y-3" style={{ background: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}>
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
    </div>
  );
}
