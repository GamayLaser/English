import type { CategoryHue, Theme, ThemeColors } from "../types";

const HUE_DARK: Record<CategoryHue, string> = {
  slate: "#94a3b8",
  red: "#f87171",
  amber: "#fbbf24",
  green: "#34d399",
  teal: "#2dd4bf",
  blue: "#60a5fa",
  violet: "#a78bfa",
  pink: "#f472b6",
};

const HUE_LIGHT: Record<CategoryHue, string> = {
  slate: "#64748b",
  red: "#ef4444",
  amber: "#d97706",
  green: "#059669",
  teal: "#0d9488",
  blue: "#2563eb",
  violet: "#7c3aed",
  pink: "#db2777",
};

function dim(hex: string, alpha: number): string {
  const n = hex.slice(1);
  const r = Number.parseInt(n.slice(0, 2), 16);
  const g = Number.parseInt(n.slice(2, 4), 16);
  const b = Number.parseInt(n.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function hueDim(source: Record<CategoryHue, string>, alpha: number): Record<CategoryHue, string> {
  return {
    slate: dim(source.slate, alpha),
    red: dim(source.red, alpha),
    amber: dim(source.amber, alpha),
    green: dim(source.green, alpha),
    teal: dim(source.teal, alpha),
    blue: dim(source.blue, alpha),
    violet: dim(source.violet, alpha),
    pink: dim(source.pink, alpha),
  };
}

export function hueOf(c: ThemeColors, hue: CategoryHue): string {
  return c.hue?.[hue] ?? HUE_DARK[hue];
}

export function hueDimOf(c: ThemeColors, hue: CategoryHue): string {
  return c.hueDim?.[hue] ?? dim(HUE_DARK[hue], 0.14);
}

export function buildTheme(mode: Theme): ThemeColors {
  const dark = mode === "dark";
  const hue = dark ? HUE_DARK : HUE_LIGHT;
  const tint = hueDim(hue, dark ? 0.14 : 0.09);
  return {
    bg: "var(--bg-canvas)",
    sidebar: "var(--bg-surface)",
    card: "var(--bg-surface)",
    cardHover: "var(--bg-elevated)",
    border: "var(--border-strong)",
    borderSub: "var(--border-subtle)",
    fg: "var(--text-primary)",
    fgMuted: "var(--text-muted)",
    fgDim: "var(--text-muted)",
    fgSub: "var(--text-secondary)",
    inputBg: "var(--bg-subtle)",
    inputBorder: "var(--border-strong)",
    active: "var(--accent-soft)",
    activeHover: "var(--accent-soft-strong)",
    accent: "var(--accent-primary)",
    accentDim: "var(--accent-soft)",
    accentFg: "var(--accent-on-primary)",
    success: "var(--status-success)",
    successDim: "var(--status-success-soft)",
    successFg: "var(--status-success-fg)",
    warning: "var(--status-warning)",
    warningDim: "var(--status-warning-soft)",
    warningFg: "var(--status-warning-fg)",
    danger: "var(--status-error)",
    dangerDim: "var(--status-error-soft)",
    dangerFg: "#FFFFFF",
    info: "var(--accent-primary)",
    infoDim: "var(--accent-soft)",
    infoFg: "var(--accent-on-primary)",
    hue,
    hueDim: tint,
    avatarFrom: "var(--accent-primary)",
    avatarTo: "var(--accent-secondary)",
    tabBar: "var(--bg-surface)",
    shadow: "var(--shadow-card)",
  };
}
