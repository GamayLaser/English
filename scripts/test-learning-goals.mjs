import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['shared/learningGoals.ts'], bundle: true, platform: 'node', format: 'esm', write: false, alias: { '@shared': path.resolve('shared') } });
const lg = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const { computeDailyGoalProgress, computeStreak, normalizeDailyGoals, shouldShowGoalReminder, DEFAULT_DAILY_GOALS } = lg;
const at = (s) => Date.parse(s);
const now = at('2026-12-12T21:00:00+08:00');
const activity = (id, start, end) => ({ id, kind: 'activity', module: 'novel', contentId: 'c', title: 't', occurredAt: at(start), endedAt: at(end) });
const assessment = (id, time) => ({ id, kind: 'assessment', module: 'translation', contentId: 'c', title: 't', occurredAt: at(time), score: 80, verdict: 'acceptable' });

test('goals are normalized and clamped', () => {
  assert.deepEqual(normalizeDailyGoals(null), DEFAULT_DAILY_GOALS);
  const g = normalizeDailyGoals({ minutes: -5, reviews: 9999, exercises: 3.6, reminderTime: '25:00', reminderEnabled: 'yes' });
  assert.equal(g.minutes, 0); assert.equal(g.reviews, 500); assert.equal(g.exercises, 4); assert.equal(g.reminderTime, '20:30'); assert.equal(g.reminderEnabled, false);
});

test('progress uses real activity minutes, review log and assessments of today only', () => {
  const events = [
    activity('a', '2026-12-12T08:00:00+08:00', '2026-12-12T08:01:00+08:00'),
    activity('b', '2026-12-12T08:00:30+08:00', '2026-12-12T08:01:00+08:00'),
    ...Array.from({ length: 10 }, (_, i) => activity('m' + i, '2026-12-12T09:0' + i + ':00+08:00', '2026-12-12T09:0' + i + ':59+08:00')),
    assessment('x', '2026-12-12T10:00:00+08:00'), assessment('y', '2026-12-11T10:00:00+08:00'),
  ];
  const p = computeDailyGoalProgress({ events, reviewLog: { '2026-12-12': { reviewed: 20, know: 10, fuzzy: 5, forgot: 5 } }, goals: { ...DEFAULT_DAILY_GOALS, minutes: 10, reviews: 20, exercises: 2 }, now });
  assert.equal(p.minutes.done, 10); assert.equal(p.minutes.met, true);
  assert.equal(p.reviews.met, true); assert.equal(p.exercises.done, 1); assert.equal(p.exercises.met, false);
  assert.equal(p.met, false); assert.equal(p.overall, Math.round((1 + 1 + 0.5) / 3 * 100));
});

test('streak counts consecutive Beijing days and survives until today ends', () => {
  const events = [activity('a', '2026-12-10T09:00:00+08:00', '2026-12-10T09:01:00+08:00'), assessment('b', '2026-12-11T09:00:00+08:00')];
  const log = { '2026-12-09': { reviewed: 3, know: 3, fuzzy: 0, forgot: 0 } };
  const s = computeStreak({ events, reviewLog: log, now });
  assert.deepEqual(s, { current: 3, best: 3, todayDone: false });
  const withToday = computeStreak({ events, reviewLog: { ...log, '2026-12-12': { reviewed: 1, know: 1, fuzzy: 0, forgot: 0 } }, now });
  assert.equal(withToday.current, 4); assert.equal(withToday.todayDone, true);
  const broken = computeStreak({ events: [activity('a', '2026-12-08T09:00:00+08:00', '2026-12-08T09:00:30+08:00')], reviewLog: {}, now });
  assert.equal(broken.current, 0);
});

test('reminder appears only after the set time, when unmet and not dismissed today', () => {
  const goals = { ...DEFAULT_DAILY_GOALS, reminderEnabled: true, reminderTime: '20:30' };
  assert.equal(shouldShowGoalReminder(goals, { met: false }, now, null), true);
  assert.equal(shouldShowGoalReminder(goals, { met: false }, at('2026-12-12T20:00:00+08:00'), null), false);
  assert.equal(shouldShowGoalReminder(goals, { met: true }, now, null), false);
  assert.equal(shouldShowGoalReminder(goals, { met: false }, now, '2026-12-12'), false);
  assert.equal(shouldShowGoalReminder({ ...goals, reminderEnabled: false }, { met: false }, now, null), false);
});
