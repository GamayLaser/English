import { useLayoutEffect, useRef, type ReactNode } from "react";

type Choice = { id: string; label: ReactNode };
export function ChoiceTabs({ tabs, value, onChange, ariaLabel, segmented = false, vertical = false }: {
  tabs: readonly Choice[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  segmented?: boolean;
  vertical?: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = row.current;
    const button = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!bar || !button || vertical) return;
    const reveal = () => {
      const left = button.offsetLeft;
      const right = left + button.offsetWidth;
      if (left < bar.scrollLeft + 8 || right > bar.scrollLeft + bar.clientWidth - 8) {
        bar.scrollLeft = left - (bar.clientWidth - button.offsetWidth) / 2;
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [value, tabs.length, vertical]);
  const active = tabs.some(tab => tab.id === value);
  return <div ref={row} role="tablist" aria-label={ariaLabel} aria-orientation={vertical ? "vertical" : "horizontal"}
    className={`choice-tabs zen-no-scrollbar relative flex min-w-0 max-w-full ${vertical ? "flex-col shrink-0" : "overflow-x-auto overscroll-x-contain"} ${segmented ? "segmented w-full gap-1 rounded-2xl p-1" : "gap-1.5"}`}>
    {tabs.map(({id,label}, i) => <button key={id} type="button" role="tab" aria-selected={id === value}
      tabIndex={id === value || (!active && i===0) ? 0 : -1}
      className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-[13px] font-medium transition-colors"
      onClick={() => { if (value !== id) onChange(id); }}
      onKeyDown={event => {
        const next = ({ [vertical ? "ArrowDown" : "ArrowRight"]: (i+1)%tabs.length,
          [vertical ? "ArrowUp" : "ArrowLeft"]: (i-1+tabs.length)%tabs.length,
          Home: 0, End: tabs.length-1 } as Record<string,number>)[event.key];
        if (typeof next !== "number") return;
        event.preventDefault();
        (row.current?.children[next] as HTMLElement)?.focus({preventScroll:true});
        if (value !== tabs[next].id) onChange(tabs[next].id);
      }}>{label}</button>)}
  </div>;
}
