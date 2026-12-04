import { desc, eq, max, sql } from "drizzle-orm";
import { Hono } from "hono";
import { adminUpdateUserSchema } from "@shared/schemas";
import { getDb } from "../db";
import { privateRecords, sessions, users } from "../db/schema";
import type { Env } from "../env";
import { requireAdmin, type AuthVariables } from "../middleware/auth";
import { hashPassword } from "../services/crypto";

export const adminRoutes = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

adminRoutes.use("*", requireAdmin);

adminRoutes.get("/users", async (c) => {
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置" }, 503);

  const [userRows, sessionStats, recordStats] = await Promise.all([
    db
      .select({
        id: users.id,
        username: users.username,
        role: users.role,
        isEnabled: users.isEnabled,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt)),
    db
      .select({
        userId: sessions.userId,
        lastActiveAt: max(sessions.lastUsedAt),
      })
      .from(sessions)
      .groupBy(sessions.userId),
    db
      .select({
        userId: privateRecords.userId,
        recordCount: sql<number>`count(*)`,
        lastSyncAt: max(privateRecords.updatedAt),
      })
      .from(privateRecords)
      .groupBy(privateRecords.userId),
  ]);

  const sessionMap = new Map(sessionStats.map((s) => [s.userId, s.lastActiveAt]));
  const recordMap = new Map(
    recordStats.map((r) => [
      r.userId,
      { recordCount: Number(r.recordCount) || 0, lastSyncAt: r.lastSyncAt },
    ]),
  );

  return c.json({
    users: userRows.map((u) => {
      const sess = sessionMap.get(u.id);
      const rec = recordMap.get(u.id);
      return {
        id: u.id,
        username: u.username,
        role: u.role,
        isEnabled: u.isEnabled,
        createdAt: u.createdAt.toISOString(),
        updatedAt: u.updatedAt.toISOString(),
        lastActiveAt: sess ? new Date(sess).toISOString() : null,
        lastSyncAt: rec?.lastSyncAt ? new Date(rec.lastSyncAt).toISOString() : null,
        recordCount: rec?.recordCount ?? 0,
      };
    }),
  });
});

adminRoutes.patch("/users/:id", async (c) => {
  const targetId = c.req.param("id");
  const currentUser = c.get("user");
  const body = await c.req.json().catch(() => null);
  const parsed = adminUpdateUserSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "参数无效：请提供状态、权限或至少 8 位的新密码" }, 400);
  }

  const { isEnabled, role, password } = parsed.data;
  if (targetId === currentUser.id && isEnabled === false) {
    return c.json({ error: "不能禁用当前登录的管理员账号" }, 400);
  }
  if (targetId === currentUser.id && role === "member") {
    return c.json({ error: "不能取消当前登录账号的管理员权限" }, 400);
  }

  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置" }, 503);

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, targetId))
    .limit(1);
  if (existing.length === 0) {
    return c.json({ error: "未找到该用户" }, 404);
  }

  const updates: {
    updatedAt: Date;
    isEnabled?: boolean;
    role?: "admin" | "member";
    passwordHash?: string;
  } = { updatedAt: new Date() };

  if (typeof isEnabled === "boolean") updates.isEnabled = isEnabled;
  if (role) updates.role = role;
  if (password) updates.passwordHash = await hashPassword(password);

  await db.transaction(async (tx) => {
    await tx.update(users).set(updates).where(eq(users.id, targetId));
    if (isEnabled === false || password) {
      await tx.delete(sessions).where(eq(sessions.userId, targetId));
    }
  });

  return c.json({ ok: true });
});

adminRoutes.delete("/users/:id", async (c) => {
  const targetId = c.req.param("id");
  const currentUser = c.get("user");
  if (targetId === currentUser.id) {
    return c.json({ error: "不能删除当前登录的管理员账号" }, 400);
  }

  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置" }, 503);

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, targetId))
    .limit(1);
  if (existing.length === 0) {
    return c.json({ error: "未找到该用户" }, 404);
  }

  await db.delete(users).where(eq(users.id, targetId));
  return c.json({ ok: true });
});
