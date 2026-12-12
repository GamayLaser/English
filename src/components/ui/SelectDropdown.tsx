import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useCadenceDismiss } from "../../features/navigation/cadenceBackStack";
import type { ThemeColors } from "../../types";
import { CheckIcon } from "./navigationIcons";

export type SelectDropdownOption = {
  value: string;
  label: string;
  hint?: string;
};

export default function SelectDropdown({
  c,
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "请选择",
  searchable = false,
  searchPlaceholder = "搜索选项…",
  align = "left",
  icon,
  className = "",
  buttonClassName = "",
  menuClassName = "",
}: {
  c: ThemeColors;
  value: string;
  options: SelectDropdownOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: "left" | "right";
  icon?: ReactNode;
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  useCadenceDismiss(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const selected = options.find((opt) => opt.value === value);
  const q = query.trim().toLowerCase();
  const visibleOptions = searchable && q
    ? options.filter((opt) => opt.label.toLowerCase().includes(q) || (opt.hint ?? "").toLowerCase().includes(q))
    : options;

  const choose = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex h-10 md:h-9 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs sm:text-[13px] font-medium cursor-pointer transition-all outline-none ${buttonClassName}`}
        style={{
          background: open ? c.card : c.inputBg,
          borderColor: open ? c.accent : c.inputBorder,
          color: c.fg,
          boxShadow: open ? `0 0 0 3px ${c.accentDim}` : undefined,
        }}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {icon && <span className="shrink-0 opacity-75">{icon}</span>}
          <span className="truncate">{selected?.label ?? placeholder}</span>
        </span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
          className={`shrink-0 opacity-70 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && (
        <div
          className={`absolute ${align === "right" ? "right-0" : "left-0"} top-[calc(100%+6px)] z-50 min-w-full w-max max-w-[min(86vw,300px)] rounded-2xl border p-1.5 zen-card ${menuClassName}`}
          style={{
            background: c.card,
            borderColor: c.border,
            boxShadow: "0 18px 40px -16px rgba(15,23,42,0.35)",
          }}
        >
          {searchable && (
            <div className="px-1 pb-1.5">
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="h-8 w-full rounded-lg border px-2.5 text-xs outline-none"
                style={{ background: c.inputBg, borderColor: c.inputBorder, color: c.fg }}
              />
            </div>
          )}
          <div id={listId} role="listbox" aria-label={ariaLabel} className="max-h-[260px] overflow-y-auto zen-no-scrollbar space-y-0.5">
            {visibleOptions.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs" style={{ color: c.fgMuted }}>
                没有匹配项
              </p>
            ) : (
              visibleOptions.map((option) => {
                const active = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => choose(option.value)}
                    className="flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs sm:text-[13px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-subtle)]"
                    style={{
                      background: active ? c.accentDim : "transparent",
                      color: active ? c.accent : c.fg,
                    }}
                  >
                    <span className="min-w-0 truncate">{option.label}</span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {option.hint && (
                        <span className="text-xs font-normal" style={{ color: c.fgMuted }}>
                          {option.hint}
                        </span>
                      )}
                      {active && <CheckIcon size={13} />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
