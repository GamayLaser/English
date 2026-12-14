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

export default defineConfig({
  define: {
    __CADENCE_DATA_VERSION__: JSON.stringify(dataVersion()),
  },
  plugins: [
    react(),
    tailwindcss(),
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
  },
});
