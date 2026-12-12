# 词库清洗与课程时间轴修复（feat/data-vocab-alignment）

全部用本地确定性脚本完成，没有调用任何 AI 接口，可重复运行、可审计。

## 词库：`python3 scripts/vocab-clean-and-score.py` 然后 `npm run vocab:catalog`

- 去重：句子按 NFKC、大小写、空白、引号、标点规范化后比较；问句（结尾 ?）和陈述句分开（例如 Okay? 和 Okay. 意思不同）。
  合并时保留信息更完整的一条（有真人音频、中文更长的优先），被合并条目的 id 写进 `legacyIds`，原文写进 `aliases`，空字段互补，中文和音频字段都不丢。
  单词和词组要词形、词性、释义都一样才算重复。同形异义（cook v. 和 cook n.、mouse 动物和鼠标）是不同义项，保留。
- 分类：每个分类在 `index.json` 带上 `theme/themeLabel/themeOrder`，一共 11 个主题，加上 `wordCount/phraseCount/sentenceCount/difficultyAvg`。
  前端只列出当前模式（单词或词组）下有内容的分类。`linking-adverbs`（5 个词）并进了 `time-frequency`。
  牛津分级词表以前不在下拉菜单里，现在归到“核心词表 · 牛津分级”。
  情景句子按原书章节标题（`definition`）的规则表重新分成 16 个场景，原章节标题的简体写进 `subtopic`。
- 难度分 `difficultyScore`（1–100）和 `difficultyBand`（入门 1–25 / 基础 26–50 / 进阶 51–75 / 高阶 76–100）：
  - 单词：0.7×词频分（站内课程语料 Zipf，存在 `scripts/data/word-zipf.json`），再加词长、音节和词缀复杂度；牛津分级词再和 CEFR 锚点（A1 12 / A2 30 / B1 50 / B2 68）各占一半；外贸和美容专业词加 10。
  - 词组：0.55×实词平均分 + 0.3×最难词 + 长度；短语动词或习语加 5，专业词组加 8。
  - 句子：0.45×实词平均分 + 0.3×最难词 + 句长（每词 2.8，最多 42）+ 从句连接词和标点结构，减 10。

## 课程：`python3 scripts/audit-and-fix-courses.py [--dry-run]`

规则写在脚本开头。报告在 `scripts/data/course-fix-report.json`。

## 单句循环

`src/features/media/sentenceLoop.ts`：播放时用 requestAnimationFrame 逐帧检查（赖世雄 / EnglishPod 课程页以前只靠 timeupdate，每 150–250ms 才检查一次），并在句末前留 40ms×倍速的保护量（短句不提前）。
