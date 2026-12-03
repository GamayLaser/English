# 第五、六卷文本与逐句音频

本次只更新 vol-5 / vol-6。原文保持原段落；播放单元按英文句子划分，保留引号和对白归属语。第一至四卷的正文与时间轴保持原样。

## 数据制作

可双击项目根目录的 `align-novel-56.bat` 续跑全部步骤。需要 Python 3.12、ffmpeg 和 `scripts/pipeline/requirements-precision-alignment.txt` 中的依赖；独立 Whisper 抽检复用本机缓存的 faster-whisper small 模型。脚本不会推送 Git 或上传音频，发布前仍需完整验收。

1. `python scripts/pipeline/import-novel-56.py` 从项目上一层的第五卷、第六卷导入 Markdown，并把录音复制为网站要求的章节文件名。两卷各 150 章。
2. 在 `local-media/alignment/models` 下载 Xenova/wav2vec2-base-960h 的 vocab.json、config.json、preprocessor_config.json 和 onnx/model.onnx。完整精度模型可用 `python scripts/pipeline/download_alignment_model.py` 断点下载；量化模型在首批样本上表现不足，未采用。
3. `python scripts/pipeline/precision_alignment.py --workers 2 --threads 4`。本机由 4 进程×2 线程调整到 2 进程×4 线程，减少同时加载的模型；已完成章节和声学缓存可直接续用。
4. `python scripts/pipeline/refine_novel_boundaries.py`：从实际波形检测静音，把句间交接放进停顿内，保留词尾；无静音的连续语音用相邻字符锚点，并记录证据。
5. `python scripts/pipeline/verify-novel-56.py`：全量检查原文、逐句覆盖、时间单调性、音频指纹及每章质量门槛。
6. `python scripts/pipeline/check-alignment-whisper.py --chapter vol-5/001-A-Computer-for-Two`：独立 small Whisper 抽检。报告保留原始差异；若 Whisper 将前一段静音算入首词，必须由静音波形证据消解，不自动移动 CTC 锚点。
7. 执行回归测试和网站构建后部署。

独立抽检覆盖 11 章：第五卷 1、24、77、107、115、136、150；第六卷 1、75、102、150。覆盖两种音色、修订正文、型号/金额/日期、分卷开头中段与结尾，以及曾被标题定位门槛拦下的章节。每个抽检句子的首尾都要有独立端点；未匹配的端点会阻止通过。近似拼写和 `pushchair` / `push chair` 等词边界差异必须有相邻精确词锚点，并单独记录。

可在主对齐旁并行运行 `python scripts/pipeline/check-precision-samples.py --cache-only`，只从原录音生成独立识别缓存，不改写候选时间轴。主对齐及静音细修完成后，再运行不带该参数的抽检命令，把缓存与最终时间轴比较。

ASR 缓存保存原始词、时间、概率及音频 SHA-256；规范化词可从原始结果重新生成，避免为了符号或拼写处理重复识别。旧缓存格式或音频指纹变化会触发重新识别。抽检报告另绑定候选时间轴 SHA-256，时间轴改变后必须重新比较。主对齐同时记录规范化朗读 token 的 SHA-256，规范化变更会使旧对齐审批失效，并复用声学缓存重算。

`python scripts/pipeline/recheck-novel-boundaries.py` 对第五卷 77、150 章的三个分歧片段重新独立识别，不提供原文提示，并抑制数字及货币符号 token，要求识别器写出完整英文词。只有完整句子唯一匹配、句首和句尾都落在原有误差门槛内，才消解整章 ASR 的异常；保留原始差异和独立端点证据。运行全量抽检前执行，已有同音频指纹的复核缓存可复用。

使用本地 ONNX 声学模型与 CTC 动态规划定位已知正文；20 毫秒声学帧，不按字数或整章时长估算句子位置。包含录音开头的章节标题，避免正文首句被误配到标题。保留逐句平均声学置信度、字符锚点形成的原始边界与音频/文本 SHA-256，以便复查。低置信度和无效时间轴阻止该章写入；缓存的声学结果可在修正算法后复用。

数字读法已与原始 Kokoro 的 en-us espeak-ng 音素核对：S-10 → S ten；L201 → L two hundred one；2013 → two thousand thirteen。Mr 按实际录音的 Mister 处理；独立 ASR 的数字序数和货币符号还原为朗读词。网站正文保留原样，仅对齐检查时展开读法。

2026-12-03 核对：两卷 300 份录音的 SHA-256 全部匹配原音频制作记录，统一换行后的 300 份 Markdown 指纹也全部匹配制作记录。第五卷相对网站旧版修改了第 77、107 章正文。

测试：`python -m unittest discover -s scripts/pipeline -p "test_*.py"`、`node scripts/test-sentence-reading-annotations.mjs`。

模型来源：[Xenova/wav2vec2-base-960h](https://huggingface.co/Xenova/wav2vec2-base-960h)。算法背景：[PyTorch CTC 强制对齐教程](https://docs.pytorch.org/audio/stable/tutorials/forced_alignment_tutorial.html)。自动声学检查不能替代全部句子的人工试听。

## 发布

代码/文本/时间轴通过 GitHub 自动部署。音频不进入 Git 仓库，需放到 Hostinger 的 MEDIA_ROOT（默认 local-media）下：

- `novels/vol-5/*.mp3`
- `novels/vol-6/*.mp3`

本地整理后的音频在同名目录。原始音色、速度后缀已移除；录音字节不变。上线验收须确认 JSON 正文和音频 SHA-256 一致，音频支持 HTTP 206 Range，章节头部、中部、末尾点击定位正确。

本次经 SSH/SFTP 上传到实际 `MEDIA_ROOT=/home/u717336399/domains/riverains.top/english-media`。服务器端 300 个 MP3 的 SHA-256 全部与本地一致；公网 300 个文件的 HTTP 206、Content-Range、总长度及前 1024 字节全部校验通过。私钥、音频与中间模型缓存均排除在 Git 之外。

最终本地验收：300 章、22,484 句；11 章独立抽检覆盖 1,724 个句首/句尾端点，无未匹配端点或未消解分歧。18 项 Python 回归、9 项笔记/划词回归及生产构建通过。浏览器验证第六卷目录、录音播放、点击段内指定句跳转并仅高亮该句。第一至四卷正文、时间轴及分卷元数据与更新前提交逐项比较无变化。
