/**
 * Inject paragraph-level Chinese translations (`zhParagraphs` + `titleZh`) from
 * `../中英对照/{第一卷..第六卷}/*.md` into `public/novel-data/chapters/vol-{1..6}/*.json`.
 *
 * Usage:
 *   node scripts/pipeline/import-novel-bilingual.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "../..");
const BILINGUAL_ROOT = path.resolve(PROJECT_ROOT, "../中英对照");
const CHAPTERS_ROOT = path.join(PROJECT_ROOT, "public/novel-data/chapters");
const VOL_DIRS = ["第一卷", "第二卷", "第三卷", "第四卷", "第五卷", "第六卷"];

function parseBilingualMd(raw) {
  const blocks = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);

  let titleZh = "";
  const body = [];
  for (const block of blocks) {
    if (block.startsWith("#")) {
      const m = /^##\s*第[一二三四五六七八九十]+卷\s*[·・]\s*第[^：:]+[：:]\s*(.+)$/.exec(block);
      if (m) titleZh = m[1].trim();
      continue;
    }
    body.push(block);
  }

  const pairs = [];
  for (let i = 0; i < body.length; i += 2) {
    pairs.push({ en: body[i], zh: body[i + 1] ?? "" });
  }
  return { titleZh, pairs };
}

let updated = 0;
let skipped = 0;

for (let v = 1; v <= 6; v++) {
  const mdDir = path.join(BILINGUAL_ROOT, VOL_DIRS[v - 1]);
  const jsonDir = path.join(CHAPTERS_ROOT, `vol-${v}`);
  if (!fs.existsSync(mdDir) || !fs.existsSync(jsonDir)) continue;

  const mdByNum = new Map();
  for (const name of fs.readdirSync(mdDir)) {
    if (!name.endsWith(".md")) continue;
    const m = /^(\d+)-/.exec(name);
    if (m) mdByNum.set(Number(m[1]), name);
  }

  const jsonFiles = fs.readdirSync(jsonDir).filter((name) => name.endsWith(".json")).sort();
  for (const jf of jsonFiles) {
    const m = /^(\d+)-/.exec(jf);
    const num = m ? Number(m[1]) : -1;
    const mdf = mdByNum.get(num);
    if (!mdf) {
      skipped++;
      continue;
    }

    const jsonPath = path.join(jsonDir, jf);
    const chapter = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const storyParas = (chapter.story || "")
      .trim()
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    const { titleZh, pairs } = parseBilingualMd(fs.readFileSync(path.join(mdDir, mdf), "utf8"));

    if (pairs.length !== storyParas.length) {
      throw new Error(`Paragraph mismatch in vol-${v}/${jf}: json=${storyParas.length} md=${pairs.length}`);
    }

    chapter.zhParagraphs = pairs.map((p) => p.zh);
    if (titleZh) chapter.titleZh = titleZh;
    fs.writeFileSync(jsonPath, JSON.stringify(chapter), "utf8");
    updated++;
  }
}

console.log(`Updated ${updated} chapters with zhParagraphs (skipped ${skipped}).`);
