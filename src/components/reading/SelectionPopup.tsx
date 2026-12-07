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
  return createPortal(
    <div
      className="fixed z-[60] w-80 -translate-x-1/2 rounded-2xl p-4 zen-card zen-modal"
      style={{ left: pending.x, top: pending.y }}
    >
      <p className="text-xs" style={{ color: c.fgMuted }}>“{pending.text}”</p>
      <input
        value={pending.translation}
        onChange={(event) => onChangeTranslation(event.target.value)}
        placeholder={busy ? "正在翻译…" : "译文，也可以自己填写"}
        className="mt-2 w-full rounded-lg border px-2.5 py-1.5 text-sm outline-none"
        style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg }}
      />
      {message && <p className="mt-1.5 text-xs" style={{ color: c.danger }}>{message}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <EnglishButton variant="primary" c={c} disabled={busy || !pending.translation} onClick={onAnnotate}>
          标注在文中
        </EnglishButton>
        <EnglishButton variant="secondary" c={c} disabled={busy || !pending.translation || chunkSaved} onClick={onSaveChunk}>
          {chunkSaved ? "已存语块 ✓" : "收藏语块"}
        </EnglishButton>
        <EnglishButton variant="ghost" c={c} onClick={onClose}>
          关闭
        </EnglishButton>
      </div>
    </div>,
    document.body,
  );
}
