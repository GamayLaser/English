import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/**
 * Serves local-media/novels/<vol>/<chapter>.mp3 over /novels/* with HTTP 206
 * Range support. Covers self-contained audio playback for the novel reader.
 *
 * Path shape: /novels/vol-1/001-The-Red-Bike.mp3
 * Files live at: local-media/novels/vol-1/001-The-Red-Bike.mp3
 */
export function localNovelAudioPlugin(projectRoot: string): Plugin {
  const novelsDir = path.resolve(projectRoot, "local-media/novels");

  return {
    name: "local-novel-audio",
    configureServer(server) {
      const handler = (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, next: () => void) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();

        const raw = (req.url || "").split("?")[0].replace(/^\/+/, "");
        let relative: string;
        try {
          relative = decodeURIComponent(raw);
        } catch {
          return next();
        }

        // Exactly two path segments: <volume>/<chapter>.mp3
        const parts = relative.split("/");
        if (parts.length !== 2 || !parts[0] || !parts[1]) return next();
        if (parts.some((p) => p.includes("..") || p.includes("\\") || p.includes("\0"))) return next();
        if (!/^vol-[1-6]$/.test(parts[0])) return next();
        if (path.extname(parts[1]).toLowerCase() !== ".mp3") return next();

        const filePath = path.join(novelsDir, parts[0], parts[1]);
        // Resolve and ensure we stay inside the novels directory.
        const resolved = path.resolve(filePath);
        if (!resolved.startsWith(novelsDir + path.sep)) return next();
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return next();

        const stat = fs.statSync(resolved);
        const total = stat.size;
        const range = req.headers.range;

        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Content-Type", "audio/mpeg");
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
          const stream = fs.createReadStream(resolved, { start, end });
          res.on("close", () => stream.destroy());
          stream.pipe(res);
          return;
        }

        res.statusCode = 200;
        res.setHeader("Content-Length", String(total));
        if (req.method === "HEAD") return res.end();
        const stream = fs.createReadStream(resolved);
        res.on("close", () => stream.destroy());
        stream.pipe(res);
      };
      server.middlewares.use("/novels", handler);
      server.middlewares.use("/api/media/novels", handler);
    },
  };
}
