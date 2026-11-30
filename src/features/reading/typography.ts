export const READING_FONT_FAMILY = 'Georgia, "Times New Roman", serif';

export const READING_FONT_SIZES = [
  { label: "小", size: 20, lineHeight: 1.82 },
  { label: "中", size: 22, lineHeight: 1.85 },
  { label: "大", size: 25, lineHeight: 1.88 },
] as const;

export type ReadingFontSizeOption = (typeof READING_FONT_SIZES)[number];
