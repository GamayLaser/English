import { Capacitor } from "@capacitor/core";

const API_ORIGIN_KEY = "english:native-api-origin-v1";
const NATIVE_TOKEN_KEY = "english:native-auth-token-v1";

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isAndroidApp(): boolean {
  return isNativeApp() && Capacitor.getPlatform() === "android";
}

/** Electron / Windows packaged shell (preload exposes window.cadenceDesktop). */
export function isDesktopApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const desktop = (window as Window & { cadenceDesktop?: { shell?: string; platform?: string } }).cadenceDesktop;
    return desktop?.shell === "electron" || desktop?.platform === "windows";
  } catch {
    return false;
  }
}

/** Capacitor Android or Electron desktop — both should open Login before content. */
export function isPackagedClient(): boolean {
  return isNativeApp() || isDesktopApp();
}

export function getApiOrigin(): string {
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(API_ORIGIN_KEY)?.trim();
      if (saved) return saved.replace(/\/$/, "");
    } catch {
      /* ignore */
    }
  }
  const envOrigin = (
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_ORIGIN ?? ""
  ).trim();
  return envOrigin ? envOrigin.replace(/\/$/, "") : isNativeApp() ? "https://riverains.top" : "";
}

export function setApiOrigin(origin: string) {
  if (typeof window === "undefined") return;
  const previous = getApiOrigin();
  const cleaned = origin.trim().replace(/\/$/, "");
  if (!cleaned) window.localStorage.removeItem(API_ORIGIN_KEY);
  else window.localStorage.setItem(API_ORIGIN_KEY, cleaned);
  if (getApiOrigin() !== previous) setNativeAuthToken(null);
}

export function getNativeAuthToken(): string {
  if (!isNativeApp() || typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(NATIVE_TOKEN_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function setNativeAuthToken(token: string | null) {
  if (!isNativeApp() || typeof window === "undefined") return;
  try {
    if (!token) window.localStorage.removeItem(NATIVE_TOKEN_KEY);
    else window.localStorage.setItem(NATIVE_TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

export function nativeAuthHeaders(): Record<string, string> {
  const token = getNativeAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Resolve an API or asset path. On the web, relative paths stay same-origin;
 * in native Capacitor builds, prepend the configured backend origin when set.
 */
export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (!isNativeApp()) return normalized;
  const origin = getApiOrigin();
  return origin ? `${origin}${normalized}` : normalized;
}
