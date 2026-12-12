import { isGeneratedExercise, type AiGenerateExerciseRequest, type GeneratedExercise } from "@shared/aiExercise";
import { isAiAuthenticated } from "../ai/chatRequest";
import { nativeAuthHeaders, resolveApiUrl } from "../native/nativeApp";

/** Calls the server-side structured generator; the browser never sends prompts or keys. */
export async function requestAiExercise(input: AiGenerateExerciseRequest, request: typeof fetch = fetch, signal?: AbortSignal): Promise<GeneratedExercise> {
  if (request === fetch && !isAiAuthenticated()) throw new Error("请先登录后再使用 AI 出题");
  const response = await request(resolveApiUrl("/api/ai/generate-exercise"), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...nativeAuthHeaders() },
    body: JSON.stringify(input),
    signal,
  });
  if (response.status === 401) throw new Error("请先登录后再使用 AI 出题");
  const payload = await response.json().catch(() => null) as { exercise?: unknown; error?: string } | null;
  if (!response.ok) throw new Error(payload?.error || "AI 出题失败，请稍后重试");
  if (!isGeneratedExercise(payload?.exercise)) throw new Error("AI 返回的题目不完整，请重试");
  return payload.exercise;
}
