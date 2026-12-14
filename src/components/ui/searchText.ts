/** All tokens must occur, but Chinese and English terms may appear in any order. */
export function matchesTerms(normalized: string, query: string) {
  return query.split(" ").every(term => normalized.includes(term));
}

/** Match phone keyboard punctuation and full-width characters without changing what the user typed. */
export function searchText(text: string) {
  return text.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[‐‑–—]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
}
