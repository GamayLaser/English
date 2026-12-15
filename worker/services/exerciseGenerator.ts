import { buildExerciseMessages, ExerciseParseError, parseGeneratedExercise, type AiGenerateExerciseInput, type GeneratedExercise } from "@shared/aiExercise";

export const DEEPSEEK_CHAT_URL = "https://api.deepseek.com/chat/completions";

export class ExerciseGenerationError extends Error {
  constructor(message: string, readonly code: "upstream" | "invalid", readonly usage: { input: number; output: number }) { super(message); }
}

type ChatCompletion = { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };

/**
 * Builds the server-controlled prompt, calls the configured model and validates the JSON.
 * One retry is made when the generated content fails validation. fetchImpl is injectable for mock tests.
 */
export async function generateExercise(options: {
  apiKey: string;
  model: string;
  input: AiGenerateExerciseInput;
  fetchImpl?: typeof fetch;
  id?: string;
  now?: number;
  maxAttempts?: number;
}): Promise<{ exercise: GeneratedExercise; usage: { input: number; output: number } }> {
  const request = options.fetchImpl ?? fetch;
  const usage = { input: 0, output: 0 };
  const messages = buildExerciseMessages(options.input);
  const attempts = Math.max(1, Math.min(2, options.maxAttempts ?? 2));
  let lastError = "模型返回的题目格式不正确";
  for (let attempt = 0; attempt < attempts; attempt++) {
    const response = await request(DEEPSEEK_CHAT_URL, {
      method: "POST",
      headers: { Authorization: "Bearer " + options.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: options.model,
        thinking: { type: "disabled" },
        response_format: { type: "json_object" },
        max_tokens: options.input.type === "writing" ? 1400 : 700,
        temperature: options.input.type === "translation" ? 0.7 : 1.1,
        messages,
      }),
    });
    if (!response.ok) throw new ExerciseGenerationError("模型服务暂时不可用，请稍后重试", "upstream", usage);
    const data = (await response.json().catch(() => ({}))) as ChatCompletion;
    usage.input += data.usage?.prompt_tokens ?? 0;
    usage.output += data.usage?.completion_tokens ?? 0;
    try {
      const exercise = parseGeneratedExercise(data.choices?.[0]?.message?.content, options.input, { id: options.id ?? crypto.randomUUID(), now: options.now ?? Date.now() });
      return { exercise, usage };
    } catch (error) {
      if (!(error instanceof ExerciseParseError)) throw error;
      lastError = error.message;
      if (options.input.type === "translation") {
        messages.push({ role: "user", content: "上一次未通过检查（" + lastError + "）。请按原要求重新出一道不同的题，并返回完整 JSON。" });
      }
    }
  }
  throw new ExerciseGenerationError(lastError, "invalid", usage);
}
