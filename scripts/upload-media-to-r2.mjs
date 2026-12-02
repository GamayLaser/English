/**
 * Upload local novel audio, podcasts and show videos to Cloudflare R2.
 * Safe to run again: a file is skipped when the remote object is the same size.
 *
 * This does nothing until a Cloudflare account and an R2 API token exist.
 *
 * Usage (PowerShell):
 *   $env:R2_ACCOUNT_ID="..."
 *   $env:R2_ACCESS_KEY_ID="..."
 *   $env:R2_SECRET_ACCESS_KEY="..."
 *   $env:R2_BUCKET="english-assets"
 *   npm run media:upload
 */
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONCURRENCY = Number(process.env.UPLOAD_CONCURRENCY || 3);

const SOURCES = [
  { dir: "local-media/podcasts", prefix: "podcasts", exts: new Set([".m4a", ".mp3", ".mp4", ".aac", ".wav"]) },
  { dir: "local-media/novels", prefix: "novels", exts: new Set([".mp3"]) },
  { dir: "local-media/shows", prefix: "shows", exts: new Set([".mp4", ".m4v", ".webm", ".mov"]) },
];

const MIME = {
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const accountId = process.env.R2_ACCOUNT_ID?.trim();
const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
const bucket = process.env.R2_BUCKET?.trim() || "english-assets";

if (!accountId || !accessKeyId || !secretAccessKey) {
  console.error("还没有 Cloudflare R2 凭证。创建账号后设置 R2_ACCOUNT_ID、R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY 再运行。");
  process.exit(1);
}

const s3 = new S3Client({
  region: "auto",
  endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId, secretAccessKey },
});

async function collect(dir, prefix, exts, out) {
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) await collect(abs, `${prefix}/${entry.name}`, exts, out);
    else if (exts.has(path.extname(entry.name).toLowerCase())) out.push({ abs, key: `${prefix}/${entry.name}` });
  }
}

async function main() {
  const files = [];
  for (const source of SOURCES) {
    await collect(path.join(ROOT, source.dir), source.prefix, source.exts, files);
  }
  files.sort((a, b) => a.key.localeCompare(b.key));
  if (!files.length) throw new Error("没有找到要上传的音频或视频。");

  let index = 0;
  let uploaded = 0;
  let skipped = 0;
  const failed = [];

  async function worker() {
    while (index < files.length) {
      const file = files[index++];
      try {
        const info = await stat(file.abs);
        try {
          const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: file.key }));
          if (head.ContentLength === info.size) {
            skipped++;
            continue;
          }
        } catch (err) {
          if (err?.$metadata?.httpStatusCode !== 404) throw err;
        }
        await s3.send(new PutObjectCommand({
          Bucket: bucket,
          Key: file.key,
          Body: createReadStream(file.abs),
          ContentLength: info.size,
          ContentType: MIME[path.extname(file.key).toLowerCase()] || "application/octet-stream",
          CacheControl: "public, max-age=31536000, immutable",
        }));
        uploaded++;
      } catch (err) {
        failed.push(`${file.key}: ${err instanceof Error ? err.message : String(err)}`);
      }
      const done = uploaded + skipped + failed.length;
      if (done % 20 === 0 || done === files.length) {
        console.log(`进度 ${done}/${files.length}（新上传 ${uploaded}，已存在 ${skipped}，失败 ${failed.length}）`);
      }
    }
  }

  console.log(`准备上传 ${files.length} 个文件到 R2 桶 "${bucket}"。`);
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  console.log(`完成。新上传 ${uploaded}，跳过 ${skipped}，失败 ${failed.length}。`);
  if (failed.length) {
    console.error(failed.slice(0, 8).join("\n"));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
