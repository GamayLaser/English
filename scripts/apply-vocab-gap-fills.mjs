import fs from "node:fs";
import path from "node:path";

const root = path.resolve("public/vocab-data");
const fills = JSON.parse(fs.readFileSync(path.resolve("scripts/data/vocab-gap-fills.json"), "utf8"));
const index = JSON.parse(fs.readFileSync(path.join(root, "index.json"), "utf8"));

function keyOf(word) {
  return String(word).toLowerCase().replace(/[.…]+$/u, "").trim();
}

const byWord = new Map(Object.entries(fills).map(([word, fill]) => [keyOf(word), fill]));
let sentences = 0;
let definitions = 0;
const unused = new Set(byWord.keys());

for (const cat of index.filter((item) => item.group !== "sentence")) {
  const file = path.join(root, "categories", `${cat.id}.json`);
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  let changed = false;
  for (const entry of list) {
    const fill = byWord.get(keyOf(entry.word));
    if (!fill) continue;
    unused.delete(keyOf(entry.word));
    if (fill.definition && entry.definition !== fill.definition) {
      entry.definition = fill.definition;
      definitions++;
      changed = true;
    }
    if (!String(entry.sentence ?? "").trim() && fill.sentence) {
      entry.sentence = fill.sentence;
      sentences++;
      changed = true;
    }
  }
  if (changed) fs.writeFileSync(file, JSON.stringify(list));
}

console.log({ sentences, definitions, unused: [...unused] });
