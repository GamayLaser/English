import path from "node:path";
import { spawn } from "node:child_process";
import { build } from "esbuild";

const root = process.cwd();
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

const api = spawn(process.execPath, [path.join(root, "dist/server.js")], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: "8787",
    SERVE_STATIC: "0",
    MEDIA_ROOT: path.join(root, "local-media"),
  },
});

const vite = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "--port", "5174", "--host", "127.0.0.1"], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    API_PORT: "8787",
  },
});

function stop() {
  api.kill();
  vite.kill();
}

process.on("SIGINT", () => {
  stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  stop();
  process.exit(0);
});

api.on("exit", (code) => {
  if (code) {
    vite.kill();
    process.exit(code);
  }
});
vite.on("exit", (code) => {
  api.kill();
  process.exit(code ?? 0);
});
