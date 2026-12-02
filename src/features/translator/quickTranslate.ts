import type { AiSettings } from "../english/types";
import { createAiChatRequestBody, postAiChat } from "../ai/chatRequest";

export type TranslationMode = "auto" | "zh2en" | "en2zh";
type Direction = Exclude<TranslationMode, "auto">;

export function resolveDirection(text: string, mode: TranslationMode): Direction {
  if (mode !== "auto") return mode;
  return /[\u3400-\u9fff]/.test(text) ? "zh2en" : "en2zh";
}

export async function quickTranslate({ settings, text, mode, signal }: { settings: AiSettings; text: string; mode: TranslationMode; signal?: AbortSignal }, request = fetch): Promise<string> {
  const source = text.trim();
  if (!source) throw new Error("请输入需要翻译的内容。");
  const direction = resolveDirection(source, mode);
  const content = await postAiChat(createAiChatRequestBody({
    maxTokens: 900,
    messages: [
      { role: "system", content: "You are a fast, precise translator. Return only the natural translation, with no explanation, labels, quotation marks, or markdown. Preserve line breaks, proper nouns, and tone." },
      { role: "user", content: `Translate the following text from ${direction === "zh2en" ? "Chinese to English" : "English to Chinese"}:\n\n${source}` },
    ],
  }), request, signal);
  const translation = content.trim();
  if (!translation) throw new Error("翻译结果为空，请重试。");
  return translation;
}

