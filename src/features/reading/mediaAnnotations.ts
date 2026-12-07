import { workspaceStorage } from "../persistence/privateWorkspaceStore";

/** 播客/课程（赖世雄、EnglishPod）行内标注：选中短语 → 译文贴在短语后面。 */
const MEDIA_ANNOTATIONS_KEY = "english:media-annotations-v1";

export interface MediaAnnotation {
  lineId: string;
  selectedText: string;
  translation: string;
  startIndex?: number;
  createdAt: number;
}

export interface MediaAnnotatedSegment {
  text: string;
  translation?: string;
  startIndex?: number;
}

type AnnotationMap = Record<string, MediaAnnotation[]>;

function normalizeText(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function loadMap(): AnnotationMap {
  try {
    const raw = workspaceStorage.getItem(MEDIA_ANNOTATIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as AnnotationMap;
  } catch {
    /* 数据损坏时按空处理 */
  }
  return {};
}

function saveMap(map: AnnotationMap) {
  workspaceStorage.setItem(MEDIA_ANNOTATIONS_KEY, JSON.stringify(map));
}

export function loadMediaAnnotations(contentKey: string): MediaAnnotation[] {
  if (!contentKey) return [];
  return loadMap()[contentKey] ?? [];
}

export function upsertMediaAnnotation(
  contentKey: string,
  input: Omit<MediaAnnotation, "createdAt">,
): MediaAnnotation[] {
  if (!contentKey) return [];
  const map = loadMap();
  const list = map[contentKey] ?? [];
  const target = normalizeText(input.selectedText);
  const replacement: MediaAnnotation = {
    ...input,
    selectedText: input.selectedText.trim(),
    translation: input.translation.trim(),
    createdAt: Date.now(),
  };
  const index = list.findIndex(
    (item) => item.lineId === input.lineId && normalizeText(item.selectedText) === target && item.startIndex === input.startIndex,
  );
  const annotations = index === -1
    ? [...list, replacement]
    : list.map((item, itemIndex) => (itemIndex === index ? replacement : item));
  map[contentKey] = annotations;
  saveMap(map);
  return annotations;
}

export function removeMediaAnnotation(
  contentKey: string,
  lineId: string,
  selectedText: string,
  startIndex?: number,
): MediaAnnotation[] {
  if (!contentKey) return [];
  const map = loadMap();
  const target = normalizeText(selectedText);
  const annotations = (map[contentKey] ?? []).filter(
    (item) => item.lineId !== lineId
      || normalizeText(item.selectedText) !== target
      || (startIndex !== undefined && item.startIndex !== startIndex),
  );
  map[contentKey] = annotations;
  saveMap(map);
  return annotations;
}

/** 把一行原文按标注切成若干段，标注段带译文与起始位置。 */
export function buildAnnotatedSegments(text: string, annotations: MediaAnnotation[]): MediaAnnotatedSegment[] {
  if (!annotations.length) return [{ text }];
  const lowerText = text.toLocaleLowerCase();
  const matches = annotations
    .map((annotation) => {
      const selected = annotation.selectedText.toLocaleLowerCase();
      const startIndex = typeof annotation.startIndex === "number"
        && lowerText.slice(annotation.startIndex, annotation.startIndex + selected.length) === selected
        ? annotation.startIndex
        : lowerText.indexOf(selected);
      return { annotation, startIndex };
    })
    .filter((match) => match.startIndex >= 0)
    .sort((a, b) => a.startIndex - b.startIndex);

  const segments: MediaAnnotatedSegment[] = [];
  let cursor = 0;
  for (const { annotation, startIndex } of matches) {
    const end = startIndex + annotation.selectedText.length;
    if (startIndex < cursor) continue;
    if (startIndex > cursor) segments.push({ text: text.slice(cursor, startIndex) });
    segments.push({ text: text.slice(startIndex, end), translation: annotation.translation, startIndex });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor) });
  return segments.length ? segments : [{ text }];
}
