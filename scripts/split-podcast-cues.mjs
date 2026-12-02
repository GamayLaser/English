import fs from "node:fs";
import path from "node:path";

const root = path.resolve("public/podcast-data/episodes");
const cueRoot = path.resolve("public/podcast-data/cues");
fs.mkdirSync(cueRoot, { recursive: true });
let split = 0;
for (const name of fs.readdirSync(root)) {
  if (!name.endsWith(".json")) continue;
  const file = path.join(root, name);
  const episode = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(episode.cues) || episode.cues.length === 0) continue;
  fs.writeFileSync(path.join(cueRoot, name), JSON.stringify(episode.cues));
  delete episode.cues;
  fs.writeFileSync(file, JSON.stringify(episode));
  split += 1;
}
console.log(`split cues out of ${split} episodes`);
