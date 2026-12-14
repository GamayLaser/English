import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import app from "../worker/index";
import { articleFiles } from "./articleFiles";
import type { Env } from "../worker/env";
import { ensureAdminUser, initDb } from "../worker/db";

const port = Number(process.env.PORT || 3000);
const serveStaticFiles = process.env.SERVE_STATIC !== "0";
const staticRoot = path.resolve(process.env.STATIC_ROOT || "dist/client");

const env: Env = {
  MEDIA_ROOT: path.resolve(process.env.MEDIA_ROOT || "local-media"),
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL,
  PUBLIC_CARDS_CDN_URL: process.env.PUBLIC_CARDS_CDN_URL || "",
  PUBLIC_MEDIA_CDN_URL: process.env.PUBLIC_MEDIA_CDN_URL || "",
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  ALLOW_OPEN_REGISTRATION: process.env.ALLOW_OPEN_REGISTRATION,
  REGISTRATION_INVITE_CODE: process.env.REGISTRATION_INVITE_CODE,
  AI_DAILY_QUOTA: process.env.AI_DAILY_QUOTA,
  REQUIRE_MEDIA_AUTH: process.env.REQUIRE_MEDIA_AUTH,
  MEDIA_SIGNING_SECRET: process.env.MEDIA_SIGNING_SECRET,
  AUTH_REQUIRED: process.env.AUTH_REQUIRED,
};

if (serveStaticFiles) {
  app.get("/englishpod/*", async (c, next) => {
    const pathname = new URL(c.req.url).pathname;
    if (pathname === "/englishpod" || pathname === "/englishpod/") return next();
    const relative = pathname.slice("/englishpod/".length);
    if (!/^(?:(?:index|catalogue|podcasts)\.json|(?:lessons|podcasts)\/englishpod-(?:dialogue|podcast)-\d{4}\.(?:json|txt|srt))$/.test(relative)) return c.notFound();
    try {
      const body = await fs.promises.readFile(path.resolve("public/englishpod", relative), "utf8");
      return c.body(body, 200, { "Content-Type": relative.endsWith(".json") ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    } catch { return c.notFound(); }
  });
  // Production reads the live pipeline output; a running batch need not rebuild the app.
  app.get("/american-english/*", async (c, next) => {
    const pathname = new URL(c.req.url).pathname;
    if (pathname === "/american-english" || pathname === "/american-english/") return next();
    const relative = pathname.slice("/american-english/".length);
    if (!/^(?:(?:index|titles)\.json|lessons\/(?:starter|beginner|intermediate|advanced)-\d{3}\.(?:json|txt|srt))$/.test(relative)) return c.notFound();
    const file = path.resolve("public/american-english", relative);
    try {
      const body = await fs.promises.readFile(file, "utf8");
      return c.body(body, 200, { "Content-Type": relative.endsWith(".json") ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    } catch { return c.notFound(); }
  });
  app.use("*", async (c, next) => {
    await next();
    const requestPath = new URL(c.req.url).pathname;
    if (c.req.path === "/content-revisions.json" || c.req.path === "/article-data/index.json") {
      c.res.headers.set("Cache-Control", "no-cache, must-revalidate");
      return;
    }
    if (c.res.headers.has("Cache-Control")) return;
    if (requestPath === "/shows/index.json") {
      c.res.headers.set("Cache-Control", "no-store");
      return;
    }
    if (requestPath === "/media-cache-sw.js") {
      c.res.headers.set("Cache-Control", "no-cache");
      return;
    }
    if (requestPath.startsWith("/assets/")) {
      c.res.headers.set("Cache-Control", "public, max-age=31536000, immutable");
      return;
    }
    const cacheable =
      /^\/(novel-data|podcast-data|article-data|vocab-data|shows|englishpod|american-english)\//.test(requestPath) &&
      /\.(json|srt|webp|svg)$/i.test(requestPath);
    if (cacheable) {
      c.res.headers.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    }
  });
  app.get("/article-data/*", articleFiles(env.MEDIA_ROOT));
  app.use("*", serveStatic({ root: staticRoot }));
  app.get("*", async (c) => {
    const indexPath = path.join(staticRoot, "index.html");
    if (!fs.existsSync(indexPath)) return c.text("页面还没有构建", 404);
    c.header("Cache-Control", "no-cache");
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
