import type { InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange"> & {
  value: number | string;
  onChange: (value: number) => void;
};

/** Number field with themed steppers (replaces browser default white spin buttons). */
export function ZenNumberInput({ value, onChange, min, max, className = "", disabled, ...rest }: Props) {
  const numeric = typeof value === "number" ? value : Number(value);
  const step = () => {
    const next = (Number.isFinite(numeric) ? numeric : 0) + 1;
    const capped = max !== undefined ? Math.min(Number(max), next) : next;
    onChange(capped);
  };
  const stepDown = () => {
    const next = (Number.isFinite(numeric) ? numeric : 0) - 1;
    const floored = min !== undefined ? Math.max(Number(min), next) : next;
    onChange(floored);
  };
  return (
    <span className={`zen-number-input inline-flex items-stretch overflow-hidden rounded-xl border ${className}`} style={{ borderColor: "var(--border-strong)", background: "var(--bg-subtle)" }}>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        className="min-w-0 flex-1 border-0 bg-transparent px-3 py-2 text-sm text-center outline-none tabular-nums"
        style={{ color: "var(--text-primary)" }}
        onChange={(e) => onChange(Number(e.target.value))}
        {...rest}
      />
      <span className="flex w-7 shrink-0 flex-col border-l" style={{ borderColor: "var(--border-subtle)" }} aria-hidden="true">
        <button type="button" disabled={disabled} tabIndex={-1} className="flex flex-1 items-center justify-center text-[10px] leading-none opacity-80 hover:opacity-100 disabled:opacity-30" style={{ color: "var(--text-muted)" }} onClick={step}>
          ▲
        </button>
        <button type="button" disabled={disabled} tabIndex={-1} className="flex flex-1 items-center justify-center border-t text-[10px] leading-none opacity-80 hover:opacity-100 disabled:opacity-30" style={{ borderColor: "var(--border-subtle)", color: "var(--text-muted)" }} onClick={stepDown}>
          ▼
        </button>
      </span>
    </span>
  );
}