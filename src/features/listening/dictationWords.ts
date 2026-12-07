/** Keep spoken numbers as answer fields as well as English words. */
export function dictationWords(value: string) {
  const cleaned = value.trim();
  return cleaned ? (cleaned.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*[.,!?;:]?/g) ?? []) : [];
}

/**
 * Strip non-body intro prefixes/cues (EnglishPod.com, Lesson N, Unit N/one, Part A/B,
 * and leading ALL-CAPS lesson headings like "LESSON 1 SELF-INTRODUCTION ").
 */
export function stripDictationIntroText(text: string): string {
  let s = text.trim();
  if (!s) return "";
  const wholeCleaned = s.replace(/^[\s"'“”‘’()[\]]+|[\s.,!?;:"'“”‘’()[\]]+$/g, "");
  if (
    /^(?:englishpod\.com|lesson\s*\d+|part\s*[a-z]|unit\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))$/i.test(
      wholeCleaned,
    )
  ) {
    return "";
  }
  const hadLessonPrefix = /^lesson\s*\d+\b/i.test(s);
  s = s
    .replace(
      /^(?:englishpod\.com|lesson\s*\d+|part\s*[a-z]|unit\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\b[\s.:!\-]*/i,
      "",
    )
    .trim();
  if (hadLessonPrefix) {
    s = s.replace(/^(?:[A-Z][A-Z0-9-]{1,}\s+)+/, "").trim();
  }
  return s;
}

export function isNonDictationIntroCue(text: string): boolean {
  return stripDictationIntroText(text).length === 0;
}
