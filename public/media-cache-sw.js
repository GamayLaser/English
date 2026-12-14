/* Service Worker: persistent 512 KB block-aligned HTTP Range cache for audio & video.
 * - Unplayed portions of movies, podcasts, and novels are never downloaded ahead of active playback.
 * - Already-played blocks are stored in Cache API and served with 0 network bytes on repeat visits.
 */
const CACHE_NAME = "cadence-media-blocks-v1";
const BLOCK_SIZE = 512 * 1024; // 512 KB per cached block
const MAX_CACHED_BLOCKS = 800; // ~400 MB LRU cap
const STREAM_EXT_RE = /\.(mp4|m4v|webm|mov|m4a|mp3|aac|wav)$/i;

// Public course files only. Never cache account data, signed URLs or API responses here.
const STUDY_CACHE = "cadence-study-resources-v1";
const STUDY_FILE = /^\/(?:american-english|englishpod|novel-data|podcast-data|article-data|vocab-data|shows)\/[^?]+\.(?:json|srt|vtt)$/i;
async function studyResource(request, refresh) {
  const cache = await caches.open(STUDY_CACHE);
  const saved = await cache.match(request);
  if (saved) return saved;
  return refresh;
}

async function refreshResource(request) {
  const response = await fetch(request);
  if (response.ok && !response.redirected && !response.headers.get("content-type")?.includes("text/html")) {
    const copy = response.clone();
    try {
      const cache = await caches.open(STUDY_CACHE);
      await cache.put(request, copy);
      const keys = await cache.keys();
      if (keys.length > 200) await Promise.all(keys.slice(0, keys.length - 180).map(key => cache.delete(key)));
    } catch { /* Storage pressure should not block reading. */ }
  }
  return response;
}

async function fetchRange(url, init) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, init);
      if (response.status < 500 || attempt >= 2) return response;
      await response.body?.cancel();
    } catch (error) {
      if (attempt >= 2 || error.name === "AbortError") throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
  }
}

const inFlightBlocks = new Map();
const inFlightMeta = new Map();

function isCacheableMediaRequest(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (!STREAM_EXT_RE.test(url.pathname)) return false;
  return (
    url.pathname.startsWith("/api/media/") ||
    url.pathname.startsWith("/shows/") ||
    url.pathname.startsWith("/podcasts/") ||
    url.pathname.startsWith("/novels/") ||
    url.pathname.startsWith("/englishpod/") ||
    url.pathname.startsWith("/american-english/")
  );
}

function stripCacheKey(urlStr) {
  const u = new URL(urlStr);
  return `${u.origin}${u.pathname}`;
}

function metaUrl(baseUrl) {
  return `${baseUrl}?__sw_meta=1`;
}

function blockUrl(baseUrl, blockIndex) {
  return `${baseUrl}?__sw_block=${blockIndex}`;
}

async function readMeta(cache, baseUrl) {
  const res = await cache.match(metaUrl(baseUrl));
  if (!res) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function writeMeta(cache, baseUrl, meta) {
  await cache.put(
    metaUrl(baseUrl),
    new Response(JSON.stringify(meta), {
      headers: { "Content-Type": "application/json" },
    }),
  );
}

function parseContentRangeTotal(header) {
  if (!header) return null;
  const m = /\/(\d+)$/.exec(header.trim());
  return m ? Number(m[1]) : null;
}

async function fetchMeta(cache, requestUrl, baseUrl) {
  const existing = await readMeta(cache, baseUrl);
  if (existing && Number.isFinite(existing.totalSize) && existing.totalSize > 0) {
    return existing;
  }
  if (inFlightMeta.has(baseUrl)) {
    return inFlightMeta.get(baseUrl);
  }
  const promise = (async () => {
    const res = await fetchRange(requestUrl, {
      headers: { Range: "bytes=0-0" },
      credentials: "same-origin",
    });
    if (!res.ok && res.status !== 206) {
      throw new Error(`Meta probe failed: ${res.status}`);
    }
    const contentType = res.headers.get("Content-Type") || "application/octet-stream";
    let totalSize = parseContentRangeTotal(res.headers.get("Content-Range"));
    if (!totalSize && res.status === 200) {
      const len = Number(res.headers.get("Content-Length") || "0");
      totalSize = Number.isFinite(len) && len > 0 ? len : null;
    }
    await res.body?.cancel().catch(() => {});
    if (!totalSize) {
      throw new Error("Missing total size in media probe");
    }
    const meta = { totalSize, contentType, updatedAt: Date.now() };
    await writeMeta(cache, baseUrl, meta);
    return meta;
  })().finally(() => {
    inFlightMeta.delete(baseUrl);
  });
  inFlightMeta.set(baseUrl, promise);
  return promise;
}

async function evictOldBlocksIfNeeded(cache) {
  try {
    const keys = await cache.keys();
    const blockKeys = keys.filter((req) => req.url.includes("__sw_block="));
    if (blockKeys.length <= MAX_CACHED_BLOCKS) return;
    const toDelete = blockKeys.length - Math.floor(MAX_CACHED_BLOCKS * 0.85);
    await Promise.all(blockKeys.slice(0, toDelete).map((req) => cache.delete(req)));
  } catch {
    // Ignore eviction errors.
  }
}

async function getBlock(cache, requestUrl, baseUrl, blockIndex, totalSize) {
  const bKey = blockUrl(baseUrl, blockIndex);
  const cached = await cache.match(bKey);
  if (cached) {
    return await cached.arrayBuffer();
  }
  if (inFlightBlocks.has(bKey)) {
    return await inFlightBlocks.get(bKey);
  }

  const promise = (async () => {
    const start = blockIndex * BLOCK_SIZE;
    const end = Math.min(totalSize - 1, start + BLOCK_SIZE - 1);
    const res = await fetchRange(requestUrl, {
      headers: { Range: `bytes=${start}-${end}` },
      credentials: "same-origin",
    });
    if (!res.ok && res.status !== 206) {
      throw new Error(`Block fetch failed: ${res.status}`);
    }
    const buf = await res.arrayBuffer();
    const expectedLen = end - start + 1;
    // Only persist exact requested block slice (or slice down if server returned full 200)
    const blockBuf = res.status === 200 && buf.byteLength > expectedLen ? buf.slice(start, end + 1) : buf;
    if (blockBuf.byteLength > 0) {
      await cache.put(
        bKey,
        new Response(blockBuf, {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        }),
      );
    }
    return blockBuf;
  })().finally(() => {
    inFlightBlocks.delete(bKey);
  });

  inFlightBlocks.set(bKey, promise);
  return await promise;
}

function parseRangeHeader(rangeHeader, totalSize) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!m) return null;
  if (m[1] === "" && m[2] === "") return null;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    const start = Math.max(0, totalSize - suffix);
    return { start, end: totalSize - 1, boundedEnd: totalSize - 1 };
  }
  const start = Number(m[1]);
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) return null;
  if (m[2] === "") {
    // Cap open-ended Range to at most 1 block (512 KB) so paused/unplayed tail isn't fetched eagerly
    const boundedEnd = Math.min(totalSize - 1, start + BLOCK_SIZE - 1);
    return { start, end: boundedEnd, boundedEnd };
  }
  const rawEnd = Number(m[2]);
  if (!Number.isFinite(rawEnd) || rawEnd < start) return null;
  const end = Math.min(totalSize - 1, rawEnd);
  const boundedEnd = Math.min(end, start + BLOCK_SIZE * 2 - 1);
  return { start, end: boundedEnd, boundedEnd };
}

async function handleMediaRangeRequest(request, event) {
  const rangeHeader = request.headers.get("Range");
  if (!rangeHeader) {
    return fetch(request);
  }
  const cache = await caches.open(CACHE_NAME);
  const baseUrl = stripCacheKey(request.url);
  const meta = await fetchMeta(cache, request.url, baseUrl);
  const parsed = parseRangeHeader(rangeHeader, meta.totalSize);
  if (!parsed) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${meta.totalSize}` },
    });
  }

  const { start, end } = parsed;
  const firstBlock = Math.floor(start / BLOCK_SIZE);
  const lastBlock = Math.floor(end / BLOCK_SIZE);

  const buffers = await Promise.all(Array.from({length: lastBlock - firstBlock + 1},
    (_, i) => getBlock(cache, request.url, baseUrl, firstBlock + i, meta.totalSize)));

  event.waitUntil(evictOldBlocksIfNeeded(cache));

  const outLen = end - start + 1;
  const out = new Uint8Array(outLen);
  let writeOffset = 0;
  for (let i = 0; i < buffers.length; i++) {
    const bIndex = firstBlock + i;
    const bStart = bIndex * BLOCK_SIZE;
    const buf = new Uint8Array(buffers[i]);
    const sliceStart = Math.max(0, start - bStart);
    const sliceEnd = Math.min(buf.byteLength, end - bStart + 1);
    if (sliceEnd > sliceStart) {
      out.set(buf.subarray(sliceStart, sliceEnd), writeOffset);
      writeOffset += sliceEnd - sliceStart;
    }
  }

  const actualEnd = start + writeOffset - 1;
  return new Response(out.subarray(0, writeOffset), {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": meta.contentType,
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${start}-${actualEnd}/${meta.totalSize}`,
      "Content-Length": String(writeOffset),
      "Cache-Control": "no-store",
    },
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "GET" && url.origin === self.location.origin && STUDY_FILE.test(url.pathname)
      && !url.pathname.startsWith("/article-data/")
      && [...url.searchParams.keys()].every(key => ["v", "content", "dv"].includes(key))) {
    const refresh = refreshResource(event.request);
    event.waitUntil(refresh.then(() => {}, () => {}));
    event.respondWith(studyResource(event.request, refresh).catch(() => refresh));
    return;
  }
  if (!isCacheableMediaRequest(event.request)) return;
  event.respondWith(
    handleMediaRangeRequest(event.request, event).catch(() => fetch(event.request)),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "CLEAR_MEDIA_CACHE") {
    event.waitUntil(
      caches.delete(CACHE_NAME).then((ok) => {
        event.ports?.[0]?.postMessage({ cleared: ok });
      }),
    );
  }
});
