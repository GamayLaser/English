import { and, asc, eq, gt, gte, lt, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { learningBatchSchema } from "@shared/learningSchema";
import type { LearningEvent } from "@shared/learning";
import { getDb } from "../db";
import { learningEvents } from "../db/schema";
import type { Env } from "../env";
import { requireAuth, type AuthVariables } from "../middleware/auth";

export const learningRoutes = new Hono<{ Bindings: Env; Variables: AuthVariables }>();
learningRoutes.use("*", requireAuth);
learningRoutes.use("*", bodyLimit({ maxSize: 256 * 1024, onError: c => c.json({ error: "学习记录过大，请分批同步" }, 413) }));

learningRoutes.post("/events", async c => {
  const parsed = learningBatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "学习记录格式不正确" }, 400);
  const userId = c.get("user").id;
  // An old tab's pending queue must never be attributed to a newly signed-in user.
  if (parsed.data.actorId !== userId) return c.json({ error: "账号已切换，请刷新后同步" }, 409);
  if (parsed.data.events.some(event => event.occurredAt > Date.now() + 300_000 || (event.kind === "activity" && event.endedAt > Date.now() + 300_000))) return c.json({ error: "学习时间不正确" }, 400);
  const db = getDb();
  if (!db) return c.json({ error: "学习记录暂时保存在本机" }, 503);
  await db.transaction(async tx => {
    for (const event of parsed.data.events) {
      await tx.insert(learningEvents).values({ ...event, userId, endedAt: event.kind === "activity" ? event.endedAt : null,
        score: event.kind === "assessment" ? event.score : null, verdict: event.kind === "assessment" ? event.verdict : null,
        details: event.kind === "assessment" && event.details ? JSON.stringify(event.details) : null,
      }).onDuplicateKeyUpdate({ set: {
        // Assessment retries preserve the first score. Activity checkpoints may
        // arrive out of order; only a matching interval can be extended.
        endedAt: sql`CASE WHEN ${learningEvents.kind} = 'activity' AND ${learningEvents.occurredAt} = ${event.occurredAt} AND ${learningEvents.module} = ${event.module} THEN GREATEST(${learningEvents.endedAt}, ${event.kind === "activity" ? event.endedAt : event.occurredAt}) ELSE ${learningEvents.endedAt} END`,
      } });
    }
  });
  return c.json({ ok: true, ids: parsed.data.events.map(event => event.id) });
});

learningRoutes.get("/events", async c => {
  const userId = c.get("user").id;
  if (c.req.header("X-Learning-User") !== userId) return c.json({ error: "账号已切换，请刷新后同步" }, 409);
  const from = Number(c.req.query("from")), until = Number(c.req.query("until"));
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(until) || from < 0 || until <= from || until - from > 93 * 86_400_000) return c.json({ error: "查询时间范围不正确" }, 400);
  const cursor = c.req.query("cursor");
  let after;
  if (cursor) {
    const [at, id] = cursor.split("~");
    if (!Number.isSafeInteger(Number(at)) || !id || !/^[a-zA-Z0-9:_-]{1,96}$/.test(id)) return c.json({ error: "分页参数不正确" }, 400);
    after = or(gt(learningEvents.occurredAt, Number(at)), and(eq(learningEvents.occurredAt, Number(at)), gt(learningEvents.id, id)));
  }
  const db = getDb();
  if (!db) return c.json({ error: "学习记录暂时保存在本机" }, 503);
  const rows = await db.select().from(learningEvents).where(and(eq(learningEvents.userId, userId), lt(learningEvents.occurredAt, until),
    or(gte(learningEvents.occurredAt, from), gt(learningEvents.endedAt, from)), after,
  )).orderBy(asc(learningEvents.occurredAt), asc(learningEvents.id)).limit(501);
  const page = rows.slice(0, 500);
  const last = page.at(-1);
  const events: LearningEvent[] = page.map(row => ({ id: row.id, kind: row.kind as LearningEvent["kind"], module: row.module as LearningEvent["module"],
    contentId: row.contentId, title: row.title, occurredAt: row.occurredAt,
    ...(row.endedAt !== null ? { endedAt: row.endedAt } : {}),
    ...(row.score !== null ? { score: row.score } : {}), ...(row.verdict ? { verdict: row.verdict as LearningEvent["verdict"] } : {}),
    ...(row.details ? { details: JSON.parse(row.details) as LearningEvent["details"] } : {}),
  }));
  return c.json({ events, nextCursor: rows.length > 500 && last ? `${last.occurredAt}~${last.id}` : null });
});
