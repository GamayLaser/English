import fs from "node:fs";
import path from "node:path";

const root = path.resolve("public/vocab-data");
const index = JSON.parse(fs.readFileSync(path.join(root, "index.json"), "utf8"));
const entries = [];
for (const category of index) {
  if (!category.count || category.group === "sentence") continue;
  const file = path.join(root, "categories", `${category.id}.json`);
  if (!fs.existsSync(file)) continue;
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  if (Array.isArray(list)) entries.push(...list);
}
const out = path.join(root, "catalog.json");
fs.writeFileSync(out, JSON.stringify(entries));
const matcherEntries = entries.map((e) => ({
  id: e.id,
  category: e.category,
  word: e.word,
  definition: e.definition,
  ...(typeof e.difficultyScore === "number" ? { difficultyScore: e.difficultyScore } : {}),
  ...(e.entryType ? { entryType: e.entryType } : {}),
  ...(e.imageId && e.imageId !== e.id ? { imageId: e.imageId } : {}),
}));
const matcherOut = path.join(root, "matcher-index.json");
fs.writeFileSync(matcherOut, JSON.stringify(matcherEntries));
console.log(
  `catalog ${entries.length} entries (${fs.statSync(out).size} bytes), matcher-index (${fs.statSync(matcherOut).size} bytes)`,
);
