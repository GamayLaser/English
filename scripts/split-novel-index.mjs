import fs from "node:fs";
import path from "node:path";

const root = path.resolve("public/novel-data");
const indexPath = path.join(root, "index.json");
const data = JSON.parse(fs.readFileSync(indexPath, "utf8"));
if (!Array.isArray(data.volumes)) throw new Error("novel index has no volumes");
if (data.volumes.every((volume) => volume.file && !volume.chapters)) {
  console.log("novel index is already split");
  process.exit(0);
}
fs.mkdirSync(path.join(root, "volumes"), { recursive: true });
const manifest = {
  volumes: data.volumes.map((volume) => {
    const id = String(volume.id || "volume").replace(/[^\w.-]+/g, "-");
    const file = `volumes/${id}.json`;
    fs.writeFileSync(path.join(root, file), JSON.stringify({
      id: volume.id,
      name: volume.name,
      chapters: volume.chapters ?? [],
    }));
    return {
      id: volume.id,
      name: volume.name,
      file,
      chapterCount: (volume.chapters ?? []).length,
    };
  }),
};
fs.writeFileSync(indexPath, JSON.stringify(manifest));
console.log(`split ${manifest.volumes.length} volumes, index is now ${fs.statSync(indexPath).size} bytes`);
