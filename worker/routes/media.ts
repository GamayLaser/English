import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { Context } from "hono";
import type { Env } from "../env";
import { resolveSessionUser } from "../middleware/auth";
import { isMediaAuthRequired, resolveMediaSecret, verifyMediaTicket } from "../services/mediaSigning";

/**
 * With REQUIRE_MEDIA_AUTH=true a media request needs either a valid session
 * (cookie / Bearer) or a valid short-lived signed ticket in the query string.
 * Off by default so already-installed Android builds keep streaming.
 */
export async function authorizeMediaRequest(c: Context<{ Bindings: Env }>): Promise<boolean> {
  if (!isMediaAuthRequired(c.env.REQUIRE_MEDIA_AUTH)) return true;
  const url = new URL(c.req.url);
  const sig = url.searchParams.get("sig");
  if (sig) {
    const ok = await verifyMediaTicket(resolveMediaSecret(c.env.MEDIA_SIGNING_SECRET), {
      uid: url.searchParams.get("uid"),
      exp: url.searchParams.get("exp"),
      sig,
    });
    if (ok) return true;
  }
  return Boolean(await resolveSessionUser(c).catch(() => null));
}

const TYPES = new Set(["cards", "novels", "podcasts", "shows", "american-english", "englishpod", "family-sentences"]);

const MIME: Record<string, string> = {
  webp: "image/webp",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

async function resolveMediaFile(root: string, key: string): Promise<{ filePath: string; size: number } | null> {
  const [type, ...rest] = key.split("/");
  if (!type || rest.length === 0) return null;
  const relatives = type === "cards"
    ? [path.join("cards", ...rest), path.join("cards-webp", ...rest)]
    : [path.join(type, ...rest)];
  const rootResolved = path.resolve(root);
  for (const relative of relatives) {
    const full = path.resolve(rootResolved, relative);
    if (full !== rootResolved && !full.startsWith(rootResolved + path.sep)) continue;
    try {
      const stat = await fs.promises.stat(full);
      if (stat.isFile()) return { filePath: full, size: stat.size };
    } catch {
      // Try next candidate path.
    }
  }
  return null;
}

function parseRange(header: string, size: number): { start: number; end: number } | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  if (match[1] === "" && match[2] === "") return null;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) return "unsatisfiable";
  return { start, end: Math.min(end, size - 1) };
}

export async function handleMedia(c: Context<{ Bindings: Env }>): Promise<Response> {
  const key = decodeURIComponent(c.req.path.replace(/^\/api\/media\//, "")).replace(/^\/+/, "");
  const [type, ...rest] = key.split("/");
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  if (!TYPES.has(type) || rest.length === 0 || rest.some((part) => !part || part === "." || part === "..") || !MIME[ext]) {
    return c.json({ error: "Invalid path" }, 400);
  }

  const gated = isMediaAuthRequired(c.env.REQUIRE_MEDIA_AUTH);
  if (gated && !(await authorizeMediaRequest(c))) {
    return c.json({ error: "请先登录后再播放" }, 401, { "Cache-Control": "no-store" });
  }

  const resolved = await resolveMediaFile(c.env.MEDIA_ROOT, key);
  if (!resolved) return c.json({ error: "Not Found" }, 404);

  const { filePath, size } = resolved;
  const headers = new Headers();
  headers.set("Content-Type", MIME[ext]);
  headers.set("Accept-Ranges", "bytes");
  // Protected media must never be stored by shared caches/CDNs.
  headers.set("Cache-Control", gated ? "private, max-age=86400" : "public, max-age=31536000, immutable");

  const range = c.req.header("Range");
  const parsed = range ? parseRange(range, size) : null;
  if (parsed === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }

  const start = parsed?.start ?? 0;
  const end = parsed?.end ?? size - 1;
  headers.set("Content-Length", String(end - start + 1));
  if (parsed) {
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  const status = parsed ? 206 : 200;
  if (c.req.method === "HEAD") return new Response(null, { status, headers });

  const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 });
  const signal = c.req.raw.signal;
  if (signal) {
    if (signal.aborted) {
      stream.destroy();
    } else {
      signal.addEventListener("abort", () => stream.destroy(), { once: true });
    }
  }
  return new Response(Readable.toWeb(stream) as ReadableStream, { status, headers });
}
