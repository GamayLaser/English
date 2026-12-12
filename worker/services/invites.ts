import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import type { AppDb } from "../db";
import { inviteCodes } from "../db/schema";
import type { Env } from "../env";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** e.g. CAD-7KQ2-M9XA – no ambiguous characters (0/O, 1/I). */
export function generateInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `CAD-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

export function normalizeInviteCode(code: string | undefined | null): string {
  return (code ?? "").trim().toUpperCase();
}

export type RegistrationPolicy = {
  /** Anyone may register without a code. */
  open: boolean;
  /** A code (env or admin-issued) is required. */
  inviteRequired: boolean;
};

/**
 * ALLOW_OPEN_REGISTRATION="0" switches registration to invite-only (it used to
 * block registration entirely; admin-issued codes now still work).
 * REGISTRATION_INVITE_CODE keeps working as a shared code.
 */
export function registrationPolicy(env: Pick<Env, "ALLOW_OPEN_REGISTRATION" | "REGISTRATION_INVITE_CODE">): RegistrationPolicy {
  const open = env.ALLOW_OPEN_REGISTRATION !== "0" && !env.REGISTRATION_INVITE_CODE?.trim();
  return { open, inviteRequired: !open };
}

export function matchesSharedInvite(env: Pick<Env, "REGISTRATION_INVITE_CODE">, code: string): boolean {
  const shared = env.REGISTRATION_INVITE_CODE?.trim();
  if (!shared || !code) return false;
  const a = shared;
  const b = code.trim();
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function affectedRows(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  const value = (header as { affectedRows?: unknown } | undefined)?.affectedRows;
  return typeof value === "number" ? value : 0;
}

/** Atomically use one slot of an admin-issued code. */
export async function consumeInviteCode(db: AppDb, rawCode: string, now = new Date()): Promise<boolean> {
  const code = normalizeInviteCode(rawCode);
  if (!/^[A-Z0-9-]{4,64}$/.test(code)) return false;
  const result = await db
    .update(inviteCodes)
    .set({ usedCount: sql`${inviteCodes.usedCount} + 1`, lastUsedAt: now })
    .where(and(
      eq(inviteCodes.code, code),
      eq(inviteCodes.disabled, false),
      lt(inviteCodes.usedCount, inviteCodes.maxUses),
      or(isNull(inviteCodes.expiresAt), gt(inviteCodes.expiresAt, now)),
    ));
  return affectedRows(result) > 0;
}

/** Give back a slot when the account could not be created after all. */
export async function releaseInviteCode(db: AppDb, rawCode: string): Promise<void> {
  const code = normalizeInviteCode(rawCode);
  await db
    .update(inviteCodes)
    .set({ usedCount: sql`GREATEST(${inviteCodes.usedCount} - 1, 0)` })
    .where(eq(inviteCodes.code, code))
    .catch(() => undefined);
}
