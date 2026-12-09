#!/usr/bin/env python3
"""Write Chinese translations for daily podcast episodes.

Batch file format (local-media/podcast-zh/<batch>.json):

    {
      "ep-011": {
        "titleZh": "如何用英语聊周末",
        "zhParagraphs": ["第一段第一行\n第一段第二行", "第二段第一行", ...]
      }
    }

Rules enforced here:
  * zhParagraphs count must equal paragraphs count;
  * each translated paragraph must have the same number of lines as the
    English paragraph (line-by-line alignment for the reader);
  * no empty line;
  * a line with more than two English words must contain Chinese;
  * the English paragraphs are never modified.

Usage:
    python scripts/pipeline/apply_podcast_zh.py --batch ep-011.json
    python scripts/pipeline/apply_podcast_zh.py --check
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

CJK = re.compile(r"[\u4e00-\u9fff]")
WORD = re.compile(r"[A-Za-z']+")


def dump(path: Path, data: object) -> None:
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def load_episode(episode_id: str) -> dict:
    path = EPISODES / f"{episode_id.replace('ep-', '')}.json"
    if not path.exists():
        raise SystemExit(f"{episode_id}: 找不到单集文件 {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def validate(episode_id: str, entry: dict, episode: dict) -> list[str]:
    errors: list[str] = []
    paragraphs = episode.get("paragraphs") or []
    zh = entry.get("zhParagraphs")
    title_zh = (entry.get("titleZh") or "").strip()

    if not title_zh or not CJK.search(title_zh):
        errors.append(f"{episode_id}: titleZh 缺失或没有中文")
    if not isinstance(zh, list):
        errors.append(f"{episode_id}: zhParagraphs 不是数组")
        return errors
    if len(zh) != len(paragraphs):
        errors.append(f"{episode_id}: {len(zh)} 段译文 / {len(paragraphs)} 段原文，数量不一致")
        return errors

    for i, (text, english) in enumerate(zip(zh, paragraphs)):
        if not isinstance(text, str):
            errors.append(f"{episode_id}#{i}: 译文不是字符串")
            continue
        en_lines = english.split("\n")
        zh_lines = text.split("\n")
        if len(zh_lines) != len(en_lines):
            errors.append(
                f"{episode_id}#{i}: {len(zh_lines)} 行译文 / {len(en_lines)} 行原文，行数不一致"
            )
            continue
        for j, (line, en_line) in enumerate(zip(zh_lines, en_lines)):
            line = line.strip()
            if not line:
                errors.append(f"{episode_id}#{i}.{j}: 译文为空（原文：{en_line[:40]}）")
                continue
            if not CJK.search(line) and len(WORD.findall(en_line)) > 2:
                errors.append(f"{episode_id}#{i}.{j}: 译文缺少中文（原文：{en_line[:40]}）")
    return errors


def apply(episode_id: str, entry: dict, episode: dict) -> bool:
    changed = False
    zh = [text.strip("\n") for text in entry["zhParagraphs"]]
    title_zh = entry["titleZh"].strip()

    if episode.get("zhParagraphs") != zh:
        episode["zhParagraphs"] = zh
        changed = True
    if episode.get("titleZh") != title_zh:
        episode["titleZh"] = title_zh
        changed = True

    english = "\n\n".join(episode["paragraphs"])
    if english != "\n\n".join(p for p in episode["paragraphs"]):
        raise SystemExit(f"{episode_id}: 英文正文异常，停止写入")

    if changed:
        dump(EPISODES / f"{episode_id.replace('ep-', '')}.json", episode)
    return changed


def batch_paths(name: str | None) -> list[Path]:
    if name:
        path = BATCHES / name if not Path(name).is_absolute() else Path(name)
        if not path.exists():
            raise SystemExit(f"找不到批次文件：{path}")
        return [path]
    return sorted(BATCHES.glob("*.json"))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--batch", help="只处理指定批次文件")
    parser.add_argument("--check", action="store_true", help="只校验，不写入")
    args = parser.parse_args()

    BATCHES.mkdir(parents=True, exist_ok=True)
    paths = batch_paths(args.batch)
    if not paths:
        print("没有批次文件。")
        return 1

    total = written = 0
    problems: list[str] = []
    for path in paths:
        data = json.loads(path.read_text(encoding="utf-8"))
        for episode_id, entry in data.items():
            total += 1
            episode = load_episode(episode_id)
            errors = validate(episode_id, entry, episode)
            if errors:
                problems.extend(f"{path.name}: {e}" for e in errors)
                continue
            if not args.check and apply(episode_id, entry, episode):
                written += 1

    if problems:
        print("校验未通过：")
        for problem in problems:
            print(" -", problem)
        return 1

    print(f"校验通过：{total} 集，已写入 {written} 集")
    return 0


if __name__ == "__main__":
    sys.exit(main())
