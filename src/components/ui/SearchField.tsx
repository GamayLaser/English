import { useRef, type ReactNode } from "react";
import type { ThemeColors } from "../../types";

export default function SearchField({ c, value, onChange, placeholder, label, trailing, autoFocus, className = "" }: {
  c: ThemeColors;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  trailing?: ReactNode;
  autoFocus?: boolean;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  function clear() {
    onChange("");
    input.current?.focus({preventScroll:true});
  }
  return <div className={`search-field flex min-h-11 w-full min-w-0 items-center rounded-xl border pl-3 transition-colors ${className}`}
    style={{background:c.inputBg, borderColor:c.inputBorder, color:c.fgMuted}}>
    <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] shrink-0 fill-none stroke-current" strokeWidth="2" strokeLinecap="round">
      <circle cx="10" cy="10" r="6.5" /><path d="m15 15 5 5" />
    </svg>
    <input ref={input} type="search" enterKeyHint="search" autoComplete="off" autoCapitalize="none" spellCheck={false}
      autoFocus={autoFocus} aria-label={label} value={value} placeholder={placeholder}
      className="h-10 min-w-0 flex-1 bg-transparent px-2 text-base outline-none sm:text-sm"
      style={{color:c.fg,caretColor:c.accent}}
      onChange={event => onChange(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" && value) {
          event.stopPropagation();
          event.preventDefault();
          clear();
        }
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }} />
    {value && <button type="button" aria-label="清空搜索" className="grid size-[42px] shrink-0 cursor-pointer place-items-center rounded-xl hover:text-accent"
      onMouseDown={event=>event.preventDefault()} onClick={clear}>
      <svg aria-hidden viewBox="0 0 20 20" className="size-[18px]"><circle cx="10" cy="10" r="9" fill="currentColor" opacity=".18"/>
        <path d="m7 7 6 6m0-6-6 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
    </button>}
    {trailing}
  </div>;
}

export function ResetFilters({onClick}: {onClick: () => void}) {
  return <button type="button" className="min-h-11 shrink-0 cursor-pointer rounded-xl px-2 text-[13px] font-medium text-accent hover:bg-info-dim"
    onClick={onClick}>重置筛选</button>;
}
