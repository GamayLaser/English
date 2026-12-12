import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['shared/spacedRepetition.ts'], bundle: true, platform: 'node', format: 'esm', write: false, alias: { '@shared': path.resolve('shared') } });
const sr = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const { scheduleReview, initialReviewState, buildReviewQueue, isDueToday, describeNextInterval, masteryLevel, DAY_MS, MIN_EASE, MAX_INTERVAL_DAYS, RELEARN_DELAY_MS } = sr;
const now = Date.parse('2026-12-12T10:00:00+08:00');

test('know climbs the 1 → 3 → interval×ease ladder', () => {
  let s = scheduleReview(null, 'know', now);
  assert.equal(s.intervalDays, 1); assert.equal(s.repetitions, 1); assert.equal(s.dueAt, now + DAY_MS);
  s = scheduleReview(s, 'know', s.dueAt);
  assert.equal(s.intervalDays, 3);
  const third = scheduleReview(s, 'know', s.dueAt);
  assert.equal(third.intervalDays, Math.round(3 * third.ease));
  assert.ok(third.ease > 2.5 && third.ease <= 3);
});

test('fuzzy grows slowly and lowers ease', () => {
  const learned = scheduleReview(scheduleReview(scheduleReview(null, 'know', now), 'know', now), 'know', now);
  const fuzzy = scheduleReview(learned, 'fuzzy', now);
  assert.equal(fuzzy.intervalDays, Math.max(1, Math.round(learned.intervalDays * 1.2)));
  assert.ok(fuzzy.ease < learned.ease);
  assert.equal(scheduleReview(null, 'fuzzy', now).intervalDays, 1);
});

test('forgot resets repetitions, counts a lapse and returns in the same session', () => {
  const learned = scheduleReview(scheduleReview(null, 'know', now), 'know', now);
  const lapse = scheduleReview(learned, 'forgot', now);
  assert.equal(lapse.repetitions, 0); assert.equal(lapse.lapses, 1); assert.equal(lapse.intervalDays, 0);
  assert.equal(lapse.dueAt, now + RELEARN_DELAY_MS);
  assert.ok(isDueToday(lapse.dueAt, now));
  assert.equal(describeNextInterval(learned, 'forgot', now), '10 分钟');
});

test('ease never drops below 1.3 and intervals are capped', () => {
  let s = initialReviewState(now);
  for (let i = 0; i < 20; i++) s = scheduleReview(s, 'forgot', now);
  assert.equal(s.ease, MIN_EASE);
  let k = initialReviewState(now);
  for (let i = 0; i < 30; i++) k = scheduleReview(k, 'know', now);
  assert.equal(k.intervalDays, MAX_INTERVAL_DAYS);
  assert.equal(masteryLevel(k), 'mature');
  assert.equal(masteryLevel(null), 'new');
});

test('due today uses the Beijing day boundary', () => {
  const lateTonight = Date.parse('2026-12-12T23:59:00+08:00');
  const tomorrow = Date.parse('2026-12-13T00:00:00+08:00');
  assert.equal(isDueToday(lateTonight, now), true);
  assert.equal(isDueToday(tomorrow, now), false);
});

test('queue keeps only due items, wrong answers first, then most overdue, deduplicated', () => {
  const queue = buildReviewQueue([
    { id: 'word-a', dueAt: now - 5 * DAY_MS, priority: 1 },
    { id: 'wrong-b', dueAt: now, priority: 2 },
    { id: 'word-c', dueAt: now + 3 * DAY_MS, priority: 1 },
    { id: 'word-d', dueAt: now - DAY_MS, priority: 1 },
    { id: 'word-a', dueAt: now - DAY_MS, priority: 1 },
  ], now);
  assert.deepEqual(queue.map((item) => item.id), ['wrong-b', 'word-a', 'word-d']);
  assert.equal(buildReviewQueue([{ id: 'x', dueAt: 0 }, { id: 'y', dueAt: 0 }], now, 1).length, 1);
});
