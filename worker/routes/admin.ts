import { desc, eq, max, sql } from "drizzle-orm";
import { DEFAULT_ALLOWED_MENUS_JSON, normalizeMenuSelection, parseAllowedMenus } from "@shared/menus";
import { generateInviteCode } from "../services/invites";
import { Hono } from "hono";
import { adminCreateInviteSchema, adminCreateUserSchema, adminUpdateUserSchema } from "@shared/schemas";
import { getDb } from "../db";
import { inviteCodes, privateRecords, sessions, users } from "../db/schema";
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
        allowedMenus: users.allowedMenus,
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
        allowedMenus: parseAllowedMenus(u.allowedMenus),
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

  const { isEnabled, role, password, allowedMenus } = parsed.data;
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
    allowedMenus?: string;
  } = { updatedAt: new Date() };
  if (allowedMenus) updates.allowedMenus = JSON.stringify(normalizeMenuSelection(allowedMenus));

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

adminRoutes.post("/users", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = adminCreateUserSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "用户名至少 3 位，密码至少 8 位" }, 400);
  }
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置" }, 503);
  const normalized = parsed.data.username.toLowerCase();
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.usernameNormalized, normalized)).limit(1);
  if (existing.length > 0) return c.json({ error: "该用户名已被注册" }, 409);
  const now = new Date();
  const id = crypto.randomUUID();
  const allowedMenus = parsed.data.allowedMenus
    ? JSON.stringify(normalizeMenuSelection(parsed.data.allowedMenus))
    : DEFAULT_ALLOWED_MENUS_JSON;
  await db.insert(users).values({
    id,
    username: parsed.data.username,
    usernameNormalized: normalized,
    passwordHash: await hashPassword(parsed.data.password),
    role: parsed.data.role,
    isEnabled: true,
    allowedMenus,
    createdAt: now,
    updatedAt: now,
  });
  return c.json({
    user: {
      id,
      username: parsed.data.username,
      role: parsed.data.role,
      isEnabled: true,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      lastActiveAt: null,
      lastSyncAt: null,
      recordCount: 0,
      allowedMenus: parseAllowedMenus(allowedMenus),
    },
  }, 201);
});

adminRoutes.get("/invites", async (c) => {
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置" }, 503);
  const rows = await db.select().from(inviteCodes).orderBy(desc(inviteCodes.createdAt)).limit(200);
  return c.json({
    invites: rows.map((row) => ({
      code: row.code,
      note: row.note,
      maxUses: row.maxUses,
      usedCount: row.usedCount,
      disabled: Boolean(row.disabled),
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    })),
  });
});

adminRoutes.post("/invites", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = adminCreateInviteSchema.safeParse(body ?? {});
  if (!parsed.success) return c.json({ error: "参数无效：使用次数 1–500，有效期 0–365 天" }, 400);
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置" }, 503);
  const now = new Date();
  const expiresAt = parsed.data.expiresInDays > 0 ? new Date(now.getTime() + parsed.data.expiresInDays * 86_400_000) : null;
  const created = Array.from({ length: parsed.data.count }, () => ({
    code: generateInviteCode(),
    note: parsed.data.note,
    maxUses: parsed.data.maxUses,
    usedCount: 0,
    disabled: false,
    expiresAt,
    lastUsedAt: null,
    createdBy: c.get("user").id,
    createdAt: now,
  }));
  await db.insert(inviteCodes).values(created);
  return c.json({
    invites: created.map((row) => ({
      code: row.code,
      note: row.note,
      maxUses: row.maxUses,
      usedCount: 0,
      disabled: false,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      lastUsedAt: null,
      createdAt: now.toISOString(),
    })),
  }, 201);
});

adminRoutes.delete("/invites/:code", async (c) => {
  const code = c.req.param("code").trim().toUpperCase();
  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置" }, 503);
  await db.update(inviteCodes).set({ disabled: true }).where(eq(inviteCodes.code, code));
  return c.json({ ok: true });
});
