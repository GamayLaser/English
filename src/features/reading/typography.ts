export const READING_FONT_FAMILY = "var(--reader-typeface, var(--font-reading))";

export const READING_FONT_SIZES = [
  { label: "小", size: 20, lineHeight: 1.82, zhSize: 13, zhLineHeight: 1.6 },
  { label: "中", size: 22, lineHeight: 1.85, zhSize: 15, zhLineHeight: 1.62 },
  { label: "大", size: 25, lineHeight: 1.88, zhSize: 18, zhLineHeight: 1.65 },
] as const;

export const BILINGUAL_ZH_CLASS = "bilingual-zh mt-1 select-none text-left";

export type ReadingFontSizeOption = (typeof READING_FONT_SIZES)[number];
