import { eq, lt } from "drizzle-orm";
import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { loginInputSchema, registerInputSchema } from "@shared/schemas";
import { getDb } from "../db";
import { sessions, users } from "../db/schema";
import type { Env } from "../env";
import { resolveSessionUser, SESSION_COOKIE_NAME } from "../middleware/auth";
import { generateSessionToken, hashPassword, sha256Hex, verifyPassword } from "../services/crypto";
import { DEFAULT_ALLOWED_MENUS_JSON, parseAllowedMenus } from "@shared/menus";
import { getClientIp as readClientIp } from "../services/clientIp";
import { SESSION_TTL_MS, setSessionCookie } from "../services/sessionCookie";
import { consumeInviteCode, matchesSharedInvite, normalizeInviteCode, registrationPolicy, releaseInviteCode } from "../services/invites";
import { isNativeOrigin } from "../middleware/nativeCors";

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const REGISTER_MAX_PER_IP = 5;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

const loginHits = new Map<string, { n: number; until: number }>();
const registerHits = new Map<string, { n: number; until: number }>();
let lastSessionCleanupAt = 0;

function getClientIp(c: { req: { header: (name: string) => string | undefined } }): string {
  return readClientIp((name) => c.req.header(name));
}

function pruneMap(map: Map<string, { n: number; until: number }>, now: number) {
  if (map.size < 2000) return;
  for (const [k, v] of map) {
    if (v.until <= now) map.delete(k);
  }
}

async function cleanupExpiredSessionsIfDue(db: NonNullable<ReturnType<typeof getDb>>, now: Date) {
  if (now.getTime() - lastSessionCleanupAt < CLEANUP_INTERVAL_MS) return;
  lastSessionCleanupAt = now.getTime();
  await db.delete(sessions).where(lt(sessions.expiresAt, now)).catch(() => undefined);
}

export const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.get("/config", (c) => {
  const policy = registrationPolicy(c.env);
  return c.json({
    authRequired: isAuthRequired(c.env),
    registrationOpen: policy.open,
    inviteRequired: policy.inviteRequired,
  });
});

/** The login gate is on whenever accounts can exist (MySQL configured), unless explicitly disabled. */
export function isAuthRequired(env: Env): boolean {
  if (env.AUTH_REQUIRED === "false" || env.AUTH_REQUIRED === "0") return false;
  if (env.AUTH_REQUIRED === "true" || env.AUTH_REQUIRED === "1") return true;
  return Boolean(getDb());
}

authRoutes.get("/me", async (c) => {
  const resolved = await resolveSessionUser(c);
  if (!resolved) return c.json({ user: null }, 200);
  return c.json({ user: resolved.user });
});

authRoutes.post("/register", async (c) => {
  const nowMs = Date.now();
  const ip = getClientIp(c);
  pruneMap(registerHits, nowMs);
  const regHit = registerHits.get(ip);
  if (regHit && regHit.until > nowMs && regHit.n >= REGISTER_MAX_PER_IP) {
    return c.json({ error: "注册请求过于频繁，请稍后再试" }, 429);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = registerInputSchema.safeParse(body);
  if (!parsed.success) {
    const issueMsg = parsed.error.issues[0]?.message;
    return c.json({ error: issueMsg || "用户名至少 3 位，密码至少 8 位" }, 400);
  }

  const policy = registrationPolicy(c.env);
  const inviteCode = normalizeInviteCode(parsed.data.inviteCode);
  const rawInvite = parsed.data.inviteCode?.trim() ?? "";
  if (!rawInvite && policy.inviteRequired) {
    return c.json({ error: "当前为邀请制注册，请填写管理员提供的邀请码" }, 403);
  }

  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置，学习记录保存在这台电脑上。" }, 503);
  const normalized = parsed.data.username.toLowerCase();
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.usernameNormalized, normalized))
    .limit(1);

  if (existing.length > 0) {
    return c.json({ error: "该用户名已被注册" }, 409);
  }

  let consumedInvite = false;
  if (rawInvite && !matchesSharedInvite(c.env, rawInvite)) {
    consumedInvite = await consumeInviteCode(db, inviteCode);
    if (!consumedInvite) return c.json({ error: "邀请码无效、已过期或已用完" }, 403);
  }

  const now = new Date();
  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(parsed.data.password);

  try {
    await db.insert(users).values({
      id: userId,
      username: parsed.data.username,
      usernameNormalized: normalized,
      passwordHash,
      role: "member",
      isEnabled: true,
      allowedMenus: DEFAULT_ALLOWED_MENUS_JSON,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (consumedInvite) await releaseInviteCode(db, inviteCode);
    const duplicate = /duplicate/i.test(error instanceof Error ? error.message : String(error));
    return c.json({ error: duplicate ? "该用户名已被注册" : "注册失败，请稍后再试" }, duplicate ? 409 : 500);
  }

  registerHits.set(ip, {
    n: (regHit && regHit.until > nowMs ? regHit.n : 0) + 1,
    until: regHit && regHit.until > nowMs ? regHit.until : nowMs + REGISTER_WINDOW_MS,
  });

  const token = generateSessionToken();
  await db.insert(sessions).values({
    id: crypto.randomUUID(),
    userId,
    tokenHash: await sha256Hex(token),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    lastUsedAt: now,
    createdAt: now,
  });
  await cleanupExpiredSessionsIfDue(db, now);

  setSessionCookie(c, token);
  return c.json(
    {
      ...(isNativeOrigin(c.req.header("Origin")) ? { token } : {}),
      user: {
        id: userId,
        username: parsed.data.username,
        role: "member" as const,
        allowedMenus: parseAllowedMenus(DEFAULT_ALLOWED_MENUS_JSON),
      },
    },
    201,
  );
});

authRoutes.post("/login", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "请输入有效的用户名和密码" }, 400);
  }

  const nowMs = Date.now();
  const normalized = parsed.data.username.toLowerCase();
  const rateKey = `${getClientIp(c)}:${normalized}`;
  pruneMap(loginHits, nowMs);
  const hit = loginHits.get(rateKey);
  if (hit && hit.until > nowMs && hit.n >= LOGIN_MAX_FAILS) {
    return c.json({ error: "尝试次数过多，请 15 分钟后再试" }, 429);
  }

  const db = getDb();
  if (!db) return c.json({ error: "数据库未配置，学习记录保存在这台电脑上。" }, 503);
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.usernameNormalized, normalized))
    .limit(1);

  const user = rows[0];
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    loginHits.set(rateKey, {
      n: (hit && hit.until > nowMs ? hit.n : 0) + 1,
      until: nowMs + LOGIN_WINDOW_MS,
    });
    return c.json({ error: "用户名或密码错误" }, 401);
  }
  const now = new Date();
  const token = generateSessionToken();
  const result = await db.transaction(async (tx) => {
    // Serialize session creation with administrator resets/disables. A login
    // that checked the previous hash must not recreate a session after reset.
    const [current] = await tx.select().from(users).where(eq(users.id, user.id)).limit(1).for("update");
    if (!current || current.passwordHash !== user.passwordHash) {
      return { error: "用户名或密码错误", status: 401 as const };
    }
    if (!current.isEnabled) {
      return { error: "该账号已被禁用", status: 403 as const };
    }
    await tx.insert(sessions).values({
      id: crypto.randomUUID(),
      userId: current.id,
      tokenHash: await sha256Hex(token),
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
      lastUsedAt: now,
      createdAt: now,
    });
    return { user: {
      id: current.id,
      username: current.username,
      role: current.role,
      allowedMenus: parseAllowedMenus(current.allowedMenus),
    } };
  });
  if ("error" in result) {
    if (result.status === 401) {
      loginHits.set(rateKey, {
        n: (hit && hit.until > nowMs ? hit.n : 0) + 1,
        until: nowMs + LOGIN_WINDOW_MS,
      });
    }
    return c.json({ error: result.error }, result.status);
  }

  loginHits.delete(rateKey);
  await cleanupExpiredSessionsIfDue(db, now);
  setSessionCookie(c, token);
  return c.json({ user: result.user, ...(isNativeOrigin(c.req.header("Origin")) ? { token } : {}) });
});

authRoutes.post("/logout", async (c) => {
  const resolved = await resolveSessionUser(c);
  if (resolved) {
    const db = getDb();
    if (db) await db.delete(sessions).where(eq(sessions.id, resolved.sessionId));
  }
  deleteCookie(c, SESSION_COOKIE_NAME, { path: "/" });
  return c.json({ ok: true });
});
