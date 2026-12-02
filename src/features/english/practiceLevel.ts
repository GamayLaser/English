export type PracticeLevel = "basic" | "intermediate" | "real";

/** Built-in courses are ordered: the first ten lessons are basic, the next ten intermediate. */
export function levelFromCourseIndex(index: number): PracticeLevel {
  if (index < 10) return "basic";
  if (index < 20) return "intermediate";
  return "real";
}

/** Imported passages are leveled by length, so a short import is not treated as an advanced lesson. */
export function levelFromWordCount(text: string): PracticeLevel {
  const words = text.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)?.length ?? 0;
  if (words < 80) return "basic";
  if (words < 160) return "intermediate";
  return "real";
}
