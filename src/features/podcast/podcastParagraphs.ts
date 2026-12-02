import type { PodcastCue, PodcastEpisodeContent } from "./podcastStore";

/** 每一段单独成块，不把短句并进上一段。 */
export function mergePodcastParagraphIndices(paragraphs: string[]): number[][] {
  return paragraphs.map((_, index) => [index]);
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