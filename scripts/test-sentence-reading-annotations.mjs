import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/features/reading/sentenceReadingAnnotations.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { createSentenceReadingParagraphs, buildSentenceAnnotatedSegments } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
);
const { outputFiles: selectionModule } = await build({
  entryPoints: ['src/features/reading/readingSelection.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { getLineSelection } = await import(
  `data:text/javascript;base64,${Buffer.from(selectionModule[0].text).toString('base64')}`
);

function note(lineId, selectedText, startIndex, translation = '释义') {
  return { articleId: 'novel:test', lineId, selectedText, startIndex, translation, createdAt: 1 };
}
function units(story, texts) {
  return createSentenceReadingParagraphs(story, texts.map((text, index) => ({ index, text })));
}
function translated(unit, notes) {
  return buildSentenceAnnotatedSegments(unit, notes).filter(segment => segment.translation);
}

test('a paragraph annotation on a repeated word belongs only to its original sentence', () => {
  const story = 'Mia waits. Mia smiles.';
  const reading = units(story, ['Mia waits.', 'Mia smiles.']);
  const original = note('paragraph-0', 'Mia', 11);
  assert.deepEqual(translated(reading[0], [original]), []);
  const [segment] = translated(reading[1], [original]);
  assert.equal(segment.text, 'Mia');
  assert.equal(segment.originalAnnotation, original);
  assert.equal(segment.originalAnnotation.startIndex, 11);
  assert.equal(reading[1].id, 'sentence-1');
});

test('legacy line IDs and line-local offsets survive quoted dialogue split differently by cues', () => {
  const story = '“Will you come?” he asks. Mia nods. “Yes.”';
  const reading = units(story, ['“Will you come?” he asks.', 'Mia nods.', '“Yes.”']);
  const original = note('line-1', 'asks', 5);
  const [segment] = translated(reading[0], [original]);
  assert.equal(segment.text, 'asks');
  assert.equal(segment.originalAnnotation, original);
  assert.deepEqual(translated(reading[1], [original]), []);
});

test('new sentence annotations keep sentence-local offsets and deletion identity', () => {
  const reading = units('Go. Go and go.', ['Go.', 'Go and go.']);
  const original = note('sentence-1', 'go', 7);
  const segments = buildSentenceAnnotatedSegments(reading[1], [original]);
  assert.equal(segments[0].text, 'Go and ');
  assert.equal(segments[1].text, 'go');
  assert.equal(segments[1].originalAnnotation, original);
  assert.deepEqual(translated(reading[0], [original]), []);
});

test('offsetless legacy notes resolve once when unique and remain tied to original deletion fields', () => {
  const reading = units('Mia waits. Ben smiles.', ['Mia waits.', 'Ben smiles.']);
  const original = note('paragraph-0', 'Ben', undefined);
  assert.deepEqual(translated(reading[0], [original]), []);
  assert.equal(translated(reading[1], [original])[0].originalAnnotation, original);
  const repeated = units('Mia waits. Mia smiles.', ['Mia waits.', 'Mia smiles.']);
  assert.deepEqual(repeated.flatMap(unit => translated(unit, [note('paragraph-0', 'Mia', undefined)])), []);
});

test('a paragraph selection crossing sentence boundaries keeps all text and one original identity', () => {
  const reading = units('Mia waits. Ben smiles.', ['Mia waits.', 'Ben smiles.']);
  const original = note('paragraph-0', 'waits. Ben', 4);
  assert.deepEqual(reading.map(unit => translated(unit, [original])[0].text), ['waits.', 'Ben']);
  for (const unit of reading) assert.equal(translated(unit, [original])[0].originalAnnotation, original);
});

test('identical paragraphs, blank lines and CRLF keep paragraph and legacy IDs distinct', () => {
  const reading = units('Mia waits.\r\n\r\nMia waits.', ['Mia waits.', 'Mia waits.']);
  const originals = [note('paragraph-1', 'Mia', 0), note('line-1', 'waits', 4, '等待')];
  assert.deepEqual(translated(reading[0], originals), []);
  assert.deepEqual(translated(reading[1], originals).map(segment => segment.originalAnnotation), originals);
});

test('stale offsets fall back only to a unique match in the owning source', () => {
  const reading = units('Mia waits. Ben smiles.', ['Mia waits.', 'Ben smiles.']);
  const original = note('paragraph-0', 'Ben', 200);
  assert.deepEqual(translated(reading[0], [original]), []);
  assert.equal(translated(reading[1], [original])[0].originalAnnotation.startIndex, 200);
});

test('selection across sentences in one original paragraph shares a scope and retains paragraph offsets', () => {
  const story = 'Mia waits. Mia smiles.';
  const reading = units(story, ['Mia waits.', 'Mia smiles.']);
  const first = reading[0].selectionScope;
  const second = reading[1].selectionScope;
  assert.equal(first.id, 'paragraph-0');
  assert.equal(second.id, first.id);
  assert.equal(second.text, story);
  assert.equal(second.startIndex, 11);
  assert.equal(getLineSelection({ text: 'waits. Mia', anchorLineId: first.id, focusLineId: second.id }, first.id), 'waits. Mia');
  const original = note(second.id, 'Mia', second.startIndex);
  assert.deepEqual(translated(reading[0], [original]), []);
  assert.equal(translated(reading[1], [original])[0].originalAnnotation, original);
});

test('selection scopes remain distinct across original paragraphs with repeated sentences', () => {
  const reading = units('Mia waits.\n\nMia waits.', ['Mia waits.', 'Mia waits.']);
  const first = reading[0].selectionScope;
  const second = reading[1].selectionScope;
  assert.equal(first.startIndex, 0);
  assert.equal(second.startIndex, 0);
  assert.notEqual(first.id, second.id);
  assert.equal(getLineSelection({ text: 'waits. Mia', anchorLineId: first.id, focusLineId: second.id }, second.id), null);
});
