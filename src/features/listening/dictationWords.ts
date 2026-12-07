/** Keep spoken numbers as answer fields as well as English words. */
export function dictationWords(value: string): string[] {
  return value.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*[.,!?;:]?/g) ?? [];
}

export function isNonDictationIntroCue(text: string): boolean {
  const cleaned = text.trim().replace(/^[\s"'“”‘’()[\]]+|[\s.,!?;:"'“”‘’()[\]]+$/g, "");
  return /^(?:englishpod\.com|lesson\s*\d+|part\s*[a-z])$/i.test(cleaned);
}
