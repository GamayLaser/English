import { memo, useMemo } from "react";
import { analyzeLiaison } from "../../features/reading/liaison";

export const LiaisonText = memo(function LiaisonText({ text }: { text: string }) {
  const parts = useMemo(() => analyzeLiaison(text), [text]);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.kind === "text") {
          return <span key={idx}>{part.text}</span>;
        }
        if (part.kind === "weak") {
          return (
            <span key={idx} className="liaison-weak" title={part.note}>
              {part.text}
            </span>
          );
        }
        if (part.kind === "flap") {
          return (
            <span key={idx}>
              {part.prefix}
              <span className="liaison-flap" title={part.note}>
                {part.flapped}
              </span>
              {part.suffix}
            </span>
          );
        }
        if (part.kind === "elide") {
          return (
            <span key={idx}>
              {part.prefix}
              <span className="liaison-elide" title={part.note}>
                {part.elided}
              </span>
              {part.suffix}
            </span>
          );
        }
        return (
          <span
            key={idx}
            className={part.kindType === "assim" ? "liaison-assim" : "liaison-arc"}
            title={part.note}
          >
            {" "}
            <span className="liaison-glyph" aria-hidden="true">
              {part.symbol}
            </span>
          </span>
        );
      })}
    </>
  );
});

export function LiaisonLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: "var(--text-muted)" }}>
      <span>
        <span style={{ color: "var(--accent-primary)" }}>‿</span> 连读/合并
      </span>
      <span>
        <span style={{ color: "var(--status-warning, #d97706)" }}>≈</span> 美语同化
      </span>
      <span>
        <span className="liaison-flap">t</span> 美语闪音(似d)
      </span>
      <span>
        <span className="liaison-weak">淡字</span> 虚词弱读/失爆
      </span>
    </div>
  );
}
