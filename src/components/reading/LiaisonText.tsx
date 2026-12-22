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
            aria-hidden="false"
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
