/** Keep spoken numbers as answer fields as well as English words. */
export function dictationWords(value: string): string[] {
  return value.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*[.,!?;:]?/g) ?? [];
}
