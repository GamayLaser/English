import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useCadenceDismiss } from "../../features/navigation/cadenceBackStack";
import type { ThemeColors } from "../../types";
import { searchText } from "./searchText";
import SearchField from "./SearchField";
import { CheckIcon, CloseIcon } from "./navigationIcons";

export type SelectDropdownOption = {
  value: string;
  label: string;
  hint?: string;
  group?: string;
  keywords?: string;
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

  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const [mobile, setMobile] = useState(false);
  function close() {
    setQuery("");
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  }
  useCadenceDismiss(open, close);
  useEffect(() => {
    if (!open) return;
    if (mobile) sheet.current?.showModal();
    const outside = (event: PointerEvent) => {
      if (!mobile && !rootRef.current?.contains(event.target as Node)) {
        setQuery("");
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, mobile]);
  useEffect(() => {
    if (!open) return;
    const box = panel.current?.querySelector<HTMLElement>('[role=listbox]');
    const active = box?.querySelector<HTMLElement>('[aria-selected=true]');
    if (box) box.scrollTop = query || !active ? 0 : active.offsetTop - (box.clientHeight-active.clientHeight)/2;
  }, [open, query]);
  const selected = options.find((opt) => opt.value === value);
  const q = searchText(query);
  const visibleOptions = searchable && q
    ? options.filter(opt => [opt.label,opt.group,opt.hint,opt.keywords].some(field => field && searchText(field).includes(q)))
    : options;

  const list = open && (
    <div ref={panel} className={mobile ? "p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" :
      `absolute ${align === "right" ? "right-0" : "left-0"} top-[calc(100%+6px)] z-50 min-w-full w-max max-w-[min(86vw,340px)] rounded-2xl border bg-card p-2 shadow-xl ${menuClassName}`}>
      {mobile && <div className="mb-2 flex items-center justify-between font-semibold">
        {ariaLabel}<button className="zen-icon-button size-11" type="button" aria-label="关闭选择" onClick={close}><CloseIcon size={18} /></button>
      </div>}
      {searchable && <SearchField c={c} autoFocus={!mobile} value={query} onChange={setQuery}
        label={searchPlaceholder.replace(/…$/,"")} placeholder={searchPlaceholder} className="mb-2" />}
      <div id={listId} role="listbox" aria-label={ariaLabel} className="relative max-h-[50dvh] overflow-y-auto overscroll-contain md:max-h-[min(40vh,320px)]">
        {!visibleOptions.length && <p role="status" className="py-6 text-center text-sm text-muted-fg">没有匹配项</p>}
        {visibleOptions.map((option,i) => {
          const active = option.value === value;
          return <div key={option.value} role="presentation">
            {option.group && option.group !== visibleOptions[i-1]?.group &&
              <p className="px-3 pb-1 pt-3 text-xs font-medium text-muted-fg">{option.group}</p>}
            <button type="button" role="option" aria-selected={active} tabIndex={active || (i === 0 && !visibleOptions.some(o=>o.value===value)) ? 0 : -1}
              onClick={() => { if (!active) onChange(option.value); close(); }}
              className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-muted aria-selected:bg-info-dim aria-selected:font-semibold aria-selected:text-accent md:min-h-10"
            >
              <span className="min-w-0 break-words">{option.label}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                {option.hint && <span className="text-xs text-muted-fg">{option.hint}</span>}
                {active && <CheckIcon size={16} />}
              </span>
            </button>
          </div>;
        })}
      </div>
    </div>
  );
  return (
    <div ref={rootRef} className={`relative ${className}`}
      onKeyDown={event=>{
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(); return; }
        if (!["ArrowDown","ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        if (!open) { trigger.current?.click(); return; }
        const rows = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? []);
        if (!rows.length) return;
        const index = rows.indexOf(document.activeElement as HTMLButtonElement);
        const next = index < 0 ? Math.max(0,rows.findIndex(r=>r.ariaSelected==="true"))
          : (index + (event.key==="ArrowDown" ? 1 : -1) + rows.length) % rows.length;
        rows[next].focus();
      }}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        ref={trigger}
        onClick={() => {
          if (open) { close(); return; }
          setMobile(window.matchMedia("(max-width: 767px)").matches);
          setOpen(true);
        }}
        className={`flex h-11 md:h-10 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs sm:text-[13px] font-medium cursor-pointer transition-colors focus-visible:ring-2 focus-visible:ring-accent ${buttonClassName}`}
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

      {mobile && open ? <dialog ref={sheet} aria-label={ariaLabel} onCancel={close}
        onClick={event=>{ if (event.target === event.currentTarget) close(); }}
        className="fixed inset-x-0 top-auto bottom-0 m-auto mb-0 max-h-[85dvh] w-full max-w-md rounded-t-3xl bg-card text-inherit backdrop:bg-black/40">
        {list}
      </dialog> : list}
    </div>
  );
}
