import path from "node:path";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const apiPort = process.env.API_PORT || "8787";

/** Hash of the shipped data indexes; changes whenever learning content changes. */
function dataVersion(): string {
  const hash = createHash("sha256");
  for (const file of [
    "public/novel-data/index.json",
    "public/podcast-data/index.json",
    "public/article-data/index.json",
    "public/vocab-data/index.json",
    "public/vocab-data/catalog.json",
    "public/vocab-data/matcher-index.json",
    "public/offline/catalog.json",
    "public/shows/index.json",
    "public/englishpod/index.json",
    "public/american-english/index.json",
  ]) {
    try {
      hash.update(file).update(fs.readFileSync(path.resolve(import.meta.dirname, file)));
    } catch {
      hash.update(file + ":missing");
    }
  }
  return hash.digest("hex").slice(0, 12);
}

// A small, data-only manifest lets installed clients keep using bundled files
// until the corresponding family of static learning resources actually changes.
const revisions: Record<string, string> = {};
for (const family of ["vocab-data", "novel-data", "podcast-data", "englishpod", "american-english", "offline", "shows"]) {
  const dir = path.resolve(import.meta.dirname, "public", family);
  if (!fs.existsSync(dir)) continue;
  const hash = createHash("sha256");
  for (const file of fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).sort()) {
    if (/\.(json|vtt|srt)$/i.test(file)) hash.update(file.replaceAll("\\", "/")).update(fs.readFileSync(path.join(dir, file)));
  }
  revisions[family] = hash.digest("hex").slice(0, 16);
}

export default defineConfig({
  define: {
    __CADENCE_DATA_VERSION__: JSON.stringify(dataVersion()),
    __CADENCE_REVISIONS__: JSON.stringify(revisions),
  },
  plugins: [
    react(),
    tailwindcss(),
    { name: "learning-revisions", apply: "build", generateBundle() {
      this.emitFile({ type: "asset", fileName: "content-revisions.json", source: JSON.stringify({ schema: 1, revisions }) });
    } },
  ],
  server: {
    proxy: {
      "/api": `http://127.0.0.1:${apiPort}`,
    },
    watch: {
      ignored: ["**/local-media/**", "**/novel-data/**", "**/podcast-data/**", "**/article-data/**"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "@shared": path.resolve(import.meta.dirname, "./shared"),
    },
  },
  build: {
    outDir: "dist/client",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/scheduler/")) {
            return "react-vendor";
          }
          if (id.includes("node_modules/react-router")) {
            return "router-vendor";
          }
        },
      },
    },
  },
});
