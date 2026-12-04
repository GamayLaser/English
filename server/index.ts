import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import app from "../worker/index";
import type { Env } from "../worker/env";
import { ensureAdminUser, initDb } from "../worker/db";

const port = Number(process.env.PORT || 3000);
const serveStaticFiles = process.env.SERVE_STATIC !== "0";
const staticRoot = path.resolve(process.env.STATIC_ROOT || "dist/client");

const env: Env = {
  MEDIA_ROOT: path.resolve(process.env.MEDIA_ROOT || "local-media"),
  SESSION_SECRET: process.env.SESSION_SECRET || "dev-session-secret",
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL,
  PUBLIC_CARDS_CDN_URL: process.env.PUBLIC_CARDS_CDN_URL || "",
  PUBLIC_MEDIA_CDN_URL: process.env.PUBLIC_MEDIA_CDN_URL || "",
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
};

if (serveStaticFiles) {
  app.use("*", async (c, next) => {
    await next();
    const requestPath = new URL(c.req.url).pathname;
    const cacheable = /^\/(novel-data|podcast-data|vocab-data|shows)\//.test(requestPath) && requestPath.endsWith(".json");
    if (cacheable && !c.res.headers.has("Cache-Control")) {
      c.res.headers.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    }
  });
  app.use("*", serveStatic({ root: staticRoot }));
  app.get("*", async (c) => {
    const indexPath = path.join(staticRoot, "index.html");
    if (!fs.existsSync(indexPath)) return c.text("页面还没有构建", 404);
    return c.html(fs.readFileSync(indexPath, "utf8"));
  });
}

function listen() {
  serve({
    fetch: (request) => app.fetch(request, env),
    port,
    hostname: "0.0.0.0",
  }, (info) => {
    console.log(`Cadence Node listening on ${info.port}`);
  });
}

void initDb(process.env.DATABASE_URL)
  .then(() => ensureAdminUser(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD))
  .then(listen);
