import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { Context } from "hono";
import { isTrustedApkUrl, MAX_APK_BYTES, parseAndroidRelease } from "@shared/appUpdates";
import type { Env } from "../env";

type UpdateContext = Context<{ Bindings: Env }>;

export async function handleLatestAppUpdate(c: UpdateContext): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=UTF-8" };
  try {
    const content = await fs.promises.readFile(path.join(c.env.MEDIA_ROOT, "app-updates", "latest.json"), "utf8");
    const release = parseAndroidRelease(JSON.parse(content));
    // Publish only protocol fields, even if the server file has extra properties.
    const { schemaVersion, applicationId, versionCode, versionName, apkUrl, size,
      sha256, signerSha256, minAndroidSdk, publishedAt, releaseNotes } = release;
    return new Response(c.req.method === "HEAD" ? null : JSON.stringify({
      schemaVersion, applicationId, versionCode, versionName, apkUrl, size,
      sha256, signerSha256, minAndroidSdk, publishedAt, releaseNotes,
    }), { status: 200, headers });
  } catch {
    return new Response(c.req.method === "HEAD" ? null : JSON.stringify({ error: "暂时没有可用的更新，请稍后重试。" }),
      { status: 503, headers });
  }
}

function parseApkRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    return Number.isSafeInteger(suffix) && suffix > 0
      ? { start: Math.max(0, size - suffix), end: size - 1 } : null;
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return null;
  return { start, end: Math.min(end, size - 1) };
}

export async function handleAppUpdateApk(c: UpdateContext): Promise<Response> {
  // Deliberately reject encoded names rather than decode path separators or dots.
  const filename = new URL(c.req.url).pathname.slice("/api/app-updates/releases/".length);
  if (!/^[A-Za-z0-9.-]+$/.test(filename) ||
      !isTrustedApkUrl(`https://riverains.top/api/app-updates/releases/${filename}`)) {
    return c.json({ error: "更新包地址无效。" }, 400);
  }
  const filePath = path.join(c.env.MEDIA_ROOT, "app-updates", "releases", filename);
  let size: number;
  try {
    // A release must be a complete regular file; do not follow symbolic links.
    const stat = await fs.promises.lstat(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_APK_BYTES) throw new Error("Unavailable APK");
    size = stat.size;
  } catch {
    return c.json({ error: "更新包暂不可用。" }, 404);
  }
  const headers = new Headers({
    "Content-Type": "application/vnd.android.package-archive",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });
  const range = c.req.header("Range");
  const parsed = range === undefined ? undefined : parseApkRange(range, size);
  if (parsed === null) {
    headers.set("Content-Range", `bytes */${size}`);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }
  const start = parsed?.start ?? 0;
  const end = parsed?.end ?? size - 1;
  const status = parsed ? 206 : 200;
  headers.set("Content-Length", String(end - start + 1));
  if (parsed) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  if (c.req.method === "HEAD") return new Response(null, { status, headers });

  const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 });
  const signal = c.req.raw.signal;
  const abort = () => { stream.destroy(); };
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  stream.once("close", () => signal.removeEventListener("abort", abort));
  // Cancelling the Web stream also destroys the underlying Node stream.
  return new Response(Readable.toWeb(stream) as ReadableStream, { status, headers });
}
