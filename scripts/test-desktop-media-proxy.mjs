import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const {
  parseMediaKey,
  resolveLocal,
  startMediaFrontDoor,
  cacheFromOrigin,
} = require(path.join(root, "desktop/electron/media-proxy.cjs"));

test("parseMediaKey accepts media paths and rejects traversal / non-media", () => {
  assert.equal(parseMediaKey("/api/media/cards/foo.webp").key, "cards/foo.webp");
  assert.equal(parseMediaKey("/api/media/englishpod/englishpod-dialogue-0001.mp3").ext, "mp3");
  assert.equal(parseMediaKey("/api/media/../etc/passwd").invalid, true);
  assert.equal(parseMediaKey("/api/media/cards/../../etc/passwd.webp").invalid, true);
  assert.equal(parseMediaKey("/api/media/cards/foo.txt").invalid, true);
  assert.equal(parseMediaKey("/api/media/secret/key.webp").invalid, true);
  assert.equal(parseMediaKey("/api/health"), null);
});

test("resolveLocal finds staged card and novel audio", async () => {
  const mediaRoot = path.join(root, "local-media");
  const card = await resolveLocal(mediaRoot, "cards/supp-core-0001-action.webp");
  assert.ok(card && card.size > 0);
  const novel = await resolveLocal(mediaRoot, "novels/vol-1/001-The-Red-Bike.mp3");
  assert.ok(novel && novel.size > 0);
  const missing = await resolveLocal(mediaRoot, "englishpod/englishpod-dialogue-0001.mp3");
  assert.equal(missing, null);
});

function request(port, urlPath, { method = "GET", headers = {}, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, path: urlPath, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error("request timeout")));
    req.end();
  });
}

test("front door: local hit, origin cache, range, 404, traversal rejected", async (t) => {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), "cadence-media-"));
  // Seed with cards + novel from staged media (copy one card + novel to keep tmp small for cache tests)
  const staged = path.join(root, "local-media");
  await fs.promises.mkdir(path.join(tmp, "cards"), { recursive: true });
  await fs.promises.mkdir(path.join(tmp, "novels/vol-1"), { recursive: true });
  await fs.promises.copyFile(
    path.join(staged, "cards/supp-core-0001-action.webp"),
    path.join(tmp, "cards/supp-core-0001-action.webp"),
  );
  await fs.promises.copyFile(
    path.join(staged, "novels/vol-1/001-The-Red-Bike.mp3"),
    path.join(tmp, "novels/vol-1/001-The-Red-Bike.mp3"),
  );

  // Tiny upstream that only answers /
  const upstream = http.createServer((req, res) => {
    if ((req.url || "").split("?")[0] === "/") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
      return;
    }
    res.writeHead(404);
    res.end("no");
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const upstreamPort = upstream.address().port;

  const front = await startMediaFrontDoor({
    mediaRoot: tmp,
    originBase: "https://riverains.top",
    upstreamPort,
    listenHost: "127.0.0.1",
    listenPort: 0,
  });
  const port = front.address().port;

  t.after(async () => {
    await new Promise((r) => front.close(r));
    await new Promise((r) => upstream.close(r));
    await fs.promises.rm(tmp, { recursive: true, force: true });
  });

  const home = await request(port, "/");
  assert.equal(home.status, 200);

  const card = await request(port, "/api/media/cards/supp-core-0001-action.webp", { method: "HEAD" });
  assert.equal(card.status, 200);
  assert.match(card.headers["content-type"] || "", /image\/webp/);
  assert.equal(card.headers["x-cadence-media"], "local");

  const novel = await request(port, "/api/media/novels/vol-1/001-The-Red-Bike.mp3", {
    headers: { Range: "bytes=0-1023" },
  });
  assert.equal(novel.status, 206);
  assert.equal(novel.headers["x-cadence-media"], "local");
  assert.ok((novel.headers["content-range"] || "").startsWith("bytes 0-1023/"));
  assert.equal(novel.body.length, 1024);

  // Origin fetch + cache (englishpod not in tmp)
  const ep1 = await request(port, "/api/media/englishpod/englishpod-dialogue-0001.mp3", {
    headers: { Range: "bytes=0-2047" },
  });
  assert.equal(ep1.status, 206, "first englishpod should be origin-cache then 206");
  assert.equal(ep1.headers["x-cadence-media"], "origin-cache");
  assert.equal(ep1.body.length, 2048);
  assert.ok(fs.existsSync(path.join(tmp, "englishpod/englishpod-dialogue-0001.mp3")));

  const ep2 = await request(port, "/api/media/englishpod/englishpod-dialogue-0001.mp3", {
    method: "HEAD",
  });
  assert.equal(ep2.status, 200);
  assert.equal(ep2.headers["x-cadence-media"], "local", "second request is local cache hit");

  const missing = await request(port, "/api/media/englishpod/does-not-exist-9999.mp3");
  assert.equal(missing.status, 404);

  const trav = await request(port, "/api/media/cards/../../etc/passwd.webp");
  assert.equal(trav.status, 400);

  const openProxy = await request(port, "/api/media/http://evil.example/x.mp3");
  assert.equal(openProxy.status, 400);
});
