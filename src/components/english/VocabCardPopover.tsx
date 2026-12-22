import { memo, useEffect, useMemo, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import type { VocabEntry } from "@shared/schemas";
import { tokenizeVocabMatches, type VocabMatcher, type VocabToken } from "../../features/vocab/vocabMatcher";
import { getCardImageUrl, playVocabEntryAudio, speakVocabText } from "../../features/vocab/vocabStore";
import { rememberVocabContext } from "../../features/review/reviewStore";
import { difficultyBand } from "@shared/adaptiveDifficulty";
import type { ThemeColors } from "../../types";
import { useCadenceDismiss } from "../../features/navigation/cadenceBackStack";
import { useSavedView } from "../../features/navigation/studyHistory";
import { ZenCheckbox } from "../ui";
import { getHeadwordZh, loadMeaningZhMap, SHOW_VOCAB_ZH_KEY } from "../../features/vocab/meaningZh";
import { getEntryMode } from "../../features/vocab/vocabStore";
import { LiaisonText } from "../reading/LiaisonText";

export type VocabCardAnchor = {
  entry: VocabEntry;
  x: number;
  y: number;
  above: boolean;
  contextSentence: string;
};

/** Optional enrichment fields that newer vocab data may carry (100-point difficulty, phonetics, collocations). */
type RichVocabEntry = VocabEntry & {
  phonetic?: string;
  ipa?: string;
  difficultyScore?: number;
  definitionEn?: string;
  collocations?: string[];
  examples?: Array<{ en: string; zh?: string }>;
};

function HighlightedSentence({ text, word, accent }: { text: string; word: string; accent: string }) {
  const needle = word.trim().toLowerCase();
  const index = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (index < 0) return <>{text}</>;
  return <>{text.slice(0, index)}<b style={{ color: accent }}>{text.slice(index, index + needle.length)}</b>{text.slice(index + needle.length)}</>;
}

export function placeVocabCard(
  entry: VocabEntry,
  event: MouseEvent<HTMLElement>,
  contextSentence: string,
): VocabCardAnchor | null {
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) return null;
  event.stopPropagation();
  const rect = event.currentTarget.getBoundingClientRect();
  const cardWidth = Math.min(300, window.innerWidth - 24);
  const x = Math.min(
    Math.max(cardWidth / 2 + 12, rect.left + rect.width / 2),
    window.innerWidth - cardWidth / 2 - 12,
  );
  const spaceBelow = window.innerHeight - rect.bottom;
  const spaceAbove = rect.top;
  const above = spaceBelow < 380 && spaceAbove > spaceBelow;
  const y = above ? Math.max(12, rect.top - 8) : Math.min(window.innerHeight - 12, rect.bottom + 8);
  return { entry, x, y, above, contextSentence };
}

export const VocabLinkedText = memo(function VocabLinkedText({
  text,
  matcher,
  excludedIds,
  tokens: precomputedTokens,
  className,
  hitClassName,
  showLiaison = false,
  onOpen,
}: {
  text: string;
  matcher: VocabMatcher | null;
  excludedIds?: Set<string>;
  tokens?: VocabToken[];
  className?: string;
  hitClassName?: string;
  showLiaison?: boolean;
  onOpen: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
}) {
  const tokens = useMemo(
    () => precomputedTokens ?? tokenizeVocabMatches(text, matcher, { excludedIds }),
    [precomputedTokens, text, matcher, excludedIds],
  );
  if (showLiaison && (!matcher || !tokens.some((t) => t.entry && !excludedIds?.has(t.entry.id)))) {
    return (
      <span className={className}>
        <LiaisonText text={text} />
      </span>
    );
  }
  return (
    <>
      {tokens.map((token, index) => {
        const entry = token.entry;
        const activeEntry = entry && !excludedIds?.has(entry.id) ? entry : undefined;
        return activeEntry ? (
          <span
            key={index}
            className={hitClassName ?? "novel-vocab-hit"}
            onMouseUp={(event) => event.stopPropagation()}
            onTouchEnd={(event) => event.stopPropagation()}
            onClick={(event) => onOpen(activeEntry, event, text)}
          >
            {showLiaison ? <LiaisonText text={token.text} /> : token.text}
          </span>
        ) : (
          <span key={index} className={className}>
            {showLiaison ? <LiaisonText text={token.text} /> : token.text}
          </span>
        );
      })}
    </>
  );
});

const VocabCardPopoverBody = memo(function VocabCardPopoverBody({
  contextRoute,
  sourceLabel,
  c,
  card,
  bookmarked,
  mastered,
  cdnBaseUrl,
  onClose,
  onToggleBookmark,
  onToggleMastered,
}: {
  contextRoute?: string;
  sourceLabel?: string;
  c: ThemeColors;
  card: VocabCardAnchor;
  bookmarked: boolean;
  mastered: boolean;
  cdnBaseUrl: string;
  onClose: () => void;
  onToggleBookmark: (entry: VocabEntry, contextSentence: string) => void;
  onToggleMastered: (entryId: string) => void;
}) {
  const [imgOk, setImgOk] = useState(true);
  const [meaningMap, setMeaningMap] = useState<Record<string, string>>({});
  const [showZh, setShowZh] = useSavedView(SHOW_VOCAB_ZH_KEY, false);
  const [isMobileSheet, setIsMobileSheet] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 767.98px)").matches,
  );
  useEffect(() => {
    void loadMeaningZhMap().then(setMeaningMap);
  }, []);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767.98px)");
    const update = () => setIsMobileSheet(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useCadenceDismiss(true, onClose);
  const entry = card.entry as RichVocabEntry;
  const phonetic = entry.phonetic || entry.ipa;
  const score = typeof entry.difficultyScore === "number" && Number.isFinite(entry.difficultyScore) ? Math.round(entry.difficultyScore) : null;
  // Prefer the band baked into the cleaned vocab data (1-25/26-50/51-75/76-100) so the popover matches the library filters.
  const band = score === null ? "" : entry.difficultyBand || difficultyBand(score);
  const examples = (entry.examples?.length ? entry.examples : entry.sentence && entry.sentence.trim() !== card.contextSentence.trim() ? [{ en: entry.sentence, zh: entry.sentenceZh }] : []).slice(0, 2);
  const headwordZh = getHeadwordZh(card.entry, meaningMap);
  const vocabMode = getEntryMode(card.entry);
  const zhOnly = showZh && Boolean(headwordZh) && vocabMode !== "sentence";
  const toggleBookmark = () => {
    if (!bookmarked) {
      const route = contextRoute ?? (typeof window !== "undefined" ? window.location.pathname + window.location.search : undefined);
      rememberVocabContext(card.entry, card.contextSentence, route, sourceLabel);
    }
    onToggleBookmark(card.entry, card.contextSentence);
  };
  const play = () => {
    // Headword only. Bundled clip when present; otherwise dict audio (Android WebView-safe) via speakVocabText.
    if (entry.audioUrl) playVocabEntryAudio(entry, 0.95, entry.audioText || entry.word);
    else speakVocabText(entry.audioText || entry.word, 0.95);
  };
  return (
    <>
      <div className="fixed inset-0 z-[55]" onClick={onClose} aria-hidden="true" />
      <div
        className={
          isMobileSheet
            ? "vocab-card-sheet zen-card zen-modal space-y-2.5"
            : `fixed z-[60] w-[300px] max-w-[calc(100vw-24px)] max-h-[82vh] overflow-y-auto -translate-x-1/2 rounded-2xl p-3.5 zen-card zen-modal space-y-2.5 ${card.above ? "-translate-y-full" : ""}`
        }
        style={isMobileSheet ? { background: "var(--bg-elevated)", color: c.fg, boxShadow: "var(--shadow-book)" } : { left: card.x, top: card.y }}
        role="dialog"
        aria-modal="true"
        aria-label={`单词 · ${entry.word}`}
      >
        {isMobileSheet && <div className="vocab-card-sheet-handle" aria-hidden="true" />}
        <div className="flex items-start gap-1.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="vocab-popover-word min-w-0 break-words" style={{ color: c.fg }} lang="en">{entry.word}</p>
              <button type="button" onClick={play} className="grid size-10 sm:size-7 shrink-0 place-items-center rounded-lg cursor-pointer" style={{ background: "var(--bg-subtle)", color: c.accent }} title="播放发音" aria-label="播放发音">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg>
              </button>
              {score !== null && (
                <span className="rounded px-1.5 py-0.5 text-xs font-semibold zen-tnum" style={{ background: c.accentDim, color: c.accent }} title="难度分（100 分制）">
                  难度 {score} · {band}
                </span>
              )}
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: c.fgMuted }}>
              {phonetic && <span lang="en">{phonetic.startsWith("/") || phonetic.startsWith("[") ? phonetic : "/" + phonetic + "/"}</span>}
              {entry.pos && <span className="italic">{entry.pos}</span>}
              {bookmarked && <span style={{ color: c.accent }}>已在生词本</span>}
            </p>
          </div>
          <button
            type="button"
            onClick={toggleBookmark}
            className="grid size-7 place-items-center rounded-lg cursor-pointer transition-colors"
            style={{
              background: bookmarked ? c.accentDim : "var(--bg-subtle)",
              color: bookmarked ? c.accent : c.fgMuted,
            }}
            title={bookmarked ? "移出生词本" : "加入生词本"}
            aria-label={bookmarked ? "移出生词本" : "加入生词本"}
            aria-pressed={bookmarked}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill={bookmarked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => onToggleMastered(card.entry.id)}
            className="grid size-7 place-items-center rounded-lg cursor-pointer transition-colors"
            style={{
              background: mastered ? c.successDim : "var(--bg-subtle)",
              color: mastered ? c.success : c.fgMuted,
            }}
            title={mastered ? "取消已掌握" : "标记已掌握"}
            aria-label={mastered ? "取消已掌握" : "标记已掌握"}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
              <polyline points="22 4 12 14.01 9 11.01" />
            </svg>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="zen-icon-button grid size-9 place-items-center cursor-pointer"
            aria-label="关闭单词卡片"
            title="关闭"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {imgOk && card.entry.entryType !== "sentence" && (
          <div className="w-full aspect-[16/10] overflow-hidden rounded-xl flex items-center justify-center" style={{ background: "var(--bg-subtle)" }}>
            <img
              src={getCardImageUrl(card.entry, cdnBaseUrl)}
              alt={card.entry.definition || card.entry.word}
              decoding="async"
              fetchPriority="high"
              className="vocab-card-img"
              onError={() => setImgOk(false)}
            />
          </div>
        )}

        {vocabMode !== "sentence" && (
          <label className="flex items-center justify-end gap-2 text-xs font-medium" style={{ color: c.fgMuted }}>
            显示中文
            <ZenCheckbox checked={showZh} aria-label="显示中文释义" onChange={setShowZh} />
          </label>
        )}

        {zhOnly ? (
          <p className="text-base leading-relaxed text-center px-1 font-medium" style={{ color: c.fg }} lang="zh">
            {headwordZh}
          </p>
        ) : showZh && vocabMode === "sentence" && headwordZh ? (
          <p className="text-base leading-relaxed text-center px-1" style={{ color: c.fgSub }} lang="zh">{headwordZh}</p>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-center px-1" style={{ color: "var(--text-primary)" }} lang="en">
              {card.entry.definition}
            </p>
            {entry.definitionEn && <p className="text-xs leading-relaxed text-center" style={{ color: c.fgMuted }} lang="en">{entry.definitionEn}</p>}
            {(entry.collocations?.length || entry.pattern || entry.usage) && (
              <div className="text-xs leading-relaxed" style={{ color: c.fgSub }}>
                <p className="text-xs font-semibold" style={{ color: c.fgMuted }}>常见搭配</p>
                <p lang="en">{entry.collocations?.length ? entry.collocations.slice(0, 4).join(" · ") : entry.pattern || entry.usage}</p>
              </div>
            )}
            {examples.length > 0 && (
              <div className="space-y-1 text-xs leading-relaxed" style={{ color: c.fgSub }}>
                <p className="text-xs font-semibold" style={{ color: c.fgMuted }}>例句</p>
                {examples.map((example) => (
                  <p key={example.en}>
                    <span lang="en"><HighlightedSentence text={example.en} word={entry.word} accent={c.accent} /></span>
                    {example.zh && <span className="block" style={{ color: c.fgMuted }}>{example.zh}</span>}
                  </p>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
});

export const VocabCardPopover = memo(function VocabCardPopover({
  contextRoute,
  sourceLabel,
  c,
  card,
  bookmarked,
  mastered,
  cdnBaseUrl,
  onClose,
  onToggleBookmark,
  onToggleMastered,
}: {
  /** Deep link back to the current lesson/episode, stored with the saved word for review. */
  contextRoute?: string;
  sourceLabel?: string;
  c: ThemeColors;
  card: VocabCardAnchor | null;
  bookmarked: boolean;
  mastered: boolean;
  cdnBaseUrl: string;
  onClose: () => void;
  onToggleBookmark: (entry: VocabEntry, contextSentence: string) => void;
  onToggleMastered: (entryId: string) => void;
}) {
  if (!card || typeof document === "undefined") return null;
  return createPortal(
    <VocabCardPopoverBody
      key={card.entry.id}
      contextRoute={contextRoute}
      sourceLabel={sourceLabel}
      c={c}
      card={card}
      bookmarked={bookmarked}
      mastered={mastered}
      cdnBaseUrl={cdnBaseUrl}
      onClose={onClose}
      onToggleBookmark={onToggleBookmark}
      onToggleMastered={onToggleMastered}
    />,
    document.body,
  );
});
