import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useCadenceDismiss } from "../../features/navigation/cadenceBackStack";
import type { ThemeColors } from "../../types";
import { matchesTerms, searchText } from "./searchText";
import SearchField from "./SearchField";
import { CheckIcon, CloseIcon } from "./navigationIcons";

export type SelectDropdownOption = {
  value: string;
  label: string;
  hint?: string;
  group?: string;
  keywords?: string;
};

const MENU_Z = 80;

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
  /** popover：锚点下拉；sheet：仅用于整页超长列表的底部抽屉。弹层内自动强制 popover。 */
  mobilePresentation = "popover",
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
  mobilePresentation?: "sheet" | "popover";
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const [sheetMode, setSheetMode] = useState(false);
  const [floatStyle, setFloatStyle] = useState<React.CSSProperties>({});
  const [portaled, setPortaled] = useState(false);

  function close() {
    setQuery("");
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useCadenceDismiss(open, close);

  useLayoutEffect(() => {
    if (!open || sheetMode || !portaled) return;
    const anchor = trigger.current;
    if (!anchor) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(Math.max(rect.width, 220), Math.min(360, window.innerWidth - 16));
      const left = align === "right"
        ? Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8)
        : Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
      const top = rect.bottom + 6;
      const maxHeight = Math.min(320, window.innerHeight - top - 12);
      setFloatStyle({ position: "fixed", top, left, width, zIndex: MENU_Z, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, sheetMode, portaled, align, query, options.length, searchable]);

  useEffect(() => {
    if (!open) return;
    if (sheetMode) sheet.current?.showModal();
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (sheetMode) return;
      if (rootRef.current?.contains(target) || panel.current?.contains(target)) return;
      setQuery("");
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, sheetMode]);

  useEffect(() => {
    if (!open) return;
    const box = panel.current?.querySelector<HTMLElement>('[role=listbox]');
    const active = box?.querySelector<HTMLElement>('[aria-selected=true]');
    if (box) box.scrollTop = query || !active ? 0 : active.offsetTop - (box.clientHeight - active.clientHeight) / 2;
  }, [open, query]);

  const selected = options.find((opt) => opt.value === value);
  const q = searchText(query);
  const visibleOptions = searchable && q
    ? options.filter((opt) => matchesTerms(searchText([opt.label, opt.group, opt.hint, opt.keywords].join(" ")), q))
    : options;

  function openMenu() {
    const narrow = window.matchMedia("(max-width: 767px)").matches;
    const inDialog = Boolean(trigger.current?.closest('[role="dialog"]'));
    const useSheet = narrow && mobilePresentation === "sheet" && !inDialog && !searchable;
    setSheetMode(useSheet);
    setPortaled(!useSheet);
    setOpen(true);
  }

  const listBody = (
    <>
      {sheetMode && (
        <div className="mb-2 flex items-center justify-between font-semibold">
          {ariaLabel}
          <button className="zen-icon-button size-11" type="button" aria-label="关闭选择" onClick={close}>
            <CloseIcon size={18} />
          </button>
        </div>
      )}
      {searchable && (
        <SearchField
          c={c}
          autoFocus={!sheetMode}
          value={query}
          onChange={setQuery}
          label={searchPlaceholder.replace(/…$/, "")}
          placeholder={searchPlaceholder}
          className="mb-2"
        />
      )}
      <div
        id={listId}
        role="listbox"
        aria-label={ariaLabel}
        className="relative max-h-[min(40vh,320px)] overflow-y-auto overscroll-contain"
        style={portaled && floatStyle.maxHeight ? { maxHeight: Number(floatStyle.maxHeight) - (searchable ? 52 : 8) } : undefined}
      >
        {!visibleOptions.length && <p role="status" className="py-6 text-center text-sm text-muted-fg">没有匹配项</p>}
        {visibleOptions.map((option, i) => {
          const active = option.value === value;
          return (
            <div key={option.value} role="presentation">
              {option.group && option.group !== visibleOptions[i - 1]?.group && (
                <p className="px-3 pb-1 pt-3 text-xs font-medium text-muted-fg">{option.group}</p>
              )}
              <button
                type="button"
                role="option"
                aria-selected={active}
                tabIndex={active || (i === 0 && !visibleOptions.some((o) => o.value === value)) ? 0 : -1}
                onClick={() => {
                  if (!active) onChange(option.value);
                  close();
                }}
                className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-muted aria-selected:bg-info-dim aria-selected:font-semibold aria-selected:text-accent md:min-h-10"
              >
                <span className="min-w-0 break-words">{option.label}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {option.hint && <span className="text-xs text-muted-fg">{option.hint}</span>}
                  {active && <CheckIcon size={16} />}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </>
  );

  const menuPanel = open && (
    <div
      ref={panel}
      className={
        sheetMode
          ? "p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          : `zen-select-menu rounded-2xl border bg-card p-2 shadow-lg ${portaled ? "" : `absolute ${align === "right" ? "right-0" : "left-0"} top-[calc(100%+6px)] z-[${MENU_Z}] min-w-full w-max max-w-[min(86vw,340px)]`} ${menuClassName}`
      }
      style={portaled && !sheetMode ? floatStyle : undefined}
    >
      {listBody}
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={`relative ${className}`}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          close();
          return;
        }
        if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        if (!open) {
          trigger.current?.click();
          return;
        }
        const rows = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? []);
        if (!rows.length) return;
        const index = rows.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          index < 0
            ? Math.max(0, rows.findIndex((r) => r.ariaSelected === "true"))
            : (index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
        rows[next].focus();
      }}
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        ref={trigger}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          openMenu();
        }}
        className={`zen-select-trigger flex h-11 md:h-10 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs sm:text-[13px] font-medium cursor-pointer transition-colors focus-visible:ring-2 focus-visible:ring-accent ${buttonClassName} ${open ? "zen-select-trigger-open" : ""}`}
        style={{
          background: c.inputBg,
          borderColor: c.borderSub,
          color: c.fg,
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

      {sheetMode && open ? (
        <dialog
          ref={sheet}
          aria-label={ariaLabel}
          onCancel={close}
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
          className="fixed inset-x-0 top-auto bottom-0 z-[80] m-auto mb-0 max-h-[85dvh] w-full max-w-md rounded-t-3xl bg-card text-inherit backdrop:bg-black/40"
        >
          {menuPanel}
        </dialog>
      ) : portaled && open ? (
        createPortal(menuPanel, document.body)
      ) : (
        menuPanel
      )}
    </div>
  );
}
