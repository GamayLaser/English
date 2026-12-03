/**
 * Batch-translate remaining Daily English Talk podcast episodes into natural, idiomatic Chinese
 * using any OpenAI-compatible Chat Completions endpoint (e.g. DeepSeek, OpenAI, OpenRouter).
 *
 * Updates `public/podcast-data/cues/<ep>.json` (setting `cue.zh`) and
 * `public/podcast-data/episodes/<ep>.json` (setting `titleZh` & `zhParagraphs`).
 * Skips episodes whose cues already have `.zh`.
 *
 * Usage:
 *   DEEPSEEK_API_KEY=sk-... node scripts/pipeline/translate-podcasts-llm.mjs --from 11 --to 120
 *
 * Optional env:
 *   LLM_BASE_URL=https://api.deepseek.com/v1
 *   LLM_MODEL=deepseek-chat
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "../..");
const CUES_DIR = path.join(PROJECT_ROOT, "public/podcast-data/cues");
const EPS_DIR = path.join(PROJECT_ROOT, "public/podcast-data/episodes");

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const fromEp = Number(getArg("--from", "11"));
const toEp = Number(getArg("--to", "120"));
const chunkSize = Number(getArg("--chunk", "120"));
const force = args.includes("--force");
const apiKey = process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || "";
const baseUrl = (process.env.LLM_BASE_URL || (process.env.DEEPSEEK_API_KEY ? "https://api.deepseek.com/v1" : "https://api.openai.com/v1")).replace(/\/+$/, "");
const model = process.env.LLM_MODEL || process.env.DEEPSEEK_MODEL || "deepseek-chat";

if (!apiKey) {
  console.error("Missing API key. Set DEEPSEEK_API_KEY or OPENAI_API_KEY and retry.");
  process.exit(1);
}

const SYSTEM_PROMPT = `你是一位资深的英语教学播客双语主编与译者，正在为《Daily English Talk》英语精听播客制作中英对照讲义。
要求：
1. 语言地道、自然、精准，贴合口语对话语境，杜绝生硬机翻腔。
2. 主播人名 Emma 译为“艾玛”，Jack 译为“杰克”，节目名 Daily English Talk 可译为“《每日英语漫谈》”。
3. 输出严格 JSON 对象：{"titleZh": "...", "items": [{"id": "...", "zh": "..."}]}。仅在 include_title=true 时给出 titleZh，否则置为空串。
4. 必须为输入的每一条 id 提供单行精准中文译文，绝不遗漏、合并或改写 id。`;

async function chatJson(userPrompt) {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error("Empty LLM response");
  return JSON.parse(content);
}

for (let epNum = fromEp; epNum <= toEp; epNum++) {
  const stem = String(epNum).padStart(3, "0");
  const cuesPath = path.join(CUES_DIR, `${stem}.json`);
  const epPath = path.join(EPS_DIR, `${stem}.json`);
  if (!fs.existsSync(cuesPath) || !fs.existsSync(epPath)) continue;

  const cues = JSON.parse(fs.readFileSync(cuesPath, "utf8"));
  const ep = JSON.parse(fs.readFileSync(epPath, "utf8"));
  if (!force && cues.length > 0 && cues.every((c) => typeof c.zh === "string" && c.zh.trim())) {
    console.log(`[skip] EP ${stem} already translated (${cues.length} cues)`);
    continue;
  }

  let titleZh = ep.titleZh || "";
  const zhMap = new Map();

  for (let start = 0; start < cues.length; start += chunkSize) {
    const slice = cues.slice(start, start + chunkSize);
    const before = cues.slice(Math.max(0, start - 3), start).map((c) => `[${c.id}] ${c.text}`).join("\n");
    const after = cues.slice(start + chunkSize, Math.min(cues.length, start + chunkSize + 3)).map((c) => `[${c.id}] ${c.text}`).join("\n");
    const body = slice.map((c) => `[${c.id}] ${c.text}`).join("\n");
    const includeTitle = start === 0 && !titleZh;

    const prompt =
      `Translate podcast EP ${stem} "${ep.title}" (${slice.length} cues). include_title=${includeTitle}.\n\n` +
      (before ? `Context before (DO NOT output):\n${before}\n\n` : "") +
      `Target cues:\n${body}\n\n` +
      (after ? `Context after (DO NOT output):\n${after}\n` : "");

    const parsed = await chatJson(prompt);
    if (includeTitle && parsed.titleZh) titleZh = String(parsed.titleZh).trim();
    for (const item of parsed.items || []) {
      const zh = String(item?.zh || "").replace(/[\r\n]+/g, " ").trim();
      if (item?.id && zh) zhMap.set(item.id, zh);
    }

    const missing = slice.filter((c) => !zhMap.has(c.id));
    if (missing.length) {
      const retryParsed = await chatJson(
        `Missing translations for ${missing.length} cues. Return JSON {"items":[{"id":"...","zh":"..."}]} ONLY for:\n` +
          missing.map((c) => `[${c.id}] ${c.text}`).join("\n"),
      );
      for (const item of retryParsed.items || []) {
        const zh = String(item?.zh || "").replace(/[\r\n]+/g, " ").trim();
        if (item?.id && zh) zhMap.set(item.id, zh);
      }
    }
  }

  const byPara = new Map();
  for (const cue of cues) {
    const zh = zhMap.get(cue.id);
    if (!zh) throw new Error(`EP ${stem} missing cue ${cue.id}`);
    cue.zh = zh;
    if (!byPara.has(cue.paragraphIndex)) byPara.set(cue.paragraphIndex, []);
    byPara.get(cue.paragraphIndex).push(zh);
  }

  fs.writeFileSync(cuesPath, JSON.stringify(cues), "utf8");
  ep.zhParagraphs = ep.paragraphs.map((_, idx) => (byPara.get(idx) || []).join("\n"));
  if (titleZh) ep.titleZh = titleZh;
  fs.writeFileSync(epPath, JSON.stringify(ep), "utf8");
  console.log(`[done] EP ${stem}: ${cues.length} cues (titleZh=${titleZh})`);
}
