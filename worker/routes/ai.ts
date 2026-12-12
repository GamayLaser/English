import { and, count, eq, gte } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import { aiChatInputSchema } from "@shared/schemas";
import { aiGenerateExerciseInputSchema } from "@shared/aiExercise";
import { ExerciseGenerationError, generateExercise } from "../services/exerciseGenerator";
import { getDb } from "../db";
import { aiUsageLogs } from "../db/schema";
import type { Env } from "../env";
import { requireAuth, type AuthVariables } from "../middleware/auth";

const SERVER_SYSTEM_GUARD =
  "你是 Cadence 英语学习平台内置助手，仅处理英语学习、翻译、写作、听力与阅读评估任务。请严格按用户指令与格式返回结果。";

type AiEnv = { Bindings: Env; Variables: AuthVariables };
export const aiRoutes = new Hono<AiEnv>();

/** Shared daily quota: every AI feature counts against the same per-user limit. */
async function isOverDailyQuota(c: Context<AiEnv>): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const user = c.get("user");
  const baseQuota = Number(c.env.AI_DAILY_QUOTA) || 150;
  const dailyLimit = user.role === "admin" ? Math.max(500, baseQuota * 3) : baseQuota;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [usageRow] = await db
    .select({ total: count() })
    .from(aiUsageLogs)
    .where(and(eq(aiUsageLogs.userId, user.id), gte(aiUsageLogs.createdAt, since)));
  return (usageRow?.total ?? 0) >= dailyLimit;
}

async function logAiUsage(c: Context<AiEnv>, entry: { feature: string; status: "success" | "error"; durationMs: number; inputTokens?: number | null; outputTokens?: number | null }) {
  const db = getDb();
  if (!db) return;
  await db.insert(aiUsageLogs).values({
    id: crypto.randomUUID(),
    userId: c.get("user").id,
    feature: entry.feature,
    status: entry.status,
    durationMs: entry.durationMs,
    inputTokens: entry.inputTokens ?? null,
    outputTokens: entry.outputTokens ?? null,
    createdAt: new Date(),
  }).catch(() => undefined);
}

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

  if (await isOverDailyQuota(c)) {
    return c.json({ error: "今日 AI 使用次数已达上限，请明天再试" }, 429);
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
    await logAiUsage(c, { feature: "chat", status: "error", durationMs: Date.now() - startedAt });
    return c.json({ error: "模型服务暂时不可用，请稍后重试" }, 502);
  }

  const data = (await upstream.json()) as {
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  await logAiUsage(c, {
    feature: "chat",
    status: "success",
    durationMs: Date.now() - startedAt,
    inputTokens: data.usage?.prompt_tokens ?? null,
    outputTokens: data.usage?.completion_tokens ?? null,
  });

  return c.json(data);
});

/**
 * Structured adaptive exercise generation. The system prompt is assembled on the server from validated
 * fields; clients cannot pass free-form prompts. Shares login, quota and usage logging with /ai/chat.
 */
aiRoutes.post("/ai/generate-exercise", requireAuth, async (c) => {
  const apiKey = c.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) {
    return c.json({ error: "DEEPSEEK_API_KEY 尚未配置" }, 503);
  }
  const body = await c.req.json().catch(() => null);
  const parsed = aiGenerateExerciseInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "出题参数格式不正确" }, 400);
  }
  if (await isOverDailyQuota(c)) {
    return c.json({ error: "今日 AI 使用次数已达上限，请明天再试" }, 429);
  }
  const startedAt = Date.now();
  const feature = "exercise-" + parsed.data.type;
  try {
    const { exercise, usage } = await generateExercise({ apiKey, model: c.env.DEEPSEEK_MODEL?.trim() || "deepseek-chat", input: parsed.data });
    await logAiUsage(c, { feature, status: "success", durationMs: Date.now() - startedAt, inputTokens: usage.input || null, outputTokens: usage.output || null });
    return c.json({ exercise });
  } catch (error) {
    const usage = error instanceof ExerciseGenerationError ? error.usage : { input: 0, output: 0 };
    await logAiUsage(c, { feature, status: "error", durationMs: Date.now() - startedAt, inputTokens: usage.input || null, outputTokens: usage.output || null });
    if (error instanceof ExerciseGenerationError && error.code === "invalid") return c.json({ error: "AI 出题格式异常，请再试一次" }, 502);
    return c.json({ error: "模型服务暂时不可用，请稍后重试" }, 502);
  }
});
