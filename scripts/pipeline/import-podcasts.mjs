/**
 * Import podcast transcripts (../分集/*.md) and audio (../音频/*.m4a):
 *  - Syncs audio files as 001.m4a .. 120.m4a into local-media/podcasts/ (gitignored)
 *  - Writes lightweight episode JSONs + index.json into public/podcast-data/
 *
 * Usage:
 *   npm run podcasts:import
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const SCRIPT_DIR = path.join(ROOT, "分集");
const AUDIO_DIR = path.join(ROOT, "音频");
const OUT_DATA_DIR = path.resolve(__dirname, "../public/podcast-data");
const OUT_EPISODES_DIR = path.join(OUT_DATA_DIR, "episodes");
const OUT_AUDIO_DIR = path.resolve(__dirname, "../local-media/podcasts");

function countWords(text) {
  return (text.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) ?? []).length;
}

function parseTranscript(raw, fallbackTitle, epNum) {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  let title = fallbackTitle;
  let bodyStart = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const hMatch = /^#\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      title = hMatch[1].replace(/^\d+\s*[·.-]\s*/, "").trim() || fallbackTitle;
      bodyStart = i + 1;
    } else {
      bodyStart = i;
    }
    break;
  }

  const body = lines.slice(bodyStart).join("\n").trim();
  const paragraphs = body
    .split(/\n{2,}/)
    .map((block) =>
      block
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join("\n"),
    )
    .filter(Boolean);

  const wordCount = countWords(body);
  const estimatedMinutes = Math.max(1, Math.round(wordCount / 140));
  return {
    number: epNum,
    title,
    paragraphs,
    wordCount,
    estimatedMinutes,
  };
}

if (!fs.existsSync(SCRIPT_DIR) || !fs.existsSync(AUDIO_DIR)) {
  console.error("Missing 分集 or 音频 directory at", ROOT);
  process.exit(1);
}

fs.rmSync(OUT_DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_EPISODES_DIR, { recursive: true });
fs.mkdirSync(OUT_AUDIO_DIR, { recursive: true });

const audioByNum = new Map();
for (const file of fs.readdirSync(AUDIO_DIR)) {
  if (!file.toLowerCase().endsWith(".m4a")) continue;
  const m = /^P(\d+)-/i.exec(file);
  if (!m) continue;
  audioByNum.set(Number(m[1]), file);
}

const mdFiles = fs
  .readdirSync(SCRIPT_DIR)
  .filter((f) => f.toLowerCase().endsWith(".md"))
  .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

const episodes = [];
let copiedAudio = 0;
let skippedAudio = 0;

for (const file of mdFiles) {
  const numMatch = /^(\d+)/.exec(file);
  if (!numMatch) continue;
  const epNum = Number(numMatch[1]);
  const padded = String(epNum).padStart(3, "0");
  const fallbackTitle = file.replace(/\.md$/i, "").replace(/^\d+\s*/, "").trim();

  const raw = fs.readFileSync(path.join(SCRIPT_DIR, file), "utf8");
  const parsed = parseTranscript(raw, fallbackTitle, epNum);

  const srcAudioName = audioByNum.get(epNum);
  let audioUrl = null;
  let audioSize = 0;

  if (srcAudioName) {
    const srcAudioPath = path.join(AUDIO_DIR, srcAudioName);
    const dstAudioName = `${padded}.m4a`;
    const dstAudioPath = path.join(OUT_AUDIO_DIR, dstAudioName);
    const srcStat = fs.statSync(srcAudioPath);
    audioSize = srcStat.size;

    const alreadySynced =
      fs.existsSync(dstAudioPath) && fs.statSync(dstAudioPath).size === srcStat.size;
    if (alreadySynced) {
      skippedAudio++;
    } else {
      fs.copyFileSync(srcAudioPath, dstAudioPath);
      copiedAudio++;
    }
    audioUrl = `/podcasts/${dstAudioName}`;
  }

  const epData = {
    id: `ep-${padded}`,
    number: epNum,
    title: parsed.title,
    audioUrl,
    wordCount: parsed.wordCount,
    estimatedMinutes: parsed.estimatedMinutes,
    paragraphs: parsed.paragraphs,
  };

  fs.writeFileSync(
    path.join(OUT_EPISODES_DIR, `${padded}.json`),
    JSON.stringify(epData),
    "utf8",
  );

  episodes.push({
    id: epData.id,
    number: epNum,
    title: parsed.title,
    file: `${padded}.json`,
    audioUrl,
    size: audioSize,
    wordCount: parsed.wordCount,
    estimatedMinutes: parsed.estimatedMinutes,
  });
}

episodes.sort((a, b) => a.number - b.number);
fs.writeFileSync(path.join(OUT_DATA_DIR, "index.json"), JSON.stringify({ episodes }), "utf8");

console.log(
  `Imported ${episodes.length} podcast episodes (audio copied=${copiedAudio}, skipped=${skippedAudio}) into ${OUT_DATA_DIR}`,
);
