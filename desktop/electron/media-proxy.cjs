/**
 * Desktop-only media front door.
 * Serves /api/media from MEDIA_ROOT; on miss, fetches https://riverains.top
 * (media paths only), caches the full file safely, then serves locally.
 * All other requests are reverse-proxied to the packaged Cadence server.
 */
const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const { pipeline } = require("node:stream");
const { URL } = require("node:url");

const TYPES = new Set([
  "cards",
  "novels",
  "podcasts",
  "shows",
  "american-english",
  "englishpod",
  "family-sentences",
]);

const MIME = {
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

/** @type {Map<string, Promise<{ filePath: string; size: number } | null>>} */
const inflightCache = new Map();

function parseMediaKey(urlPath) {
  if (!urlPath.startsWith("/api/media/")) return null;
  let key;
  try {
    key = decodeURIComponent(urlPath.slice("/api/media/".length)).replace(/^\/+/, "");
  } catch {
    return { invalid: true };
  }
  if (!key || key.includes("\0") || key.includes("\\")) return { invalid: true };
  const parts = key.split("/");
  const type = parts[0];
  const rest = parts.slice(1);
  const ext = (key.split(".").pop() || "").toLowerCase();
  if (
    !TYPES.has(type) ||
    rest.length === 0 ||
    rest.some((part) => !part || part === "." || part === ".." || part.includes("\\")) ||
    !MIME[ext]
  ) {
    return { invalid: true };
  }
  return { key, type, rest, ext };
}

async function resolveLocal(mediaRoot, key) {
  const [type, ...rest] = key.split("/");
  const relatives =
    type === "cards"
      ? [path.join("cards", ...rest), path.join("cards-webp", ...rest)]
      : [path.join(type, ...rest)];
  const rootResolved = path.resolve(mediaRoot);
  for (const relative of relatives) {
    const full = path.resolve(rootResolved, relative);
    if (full !== rootResolved && !full.startsWith(rootResolved + path.sep)) continue;
    try {
      const stat = await fs.promises.stat(full);
      if (stat.isFile()) return { filePath: full, size: stat.size };
    } catch {
      // try next
    }
  }
  return null;
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return null;
  if (match[1] === "" && match[2] === "") return null;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
    return "unsatisfiable";
  }
  return { start, end: Math.min(end, size - 1) };
}

function originMediaUrl(originBase, key) {
  const base = String(originBase || "https://riverains.top").replace(/\/+$/, "");
  const encoded = key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return base + "/api/media/" + encoded;
}

function httpRequest(urlString, { method = "GET", headers = {}, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => resolve(res),
    );
    req.on("timeout", () => {
      req.destroy(new Error("origin request timed out"));
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * Download a full media object from origin and atomically cache under mediaRoot.
 * Never stores a Range/partial body as the final file.
 */
async function cacheFromOrigin(mediaRoot, originBase, key) {
  const existing = await resolveLocal(mediaRoot, key);
  if (existing) return existing;

  const inflight = inflightCache.get(key);
  if (inflight) return inflight;

  const job = (async () => {
    const url = originMediaUrl(originBase, key);
    let res;
    try {
      // Full GET only — no Range — so the body is the complete file.
      res = await httpRequest(url, {
        method: "GET",
        headers: { Accept: "*/*", "User-Agent": "CadenceDesktop/0.1" },
        timeoutMs: 180000,
      });
    } catch {
      return null;
    }

    if (!res || res.statusCode !== 200) {
      if (res) res.resume();
      return null;
    }

    // Refuse to treat a partial response as a full cache object.
    if (res.headers["content-range"]) {
      res.resume();
      return null;
    }

    const [type, ...rest] = key.split("/");
    const relative = path.join(type, ...rest);
    const rootResolved = path.resolve(mediaRoot);
    const dest = path.resolve(rootResolved, relative);
    if (dest !== rootResolved && !dest.startsWith(rootResolved + path.sep)) {
      res.resume();
      return null;
    }

    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    const tmp = dest + ".partial-" + process.pid + "-" + Date.now();

    try {
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmp);
        pipeline(res, out, (err) => (err ? reject(err) : resolve()));
      });
      const stat = await fs.promises.stat(tmp);
      if (!stat.isFile() || stat.size <= 0) {
        await fs.promises.unlink(tmp).catch(() => {});
        return null;
      }
      const expected = Number(res.headers["content-length"]);
      if (Number.isFinite(expected) && expected > 0 && stat.size !== expected) {
        await fs.promises.unlink(tmp).catch(() => {});
        return null;
      }
      await fs.promises.rename(tmp, dest);
      return { filePath: dest, size: stat.size };
    } catch {
      await fs.promises.unlink(tmp).catch(() => {});
      return null;
    }
  })();

  inflightCache.set(key, job);
  try {
    return await job;
  } finally {
    inflightCache.delete(key);
  }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function serveLocalFile(req, res, resolved, ext, sourceTag) {
  const { filePath, size } = resolved;
  const headers = {
    "Content-Type": MIME[ext],
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Cadence-Media": sourceTag,
  };

  const rangeHeader = req.headers.range;
  const parsed = rangeHeader ? parseRange(rangeHeader, size) : null;
  if (parsed === "unsatisfiable") {
    headers["Content-Range"] = "bytes */" + size;
    res.writeHead(416, headers);
    res.end();
    return;
  }

  const start = parsed ? parsed.start : 0;
  const end = parsed ? parsed.end : size - 1;
  headers["Content-Length"] = String(end - start + 1);
  if (parsed) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
  const status = parsed ? 206 : 200;

  if (req.method === "HEAD") {
    res.writeHead(status, headers);
    res.end();
    return;
  }

  res.writeHead(status, headers);
  const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 });
  stream.on("error", () => {
    if (!res.headersSent) sendJson(res, 500, { error: "Read error" });
    else res.destroy();
  });
  stream.pipe(res);
}

async function handleMedia(req, res, { mediaRoot, originBase }) {
  // Use the raw path (before URL normalization) so "/api/media/a/../b" is rejected
  // instead of being rewritten to a non-media path and left unanswered.
  const rawPath = String(req.url || "/").split("?")[0];
  const parsed = parseMediaKey(rawPath);
  if (!parsed || parsed.invalid) {
    sendJson(res, 400, { error: "Invalid path" });
    return true;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return true;
  }

  const { key, ext } = parsed;
  const local = await resolveLocal(mediaRoot, key);
  if (local) {
    serveLocalFile(req, res, local, ext, "local");
    return true;
  }

  if (req.method === "HEAD") {
    try {
      const headHeaders = { "User-Agent": "CadenceDesktop/0.1" };
      if (req.headers.range) headHeaders.Range = req.headers.range;
      const originRes = await httpRequest(originMediaUrl(originBase, key), {
        method: "HEAD",
        headers: headHeaders,
        timeoutMs: 30000,
      });
      if (!originRes || (originRes.statusCode !== 200 && originRes.statusCode !== 206)) {
        if (originRes) originRes.resume();
        sendJson(res, 404, { error: "Not Found" });
        return true;
      }
      const headers = {
        "Content-Type": originRes.headers["content-type"] || MIME[ext],
        "Accept-Ranges": originRes.headers["accept-ranges"] || "bytes",
        "X-Cadence-Media": "origin",
      };
      if (originRes.headers["content-length"]) {
        headers["Content-Length"] = originRes.headers["content-length"];
      }
      if (originRes.headers["content-range"]) {
        headers["Content-Range"] = originRes.headers["content-range"];
      }
      if (originRes.headers["cache-control"]) {
        headers["Cache-Control"] = originRes.headers["cache-control"];
      }
      originRes.resume();
      res.writeHead(originRes.statusCode, headers);
      res.end();
      return true;
    } catch {
      sendJson(res, 404, { error: "Not Found" });
      return true;
    }
  }

  const cached = await cacheFromOrigin(mediaRoot, originBase, key);
  if (!cached) {
    sendJson(res, 404, { error: "Not Found" });
    return true;
  }
  serveLocalFile(req, res, cached, ext, "origin-cache");
  return true;
}

function proxyToUpstream(req, res, upstreamPort) {
  const headers = { ...req.headers, host: "127.0.0.1:" + upstreamPort };
  const proxyReq = http.request(
    {
      hostname: "127.0.0.1",
      port: upstreamPort,
      path: req.url,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("error", () => {
    if (!res.headersSent) {
      sendJson(res, 502, { error: "Upstream unavailable" });
    } else {
      res.destroy();
    }
  });
  req.pipe(proxyReq);
}

/**
 * @param {{ mediaRoot: string; originBase?: string; upstreamPort: number; listenHost?: string; listenPort: number }} opts
 * @returns {Promise<import('node:http').Server>}
 */
function startMediaFrontDoor(opts) {
  const mediaRoot = path.resolve(opts.mediaRoot);
  const originBase = opts.originBase || "https://riverains.top";
  const upstreamPort = opts.upstreamPort;
  const listenHost = opts.listenHost || "127.0.0.1";
  const listenPort = opts.listenPort;

  fs.mkdirSync(mediaRoot, { recursive: true });

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath.startsWith("/api/media")) {
      handleMedia(req, res, { mediaRoot, originBase }).catch((err) => {
        console.error("[cadence-media]", err);
        if (!res.headersSent) sendJson(res, 404, { error: "Not Found" });
      });
      return;
    }
    proxyToUpstream(req, res, upstreamPort);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, listenHost, () => resolve(server));
  });
}

module.exports = {
  startMediaFrontDoor,
  parseMediaKey,
  resolveLocal,
  cacheFromOrigin,
  originMediaUrl,
  TYPES,
  MIME,
};
