import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['shared/adaptiveDifficulty.ts'], bundle: true, platform: 'node', format: 'esm', write: false, alias: { '@shared': path.resolve('shared') } });
const ad = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const { scoreTextDifficulty, estimateAbility, planTargetDifficulty, pickFocusTag, blendDifficulty, impliedAbility, tagsFromTranslationErrors, tagsFromWritingScores, difficultyBand, DEFAULT_ABILITY } = ad;
const now = Date.parse('2026-12-12T10:00:00+08:00');
const DAY = 86400000;

test('difficulty is 1–100, explainable and monotonic for clearly harder sentences', () => {
  const easy = scoreTextDifficulty('I like tea.');
  const mid = scoreTextDifficulty('When I got home yesterday, my brother was cooking dinner for the family.');
  const hard = scoreTextDifficulty('Had the committee not postponed the negotiations, which had been deliberately prolonged by both delegations, the merger would have been finalized before the regulatory deadline.');
  for (const s of [easy, mid, hard]) { assert.ok(s.score >= 1 && s.score <= 100); assert.ok(s.explanation.length >= 3); }
  assert.ok(easy.score < mid.score && mid.score < hard.score, [easy.score, mid.score, hard.score].join(','));
  assert.ok(easy.score <= 20); assert.ok(hard.score >= 55);
  assert.equal(difficultyBand(easy.score), '入门');
});

test('Chinese-only text still gets a bounded score', () => {
  const s = scoreTextDifficulty('虽然今天下雨，但是我们仍然决定按原计划去公司开会，并讨论下季度的预算。');
  assert.ok(s.score > 5 && s.score <= 100);
  assert.equal(scoreTextDifficulty('').score >= 1, true);
});

test('blend averages model and local scores and tolerates missing model score', () => {
  assert.equal(blendDifficulty(80, 40), 60);
  assert.equal(blendDifficulty(null, 42), 42);
  assert.equal(blendDifficulty(500, 0), 51);
});

test('no history falls back to the prior with zero confidence', () => {
  const p = estimateAbility([], now);
  assert.equal(p.ability, DEFAULT_ABILITY); assert.equal(p.confidence, 0); assert.deepEqual(p.weakTags, []);
});

test('scoring 75 at difficulty d implies ability d; high scores push ability up', () => {
  assert.equal(impliedAbility({ score: 75, difficulty: 50, at: now }), 50);
  const strong = estimateAbility(Array.from({ length: 12 }, (_, i) => ({ score: 95, difficulty: 55, at: now - i * DAY })), now);
  const weak = estimateAbility(Array.from({ length: 12 }, (_, i) => ({ score: 40, difficulty: 55, at: now - i * DAY })), now);
  assert.ok(strong.ability > 55, String(strong.ability));
  assert.ok(weak.ability < 50, String(weak.ability));
  assert.ok(strong.confidence > 0.7);
});

test('recent attempts outweigh old ones', () => {
  const samples = [
    ...Array.from({ length: 6 }, (_, i) => ({ score: 90, difficulty: 70, at: now - i * DAY })),
    ...Array.from({ length: 6 }, (_, i) => ({ score: 90, difficulty: 20, at: now - (120 + i) * DAY })),
  ];
  assert.ok(estimateAbility(samples, now).ability > 55);
});

test('weak tags come from low-score attempts, ranked by weighted frequency', () => {
  const p = estimateAbility([
    { score: 50, difficulty: 40, at: now, tags: ['tense', 'preposition'] },
    { score: 55, difficulty: 40, at: now - DAY, tags: ['tense'] },
    { score: 60, difficulty: 40, at: now - 2 * DAY, tags: ['tense', 'article'] },
    { score: 95, difficulty: 40, at: now - 3 * DAY, tags: ['clause'] },
  ], now);
  assert.equal(p.weakTags[0], 'tense');
  assert.ok(!p.weakTags.includes('clause'));
});

test('target zone: balanced is 3–8 above ability, consolidate below, challenge further above', () => {
  const profile = { ability: 50, weakTags: ['tense'] };
  assert.deepEqual(planTargetDifficulty(profile, 'balanced'), { target: 56, min: 53, max: 58, reinforceRatio: 0.3, preference: 'balanced' });
  const c = planTargetDifficulty(profile, 'consolidate');
  assert.ok(c.max <= 51 && c.reinforceRatio === 0.5);
  const h = planTargetDifficulty(profile, 'challenge');
  assert.ok(h.min >= 58 && h.max <= 64);
  const top = planTargetDifficulty({ ability: 99, weakTags: [] }, 'challenge');
  assert.ok(top.max <= 100 && top.min < top.max && top.reinforceRatio === 0);
});

test('focus tag mixes reinforcement at the configured ratio', () => {
  const plan = planTargetDifficulty({ ability: 40, weakTags: ['tense', 'clause'] }, 'balanced');
  const picks = Array.from({ length: 10 }, (_, i) => pickFocusTag(plan, ['tense', 'clause'], i));
  assert.equal(picks.filter(Boolean).length, 3);
  assert.equal(pickFocusTag(plan, [], 3), null);
});

test('evaluation feedback maps to weak tags', () => {
  assert.deepEqual(tagsFromTranslationErrors(['grammar', 'collocation', 'grammar', 'bogus']), ['grammar', 'collocation']);
  assert.deepEqual(tagsFromWritingScores({ content: 20, grammar: 12, vocabulary: 14, structure: 22 }), ['grammar', 'vocabulary']);
});
