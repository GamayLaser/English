/**
 * Short-lived HMAC media tickets.
 *
 * A ticket is bound to one user and an expiry and is appended to
 * /api/media/* URLs as ?uid=…&exp=…&sig=…. It lets <audio>/<video>, the
 * Android ExoPlayer service and Capacitor downloads stream protected media
 * without cookies (cross-origin native requests do not send them), while HTTP
 * Range requests and the Service Worker block cache keep working because the
 * path itself is unchanged.
 */
export const MEDIA_TICKET_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FUTURE_MS = 2 * MEDIA_TICKET_TTL_MS;

export type MediaTicket = { uid: string; exp: number; sig: string };

let fallbackSecret: string | null = null;

/**
 * MEDIA_SIGNING_SECRET is recommended in production. Without it a random
 * per-process secret is used, which only means tickets are invalidated on a
 * restart (clients fetch a new one automatically).
 */
export function resolveMediaSecret(configured: string | undefined): string {
  if (configured && configured.length >= 16) return configured;
  if (!fallbackSecret) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    fallbackSecret = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return fallbackSecret;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return base64Url(new Uint8Array(signature));
}

function payload(uid: string, exp: number) {
  return `cadence-media:v1:${uid}:${exp}`;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createMediaTicket(secret: string, uid: string, nowMs = Date.now(), ttlMs = MEDIA_TICKET_TTL_MS): Promise<MediaTicket> {
  const exp = Math.floor((nowMs + ttlMs) / 1000);
  return { uid, exp, sig: await hmac(secret, payload(uid, exp)) };
}

export async function verifyMediaTicket(
  secret: string,
  ticket: { uid?: string | null; exp?: string | number | null; sig?: string | null },
  nowMs = Date.now(),
): Promise<boolean> {
  const uid = ticket.uid ?? "";
  const sig = ticket.sig ?? "";
  const exp = typeof ticket.exp === "number" ? ticket.exp : Number(ticket.exp);
  if (!uid || uid.length > 64 || !/^[A-Za-z0-9_-]{20,64}$/.test(sig)) return false;
  if (!Number.isInteger(exp)) return false;
  const expMs = exp * 1000;
  if (expMs <= nowMs || expMs > nowMs + MAX_FUTURE_MS) return false;
  return timingSafeEqual(await hmac(secret, payload(uid, exp)), sig);
}

export function isMediaAuthRequired(flag: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test(flag?.trim() ?? "");
}
