import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve("public/vocab-data");
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const index = readJson("index.json");
const categories = new Map(index.map((cat) => [cat.id, readJson(`categories/${cat.id}.json`)]));
const all = [...categories.values()].flat();
const BANDS = [["入门", 1, 25], ["基础", 26, 50], ["进阶", 51, 75], ["高阶", 76, 100]];
const mode = (e) => (e.entryType === "sentence" ? "sentence" : /\s/.test(e.word.trim()) ? "phrase" : "word");
const normSentence = (text) => {
  const s = text.normalize("NFKC").toLowerCase().replace(/[\u2018\u2019]/g, "'");
  const q = s.trim().endsWith("?");
  return s.replace(/[^\p{L}\p{N}\s']+/gu, " ").replace(/\s+/g, " ").trim() + (q ? "?" : "");
};

test("index categories have files, matching counts and a theme", () => {
  for (const cat of index) {
    const list = categories.get(cat.id);
    assert.ok(Array.isArray(list), cat.id);
    assert.equal(cat.count, list.length, cat.id);
    assert.ok(cat.theme && cat.themeLabel, `theme missing: ${cat.id}`);
    assert.equal(cat.wordCount + cat.phraseCount + cat.sentenceCount, list.length, cat.id);
    for (const e of list) assert.equal(e.category, cat.id, e.id);
  }
});

test("entry ids are unique and legacy ids never collide with live ids", () => {
  const ids = new Set();
  for (const e of all) {
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`);
    ids.add(e.id);
  }
  for (const e of all) for (const legacy of e.legacyIds || []) assert.ok(!ids.has(legacy) || legacy === e.id, legacy);
});

test("no duplicate sentences after normalisation; words/phrases differ by sense", () => {
  const seen = new Map();
  for (const e of all.filter((x) => mode(x) === "sentence")) {
    const key = normSentence(e.word);
    assert.ok(!seen.has(key), `duplicate sentence: ${e.word} / ${seen.get(key)}`);
    seen.set(key, e.word);
  }
  const senses = new Set();
  for (const e of all.filter((x) => mode(x) !== "sentence")) {
    const key = [e.word.toLowerCase().trim(), (e.pos || "").toLowerCase(), e.definition.toLowerCase().trim()].join("|");
    assert.ok(!senses.has(key), `duplicate entry: ${key}`);
    senses.add(key);
  }
});

test("every entry has an integer difficultyScore 1..100 with a consistent band", () => {
  for (const e of all) {
    assert.ok(Number.isInteger(e.difficultyScore) && e.difficultyScore >= 1 && e.difficultyScore <= 100, e.id);
    const band = BANDS.find(([, min, max]) => e.difficultyScore >= min && e.difficultyScore <= max);
    assert.equal(e.difficultyBand, band[0], e.id);
  }
});

test("sentences keep Chinese translations and a known scene", () => {
  const sentenceCat = index.find((cat) => cat.group === "sentence");
  for (const e of categories.get(sentenceCat.id)) {
    assert.ok(e.sentenceZh && /[\u4e00-\u9fff]/.test(e.sentenceZh), `missing zh ${e.id}`);
    assert.ok(sentenceCat.scenes.includes(e.topic), `unknown scene ${e.topic}`);
  }
});

test("catalog and matcher index are in sync with category files", () => {
  const catalog = readJson("catalog.json");
  const matcher = readJson("matcher-index.json");
  const expected = index.filter((cat) => cat.group !== "sentence").flatMap((cat) => categories.get(cat.id));
  assert.equal(catalog.length, expected.length);
  assert.equal(matcher.length, expected.length);
  const byId = new Map(expected.map((e) => [e.id, e]));
  for (const e of catalog) assert.deepEqual(e, byId.get(e.id));
  for (const m of matcher) {
    const e = byId.get(m.id);
    assert.ok(e, m.id);
    assert.equal(m.word, e.word);
    assert.equal(m.difficultyScore, e.difficultyScore);
  }
});
