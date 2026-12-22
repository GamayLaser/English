import { workspaceStorage } from "../persistence/privateWorkspaceStore";

const LIAISON_PREF_KEY = "english:show-liaison-v1";

export function loadLiaisonEnabled(): boolean {
  try {
    return workspaceStorage.getItem(LIAISON_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveLiaisonEnabled(enabled: boolean): void {
  try {
    workspaceStorage.setItem(LIAISON_PREF_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

/** High-confidence spoken American English assimilation / reduction pairs (Plan A). */
const ASSIMILATION_MAP = new Map<string, { readAs: string; note: string }>([
  ["did you", { readAs: "/dɪdʒu/", note: "美语同化：did + you 常连读成 /dɪdʒu/" }],
  ["would you", { readAs: "/wʊdʒu/", note: "美语同化：would + you 常连读成 /wʊdʒu/" }],
  ["could you", { readAs: "/kʊdʒu/", note: "美语同化：could + you 常连读成 /kʊdʒu/" }],
  ["should you", { readAs: "/ʃʊdʒu/", note: "美语同化：should + you 常连读成 /ʃʊdʒu/" }],
  ["don't you", { readAs: "/doʊntʃu/", note: "美语同化：don't + you 常连读成 /doʊntʃu/" }],
  ["won't you", { readAs: "/woʊntʃu/", note: "美语同化：won't + you 常连读成 /woʊntʃu/" }],
  ["can't you", { readAs: "/kæntʃu/", note: "美语同化：can't + you 常连读成 /kæntʃu/" }],
  ["what you", { readAs: "/wʌtʃu/", note: "美语同化：what + you 常连读成 /wʌtʃu/" }],
  ["got you", { readAs: "/ɡɑːtʃu/", note: "美语同化：got + you 常连读成 /ɡɑːtʃu/" }],
  ["meet you", { readAs: "/miːtʃu/", note: "美语同化：meet + you 常连读成 /miːtʃu/" }],
  ["want to", { readAs: "wanna", note: "美语弱读连读：want to 口语常弱读为 wanna" }],
  ["going to", { readAs: "gonna", note: "美语弱读连读：going to 口语常弱读为 gonna" }],
  ["got to", { readAs: "gotta", note: "美语弱读连读：got to 口语常弱读为 gotta" }],
  ["kind of", { readAs: "kinda", note: "美语弱读连读：kind of 口语常弱读为 kinda" }],
  ["sort of", { readAs: "sorta", note: "美语弱读连读：sort of 口语常弱读为 sorta" }],
  ["out of", { readAs: "outta", note: "美语弱读连读：out of 口语常弱读为 outta" }],
  ["lot of", { readAs: "lotta", note: "美语弱读连读：lot of 口语常弱读为 lotta" }],
]);

/** Words starting with silent 'h' (sound starts with a vowel). */
const SILENT_H_WORDS = new Set([
  "hour", "hours", "hourly", "honest", "honestly", "honesty",
  "honor", "honour", "honored", "honorable", "heir", "heiress",
]);

/** Words starting with vowel letter but consonant /j/ or /w/ sound (NOT C+V linked). */
const CONSONANT_START_VOWEL_LETTERS = new Set([
  "one", "once", "use", "used", "uses", "using", "user", "users", "useful", "useless",
  "usual", "usually", "unit", "units", "unite", "united", "union", "unique", "uniform",
  "university", "universities", "universe", "universal", "europe", "european", "euro", "euros",
  "utensil", "utility", "ukulele", "ufo",
]);

/** Words ending in silent 'e' whose preceding letter is a pronounced consonant sound. */
const VOWEL_ENDED_SILENT_E = new Set([
  "the", "be", "he", "she", "we", "me", "see", "free", "tree", "three", "agree",
  "coffee", "knee", "fee", "bee", "eye", "bye", "die", "lie", "tie", "pie",
  "true", "blue", "due", "clue", "glue", "shoe", "canoe", "toe", "foe", "woe",
]);

function normalizeWord(raw: string): string {
  return raw.toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, "");
}

function startsWithVowelSound(word: string): boolean {
  if (!word) return false;
  if (SILENT_H_WORDS.has(word)) return true;
  if (CONSONANT_START_VOWEL_LETTERS.has(word)) return false;
  return /^[aeiou]/.test(word);
}

function endsWithConsonantSound(word: string): boolean {
  if (!word || word.length < 2) return false;
  if (VOWEL_ENDED_SILENT_E.has(word)) return false;
  // Silent final 'e' preceded by consonant (make, have, come, take, give, like, time, nice...)
  if (word.endsWith("e")) {
    const prev = word[word.length - 2];
    if (prev && /[bcdfghjklmnpqrstvwxz]/.test(prev)) {
      // Exclude -le after vowel? No, -le ends in /l/ consonant sound too (table, little)!
      return true;
    }
    return false;
  }
  // Ends in vowel letter or w/y (often vowel/glide)
  if (/[aeiouwy]$/.test(word)) return false;
  // Ends in -gh silent (high, through, though, night, right, light, eight)
  if (/(igh|ough|augh)$/.test(word)) return false;
  return /[bcdfghjklmnpqrstvxz]$/.test(word);
}

function endsWithPlosiveLetter(word: string): boolean {
  if (!word || word.length < 2) return false;
  // Skip contractions ending in n't? Actually don't / can't / didn't often drop final /t/ before consonants!
  // Only mark clean final plosive letters p, b, t, d, k, g (not -ck? 'k' is final letter, works great!)
  const last = word[word.length - 1];
  if (!"pbtkdg".includes(last)) return false;
  // Exclude -ng (sing, going, morning -> /ŋ/, not a plosive /g/)
  if (word.endsWith("ng")) return false;
  // Exclude -gh, -th, -ch, -sh (handled by last char not in pbtkdg)
  return true;
}

export type LiaisonPart =
  | { kind: "text"; text: string }
  | { kind: "elide"; prefix: string; elided: string; suffix: string; note: string }
  | { kind: "link"; symbol: "‿" | "≈"; kindType: "cv" | "assim"; note: string };

/**
 * Analyze an English text string into lightweight Plan A connected-speech parts:
 * 1. American English assimilation (≈)
 * 2. Consonant + Vowel linking (‿)
 * 3. Incomplete plosive / elision (dimmed final plosive + dot)
 */
export function analyzeLiaison(text: string): LiaisonPart[] {
  if (!text || !/[A-Za-z]/.test(text)) return [{ kind: "text", text }];

  // Tokenize preserving exact whitespace and punctuation
  const rawTokens = text.split(/(\s+)/);
  // Precompute word info for each non-whitespace token
  const wordInfos = rawTokens.map((tok) => {
    const isSpace = /^\s+$/.test(tok);
    if (isSpace) return { isSpace: true, raw: tok, clean: "", hasLeadPunct: false, hasTrailPunct: false };
    const clean = normalizeWord(tok);
    const hasLeadPunct = /^[^A-Za-z']/.test(tok);
    const hasTrailPunct = /[^A-Za-z']$/.test(tok);
    return { isSpace: false, raw: tok, clean, hasLeadPunct, hasTrailPunct };
  });

  // Track annotations on word tokens (elision) and space tokens (link)
  const elideIndex = new Map<number, string>();
  const spaceLink = new Map<number, { symbol: "‿" | "≈"; kindType: "cv" | "assim"; note: string }>();

  for (let i = 0; i < wordInfos.length - 2; i++) {
    const a = wordInfos[i];
    const sp = wordInfos[i + 1];
    const b = wordInfos[i + 2];
    if (a.isSpace || !sp.isSpace || b.isSpace) continue;
    // Never link across punctuation (commas, periods, quotes, colons, dashes) or newlines
    if (a.hasTrailPunct || b.hasLeadPunct || sp.raw.includes("\n")) continue;
    if (!a.clean || !b.clean) continue;

    // 1. Assimilation / high-frequency spoken reduction
    const pairKey = `${a.clean} ${b.clean}`;
    const assim = ASSIMILATION_MAP.get(pairKey);
    if (assim) {
      spaceLink.set(i + 1, { symbol: "≈", kindType: "assim", note: assim.note });
      continue;
    }

    // 2. Consonant + Vowel linking
    if (endsWithConsonantSound(a.clean) && startsWithVowelSound(b.clean)) {
      spaceLink.set(i + 1, {
        symbol: "‿",
        kindType: "cv",
        note: `辅音+元音连读：${a.clean} ‿ ${b.clean}`,
      });
      continue;
    }

    // 3. Plosive elision (plosive ending + consonant sound start)
    if (endsWithPlosiveLetter(a.clean) && !startsWithVowelSound(b.clean)) {
      elideIndex.set(
        i,
        `失去爆破：${a.clean} 词尾 /${a.clean[a.clean.length - 1]}/ 遇辅音只做口型不爆破`
      );
    }
  }

  // Emit parts
  const parts: LiaisonPart[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    const link = spaceLink.get(i);
    if (link) {
      parts.push({ kind: "link", ...link });
      continue;
    }
    const elideNote = elideIndex.get(i);
    if (elideNote) {
      // Find last ASCII letter in tok to dim
      const m = /^(.*?)([A-Za-z])([^A-Za-z]*)$/.exec(tok);
      if (m) {
        parts.push({
          kind: "elide",
          prefix: m[1],
          elided: m[2],
          suffix: m[3],
          note: elideNote,
        });
        continue;
      }
    }
    parts.push({ kind: "text", text: tok });
  }
  return parts;
}
