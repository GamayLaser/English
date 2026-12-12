import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const built = await build({
  stdin: {
    contents: 'export * from "./src/features/english/practiceScheduler.ts"; export * from "./src/features/vocab/sentenceTranslations.ts";',
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { createPracticeSet, toPracticeSentence, getBookmarkTranslation, hydrateLegacySentenceChunks, hydrateSentenceQuestions } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

test('legacy card bookmarks show real Chinese without changing saved records or custom translations', () => {
  assert.equal(typeof hydrateLegacySentenceChunks, 'function');
  const entry = { id: 'family-example', word: 'Time to wake up!', definition: '起床', sentenceZh: '该起床了！' };
  const old = { id: 'saved', en: entry.word, zh: entry.definition, source: 'card', mastered: true, reviewCount: 7 };
  const custom = { ...old, id: 'custom', zh: '宝贝，该起来啦！' };
  const other = { ...old, id: 'novel', source: 'novel' };
  const shown = hydrateLegacySentenceChunks([old, custom, other], [entry]);
  assert.deepEqual(shown[0], { ...old, zh: entry.sentenceZh });
  assert.equal(old.zh, '起床');
  assert.deepEqual(shown.slice(1), [custom, other]);
});

test('retained fragment questions resolve to the repaired complete sentence and keep custom imports', () => {
  assert.equal(typeof hydrateSentenceQuestions, 'function');
  const entry = { id: 'family-example', word: 'Time to wake up!', definition: '起床', sentenceZh: '该起床了！', legacyIds: ['old-fragment'] };
  const chunk = { id: 'saved', en: entry.word, zh: entry.definition, source: 'card' };
  const questions = [
    { sentence: { id: 'old-fragment', en: 'wake up!', zh: entry.definition }, kind: 'review', direction: 'zh2en', previousIssues: [] },
    { sentence: { id: 'chunk:saved', en: entry.word, zh: entry.definition }, kind: 'review', direction: 'zh2en', previousIssues: [] },
  ];
  const shown = hydrateSentenceQuestions(questions, [entry], [chunk]);
  assert.deepEqual(shown.map(x => x.sentence.zh), ['该起床了！', '该起床了！']);
  assert.equal(shown[0].sentence.id, 'old-fragment');
  assert.equal(shown[0].sentence.en, entry.word);
  assert.equal(questions[0].sentence.zh, '起床');
  assert.ok(toPracticeSentence(entry));
});

test('topics are not translations and every repaired bilingual entry is eligible for practice', () => {
  const item = { id: 'family-example', word: 'Time to wake up!', definition: '起床', entryType: 'sentence' };
  assert.equal(toPracticeSentence(item), null);
  const translated = { ...item, sentenceZh: '该起床了！' };
  assert.equal(toPracticeSentence(translated).zh, '该起床了！');
  assert.equal(getBookmarkTranslation(translated), '该起床了！');
});

test('retired title questions and bookmarks disappear from display without deleting stored data', () => {
  const old = { id: 'title-bookmark', en: 'Qichuang', zh: '起床', source: 'card', reviewCount: 3 };
  assert.deepEqual(hydrateLegacySentenceChunks([old], []), []);
  assert.equal(old.reviewCount, 3);
  const questions = [
    { sentence: { id: 'family-ch01-01-001', en: 'Qichuang', zh: '起床' }, kind: 'review', direction: 'zh2en', previousIssues: [] },
    { sentence: { id: 'custom-import', en: 'My own sentence.', zh: '我自己的句子。' }, kind: 'fresh', direction: 'zh2en', previousIssues: [] },
  ];
  assert.deepEqual(hydrateSentenceQuestions(questions, [], []).map(x => x.sentence.id), ['custom-import']);
});

test('old card English is corrected through aliases while preserving edited Chinese', () => {
  const entry = { id: 'repaired', word: "We're early.", aliases: ['Where early?'], definition: '等校车', sentenceZh: '我们来早了。' };
  const old = { id: 'saved', en: 'Where early?', zh: '我们到得挺早。', source: 'card' };
  const [shown] = hydrateLegacySentenceChunks([old], [entry]);
  assert.equal(shown.en, "We're early.");
  assert.equal(shown.zh, old.zh);
  assert.equal(old.en, 'Where early?');
});

test('review questions use the current sentence translation instead of an old topic label', () => {
  const current = { id: 'family-example', en: 'Time to wake up!', zh: '该起床了！', source: 'imported' };
  const stale = { ...current, zh: '爸妈最常使用的50句英文' };
  const questions = createPracticeSet({
    library: [current],
    wrongBook: [{ sentence: stale, lastVerdict: 'needs-work', lastReviewedAt: 0, reviewCount: 0, wrongCount: 1 }],
    groupsCreated: 0, reviewsAssigned: 0, directionMode: 'zh2en',
  });
  assert.equal(questions[0].sentence.zh, current.zh);
});

test('legacy fragment mistakes stay reviewable and keep their original write-back ID', () => {
  const current = { id: 'canonical', legacyIds: ['old-fragment'], en: 'Put it in the basket.', zh: '把它放进篮子里。', source: 'imported' };
  const old = { id: 'old-fragment', en: 'in the basket.', zh: '篮子' };
  const questions = createPracticeSet({ library: [current], wrongBook: [{ sentence: old, lastVerdict: 'needs-work', lastReviewedAt: 0, reviewCount: 0, wrongCount: 1 }], groupsCreated: 0, reviewsAssigned: 0, directionMode: 'zh2en' });
  assert.equal(questions.length, 1);
  assert.equal(questions[0].kind, 'review');
  assert.equal(questions[0].sentence.id, 'old-fragment');
  assert.equal(questions[0].sentence.en, current.en);
});

test('all 9259 cleaned sentences (9313 minus 54 punctuation-only duplicates merged) have Chinese and no source citations or unresolved flags', async () => {
  const entries = JSON.parse(await readFile('public/vocab-data/categories/sentences.json', 'utf8'));
  assert.equal(entries.length, 9259);
  assert.equal(new Set(entries.map(item => item.id)).size, entries.length);
  for (const item of entries) {
    assert.match(item.sentenceZh || '', /[\u4e00-\u9fff]/, `${item.id} lacks a sentence translation`);
    assert.ok(!('sentenceTranslationSource' in item), `${item.id} retains a citation`);
    assert.ok(!('sentenceReviewNote' in item), `${item.id} remains unresolved`);
    assert.ok(toPracticeSentence(item), `${item.id} cannot be practiced`);
    assert.ok(!/thank.*watching|next video/i.test(item.word), `${item.id} is a video outro`);
  }
  const wake = entries.find(item => item.id === 'family-ch00-01-001');
  assert.equal(wake.sentenceZh, '该起床了！');
  assert.notEqual(wake.sentenceZh, wake.definition);
  const call = entries.find(item => item.id === 'family-ch01-16-015');
  assert.equal(call.sentenceZh, '放学后给我打电话。');
  assert.equal(entries.some(item => item.id === 'family-ch01-01-001'), false);
  const clothes = entries.find(item => item.id === 'family-ch01-11-014');
  assert.equal(clothes.word, 'Put your dirty clothes in the laundry basket.');
  assert.ok(clothes.legacyIds.includes('family-ch01-11-015'));
  assert.equal(clothes.audioEndSec, 57.98);
});
