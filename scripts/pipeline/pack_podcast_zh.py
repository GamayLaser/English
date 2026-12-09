#!/usr/bin/env python3
"""Pack line-numbered translations into a batch JSON for apply_podcast_zh.py.

Input file format (one translated line per source line):

    P0.0|大家好，欢迎回到 Daily English Talk。
    P1.0|大家好！
    P1.1|很高兴今天你和我们在一起。

The paragraph/line structure is taken from the source episode, so the
translation file only has to provide one line per `P{i}.{j}` key. Missing or
extra keys are reported instead of silently producing misaligned data.

Usage:
    python scripts/pipeline/pack_podcast_zh.py \
        --id ep-035 \
        --src local-media/podcast-zh/ep-035.txt \
        --title-zh "如何谈论你的动力" \
        --out ep-035.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EPISODES = ROOT / "public/podcast-data/episodes"
BATCHES = ROOT / "local-media/podcast-zh"

KEY = re.compile(r"^P(\d+)\.(\d+)\|(.*)$")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--id", required=True)
    parser.add_argument("--src", required=True)
    parser.add_argument("--title-zh", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    episode_id = args.id if args.id.startswith("ep-") else f"ep-{args.id}"
    ep_path = EPISODES / f"{episode_id.replace('ep-', '')}.json"
    episode = json.loads(ep_path.read_text(encoding="utf-8"))
    paragraphs = episode.get("paragraphs") or []

    expected: list[tuple[int, int]] = []
    for i, para in enumerate(paragraphs):
        for j in range(len(para.split("\n"))):
            expected.append((i, j))

    lines: dict[tuple[int, int], str] = {}
    src_path = Path(args.src)
    if not src_path.is_absolute():
        src_path = BATCHES / src_path
    for raw in src_path.read_text(encoding="utf-8").splitlines():
        if not raw.strip():
            continue
        m = KEY.match(raw)
        if not m:
            print(f"[skip] 无法解析: {raw[:40]}", file=sys.stderr)
            continue
        key = (int(m.group(1)), int(m.group(2)))
        if key in lines:
            print(f"[warn] 重复行 P{key[0]}.{key[1]}", file=sys.stderr)
        lines[key] = m.group(3).strip()

    missing = [k for k in expected if k not in lines]
    extra = [k for k in lines if k not in set(expected)]
    if missing:
        print(f"[error] {episode_id} 缺少 {len(missing)} 行：", file=sys.stderr)
        for k in missing[:40]:
            print(f"  P{k[0]}.{k[1]}", file=sys.stderr)
    if extra:
        print(f"[error] {episode_id} 多出 {len(extra)} 行：", file=sys.stderr)
        for k in extra[:40]:
            print(f"  P{k[0]}.{k[1]}", file=sys.stderr)
    if missing or extra:
        return 1

    zh_paragraphs = []
    for i, para in enumerate(paragraphs):
        n = len(para.split("\n"))
        zh_paragraphs.append("\n".join(lines[(i, j)] for j in range(n)))

    payload = {
        episode_id: {
            "titleZh": args.title_zh,
            "zhParagraphs": zh_paragraphs,
        }
    }

    out_path = Path(args.out)
    if not out_path.is_absolute():
        out_path = BATCHES / out_path
    out_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    total = sum(len(p.split("\n")) for p in zh_paragraphs)
    print(f"打包完成 {episode_id}: {len(zh_paragraphs)} 段 / {total} 行 -> {out_path.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
