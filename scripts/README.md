# 脚本

日常开发不用跑这些脚本。网站在本机直接 `npm run dev`。

## 还留在 scripts 根目录

这些会被开发服务器或 npm 命令直接用到：

- `local-podcasts-plugin.ts`、`local-novel-audio-plugin.ts`、`local-shows-plugin.ts`：开发时从本机目录提供音视频。
- `upload-media-to-r2.mjs`：`npm run media:upload`。有 Cloudflare 账号之后才运行。
- `build-shows-index.mjs`：`npm run shows:index`。
- `split-novel-index.mjs`：`npm run novel:split`。把小说总目录拆成每册一个文件。
- `build-vocab-catalog.mjs`：`npm run vocab:catalog`。生成单词和词组的总目录，句子仍单独加载。
- `split-podcast-cues.mjs`：`npm run podcasts:split-cues`。把播客时间轴从文稿里拆出去。

## scripts/pipeline

一次性的导入、对齐和清洗。对应命令：

- `npm run podcasts:import`
- `npm run podcasts:align`，或根目录 `align-podcasts.bat`
- `npm run shows:process`
- `npm run shows:clean-srt`
- `npm run split:vocab`
- `npm run upload:cards`
- 根目录 `align-novels.bat` 会跑小说对齐和检查
- 根目录 `align-novel-56.bat` 专用于第五、六卷的精细逐句对齐和验收，详见 `docs/novel-56-alignment.md`。

`extract-en-subs.swift`、`audit-novel.mjs`、`import-novel.mjs`、`convert-cards-webp.py` 没有 npm 命令，需要时在 `scripts/pipeline` 里直接运行。
