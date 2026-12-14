import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { ThemeColors } from "../../types";
import { type EnglishButtonVariant } from "./englishUiStyles";
import { ChoiceTabs } from "../ui/ChoiceTabs";
import Button from "../ui/Button";
import { BackButton } from "../ui/BackButton";
import EmptyState from "../ui/EmptyState";

export interface EnglishSegment {
  id: string;
  label: ReactNode;
}

export function EnglishPageHeader({ title, aside, children, c }: { eyebrow?: string; title: ReactNode; description?: ReactNode; aside?: ReactNode; children?: ReactNode; c: ThemeColors }) {
  return <div className="space-y-3 pt-1">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1">
        <BackButton />
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight" style={{color:c.fg}}>{title}</h1>
      </div>
      {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
    </div>
    {children}
  </div>;
}

type TabProps = React.ComponentProps<typeof ChoiceTabs> & { c: ThemeColors };
export function EnglishSegmentedTabs({ c, ...props }: TabProps) {
  return <ChoiceTabs {...props} segmented />;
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

export function EnglishFilterTabs({ c, ...props }: TabProps) {
  return <ChoiceTabs {...props} />;
}

export function EnglishButton({ variant, c, className = "", style, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant: EnglishButtonVariant; c: ThemeColors }) {
  return <Button variant={variant} c={c} className={className} style={style} {...props} />;
}

export function EnglishEmptyState({ title, description, action, c }: { title: string; description: string; action?: ReactNode; c: ThemeColors }) {
  return <EmptyState c={c} title={title} description={description} action={action} />;
}
