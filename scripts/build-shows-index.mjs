/**
 * Write public/shows/index.json from local videos plus subtitle/poster sidecars.
 * The show library can then open without the dev-only /api/shows route.
 */
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public/shows");
const mediaDir = path.join(root, "local-media/shows");
const VIDEO_EXT = new Set([".mp4", ".webm", ".m4v", ".mov"]);
const SUB_EXT = new Set([".srt", ".vtt"]);
const POSTER_RANK = new Map([[".webp", 4], [".png", 3], [".jpg", 2], [".jpeg", 1]]);

async function scan(dir, into) {
  let names = [];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (name.startsWith(".") || name.includes("/") || name.includes("\\")) continue;
    const ext = path.extname(name).toLowerCase();
    const stem = name.slice(0, -ext.length);
    const full = path.join(dir, name);
    const info = await stat(full);
    if (!info.isFile()) continue;
    const slot = into.get(stem) ?? { stem };
    if (VIDEO_EXT.has(ext)) slot.video = { file: name, size: info.size };
    else if (SUB_EXT.has(ext)) { slot.subtitle = name; slot.subtitlePath = full; }
    else if (POSTER_RANK.has(ext) && POSTER_RANK.get(ext) > (slot.posterRank ?? 0)) {
      slot.poster = name;
      slot.posterRank = POSTER_RANK.get(ext);
    }
    else if (ext === ".json") slot.metaFile = full;
    into.set(stem, slot);
  }
}

const found = new Map();
await scan(publicDir, found);
await scan(mediaDir, found);

const videos = [];
for (const slot of found.values()) {
  if (!slot.video) continue;
  let title = slot.stem.replace(/[_-]+/g, " ");
  let cropBottom = 0;
  let subtitleLanguages;
  let cueGranularity;
  if (slot.metaFile) {
    try {
      const meta = JSON.parse((await readFile(slot.metaFile, "utf8")).replace(/^\uFEFF/, ""));
      if (meta.publish === false) continue;
      if (typeof meta.title === "string" && meta.title.trim()) title = meta.title.trim();
      if (typeof meta.cropBottom === "number") cropBottom = meta.cropBottom;
      if (Array.isArray(meta.subtitleLanguages)) subtitleLanguages = meta.subtitleLanguages.filter(value => value === "en" || value === "zh");
      if (meta.cueGranularity === "aligned") cueGranularity = "aligned";
    } catch {
      // A bad sidecar keeps the filename title.
    }
  }
  videos.push({
    id: slot.stem,
    title,
    videoUrl: `/shows/${encodeURIComponent(slot.video.file)}`,
    subtitleUrl: slot.subtitle ? `/shows/${encodeURIComponent(slot.subtitle)}` : null,
    posterUrl: slot.poster ? `/shows/${encodeURIComponent(slot.poster)}` : null,
    size: slot.video.size,
    cropBottom,
    ...(subtitleLanguages?.length ? { subtitleLanguages } : {}),
    ...(cueGranularity ? { cueGranularity } : {}),
    ...(slot.subtitlePath ? { subtitleRevision: createHash("sha256").update(await readFile(slot.subtitlePath)).digest("hex").slice(0, 16) } : {}),
  });
}

videos.sort((a, b) => a.title.localeCompare(b.title, "en", { numeric: true }));
await writeFile(path.join(publicDir, "index.json"), `${JSON.stringify({ videos }, null, 2)}\n`);
console.log(`Wrote ${videos.length} shows to public/shows/index.json`);
