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

/** High-confidence spoken American English assimilation / reduction pairs. */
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

/** High-frequency unstressed function words (Weak Forms) dimmed subtly mid-sentence. */
const WEAK_FORM_WORDS = new Set([
  "a", "an", "the", "to", "of", "for", "and", "or", "at", "in", "on", "by", "as",
  "from", "than", "that", "was", "were", "are", "am", "is", "can", "could",
  "would", "should", "have", "has", "had", "do", "does", "them", "him", "her", "his", "your",
]);

/** Curated high-frequency intra-word American Flap T words (word -> index of 't' or 'tt' to mark). */
const INTRA_WORD_FLAP_T: Record<string, string> = {
  water: "t",
  better: "tt",
  little: "tt",
  city: "t",
  matter: "tt",
  pretty: "tt",
  party: "t",
  meeting: "t",
  letter: "tt",
  butter: "tt",
  later: "t",
  computer: "t",
  beautiful: "t",
  hospital: "t",
  bottle: "tt",
  total: "t",
  waiting: "t",
  writing: "t",
  eating: "t",
  getting: "tt",
  sitting: "tt",
  putting: "tt",
  cutting: "tt",
  starting: "t",
  forty: "t",
  thirty: "t",
  dirty: "t",
  native: "t",
  notice: "t",
  photo: "t",
  auto: "t",
  data: "t",
  metal: "t",
  sweater: "t",
  daughter: "t",
  quarter: "t",
  saturday: "t",
  tomato: "t",
  potato: "t",
  quality: "t",
  ability: "t",
  reality: "t",
  university: "t",
  activity: "t",
  community: "t",
  opportunity: "t",
  security: "t",
};

/** Words starting with silent 'h' (sound starts with a vowel). */
const SILENT_H_WORDS = new Set([
  "hour", "hours", "hourly", "honest", "honestly", "honesty",
  "honor", "honour", "honored", "honorable", "heir", "heiress",
]);

/** Words starting with vowel letter but consonant /j/ or /w/ sound. */
const CONSONANT_START_VOWEL_LETTERS = new Set([
  "one", "once", "use", "used", "uses", "using", "user", "users", "useful", "useless",
  "usual", "usually", "unit", "units", "unite", "united", "union", "unique", "uniform",
  "university", "universities", "universe", "universal", "europe", "european", "euro", "euros",
  "utensil", "utility", "ukulele", "ufo",
]);

/** Words ending in silent 'e' whose sound is actually a vowel. */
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
  if (word.endsWith("e")) {
    const prev = word[word.length - 2];
    return Boolean(prev && /[bcdfghjklmnpqrstvwxz]/.test(prev));
  }
  if (/[aeiouwy]$/.test(word)) return false;
  if (/(igh|ough|augh)$/.test(word)) return false;
  return /[bcdfghjklmnpqrstvxz]$/.test(word);
}

/** Approximate final consonant phoneme bucket for Gemination (same-consonant merging). */
function finalConsonantSound(word: string): string | null {
  if (!endsWithConsonantSound(word)) return null;
  if (word.endsWith("ck") || word.endsWith("ke") || word.endsWith("k")) return "k";
  if (word.endsWith("ce") || word.endsWith("ss") || word.endsWith("s")) return "s";
  if (word.endsWith("me") || word.endsWith("m")) return "m";
  if (word.endsWith("ne") || word.endsWith("n")) return "n";
  if (word.endsWith("le") || word.endsWith("l")) return "l";
  if (word.endsWith("te") || word.endsWith("t")) return "t";
  if (word.endsWith("de") || word.endsWith("d")) return "d";
  if (word.endsWith("pe") || word.endsWith("p")) return "p";
  if (word.endsWith("be") || word.endsWith("b")) return "b";
  if (word.endsWith("ge") || word.endsWith("g")) return word.endsWith("ng") ? null : "g";
  if (word.endsWith("fe") || word.endsWith("f")) return "f";
  if (word.endsWith("ve") || word.endsWith("v")) return "v";
  return null;
}

function initialConsonantSound(word: string): string | null {
  if (!word || startsWithVowelSound(word)) return null;
  if (word.startsWith("ch") || word.startsWith("sh") || word.startsWith("th") || word.startsWith("ph")) return null;
  if (word.startsWith("c")) return /^c[eiy]/.test(word) ? "s" : "k";
  if (word.startsWith("kn")) return "n";
  if (word.startsWith("wr")) return "r";
  return word[0];
}

function endsWithPlosiveLetter(word: string): boolean {
  if (!word || word.length < 2) return false;
  const last = word[word.length - 1];
  if (!"pbtkdg".includes(last)) return false;
  if (word.endsWith("ng")) return false;
  return true;
}

/** True if word ends with vowel + single 't' (eligible for cross-word Flap T before a vowel). */
function endsWithIntervocalicT(word: string): boolean {
  if (!word || word.length < 2) return false;
  return /[aeiour]t$/.test(word) && !word.endsWith("nt") && !word.endsWith("st") && !word.endsWith("ft");
}

export type LiaisonPart =
  | { kind: "text"; text: string }
  | { kind: "weak"; text: string; note: string }
  | { kind: "elide"; prefix: string; elided: string; suffix: string; note: string }
  | { kind: "flap"; prefix: string; flapped: string; suffix: string; note: string }
  | { kind: "link"; symbol: "‿" | "≈"; kindType: "cv" | "assim" | "gem"; note: string };

/**
 * Plan A+ Connected-Speech Analyzer:
 * 1. American assimilation / reduction (≈)
 * 2. Same-consonant gemination (‿)
 * 3. Consonant + Vowel linking (‿) + cross-word Flap T
 * 4. Intra-word American Flap T (subtle underline on 't')
 * 5. Incomplete plosive elision (dimmed final plosive + dot)
 * 6. Unstressed weak-form function words (subtle dimming for natural rhythm)
 */
export function analyzeLiaison(text: string): LiaisonPart[] {
  if (!text || !/[A-Za-z]/.test(text)) return [{ kind: "text", text }];

  const rawTokens = text.split(/(\s+)/);
  const wordInfos = rawTokens.map((tok) => {
    const isSpace = /^\s+$/.test(tok);
    if (isSpace) return { isSpace: true, raw: tok, clean: "", hasLeadPunct: false, hasTrailPunct: false };
    const clean = normalizeWord(tok);
    const hasLeadPunct = /^[^A-Za-z']/.test(tok);
    const hasTrailPunct = /[^A-Za-z']$/.test(tok);
    return { isSpace: false, raw: tok, clean, hasLeadPunct, hasTrailPunct };
  });

  const elideIndex = new Map<number, string>();
  const flapCrossWordIndex = new Map<number, string>();
  const spaceLink = new Map<number, { symbol: "‿" | "≈"; kindType: "cv" | "assim" | "gem"; note: string }>();

  for (let i = 0; i < wordInfos.length - 2; i++) {
    const a = wordInfos[i];
    const sp = wordInfos[i + 1];
    const b = wordInfos[i + 2];
    if (a.isSpace || !sp.isSpace || b.isSpace) continue;
    if (a.hasTrailPunct || b.hasLeadPunct || sp.raw.includes("\n")) continue;
    if (!a.clean || !b.clean) continue;

    // 1. Assimilation / high-frequency spoken reduction
    const pairKey = `${a.clean} ${b.clean}`;
    const assim = ASSIMILATION_MAP.get(pairKey);
    if (assim) {
      spaceLink.set(i + 1, { symbol: "≈", kindType: "assim", note: assim.note });
      continue;
    }

    // 2. Consonant + Vowel linking (+ cross-word Flap T if word A ends in vowel+t)
    if (endsWithConsonantSound(a.clean) && startsWithVowelSound(b.clean)) {
      spaceLink.set(i + 1, {
        symbol: "‿",
        kindType: "cv",
        note: `辅音+元音连读：${a.clean} ‿ ${b.clean}`,
      });
      if (endsWithIntervocalicT(a.clean)) {
        flapCrossWordIndex.set(i, `美语闪音 /ɾ/：${a.clean} 词尾 t 夹在元音间，听起来像轻快的 d`);
      }
      continue;
    }

    // 3. Same-consonant Gemination (reuses clean ‿ arc)
    const finC = finalConsonantSound(a.clean);
    const initC = initialConsonantSound(b.clean);
    if (finC && initC && finC === initC) {
      spaceLink.set(i + 1, {
        symbol: "‿",
        kindType: "gem",
        note: `同辅音合并：${a.clean} ‿ ${b.clean}（相同辅音只发一次长音）`,
      });
      continue;
    }

    // 4. Plosive elision (different consonant following a plosive)
    if (endsWithPlosiveLetter(a.clean) && !startsWithVowelSound(b.clean)) {
      elideIndex.set(
        i,
        `失去爆破：${a.clean} 词尾 /${a.clean[a.clean.length - 1]}/ 遇辅音只做口型不爆破`
      );
    }
  }

  // Emit parts
  const parts: LiaisonPart[] = [];
  let isAfterSentenceStart = true;

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    const info = wordInfos[i];

    const link = spaceLink.get(i);
    if (link) {
      parts.push({ kind: "link", ...link });
      continue;
    }
    if (info.isSpace) {
      parts.push({ kind: "text", text: tok });
      continue;
    }

    const atSentenceStart = isAfterSentenceStart || /^[A-Z]/.test(tok);
    isAfterSentenceStart = /[.!?]["']?$/.test(tok);

    // Cross-word Flap T
    const flapCrossNote = flapCrossWordIndex.get(i);
    if (flapCrossNote) {
      const m = /^(.*?)(t|T)([^A-Za-z]*)$/.exec(tok);
      if (m) {
        parts.push({ kind: "flap", prefix: m[1], flapped: m[2], suffix: m[3], note: flapCrossNote });
        continue;
      }
    }

    // Elided final plosive
    const elideNote = elideIndex.get(i);
    if (elideNote) {
      const m = /^(.*?)([A-Za-z])([^A-Za-z]*)$/.exec(tok);
      if (m) {
        parts.push({ kind: "elide", prefix: m[1], elided: m[2], suffix: m[3], note: elideNote });
        continue;
      }
    }

    // Intra-word American Flap T (e.g. water, better, little, city)
    const flapSub = INTRA_WORD_FLAP_T[info.clean];
    if (flapSub) {
      const idx = tok.toLowerCase().indexOf(flapSub, 1);
      if (idx > 0) {
        parts.push({
          kind: "flap",
          prefix: tok.slice(0, idx),
          flapped: tok.slice(idx, idx + flapSub.length),
          suffix: tok.slice(idx + flapSub.length),
          note: `美语闪音 /ɾ/：${info.clean} 中的 ${flapSub} 听起来像轻快的 d`,
        });
        continue;
      }
    }

    // Weak-form function word dimming (mid-sentence, no trailing punct)
    if (!atSentenceStart && !info.hasTrailPunct && !info.hasLeadPunct && WEAK_FORM_WORDS.has(info.clean)) {
      parts.push({
        kind: "weak",
        text: tok,
        note: `虚词弱读：${info.clean} 在句中通常轻读、一带而过`,
      });
      continue;
    }

    parts.push({ kind: "text", text: tok });
  }
  return parts;
}
