/** Match phone keyboard punctuation and full-width characters without changing what the user typed. */
export function searchText(text: string) {
  return text.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[‐‑–—]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
}
