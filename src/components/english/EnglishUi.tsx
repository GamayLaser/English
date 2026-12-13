import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { ThemeColors } from "../../types";
import { englishSegmentClassName, englishSegmentedTabListProps, type EnglishButtonVariant } from "./englishUiStyles";
import { filterChipClassName, filterChipStyle } from "../ui/styles";
import Button from "../ui/Button";
import Card from "../ui/Card";
import EmptyState from "../ui/EmptyState";

export interface EnglishSegment {
  id: string;
  label: ReactNode;
}

export function EnglishPageHeader({ eyebrow, title, description, aside, children, c }: { eyebrow?: string; title: ReactNode; description?: ReactNode; aside?: ReactNode; children?: ReactNode; c: ThemeColors }) {
  return <Card c={c} wash={c.accentDim}>
    <div className="p-3.5 sm:p-5 md:p-6 space-y-2.5 sm:space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5 sm:gap-4">
        <div className="min-w-0">
          {eyebrow && <p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>{eyebrow}</p>}
          <h2 className="type-page mt-0.5 sm:mt-1" style={{ color: c.fg, fontFamily: "var(--font-serif)" }}>{title}</h2>
          {description && <p className="type-secondary mt-1" style={{ color: c.fgMuted }}>{description}</p>}
        </div>
        {aside && <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:shrink-0">{aside}</div>}
      </div>
      {children}
    </div>
  </Card>;
}

export function EnglishSegmentedTabs({ tabs, value, onChange, ariaLabel, c }: { tabs: EnglishSegment[]; value: string; onChange: (value: string) => void; ariaLabel: string; c: ThemeColors }) {
  return <div {...englishSegmentedTabListProps(ariaLabel)} className="zen-no-scrollbar flex flex-nowrap gap-1 overflow-x-auto rounded-xl p-1" style={{ background: c.inputBg }}>
    {tabs.map((tab) => {
      const active = tab.id === value;
      return <button key={tab.id} type="button" role="tab" aria-selected={active} onClick={() => onChange(tab.id)} className={`${englishSegmentClassName(active)} whitespace-nowrap`} style={{ background: active ? c.card : "transparent", color: active ? c.fg : c.fgMuted, border: `1px solid ${active ? c.border : "transparent"}` }}>{tab.label}</button>;
    })}
  </div>;
}

/** Same load-more line on every list: how many are on screen, and how many exist. */
export function EnglishLoadMore({ c, shown, total, onMore }: { c: ThemeColors; shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="py-4 text-center">
      <Button c={c} variant="secondary" onClick={onMore}>加载更多（已显示 {shown} / {total}）</Button>
    </div>
  );
}

export function EnglishFilterTabs({ tabs, value, onChange, ariaLabel, c }: { tabs: readonly EnglishSegment[]; value: string; onChange: (value: string) => void; ariaLabel: string; c: ThemeColors }) {
  return <div role="tablist" aria-label={ariaLabel} className="flex flex-wrap gap-2">
    {tabs.map((tab) => {
      const active = tab.id === value;
      return <button key={tab.id} type="button" role="tab" aria-selected={active} onClick={() => onChange(tab.id)} className={filterChipClassName()} style={filterChipStyle(active, c)}>
        {tab.label}
      </button>;
    })}
  </div>;
}

export function EnglishButton({ variant, c, className = "", style, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant: EnglishButtonVariant; c: ThemeColors }) {
  return <Button variant={variant} c={c} className={className} style={style} {...props} />;
}

export function EnglishEmptyState({ title, description, action, c }: { title: string; description: string; action?: ReactNode; c: ThemeColors }) {
  return <EmptyState c={c} title={title} description={description} action={action} />;
}
