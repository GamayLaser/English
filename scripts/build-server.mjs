import path from "node:path";
import { build } from "esbuild";

await build({
  entryPoints: ["server/index.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: "dist/server.js",
  target: "node20",
  alias: {
    "@shared": path.resolve("shared"),
  },
  external: [
    "hono",
    "hono/*",
    "@hono/node-server",
    "@hono/node-server/*",
    "drizzle-orm",
    "drizzle-orm/*",
    "mysql2",
    "mysql2/*",
  ],
});
