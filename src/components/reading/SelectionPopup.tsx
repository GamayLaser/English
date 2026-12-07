import { playBrowserSpeech } from "../../features/vocab/vocabStore";
import { createPortal } from "react-dom";
import { EnglishButton } from "../english/EnglishUi";
import type { ThemeColors } from "../../types";
import type { PendingSelection } from "../../features/reading/useSelectionTranslate";

/**
 * 选中文本后的翻译卡（与小说阅读页一致的样式与按钮）：
 * 原文 → 可编辑译文 → 标注在文中 / 收藏语块 / 关闭。
 */
export function SelectionPopup({
  c,
  pending,
  busy,
  chunkSaved,
  message,
  onChangeTranslation,
  onAnnotate,
  onSaveChunk,
  onClose,
}: {
  c: ThemeColors;
  pending: PendingSelection | null;
  busy: boolean;
  chunkSaved: boolean;
  message: string;
  onChangeTranslation: (value: string) => void;
  onAnnotate: () => void;
  onSaveChunk: () => void;
  onClose: () => void;
}) {
  if (!pending || typeof document === "undefined") return null;
  const isMobile = typeof window !== "undefined" && window.innerWidth < 640;
  return createPortal(
    <div
      className={
        isMobile
          ? "fixed inset-x-3 bottom-3 z-[60] rounded-2xl p-4 shadow-2xl zen-card zen-modal"
          : "fixed z-[60] w-80 -translate-x-1/2 rounded-2xl p-4 shadow-xl zen-card zen-modal"
      }
      style={
        isMobile
          ? { paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }
          : { left: pending.x, top: pending.y }
      }
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium leading-snug line-clamp-2" style={{ color: c.fgMuted }}>
          “{pending.text}”
        </p>
        <button
          type="button"
          onClick={() => void playBrowserSpeech(pending.text, 1)}
          aria-label="朗读选中内容"
          title="朗读选中内容"
          className="shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-medium cursor-pointer"
          style={{ background: c.accentDim, color: c.accent }}
        >
          朗读
        </button>
      </div>
      <input
        value={pending.translation}
        onChange={(event) => onChangeTranslation(event.target.value)}
        placeholder={busy ? "正在翻译…" : "译文，也可以自己填写"}
        className="mt-2 w-full rounded-lg border px-2.5 py-1.5 text-sm outline-none"
        style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg }}
      />
      {message && <p className="mt-1.5 text-xs" style={{ color: c.danger }}>{message}</p>}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <EnglishButton variant="primary" c={c} disabled={busy || !pending.translation} onClick={onAnnotate}>
          标注在文中
        </EnglishButton>
        <EnglishButton variant="secondary" c={c} disabled={busy || !pending.translation || chunkSaved} onClick={onSaveChunk}>
          {chunkSaved ? "已收藏 ✓" : "加入收藏"}
        </EnglishButton>
        <EnglishButton variant="ghost" c={c} onClick={onClose}>
          关闭
        </EnglishButton>
      </div>
    </div>,
    document.body,
  );
}
