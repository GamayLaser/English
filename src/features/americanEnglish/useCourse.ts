import { useEffect, useState } from "react";
import { loadCourseLesson, type CourseLesson } from "./course";

export function useCourseLesson(id: string | undefined) {
  const [result, setResult] = useState<{ id: string; lesson?: CourseLesson; error?: string }>({ id: "" });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setResult({ id });
    loadCourseLesson(id, controller.signal).then(lesson => {
      if (!controller.signal.aborted) setResult({ id, lesson });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ id, error: error instanceof Error ? error.message : "课程加载失败。" });
    });
    return () => controller.abort();
  }, [id, revision]);
  const current = result.id === id ? result : undefined;
  return { lesson: current?.lesson, error: current?.error, loading: Boolean(id && !current?.lesson && !current?.error), retry: () => setRevision(value => value + 1) };
}
