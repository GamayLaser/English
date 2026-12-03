import {
  createReadingParagraphs,
  splitReadingParagraphs,
  type AnnotatedReadingSegment,
  type ReadingAnnotation,
  type ReadingParagraph,
} from './readingProgress';

type AnnotationSource = { lineId: string; text: string; start: number; end: number };
export type ReadingSelectionScope = { id: string; text: string; startIndex: number };
export type SentenceReadingParagraph = ReadingParagraph & {
  sourceStart: number;
  annotationSources: AnnotationSource[];
  selectionScope: ReadingSelectionScope;
};
export type SentenceAnnotatedSegment = AnnotatedReadingSegment & {
  /** Keep stored coordinates intact; display coordinates are sentence-local. */
  originalAnnotation?: ReadingAnnotation;
};

export function createSentenceReadingParagraphs(
  story: string,
  cues: ReadonlyArray<{ index: number; text: string }>,
): SentenceReadingParagraph[] {
  const paragraphs = createReadingParagraphs(story);
  const lines = splitReadingParagraphs(story);
  const sources: AnnotationSource[] = [];
  let cursor = 0;
  paragraphs.forEach((paragraph, index) => {
    const start = story.indexOf(paragraph.text, cursor);
    if (start < 0) return;
    sources.push({ lineId: paragraph.id, text: paragraph.text, start, end: start + paragraph.text.length });
    let lineCursor = start;
    for (const line of lines[index] ?? []) {
      const lineStart = story.indexOf(line.text, lineCursor);
      if (lineStart < 0 || lineStart + line.text.length > start + paragraph.text.length) continue;
      sources.push({ lineId: line.id, text: line.text, start: lineStart, end: lineStart + line.text.length });
      lineCursor = lineStart + line.text.length;
    }
    cursor = start + paragraph.text.length;
  });
  cursor = 0;
  return cues.map(cue => {
    // Search forward so repeated sentences/paragraphs retain their own ranges.
    const start = story.indexOf(cue.text, cursor);
    const end = start + cue.text.length;
    const annotationSources = start < 0 ? [] : sources.filter(source => source.start < end && source.end > start);
    const originalParagraph = annotationSources.find(source => source.lineId.startsWith('paragraph-') && source.start <= start && source.end >= end);
    if (start >= 0) cursor = end;
    return {
      id: `sentence-${cue.index}`, text: cue.text, sourceStart: start,
      legacyLineIds: annotationSources.map(source => source.lineId), annotationSources,
      selectionScope: originalParagraph
        ? { id: originalParagraph.lineId, text: originalParagraph.text, startIndex: start - originalParagraph.start }
        : { id: `sentence-${cue.index}`, text: cue.text, startIndex: 0 },
    };
  });
}

function resolveOffset(text: string, annotation: ReadingAnnotation): number {
  const lower = text.toLocaleLowerCase();
  const selected = annotation.selectedText.toLocaleLowerCase();
  if (!selected) return -1;
  const index = annotation.startIndex;
  if (typeof index === 'number' && index >= 0 && lower.slice(index, index + selected.length) === selected) return index;
  const found = lower.indexOf(selected);
  // Without a valid stored offset, do not guess between repeated occurrences.
  return found >= 0 && lower.indexOf(selected, found + 1) < 0 ? found : -1;
}

export function buildSentenceAnnotatedSegments(
  paragraph: SentenceReadingParagraph,
  annotations: ReadingAnnotation[],
): SentenceAnnotatedSegment[] {
  const matches: { start: number; end: number; original: ReadingAnnotation }[] = [];
  for (const original of annotations) {
    const direct = original.lineId === paragraph.id;
    const source = direct ? undefined : paragraph.annotationSources.find(item => item.lineId === original.lineId);
    if (!direct && !source) continue;
    const offset = resolveOffset(direct ? paragraph.text : source!.text, original);
    if (offset < 0) continue;
    const localStart = direct ? offset : source!.start + offset - paragraph.sourceStart;
    const start = Math.max(0, localStart);
    const end = Math.min(paragraph.text.length, localStart + original.selectedText.length);
    if (start < end) matches.push({ start, end, original });
  }
  matches.sort((a, b) => a.start - b.start);
  const segments: SentenceAnnotatedSegment[] = [];
  let cursor = 0;
  for (const { start, end, original } of matches) {
    if (start < cursor) continue;
    if (start > cursor) segments.push({ text: paragraph.text.slice(cursor, start) });
    segments.push({ text: paragraph.text.slice(start, end), translation: original.translation, originalAnnotation: original });
    cursor = end;
  }
  if (cursor < paragraph.text.length) segments.push({ text: paragraph.text.slice(cursor) });
  return segments.length ? segments : [{ text: paragraph.text }];
}
