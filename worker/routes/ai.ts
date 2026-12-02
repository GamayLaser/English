import { Hono } from "hono";
import { aiChatInputSchema } from "@shared/schemas";
import { getDb } from "../db";
import { aiUsageLogs } from "../db/schema";
import type { Env } from "../env";
import { requireAuth, type AuthVariables } from "../middleware/auth";

export const aiRoutes = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

aiRoutes.post("/ai/chat", requireAuth, async (c) => {
  const apiKey = c.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) {
    return c.json({ error: "DEEPSEEK_API_KEY 尚未配置" }, 503);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = aiChatInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "请求参数格式不正确" }, 400);
  }

  const startedAt = Date.now();
  const model = c.env.DEEPSEEK_MODEL?.trim() || "deepseek-chat";
  const upstream = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      thinking: { type: "disabled" },
      response_format: parsed.data.responseFormat ? { type: parsed.data.responseFormat } : undefined,
      max_tokens: parsed.data.maxTokens,
      messages: parsed.data.messages,
    }),
  });

  const db = getDb();
  const user = c.get("user");

  if (!upstream.ok) {
    if (db) {
      await db.insert(aiUsageLogs).values({
        id: crypto.randomUUID(),
        userId: user.id,
        feature: "chat",
        status: "error",
        durationMs: Date.now() - startedAt,
        createdAt: new Date(),
      }).catch(() => undefined);
    }
    return c.json({ error: "模型服务暂时不可用，请稍后重试" }, 502);
  }

  const data = (await upstream.json()) as {
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  if (db) {
    await db.insert(aiUsageLogs).values({
      id: crypto.randomUUID(),
      userId: user.id,
      feature: "chat",
      status: "success",
      durationMs: Date.now() - startedAt,
      inputTokens: data.usage?.prompt_tokens ?? null,
      outputTokens: data.usage?.completion_tokens ?? null,
      createdAt: new Date(),
    }).catch(() => undefined);
  }

  return c.json(data);
});
