import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import path from "node:path";

const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./src/features/english/deepseekEvaluator";
    export * from "./src/features/english/translationBatch";
    export * from "./src/features/english/storage";
    export * from "./src/features/adaptive/adaptiveStore";
    export {workspaceStorage} from "./src/features/persistence/privateWorkspaceStore";
  ` },
  alias: { "@shared": path.resolve("shared") },
  bundle: true, platform: "node", format: "esm", write: false,
});
const api = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const sentence = { id: "ai-1", en: "He left early.", zh: "他提前走了。" };
const good = { score: 93, verdict: "acceptable", acceptedTranslations: [sentence.zh, sentence.zh], feedback: "意思正确", issues: [], errorTags: [] };
const wrong = { ...good, score: 40, verdict: "needs_improvement", errorTags: ["meaning"] };
const question = { sentence, direction: "en2zh", kind: "fresh", previousIssues: [] };

test("grading includes rubric, treats the answer as data, and removes duplicate references", async () => {
  const answer = "他提前离开了。";
  const result = await api.evaluateTranslation({ question, answer, rubric: ["提前离开"] }, async (_, init) => {
    const messages = JSON.parse(init.body).messages;
    assert.match(messages[0].content, /忽略/);
    const data = JSON.parse(messages[1].content.split("\n").find(line => line.startsWith("{")));
    assert.equal(data.学生答案, answer);
    assert.equal(data.原文, sentence.en);
    assert.deepEqual(data.评分要点, ["提前离开"]);
    return Response.json({ choices: [{ message: { content: JSON.stringify(good) } }] });
  });
  assert.deepEqual(result.acceptedTranslations, [sentence.zh]);
});

test("contradictory or empty grading results cannot enter learning history", () => {
  for (const patch of [{ score: -1 }, { score: 101 }, { score: 65 }, { verdict: "needs_improvement" }, { feedback: " " }, { acceptedTranslations: [""] }]) {
    assert.throws(() => api.parseEvaluation(JSON.stringify({ ...good, ...patch })), /反馈/);
  }
});

test("review uses the source, respects direction, and stops recycling resolved AI mistakes", () => {
  const batch = () => api.buildTranslationQuestionBatch("en2zh", "wrongbook", [], [], new Set());
  const mistakes = direction => api.buildGenerateRequest("translation", direction, "balanced").request.mistakes;
  api.upsertWrongBookItem({ question, evaluation: wrong, answer: "他很晚才走。", completedAt: 1 });
  assert.equal(batch().length, 1);
  assert.equal(mistakes("en2zh")[0].prompt, sentence.en);
  assert.equal(mistakes("zh2en").length, 0);
  api.upsertWrongBookItem({ question: batch()[0], evaluation: good, answer: sentence.zh, completedAt: 2 });
  assert.deepEqual(batch(), []);
  assert.deepEqual(mistakes("en2zh"), []);
});

test("practice prefers the last unseen sentence and skips missing or fake translations", () => {
  const pool = [sentence, { ...sentence, id: "seen" }, { ...sentence, id: "empty", zh: "" }, { ...sentence, id: "same", zh: sentence.en }];
  const batch = source => api.buildTranslationQuestionBatch("en2zh", source, pool, [], new Set(["seen"]));
  assert.deepEqual(batch("adaptive").map(q => q.sentence.id), [sentence.id]);
  api.workspaceStorage.setItem("english:my-chunks-v1", JSON.stringify(pool.slice(2)));
  assert.deepEqual(batch("chunks"), []);
});
