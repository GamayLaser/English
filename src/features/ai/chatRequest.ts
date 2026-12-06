export type AiChatMessage = { content: string; role: "system" | "user" };

export async function postAiChat(body: string, request: typeof fetch = fetch, signal?: AbortSignal): Promise<string> {
  const response = await request("/api/ai/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  });
  if (!response.ok) {
    const errBody = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(errBody?.error || "模型请求失败，请检查服务器配置与网络连接后重试");
  }
  const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error("模型没有返回内容，请重试");
  return content;
}

export function createAiChatRequestBody(input: {
  maxTokens: number;
  messages: AiChatMessage[];
  responseFormat?: "json_object" | null;
}): string {
  return JSON.stringify({
    maxTokens: input.maxTokens,
    messages: input.messages,
    responseFormat: input.responseFormat ?? null,
  });
}

