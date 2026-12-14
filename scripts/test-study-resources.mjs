import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { build } from "esbuild";

test("English searches handle phone punctuation, mixed case, whitespace and full-width input", async () => {
  const result = await build({entryPoints:["src/components/ui/searchText.ts"],format:"esm",write:false});
  const { searchText } = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
  assert.equal(searchText("  I’M   in Debt "), searchText("I'm in debt"));
  assert.equal(searchText("第０１４课"), "第014课");
  assert.equal(searchText("Ｓ０１Ｅ０５"), "s01e05");
  assert.equal(searchText("well‑known"), "well-known");
});

function studyWorker() {
  const origin = "https://study.example";
  const entries = new Map();
  const cache = {
    match: async req => entries.get(req.url)?.clone(),
    put: async (req,res) => entries.set(req.url,res),
    keys: async () => [...entries.keys()],
    delete: async key => entries.delete(key),
  };
  const handlers = {};
  let offline = false;
  const context = vm.createContext({
    self:{location:{origin},addEventListener:(name,fn)=>{handlers[name]=fn;}},
    URL, Response, Request, caches:{open:async()=>cache},
    fetch:async () => {
      if (offline) throw new Error("offline");
      return Response.json({id:42});
    },
  });
  vm.runInContext(readFileSync("public/media-cache-sw.js","utf8"),context);
  return {
    offline:()=>{offline=true;},
    async request(path,method="GET") {
      const tasks=[];
      let response;
      handlers.fetch({request:new Request(new URL(path,origin),{method}),waitUntil:p=>tasks.push(p),respondWith:p=>{response=p;}});
      await Promise.all(tasks);
      return response;
    },
  };
}

test("a read chapter remains available on a network failure", async () => {
  const w = studyWorker();
  const path = "/novel-data/chapters/volume-1.json?v=2";
  assert.deepEqual(await (await w.request(path)).json(),{id:42});
  w.offline();
  assert.deepEqual(await (await w.request(path)).json(),{id:42});
});

test("the study cache ignores accounts, foreign origins, non-version parameters and writes", async () => {
  const w = studyWorker();
  for (const path of ["/api/user.json","https://elsewhere.example/vocab-data/index.json","/shows/script.vtt?signature=test"]) {
    assert.equal(await w.request(path),undefined);
  }
  assert.equal(await w.request("/vocab-data/index.json","POST"),undefined);
});
