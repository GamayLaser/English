import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const MIME_BY_EXT: Record<string, string> = {
  ".m4a": "audio/mp4",
  ".mp4": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".aac": "audio/aac",
};

/**
 * Serves local-media/podcasts/* over /podcasts/* with HTTP 206 Range support.
 */
export function localPodcastsPlugin(projectRoot: string, mediaType: "podcasts" | "american-english" | "englishpod" = "podcasts"): Plugin {
  const mediaPodcastsDir = path.resolve(projectRoot, `local-media/${mediaType}`);

  return {
    name: `local-${mediaType}`,
    configureServer(server) {
      const handler = (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, next: () => void) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        const raw = (req.url || "").split("?")[0].replace(/^\/+/, "");
        let filename: string;
        try {
          filename = decodeURIComponent(raw);
        } catch {
          return next();
        }
        if (!filename || filename.includes("/") || filename.includes("\\") || filename.includes("..")) {
          return next();
        }
        const ext = path.extname(filename).toLowerCase();
        const mime = MIME_BY_EXT[ext];
        if (!mime) return next();

        const filePath = path.join(mediaPodcastsDir, filename);
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return next();

        const stat = fs.statSync(filePath);
        const total = stat.size;
        const range = req.headers.range;

        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Content-Type", mime);
        res.setHeader("Cache-Control", "public, max-age=3600");
        res.setHeader("ETag", `W/"${total}-${Math.trunc(stat.mtimeMs)}"`);

        if (range) {
          const match = /^bytes=(\d+)-(\d*)$/.exec(range);
          if (!match) {
            res.statusCode = 416;
            res.setHeader("Content-Range", `bytes */${total}`);
            return res.end();
          }
          const start = Number(match[1]);
          const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
          if (start >= total || start > end) {
            res.statusCode = 416;
            res.setHeader("Content-Range", `bytes */${total}`);
            return res.end();
          }
          res.statusCode = 206;
          res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
          res.setHeader("Content-Length", String(end - start + 1));
          if (req.method === "HEAD") return res.end();
          const stream = fs.createReadStream(filePath, { start, end });
          res.on("close", () => stream.destroy());
          stream.pipe(res);
          return;
        }

        res.statusCode = 200;
        res.setHeader("Content-Length", String(total));
        if (req.method === "HEAD") return res.end();
        const stream = fs.createReadStream(filePath);
        res.on("close", () => stream.destroy());
        stream.pipe(res);
      };
      server.middlewares.use(`/${mediaType}`, handler);
      server.middlewares.use(`/api/media/${mediaType}`, handler);
    },
  };
}
