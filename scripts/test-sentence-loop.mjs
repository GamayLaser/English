import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loopEndThreshold, shouldRestartSentenceLoop, LOOP_END_GUARD_SEC } from "../src/features/media/sentenceLoop.ts";

test("loop restarts slightly before the cue end so the next cue's onset never leaks", () => {
  assert.equal(shouldRestartSentenceLoop(3.0, 1, 3.2), false);
  assert.equal(shouldRestartSentenceLoop(3.2 - LOOP_END_GUARD_SEC, 1, 3.2), true);
  assert.ok(loopEndThreshold(1, 3.2, 1.5) < loopEndThreshold(1, 3.2, 1));
});

test("very short cues are not shortened", () => {
  assert.equal(loopEndThreshold(1, 1.1), 1.1);
  assert.equal(shouldRestartSentenceLoop(1.05, 1, 1.1), false);
});

test("every sentence-loop player uses the shared frame-accurate check", () => {
  for (const page of ["src/pages/PodcastsPage.tsx", "src/pages/ShowsPage.tsx", "src/pages/AmericanEnglishPage.tsx"]) {
    const src = fs.readFileSync(page, "utf8");
    assert.match(src, /shouldRestartSentenceLoop\(/, page);
    assert.match(src, /requestAnimationFrame/, page);
  }
});
