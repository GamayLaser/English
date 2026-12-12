/** Adaptive difficulty engine: 1–100 sentence difficulty, learner ability and target zone. Pure functions only. */

export const WEAK_TAGS = ["tense", "clause", "collocation", "preposition", "article", "word_order", "vocabulary", "grammar", "naturalness", "meaning", "business", "structure"] as const;
export type WeakTag = typeof WEAK_TAGS[number];
export const WEAK_TAG_LABELS: Record<WeakTag, string> = {
  tense: "时态", clause: "从句", collocation: "搭配", preposition: "介词", article: "冠词", word_order: "语序",
  vocabulary: "词汇", grammar: "语法", naturalness: "地道表达", meaning: "语义理解", business: "商务表达", structure: "篇章结构",
};
export const isWeakTag = (value: unknown): value is WeakTag => typeof value === "string" && (WEAK_TAGS as readonly string[]).includes(value);

export type AdaptivePreference = "consolidate" | "balanced" | "challenge";
export const PREFERENCE_LABELS: Record<AdaptivePreference, string> = { consolidate: "巩固", balanced: "适中", challenge: "挑战" };

export type DifficultyFactors = { length: number; clauses: number; vocabulary: number; structure: number };
export type DifficultyScore = { score: number; band: string; factors: DifficultyFactors; explanation: string[] };

const COMMON_WORDS = new Set(("a an the and or but if so to of in on at by for with from up out as is am are was were be been being do does did have has had " +
  "i you he she it we they me him her us them my your his its our their this that these those there here what which who whom whose when where why how " +
  "not no yes can could will would shall should may might must just very really also too only more most much many some any all every each other another " +
  "go goes went gone going come came get got make made take took see saw seen know knew think thought say said tell told give gave want like love need " +
  "look use find work call try ask feel leave put mean keep let help talk turn start show hear play run move live believe bring happen write sit stand " +
  "lose pay meet include continue set learn change lead understand watch follow stop speak read spend grow open walk win offer remember buy wait " +
  "time year people way day man woman child world life hand part place week case point home water room mother father friend family school book " +
  "good new first last long great little own old right big high small large next early young important few bad same able sure fine nice happy sorry " +
  "now then today tomorrow yesterday always never often sometimes again still already soon well back down over after before because about into than " +
  "one two three four five ten hundred thank thanks please hello hi ok okay morning night food money car house job thing things lot lots").split(/\s+/));
const SUBORDINATORS = /\b(which|who|whom|whose|that|although|though|because|unless|whereas|while|since|whenever|whether|provided|once|until|if|when|where)\b/gi;
const PASSIVE = /\b(is|are|was|were|be|been|being)\s+(\w+ed|done|made|given|taken|seen|known|written|shown)\b/gi;
const ADVANCED_STRUCTURES = /\b(not only|no sooner|hardly had|had it not|were it not|it is (?:said|believed)|having been|would have|should have|could have|in order to|so as to|as long as)\b/gi;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const CJK = /[\u3400-\u9fff]/;
const LATIN_WORD = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;

export function difficultyBand(score: number): string {
  if (score <= 20) return "入门";
  if (score <= 40) return "基础";
  if (score <= 60) return "进阶";
  if (score <= 80) return "高阶";
  return "母语级";
}

/** Explainable 1–100 difficulty from length, clause depth, vocabulary rarity and advanced structures. */
export function scoreTextDifficulty(text: string): DifficultyScore {
  const content = String(text ?? "").trim();
  const words = content.match(LATIN_WORD) ?? [];
  if (!words.length) {
    const chars = (content.match(/[\u3400-\u9fff]/g) ?? []).length;
    const clauses = (content.match(/[，；、：]/g) ?? []).length;
    const length = Math.round(clamp(chars / 60, 0, 1) * 45);
    const structure = Math.round(clamp(clauses / 5, 0, 1) * 25);
    const score = clamp(Math.round(5 + length + structure), 1, 100);
    return { score, band: difficultyBand(score), factors: { length, clauses: structure, vocabulary: 0, structure: 0 }, explanation: ["中文长度 " + chars + " 字", "分句 " + clauses + " 处"] };
  }
  const sentences = Math.max(1, (content.match(/[.!?]+(\s|$)/g) ?? []).length);
  const wordsPerSentence = words.length / sentences;
  const lower = words.map((word) => word.toLowerCase().replace(/[’']s$/, ""));
  const rare = lower.filter((word) => !COMMON_WORDS.has(word) && !(word.endsWith("s") && COMMON_WORDS.has(word.slice(0, -1))));
  const rareRatio = rare.length / lower.length;
  const longRatio = lower.filter((word) => word.length >= 9).length / lower.length;
  const clauseCount = (content.match(SUBORDINATORS) ?? []).length / sentences;
  const passive = (content.match(PASSIVE) ?? []).length;
  const advanced = (content.match(ADVANCED_STRUCTURES) ?? []).length;
  const punctuation = (content.match(/[,;:—–]/g) ?? []).length / sentences;
  const length = Math.round(clamp((wordsPerSentence - 3) / 27, 0, 1) * 32);
  const clauses = Math.round(clamp(clauseCount / 3, 0, 1) * 23);
  const vocabulary = Math.round(clamp(rareRatio / 0.6, 0, 1) * 22 + clamp(longRatio / 0.25, 0, 1) * 8);
  const structure = Math.round(clamp((passive + advanced * 1.5) / sentences / 2, 0, 1) * 9 + clamp(punctuation / 3, 0, 1) * 6);
  const score = clamp(Math.round(1 + length + clauses + vocabulary + structure), 1, 100);
  const explanation = [
    "平均句长 " + wordsPerSentence.toFixed(1) + " 词",
    "从句/连接 " + clauseCount.toFixed(1) + " 个/句",
    "非高频词 " + Math.round(rareRatio * 100) + "%",
  ];
  if (passive || advanced) explanation.push("被动/高级结构 " + (passive + advanced) + " 处");
  return { score, band: difficultyBand(score), factors: { length, clauses, vocabulary, structure }, explanation };
}

export const containsChinese = (text: string) => CJK.test(text);
export const containsEnglish = (text: string) => /[A-Za-z]{2,}/.test(text);

/** Blends the model's claimed difficulty with the local heuristic so neither alone decides. */
export function blendDifficulty(modelScore: number | null | undefined, localScore: number): number {
  const local = clamp(Math.round(localScore), 1, 100);
  if (typeof modelScore !== "number" || !Number.isFinite(modelScore)) return local;
  return clamp(Math.round(clamp(modelScore, 1, 100) * 0.5 + local * 0.5), 1, 100);
}

export type AbilitySample = { score: number; difficulty: number; at: number; tags?: readonly WeakTag[] };
export type AbilityProfile = {
  ability: number;
  confidence: number;
  sampleSize: number;
  accuracy: number | null;
  weakTags: WeakTag[];
  trend: "up" | "down" | "flat";
};

export const DEFAULT_ABILITY = 30;
const PRIOR_WEIGHT = 2;
const PASS_SCORE = 75;
const HALF_LIFE_DAYS = 30;

/** Score at difficulty d implies ability ≈ d + (score − 75) × 0.4; recency-weighted, shrunk toward a prior. */
export function impliedAbility(sample: AbilitySample): number {
  return clamp(sample.difficulty + (clamp(sample.score, 0, 100) - PASS_SCORE) * 0.4, 1, 100);
}

export function estimateAbility(samples: readonly AbilitySample[], now: number, prior = DEFAULT_ABILITY): AbilityProfile {
  const valid = samples
    .filter((s) => Number.isFinite(s.score) && Number.isFinite(s.difficulty) && Number.isFinite(s.at) && s.at <= now + 60_000)
    .sort((a, b) => b.at - a.at)
    .slice(0, 60);
  if (!valid.length) return { ability: prior, confidence: 0, sampleSize: 0, accuracy: null, weakTags: [], trend: "flat" };
  let weightSum = 0, abilitySum = 0, scoreSum = 0;
  const tagWeight = new Map<WeakTag, number>();
  valid.forEach((sample, index) => {
    const ageDays = Math.max(0, (now - sample.at) / 86_400_000);
    const weight = Math.pow(0.5, ageDays / HALF_LIFE_DAYS) * (index < 10 ? 1.25 : 1);
    weightSum += weight;
    abilitySum += impliedAbility(sample) * weight;
    scoreSum += clamp(sample.score, 0, 100) * weight;
    if (sample.score < PASS_SCORE) for (const tag of new Set(sample.tags ?? [])) tagWeight.set(tag, (tagWeight.get(tag) ?? 0) + weight);
  });
  const ability = clamp(Math.round((abilitySum + prior * PRIOR_WEIGHT) / (weightSum + PRIOR_WEIGHT)), 1, 100);
  const weakTags = [...tagWeight.entries()]
    .filter(([, weight]) => weight / weightSum >= 0.12)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([tag]) => tag);
  const recent = valid.slice(0, 5).map(impliedAbility), older = valid.slice(5, 15).map(impliedAbility);
  const avg = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const trend = recent.length >= 3 && older.length >= 3 ? (avg(recent) - avg(older) > 3 ? "up" : avg(older) - avg(recent) > 3 ? "down" : "flat") : "flat";
  return { ability, confidence: Math.round((weightSum / (weightSum + PRIOR_WEIGHT)) * 100) / 100, sampleSize: valid.length, accuracy: Math.round(scoreSum / weightSum), weakTags, trend };
}

export type DifficultyPlan = { target: number; min: number; max: number; reinforceRatio: number; preference: AdaptivePreference };

const PLAN_OFFSETS: Record<AdaptivePreference, { min: number; max: number; ratio: number }> = {
  consolidate: { min: -4, max: 1, ratio: 0.5 },
  balanced: { min: 3, max: 8, ratio: 0.3 },
  challenge: { min: 8, max: 14, ratio: 0.2 },
};

/** Zone of proximal development: balanced aims 3–8 points above current ability. */
export function planTargetDifficulty(profile: Pick<AbilityProfile, "ability" | "weakTags">, preference: AdaptivePreference = "balanced"): DifficultyPlan {
  const offsets = PLAN_OFFSETS[preference] ?? PLAN_OFFSETS.balanced;
  let min = clamp(Math.round(profile.ability + offsets.min), 1, 100);
  let max = clamp(Math.round(profile.ability + offsets.max), 1, 100);
  if (max - min < 3) { min = clamp(max - 3, 1, 100); max = clamp(min + 3, 1, 100); }
  return { target: Math.round((min + max) / 2), min, max, reinforceRatio: profile.weakTags.length ? offsets.ratio : 0, preference };
}

/** Deterministic mixing: the n-th exercise reinforces a weak tag when the ratio crosses an integer. */
export function pickFocusTag(plan: DifficultyPlan, weakTags: readonly WeakTag[], attemptIndex: number): WeakTag | null {
  if (!weakTags.length || plan.reinforceRatio <= 0) return null;
  const n = Math.max(0, Math.floor(attemptIndex));
  const crosses = Math.floor((n + 1) * plan.reinforceRatio) > Math.floor(n * plan.reinforceRatio);
  return crosses ? weakTags[Math.floor((n + 1) * plan.reinforceRatio - 1) % weakTags.length] : null;
}

const ERROR_TAG_MAP: Record<string, WeakTag> = { meaning: "meaning", grammar: "grammar", word_order: "word_order", collocation: "collocation", naturalness: "naturalness" };
export function tagsFromTranslationErrors(errorTags: readonly string[]): WeakTag[] {
  return [...new Set(errorTags.map((tag) => ERROR_TAG_MAP[tag] ?? (isWeakTag(tag) ? tag : null)).filter((tag): tag is WeakTag => tag !== null))];
}
export function tagsFromWritingScores(scores: { content: number; grammar: number; vocabulary: number; structure: number }): WeakTag[] {
  const tags: WeakTag[] = [];
  if (scores.grammar < 17) tags.push("grammar");
  if (scores.vocabulary < 17) tags.push("vocabulary");
  if (scores.structure < 17) tags.push("structure");
  if (scores.content < 17) tags.push("meaning");
  return tags;
}
