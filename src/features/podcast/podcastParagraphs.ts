import type { PodcastCue, PodcastEpisodeContent } from "./podcastStore";

const TINY_PARA_MAX = 36;

/** 将过碎的单句段落并入上一段，避免双栏排版时散落。 */
export function mergePodcastParagraphIndices(paragraphs: string[]): number[][] {
  const blocks: number[][] = [];
  let current: number[] = [];

  for (let i = 0; i < paragraphs.length; i++) {
    const text = paragraphs[i].trim();
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const tiny = lines.length <= 1 && text.length > 0 && text.length <= TINY_PARA_MAX;

    if (tiny && current.length > 0) {
      current.push(i);
    } else {
      if (current.length) blocks.push(current);
      current = [i];
    }
  }
  if (current.length) blocks.push(current);

  return blocks;
}

export type PodcastCueGroup = {
  key: string;
  pIdx: number;
  items: Array<{ cue: PodcastCue; index: number }>;
};

export function groupPodcastCues(episode: PodcastEpisodeContent | null, cues: PodcastCue[]): PodcastCueGroup[] {
  if (!episode || !cues.length) return [];

  const blocks = mergePodcastParagraphIndices(episode.paragraphs);
  const cueByParagraph = new Map<number, Array<{ cue: PodcastCue; index: number }>>();

  cues.forEach((cue, index) => {
    const bucket = cueByParagraph.get(cue.paragraphIndex) ?? [];
    bucket.push({ cue, index });
    cueByParagraph.set(cue.paragraphIndex, bucket);
  });

  const groups: PodcastCueGroup[] = [];
  for (const indices of blocks) {
    const items = indices.flatMap((pIdx) => cueByParagraph.get(pIdx) ?? []);
    if (!items.length) continue;
    groups.push({
      key: `block-${indices[0]}-${indices[indices.length - 1]}`,
      pIdx: indices[0],
      items,
    });
  }
  return groups;
}