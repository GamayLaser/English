import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

const result = await build({
  entryPoints: ["src/app/navigation.tsx"],
  alias: { "@shared": path.resolve("shared") },
  bundle: true, platform: "node", format: "esm", jsx: "automatic", write: false,
});
const { navigationFor } = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
const labels = groups => groups.map(group => group.title);
const links = groups => groups.flatMap(group => group.items.map(item => item.to));
const member = { role: "member", allowedMenus: [] };

test("mobile groups cover all desktop links once, including daily articles and courses in media", () => {
  const { desktop, mobile } = navigationFor(member, false);
  assert.deepEqual(labels(desktop), ["今日", "词句", "视听", "练习", "我的"]);
  assert.deepEqual(labels(mobile), ["今日", "词句", "视听", "练习", "我的"]);
  assert.deepEqual(links([mobile[2]]), ["/articles", "/shows", "/reading", "/podcasts", "/american-english", "/englishpod", "/voa"]);
  assert.deepEqual(links(mobile).sort(), links(desktop).sort());
  assert.deepEqual(links([mobile[4]]), ["/chunks", "/wrongbook", "/reports", "/preferences"]);
});

test("a restricted account sees only granted learning links and no empty sections", () => {
  const { mobile } = navigationFor({ ...member, allowedMenus: ["american-english", "writing"] }, false);
  assert.deepEqual(labels(mobile), ["今日", "视听", "练习", "我的"]);
  assert.deepEqual(links(mobile), ["/today", "/review", "/american-english", "/writing", "/chunks", "/wrongbook", "/reports", "/preferences"]);
  assert.deepEqual(labels(navigationFor({ ...member, allowedMenus: ["cards"] }, false).mobile), ["今日", "词句", "我的"]);
});

test("personal links respect platform and role independently", () => {
  for (const android of [true, false]) for (const role of ["admin", "member"]) {
    const { mobile } = navigationFor({ ...member, role }, android);
    const personal = links([mobile.at(-1)]);
    assert.equal(personal.includes("/downloads"), android);
    assert.equal(personal.includes("/updates"), android);
    assert.equal(personal.includes("/admin"), role === "admin");
  }
});
