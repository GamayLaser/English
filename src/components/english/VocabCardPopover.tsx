import { memo, useMemo, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import type { VocabEntry } from "@shared/schemas";
import { tokenizeVocabMatches, type VocabMatcher, type VocabToken } from "../../features/vocab/vocabMatcher";
import { getCardImageUrl } from "../../features/vocab/vocabStore";
import type { ThemeColors } from "../../types";
import { useCadenceDismiss } from "../../features/navigation/cadenceBackStack";

export type VocabCardAnchor = {
  entry: VocabEntry;
  x: number;
  y: number;
  above: boolean;
  contextSentence: string;
};

export function placeVocabCard(
  entry: VocabEntry,
  event: MouseEvent<HTMLElement>,
  contextSentence: string,
): VocabCardAnchor | null {
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) return null;
  event.stopPropagation();
  const rect = event.currentTarget.getBoundingClientRect();
  const cardWidth = 280;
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
  onOpen,
}: {
  text: string;
  matcher: VocabMatcher | null;
  excludedIds?: Set<string>;
  tokens?: VocabToken[];
  className?: string;
  hitClassName?: string;
  onOpen: (entry: VocabEntry, event: MouseEvent<HTMLElement>, sentence: string) => void;
}) {
  const tokens = useMemo(
    () => precomputedTokens ?? tokenizeVocabMatches(text, matcher, { excludedIds }),
    [precomputedTokens, text, matcher, excludedIds],
  );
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
            {token.text}
          </span>
        ) : (
          <span key={index} className={className}>
            {token.text}
          </span>
        );
      })}
    </>
  );
});

const VocabCardPopoverBody = memo(function VocabCardPopoverBody({
  c,
  card,
  bookmarked,
  mastered,
  cdnBaseUrl,
  onClose,
  onToggleBookmark,
  onToggleMastered,
}: {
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
  useCadenceDismiss(true, onClose);
  return (
    <>
      <div className="fixed inset-0 z-[55]" onClick={onClose} aria-hidden="true" />
      <div
        className={`fixed z-[60] w-[280px] max-h-[82vh] overflow-y-auto -translate-x-1/2 rounded-2xl p-3.5 zen-card zen-modal space-y-2.5 ${card.above ? "-translate-y-full" : ""}`}
        style={{ left: card.x, top: card.y }}
      >
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => onToggleBookmark(card.entry, card.contextSentence)}
            className="grid size-7 place-items-center rounded-lg cursor-pointer transition-colors"
            style={{
              background: bookmarked ? c.accentDim : "var(--bg-subtle)",
              color: bookmarked ? c.accent : c.fgMuted,
            }}
            title={bookmarked ? "取消收藏" : "收藏"}
            aria-label={bookmarked ? "取消收藏" : "收藏"}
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
            className="grid size-7 place-items-center rounded-lg cursor-pointer transition-colors"
            style={{ background: "var(--bg-subtle)", color: c.fgMuted }}
            aria-label="关闭单词卡片"
            title="关闭"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {imgOk && card.entry.entryType !== "sentence" && (
          <div className="w-full aspect-[4/3] overflow-hidden rounded-xl flex items-center justify-center" style={{ background: "var(--bg-subtle)" }}>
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

        <p
          className="text-sm leading-relaxed text-center px-1"
          style={{ color: "var(--text-primary)" }}
          lang="en"
        >
          {card.entry.definition}
        </p>
      </div>
    </>
  );
});

export const VocabCardPopover = memo(function VocabCardPopover({
  c,
  card,
  bookmarked,
  mastered,
  cdnBaseUrl,
  onClose,
  onToggleBookmark,
  onToggleMastered,
}: {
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
