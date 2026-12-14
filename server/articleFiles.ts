import { serveStatic } from "@hono/node-server/serve-static";
import type { MiddlewareHandler } from "hono";

// This directory survives web deployments. Only public, revisioned article files are exposed.
export function articleFiles(root: string): MiddlewareHandler {
  const files = serveStatic({
    root,
    rewriteRequestPath: (pathname, c) => pathname === "/article-data/index.json"
      ? "articles/index.json"
      : "articles/" + c.req.query("v") + "/" + pathname.slice("/article-data/".length),
  });
  return async (c, next) => {
    const path = new URL(c.req.url).pathname;
    if (path === "/article-data/index.json") return files(c, next);
    if (!/^\/article-data\/(?:articles\/ART\d{4,}\.json|audio\/ART\d{4,}\.mp3)$/.test(path) ||
        !/^[a-f0-9]{16}$/.test(c.req.query("v") ?? "")) return c.notFound();
    return files(c, async () => { c.res = await c.notFound(); });
  };
}
