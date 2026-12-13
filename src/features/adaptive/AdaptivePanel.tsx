import { useState } from "react";
import { PREFERENCE_LABELS, WEAK_TAG_LABELS, difficultyBand, type AbilityProfile, type AdaptivePreference, type DifficultyPlan } from "@shared/adaptiveDifficulty";
import type { GeneratedExercise } from "@shared/aiExercise";
import { Card } from "../../components/ui";
import { EnglishButton, EnglishSegmentedTabs } from "../../components/english/EnglishUi";
import type { ThemeColors } from "../../types";

/** Shared adaptive-mode header used by translation and writing practice. */
export default function AdaptivePanel({ c, profile, plan, preference, exercise, busy, error, onPreference, onGenerate }: {
  c: ThemeColors;
  profile: AbilityProfile;
  plan: DifficultyPlan;
  preference: AdaptivePreference;
  exercise: GeneratedExercise | null;
  busy: boolean;
  error: string;
  onPreference: (value: AdaptivePreference) => void;
  onGenerate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const stats = [
    { label: "当前能力", value: profile.ability, hint: profile.sampleSize ? "基于 " + profile.sampleSize + " 次作答" + (profile.trend === "up" ? " · 上升中" : profile.trend === "down" ? " · 有回落" : "") : "先做几题就会更准" },
    { label: "推荐难度", value: plan.target, hint: plan.min + "–" + plan.max + " · " + difficultyBand(plan.target) },
    { label: "本题难度", value: exercise ? exercise.difficulty : "—", hint: exercise ? exercise.difficultyBand + (exercise.reinforces.length ? " · 强化 " + exercise.reinforces.map((t) => WEAK_TAG_LABELS[t]).join("、") : "") : "生成后显示" },
  ];
  return <Card c={c} data-testid="adaptive-panel">
    <div className="p-3.5 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <p className="type-caption font-semibold tracking-[0.14em] uppercase" style={{ color: c.accent }}>AI ADAPTIVE</p>
          <p className="mt-0.5 text-sm font-semibold" style={{ color: c.fg }}>按你的水平、做过的题和错题出题</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <EnglishButton variant="secondary" c={c} onClick={() => setOpen((value) => !value)} aria-expanded={open} className="text-xs sm:text-sm">{open ? "收起" : "展开详情"}</EnglishButton>
          <EnglishButton variant="primary" c={c} disabled={busy} onClick={onGenerate} className="text-xs sm:text-sm">{busy ? "正在出题…" : exercise ? "换一题" : "生成题目"}</EnglishButton>
        </div>
      </div>
      {open && <>
      <EnglishSegmentedTabs c={c} ariaLabel="难度偏好" value={preference} onChange={(value) => onPreference(value as AdaptivePreference)}
        tabs={(["consolidate", "balanced", "challenge"] as const).map((id) => ({ id, label: PREFERENCE_LABELS[id] }))} />
      <div className="grid grid-cols-3 gap-2">
        {stats.map((stat) => <div key={stat.label} className="rounded-xl border p-2.5 sm:p-3" style={{ background: c.bg, borderColor: c.borderSub }}>
          <p className="text-[11px]" style={{ color: c.fgMuted }}>{stat.label}</p>
          <p className="mt-1 text-xl sm:text-2xl font-semibold leading-none zen-tnum" style={{ color: c.fg }}>{stat.value}<span className="ml-0.5 text-[11px] font-normal" style={{ color: c.fgMuted }}>/100</span></p>
          <p className="mt-1.5 text-[11px] leading-snug line-clamp-2" style={{ color: c.fgMuted }}>{stat.hint}</p>
        </div>)}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: c.fgMuted }}>
        <span>薄弱点</span>
        {profile.weakTags.length ? profile.weakTags.map((tag) => <span key={tag} className="rounded-md px-1.5 py-0.5 font-medium" style={{ background: c.accentDim, color: c.accent }}>{WEAK_TAG_LABELS[tag]}</span>) : <span>暂未发现明显薄弱点</span>}
        {exercise?.knowledgePoints.length ? <><span className="ml-2">考察</span>{exercise.knowledgePoints.map((point) => <span key={point} className="rounded-md px-1.5 py-0.5" style={{ background: c.inputBg, color: c.fgSub }}>{point}</span>)}</> : null}
      </div>
      </>}
      {!open && <p className="text-xs leading-relaxed" style={{ color: c.fgMuted }}>当前能力 {profile.ability}/100，推荐难度 {plan.target}/100。展开后可以看薄弱点和难度偏好，不影响答题。</p>}
      {error && <p role="alert" className="text-xs" style={{ color: c.danger }}>{error}</p>}
    </div>
  </Card>;
}
