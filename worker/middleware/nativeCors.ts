import { cors } from "hono/cors";

const NATIVE_ORIGINS = new Set(["https://localhost", "http://localhost", "capacitor://localhost"]);

export function isNativeOrigin(origin: string | undefined): boolean {
  return Boolean(origin && NATIVE_ORIGINS.has(origin));
}

export const nativeCors = cors({
  origin: (origin) => isNativeOrigin(origin) ? origin : undefined,
  credentials: true,
  allowMethods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowHeaders: ["Content-Type", "Authorization", "X-Learning-User", "Range"],
  exposeHeaders: ["Content-Length", "Content-Range", "Accept-Ranges"],
  maxAge: 600,
});
