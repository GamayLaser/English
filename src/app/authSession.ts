import type { UserProfile } from "@shared/schemas";

const CACHED_USER_KEY = "english:last-user-profile-v1";

/** Last signed-in profile, used only when the server cannot be reached (offline App). */
export function loadCachedUser(): UserProfile | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserProfile>;
    if (typeof parsed.id !== "string" || typeof parsed.username !== "string") return null;
    return {
      id: parsed.id,
      username: parsed.username,
      role: parsed.role === "admin" ? "admin" : "member",
      allowedMenus: Array.isArray(parsed.allowedMenus) ? parsed.allowedMenus.filter((m): m is string => typeof m === "string") : [],
    };
  } catch {
    return null;
  }
}

export function saveCachedUser(user: UserProfile) {
  try {
    localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
  } catch {
    /* storage full or disabled */
  }
}

export function clearCachedUser() {
  try {
    localStorage.removeItem(CACHED_USER_KEY);
  } catch {
    /* ignore */
  }
}

/** Only same-app paths are accepted as a post-login destination (no open redirects). */
export function safeRedirectPath(raw: string | null | undefined, fallback = "/today"): string {
  if (!raw) return fallback;
  let value = raw;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/^\/(?:login)?(?:[?#]|$)/.test(value)) return fallback;
  if (/[\u0000-\u001f]/.test(value)) return fallback;
  return value;
}
