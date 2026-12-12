import { and, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { privateRecordUpsertSchema } from "@shared/schemas";
import { getDb } from "../db";
import { privateRecords } from "../db/schema";
import type { Env } from "../env";
import { requireAuth, type AuthVariables } from "../middleware/auth";

export const recordRoutes = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

/** Largest accepted JSON document for one record write or batch read. */
export const RECORD_BODY_LIMIT_BYTES = 1024 * 1024;
const NAMESPACE_RE = /^[^\u0000-\u001f/\\]{1,128}$/;
const KEY_RE = /^[^\u0000-\u001f]{1,255}$/;

recordRoutes.use("*", requireAuth);
recordRoutes.use("*", bodyLimit({
  maxSize: RECORD_BODY_LIMIT_BYTES,
  onError: (c) => c.json({ error: "单条学习记录过大，已拒绝保存" }, 413),
}));
recordRoutes.use("/:namespace/*", async (c, next) => {
  const namespace = c.req.param("namespace");
  if (!namespace || !NAMESPACE_RE.test(namespace)) return c.json({ error: "无效的记录空间" }, 400);
  await next();
});
recordRoutes.use("/:namespace/:key", async (c, next) => {
  const key = c.req.param("key");
  if (key && !KEY_RE.test(key)) return c.json({ error: "无效的记录键" }, 400);
  await next();
});

recordRoutes.get("/:namespace", async (c) => {
  const namespace = c.req.param("namespace");
  const user = c.get("user");
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置，学习记录保存在这台电脑上。" }, 503);

  const rows = await db
    .select({
      key: privateRecords.recordKey,
      value: privateRecords.value,
      version: privateRecords.version,
      updatedAt: privateRecords.updatedAt,
    })
    .from(privateRecords)
    .where(and(eq(privateRecords.userId, user.id), eq(privateRecords.namespace, namespace)));

  return c.json({
    records: rows.map((r) => ({
      key: r.key,
      value: JSON.parse(r.value) as unknown,
      version: r.version,
      updatedAt: r.updatedAt,
    })),
  });
});

recordRoutes.get("/:namespace/manifest", async (c) => {
  const namespace = c.req.param("namespace");
  const user = c.get("user");
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置，学习记录保存在这台电脑上。" }, 503);

  const rows = await db
    .select({
      key: privateRecords.recordKey,
      version: privateRecords.version,
    })
    .from(privateRecords)
    .where(and(eq(privateRecords.userId, user.id), eq(privateRecords.namespace, namespace)));

  return c.json({ records: rows });
});

recordRoutes.post("/:namespace/batch", async (c) => {
  const namespace = c.req.param("namespace");
  const user = c.get("user");
  const body = await c.req.json().catch(() => null) as { keys?: unknown } | null;
  const keys = Array.isArray(body?.keys) ? body.keys.filter((key): key is string => typeof key === "string").slice(0, 200) : [];
  if (!keys.length) return c.json({ records: [] });
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置，学习记录保存在这台电脑上。" }, 503);
  const rows = await db
    .select({
      key: privateRecords.recordKey,
      value: privateRecords.value,
      version: privateRecords.version,
    })
    .from(privateRecords)
    .where(
      and(
        eq(privateRecords.userId, user.id),
        eq(privateRecords.namespace, namespace),
        inArray(privateRecords.recordKey, keys),
      ),
    );
  return c.json({
    records: rows.map((row) => ({
      key: row.key,
      value: JSON.parse(row.value) as unknown,
      version: row.version,
    })),
  });
});

recordRoutes.get("/:namespace/:key", async (c) => {
  const namespace = c.req.param("namespace");
  const key = c.req.param("key");
  const user = c.get("user");
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置，学习记录保存在这台电脑上。" }, 503);

  const rows = await db
    .select({
      key: privateRecords.recordKey,
      value: privateRecords.value,
      version: privateRecords.version,
    })
    .from(privateRecords)
    .where(
      and(
        eq(privateRecords.userId, user.id),
        eq(privateRecords.namespace, namespace),
        eq(privateRecords.recordKey, key),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return c.json({ error: "Not Found" }, 404);

  return c.json({
    record: {
      key: row.key,
      value: JSON.parse(row.value) as unknown,
      version: row.version,
    },
  });
});

recordRoutes.put("/:namespace/:key", async (c) => {
  const namespace = c.req.param("namespace");
  const key = c.req.param("key");
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);
  const parsed = privateRecordUpsertSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "数据格式不正确" }, 400);
  }

  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置，学习记录保存在这台电脑上。" }, 503);
  const now = new Date();
  const serialized = JSON.stringify(parsed.data.value ?? null);

  const whereCurrent = and(
    eq(privateRecords.userId, user.id),
    eq(privateRecords.namespace, namespace),
    eq(privateRecords.recordKey, key),
  );
  const current = await db
    .select({ version: privateRecords.version })
    .from(privateRecords)
    .where(whereCurrent)
    .limit(1);

  if (!current[0]) {
    if (parsed.data.version !== 0) {
      return c.json({ error: "云端数据已更新，请刷新后重试", currentVersion: 0 }, 409);
    }
    await db.insert(privateRecords).values({
      id: crypto.randomUUID(),
      userId: user.id,
      namespace,
      recordKey: key,
      value: serialized,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    return c.json({ record: { key, version: 1 } });
  }

  if (current[0].version !== parsed.data.version) {
    return c.json({ error: "云端数据已更新，请刷新后重试", currentVersion: current[0].version }, 409);
  }

  const nextVersion = current[0].version + 1;
  await db
    .update(privateRecords)
    .set({ value: serialized, version: nextVersion, updatedAt: now })
    .where(and(whereCurrent, eq(privateRecords.version, parsed.data.version)));

  return c.json({ record: { key, version: nextVersion } });
});

recordRoutes.delete("/:namespace/:key", async (c) => {
  const namespace = c.req.param("namespace");
  const key = c.req.param("key");
  const user = c.get("user");
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置，学习记录保存在这台电脑上。" }, 503);

  await db
    .delete(privateRecords)
    .where(
      and(
        eq(privateRecords.userId, user.id),
        eq(privateRecords.namespace, namespace),
        eq(privateRecords.recordKey, key),
      ),
    );

  return c.json({ ok: true });
});
