import { and, eq, gt, lte } from "drizzle-orm";
import { getCookie } from "hono/cookie";
import type { Context, MiddlewareHandler } from "hono";
import type { UserProfile } from "@shared/schemas";
import { parseAllowedMenus } from "@shared/menus";
import { getDb } from "../db";
import { sessions, users } from "../db/schema";
import type { Env } from "../env";
import { sha256Hex } from "../services/crypto";
import { SESSION_COOKIE_NAME, SESSION_TTL_MS, setSessionCookie, shouldRenewSession } from "../services/sessionCookie";

export { SESSION_COOKIE_NAME };

export type AuthVariables = {
  user: UserProfile;
  sessionId: string;
};

export async function resolveSessionUser<T extends { Bindings: Env }>(
  c: Context<T>,
): Promise<{ user: UserProfile; sessionId: string } | null> {
  const authorization = c.req.header("Authorization");
  const fromCookie = !authorization;
  const token = authorization
    ? /^Bearer\s+(\S+)$/i.exec(authorization)?.[1]
    : getCookie(c, SESSION_COOKIE_NAME);
  if (!token) return null;

  const db = getDb();
  if (!db) return null;
  const tokenHash = await sha256Hex(token);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: sessions.id,
      lastUsedAt: sessions.lastUsedAt,
      expiresAt: sessions.expiresAt,
      userId: users.id,
      username: users.username,
      role: users.role,
      isEnabled: users.isEnabled,
      allowedMenus: users.allowedMenus,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (!row || !row.isEnabled) return null;

  // Sliding expiry: an active learner with less than 15 days left is extended
  // to a fresh 30 days. The cookie is refreshed too; Bearer clients keep their token.
  if (shouldRenewSession(row.expiresAt, now)) {
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await db.update(sessions).set({ expiresAt, lastUsedAt: now }).where(eq(sessions.id, row.sessionId)).catch(() => undefined);
    if (fromCookie) setSessionCookie(c, token);
  } else {
    // Keep activity accurate without writing on every cloud-sync request. The
    // condition also prevents an older concurrent request moving time backwards.
    const activityCutoff = new Date(now.getTime() - 60_000);
    if (row.lastUsedAt <= activityCutoff) {
      await db.update(sessions).set({ lastUsedAt: now }).where(
        and(eq(sessions.id, row.sessionId), lte(sessions.lastUsedAt, activityCutoff)),
      );
    }
  }

  return {
    sessionId: row.sessionId,
    user: {
      id: row.userId,
      username: row.username,
      role: row.role,
      allowedMenus: parseAllowedMenus(row.allowedMenus),
    },
  };
}

export const requireAuth: MiddlewareHandler<{
  Bindings: Env;
  Variables: AuthVariables;
}> = async (c, next) => {
  const resolved = await resolveSessionUser(c);
  if (!resolved) return c.json({ error: "请先登录" }, 401);
  c.set("user", resolved.user);
  c.set("sessionId", resolved.sessionId);
  await next();
};

export const requireAdmin: MiddlewareHandler<{
  Bindings: Env;
  Variables: AuthVariables;
}> = async (c, next) => {
  const resolved = await resolveSessionUser(c);
  if (!resolved) return c.json({ error: "请先登录" }, 401);
  if (resolved.user.role !== "admin") return c.json({ error: "仅管理员可访问" }, 403);
  c.set("user", resolved.user);
  c.set("sessionId", resolved.sessionId);
  await next();
};
