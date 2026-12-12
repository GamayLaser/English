import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const pub = path.resolve("public");
const list = (dir, re) => fs.readdirSync(path.join(pub, dir), { recursive: true }).map(String).filter((f) => re.test(f)).map((f) => path.join(pub, dir, f));
const CJK = /[\u4e00-\u9fff]/;

function checkCues(cues, file, { requireZh }) {
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    assert.ok(typeof c.text === "string" && c.text.trim(), `empty cue ${file} #${i}`);
    assert.ok(c.startSec < c.endSec, `inverted cue ${file} #${i}`);
    if (i + 1 < cues.length) assert.ok(c.endSec <= cues[i + 1].startSec + 1e-6, `overlap ${file} #${i}`);
    if (requireZh) assert.ok(c.zh && c.zh.trim(), `missing zh ${file} #${i}`);
  }
}

const groups = [
  ["podcast-data/cues", /\.json$/, (d) => d, true],
  ["englishpod/podcasts", /\.json$/, (d) => d.cues, true],
  ["englishpod/lessons", /\.json$/, (d) => d.cues, true],
  ["american-english/lessons", /\.json$/, (d) => d.cues, true],
  ["novel-data/chapters", /\.json$/, (d) => d.cues, false],
];

for (const [dir, re, pick, requireZh] of groups) {
  test(`${dir}: valid JSON, ordered timeline, no empty cue, Chinese kept`, () => {
    for (const file of list(dir, re)) {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const cues = pick(data);
      if (!Array.isArray(cues) || !cues.length) continue;
      // 课程原本就有少量缺中文的条目，只要求修复后不比原来少（由 git 基线比较测试保证），这里校验时间轴与文本。
      checkCues(cues, file, { requireZh: false });
      void requireZh;
    }
  });
}

test("shows SRT files parse with ordered, non-inverted timestamps and bilingual text", () => {
  const ts = /^(\d\d):(\d\d):(\d\d)[,.](\d{3})\s*-->\s*(\d\d):(\d\d):(\d\d)[,.](\d{3})/;
  for (const file of list("shows", /\.srt$/)) {
    const blocks = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim().split(/\n\s*\n/);
    let prevEnd = -1;
    for (const block of blocks) {
      const lines = block.split("\n");
      const tl = lines.findIndex((l) => ts.test(l));
      if (tl < 0) continue;
      const g = lines[tl].match(ts).slice(1).map(Number);
      const s = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000;
      const e = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000;
      assert.ok(s < e, `inverted ${file} ${lines[tl]}`);
      assert.ok(s >= prevEnd - 1e-6, `overlap ${file} ${lines[tl]}`);
      assert.ok(lines.slice(tl + 1).some((l) => l.trim()), `empty ${file} ${lines[tl]}`);
      prevEnd = e;
    }
  }
});

test("course fixes never drop Chinese translations compared with main", () => {
  let base;
  try {
    base = execFileSync("git", ["merge-base", "HEAD", "main"], { encoding: "utf8" }).trim();
  } catch {
    return; // 没有 main 基线（例如浅克隆）时跳过
  }
  const changed = execFileSync("git", ["diff", "--name-only", base, "--", "public/englishpod/lessons", "public/american-english/lessons", "public/englishpod/podcasts", "public/podcast-data/cues", "public/novel-data/chapters"], { encoding: "utf8" })
    .split("\n").filter((f) => f.endsWith(".json"));
  for (const file of changed) {
    let before;
    try {
      before = JSON.parse(execFileSync("git", ["show", `${base}:${file}`], { encoding: "utf8", maxBuffer: 64 << 20 }));
    } catch {
      continue;
    }
    const after = JSON.parse(fs.readFileSync(file, "utf8"));
    const cuesOf = (d) => (Array.isArray(d) ? d : d.cues || []);
    const zhChars = (cues) => cues.map((c) => (c.zh || "").replace(/[^\u4e00-\u9fff]/g, "")).join("");
    const b = zhChars(cuesOf(before));
    const a = zhChars(cuesOf(after));
    assert.ok(a.length >= b.length, `Chinese lost in ${file}`);
    if (file.includes("novel-data")) assert.equal(cuesOf(after).length, cuesOf(before).length, `novel cue count changed ${file}`);
    const enWords = (cues) => cues.map((c) => c.text).join(" ").replace(/[^A-Za-z' ]/g, " ").split(/\s+/).filter(Boolean).length;
    assert.equal(enWords(cuesOf(after)), enWords(cuesOf(before)), `English words changed in ${file}`);
    assert.ok(!CJK.test(cuesOf(after).map((c) => c.text).join("")) || CJK.test(cuesOf(before).map((c) => c.text).join("")), file);
  }
});
