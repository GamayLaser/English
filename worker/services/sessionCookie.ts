import type { Context } from "hono";
import { setCookie } from "hono/cookie";

export const SESSION_COOKIE_NAME = "english_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Sessions with less than this much life left are extended on activity. */
export const SESSION_RENEW_THRESHOLD_MS = 15 * 24 * 60 * 60 * 1000;

type HeaderReader = (name: string) => string | undefined;

/**
 * True when the browser reached us over HTTPS. Behind a TLS-terminating reverse
 * proxy the request URL is http://, so X-Forwarded-Proto (first hop) and
 * Cloudflare's CF-Visitor header are consulted as well.
 */
export function isSecureRequest(url: string, header: HeaderReader): boolean {
  if (url.startsWith("https://")) return true;
  const proto = header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (proto === "https") return true;
  const visitor = header("cf-visitor");
  return Boolean(visitor && /"scheme"\s*:\s*"https"/i.test(visitor));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function setSessionCookie(c: Context<any>, token: string) {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    path: "/",
    sameSite: "Lax",
    secure: isSecureRequest(c.req.url, (name) => c.req.header(name)),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

/** Whether a session expiring at `expiresAt` should be extended now. */
export function shouldRenewSession(expiresAt: Date | null | undefined, now: Date): boolean {
  if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) return false;
  return expiresAt.getTime() - now.getTime() < SESSION_RENEW_THRESHOLD_MS;
}
