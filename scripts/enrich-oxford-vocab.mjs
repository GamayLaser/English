import fs from "node:fs";
import path from "node:path";

const root = path.resolve("public/vocab-data");
const cachePath = path.resolve("scripts/data/vocab-enrichment-cache.json");
const index = JSON.parse(fs.readFileSync(path.join(root, "index.json"), "utf8"));
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, "utf8")) : {};
const oxfordDef = /^Oxford\b/i;

function lookupTerm(word) {
  return word
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(sth|sb|somebody|something|oneself)\b/gi, " ")
    .replace(/[^a-zA-Z'\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function define(term) {
  const key = term.toLowerCase();
  if (cache[key]?.definition || cache[key]?.example || cache[key]?.missing) return cache[key];
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(key)}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const response = await fetch(url);
      if (response.status === 404) {
        cache[key] = { definition: "", example: "", missing: true };
        return cache[key];
      }
      if (response.status === 429 || response.status >= 500) {
        await sleep(1500 * (attempt + 1));
        continue;
      }
      if (!response.ok) return { definition: "", example: "" };
      const payload = await response.json();
      const entry = Array.isArray(payload) ? payload[0] : null;
      let definition = "";
      let example = "";
      for (const meaning of entry?.meanings ?? []) {
        for (const item of meaning.definitions ?? []) {
          if (!definition && item.definition && !oxfordDef.test(item.definition)) definition = item.definition.trim();
          if (!example && item.example) example = item.example.trim();
          if (definition && example) break;
        }
        if (definition && example) break;
      }
      cache[key] = { definition, example };
      return cache[key];
    } catch {
      await sleep(800 * (attempt + 1));
    }
  }
  return { definition: "", example: "" };
}

const files = index.filter((cat) => cat.group !== "sentence").map((cat) => path.join(root, "categories", `${cat.id}.json`));
let pending = 0;
let emptySentences = 0;
for (const file of files) {
  for (const entry of JSON.parse(fs.readFileSync(file, "utf8"))) {
    if (oxfordDef.test(String(entry.definition ?? "")) || !String(entry.definition ?? "").trim()) pending++;
    if (!String(entry.sentence ?? "").trim()) emptySentences++;
  }
}
console.log(`needs definition ${pending}, empty sentences ${emptySentences}`);

const queue = [];
for (const file of files) {
  for (const entry of JSON.parse(fs.readFileSync(file, "utf8"))) {
    const needsDef = oxfordDef.test(String(entry.definition ?? "")) || !String(entry.definition ?? "").trim();
    const needsSentence = !String(entry.sentence ?? "").trim();
    if (!needsDef && !needsSentence) continue;
    const term = lookupTerm(entry.word);
    if (!term) continue;
    queue.push(term);
    const head = term.split(" ").find((part) => part.length > 2 && !["the", "and", "for", "with", "from"].includes(part.toLowerCase()));
    if (head && head.toLowerCase() !== term.toLowerCase()) queue.push(head);
  }
}
const unique = [...new Set(queue.map((term) => term.toLowerCase()))];
console.log(`looking up ${unique.length} terms`);

let cursor = 0;
async function worker() {
  while (cursor < unique.length) {
    const term = unique[cursor++];
    if (cache[term]?.definition || cache[term]?.example || cache[term]?.missing) continue;
    await define(term);
    await sleep(180);
    if (cursor % 40 === 0) {
      fs.mkdirSync(path.dirname(cachePath), { recursive: true });
      fs.writeFileSync(cachePath, JSON.stringify(cache));
      console.log(`cached ${cursor}/${unique.length}`);
    }
  }
}
await Promise.all(Array.from({ length: 2 }, () => worker()));
fs.mkdirSync(path.dirname(cachePath), { recursive: true });
fs.writeFileSync(cachePath, JSON.stringify(cache));

let filledDef = 0;
let filledSentence = 0;
let stillMissing = 0;
for (const file of files) {
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  let changed = false;
  for (const entry of list) {
    const term = lookupTerm(entry.word).toLowerCase();
    const head = term.split(" ").find((part) => part.length > 2 && !["the", "and", "for", "with", "from"].includes(part));
    const found = (cache[term]?.definition || cache[term]?.example ? cache[term] : cache[head ?? ""] ) ?? { definition: "", example: "" };
    if ((oxfordDef.test(String(entry.definition ?? "")) || !String(entry.definition ?? "").trim()) && found.definition) {
      entry.definition = found.definition.replace(/\s+/g, " ").slice(0, 280);
      filledDef++;
      changed = true;
    } else if (oxfordDef.test(String(entry.definition ?? "")) || !String(entry.definition ?? "").trim()) {
      stillMissing++;
    }
    if (!String(entry.sentence ?? "").trim() && found.example) {
      entry.sentence = found.example.replace(/\s+/g, " ").slice(0, 320);
      filledSentence++;
      changed = true;
    }
  }
  if (changed) fs.writeFileSync(file, JSON.stringify(list));
}
console.log(`filled definitions ${filledDef}, examples ${filledSentence}, still missing definitions ${stillMissing}`);
