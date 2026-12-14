import { contentFetch } from "../data/contentFetch";
import titleData from "../../../public/american-english/titles.json";
import englishPodData from "../../../public/englishpod/catalogue.json";

const LESSON_TITLES: Record<string, { en: string; zh: string; source: string }> = titleData.lessons;

// Bump when American English lesson JSON changes so cached copies refresh.
export const COURSE_DATA_REVISION = "20261207-zh-all-364";

export const CATEGORIES = [
  { value: "starter", label: "入门", count: 30 },
  { value: "beginner", label: "初级", count: 148 },
  { value: "intermediate", label: "中级", count: 148 },
  { value: "advanced", label: "高级", count: 38 },
] as const;
export type CourseCategory = typeof CATEGORIES[number]["value"];
export type CourseStatus = "pending" | "ready" | "needs-review" | "error";
export interface CourseEntry {
  id: string; title: string; category: CourseCategory; lesson: number; audioUrl: string;
  englishTitle?: string; chineseTitle?: string;
  status?: CourseStatus; duration?: number;
}
export interface CourseCue { id: string; text: string; zh?: string; startSec: number; endSec: number }
export interface CourseLesson extends CourseEntry {
  duration: number; content: string; contentZh?: string; titleZh?: string; cues: CourseCue[];
  quality: { status: "ready"; method?: string; automaticChecksOnly?: boolean };
}
export const COURSE_CATALOGUE: CourseEntry[] = CATEGORIES.flatMap(category =>
  Array.from({ length: category.count }, (_, i) => {
    const id = `${category.value}-${String(i + 1).padStart(3, "0")}`;
    const names = LESSON_TITLES[id];
    if (!names?.en || !names?.zh) throw new Error(`课程标题缺失：${id}`);
    return { id, category: category.value, lesson: i + 1, englishTitle: names.en, chineseTitle: names.zh,
      title: `${category.label} ${i + 1} · ${names.en}（${names.zh}）`, audioUrl: `/american-english/${id}.mp3` };
  }),
);
export const STATUS_LABELS: Record<CourseStatus, string> = { pending: "制作中", ready: "可学习", "needs-review": "待复核", error: "待重试" };
export const ENGLISHPOD_CATALOGUE = englishPodData.lessons as CourseEntry[];
export const ALL_COURSES = [...COURSE_CATALOGUE, ...ENGLISHPOD_CATALOGUE];

export function validateLesson(value: unknown, id: string): CourseLesson {
  const data = value as CourseLesson;
  const entry = ALL_COURSES.find(item => item.id === id);
  if (!entry || !data || data.id !== id || data.category !== entry.category || data.lesson !== entry.lesson || data.audioUrl !== entry.audioUrl ||
      data.quality?.status !== "ready" || !Number.isFinite(data.duration) || data.duration <= 0 || !Array.isArray(data.cues) || !data.cues.length) {
    throw new Error("这课尚未完成转写与质量检查，请稍后重试。");
  }
  const ids = new Set<string>();
  for (let i = 0; i < data.cues.length; i++) {
    const cue = data.cues[i];
    if (!cue || typeof cue.id !== "string" || ids.has(cue.id) || typeof cue.text !== "string" || !cue.text.trim() ||
        !Number.isFinite(cue.startSec) || !Number.isFinite(cue.endSec) || cue.startSec < 0 || cue.endSec <= cue.startSec || cue.endSec > data.duration + .001 ||
        (i > 0 && cue.startSec < data.cues[i - 1].endSec - .001)) throw new Error("课程时间轴校验失败，请重新制作或复核该课。");
    ids.add(cue.id);
  }
  if (data.content !== data.cues.map(cue => cue.text).join("\n")) throw new Error("课程文本与逐句时间轴不一致。");
  // A running transcription worker may still write the old ordinal-only title.
  // Resolve display metadata from the verified catalogue without touching cues.
  return { ...data, title: entry.title, englishTitle: entry.englishTitle, chineseTitle: entry.chineseTitle };
}

export async function loadCourseIndex(signal?: AbortSignal, englishPod = false): Promise<CourseEntry[]> {
  const catalogue = englishPod ? ENGLISHPOD_CATALOGUE : COURSE_CATALOGUE;
  const response = await contentFetch(englishPod ? "/englishpod/index.json" : "/american-english/index.json", { signal });
  if (!response.ok) throw new Error("课程目录暂时无法加载，请重试。");
  const data = await response.json();
  if (!Array.isArray(data.lessons) || data.lessons.length !== catalogue.length) throw new Error("课程目录不完整。");
  return catalogue.map(entry => {
    const match = data.lessons.find((item: CourseEntry) => item.id === entry.id);
    if (!match || !(match.status in STATUS_LABELS)) throw new Error("课程目录状态无效。");
    return { ...entry, status: match.status, duration: match.duration };
  });
}
export async function loadCourseLesson(id: string, signal?: AbortSignal): Promise<CourseLesson> {
  if (!ALL_COURSES.some(entry => entry.id === id)) throw new Error("没有这节课程。");
  const root = id.startsWith("englishpod-") ? "englishpod" : "american-english";
  const suffix = id.startsWith("englishpod-") ? "" : `?v=${COURSE_DATA_REVISION}`;
  const response = await contentFetch(`/${root}/lessons/${id}.json${suffix}`, { signal });
  if (!response.ok || !response.headers.get("content-type")?.includes("json")) throw new Error("这课尚未完成转写与质量检查，请稍后重试。");
  return validateLesson(await response.json(), id);
}
