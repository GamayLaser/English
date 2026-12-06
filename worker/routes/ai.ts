import { and, count, eq, gte } from "drizzle-orm";
import { Hono } from "hono";
import { aiChatInputSchema } from "@shared/schemas";
import { getDb } from "../db";
import { aiUsageLogs } from "../db/schema";
import type { Env } from "../env";
import { requireAuth, type AuthVariables } from "../middleware/auth";

const SERVER_SYSTEM_GUARD =
  "你是 Cadence 英语学习平台内置助手，仅处理英语学习、翻译、写作、听力与阅读评估任务。请严格按用户指令与格式返回结果。";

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

  const db = getDb();
  const user = c.get("user");
  if (db) {
    const baseQuota = Number(c.env.AI_DAILY_QUOTA) || 150;
    const dailyLimit = user.role === "admin" ? Math.max(500, baseQuota * 3) : baseQuota;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [usageRow] = await db
      .select({ total: count() })
      .from(aiUsageLogs)
      .where(and(eq(aiUsageLogs.userId, user.id), gte(aiUsageLogs.createdAt, since)));
    if ((usageRow?.total ?? 0) >= dailyLimit) {
      return c.json({ error: "今日 AI 使用次数已达上限，请明天再试" }, 429);
    }
  }

  const safeMessages = [
    { role: "system" as const, content: SERVER_SYSTEM_GUARD },
    ...parsed.data.messages.map((msg) => ({
      role: msg.role,
      content: msg.role === "system" ? msg.content.slice(0, 300) : msg.content,
    })),
  ];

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
      messages: safeMessages,
    }),
  });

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
