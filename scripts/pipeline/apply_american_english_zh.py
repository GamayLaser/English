#!/usr/bin/env python3
"""Apply Chinese translations to American English lessons.

Source of truth: local-media/american-english-zh/<batch>.json, a mapping of
lesson id -> array of Chinese strings aligned 1:1 with the lesson cues.
The script never invents text: it only merges what the batch files contain.

Usage:
    python scripts/pipeline/apply_american_english_zh.py            # apply all
    python scripts/pipeline/apply_american_english_zh.py --check    # validate only
    python scripts/pipeline/apply_american_english_zh.py --batch starter-001-010.json
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LESSONS = ROOT / "public/american-english/lessons"
TITLES = ROOT / "public/american-english/titles.json"
BATCHES = ROOT / "local-media/american-english-zh"

CJK = re.compile(r"[\u4e00-\u9fff]")


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def dump(path: Path, data) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def validate(lesson_id: str, texts, lesson, titles) -> list[str]:
    errors: list[str] = []
    cues = lesson.get("cues") or []
    if len(texts) != len(cues):
        errors.append(f"{lesson_id}: {len(texts)} 条译文 / {len(cues)} 条原文，数量不一致")
        return errors
    for i, (text, cue) in enumerate(zip(texts, cues)):
        if not isinstance(text, str) or not text.strip():
            errors.append(f"{lesson_id}#{i}: 译文为空")
        elif not CJK.search(text) and not re.fullmatch(r"[\w .\-/&']+", text):
            errors.append(f"{lesson_id}#{i}: 译文缺少中文且不是专有名词")
    if lesson_id not in titles:
        errors.append(f"{lesson_id}: titles.json 缺少中文标题")
    return errors


def apply(lesson_id: str, texts, lesson, titles) -> bool:
    cues = lesson.get("cues") or []
    changed = False
    for cue, text in zip(cues, texts):
        text = text.strip()
        if cue.get("zh") != text:
            cue["zh"] = text
            changed = True
    content_zh = "\n".join(cue["zh"] for cue in cues)
    if lesson.get("contentZh") != content_zh:
        lesson["contentZh"] = content_zh
        changed = True
    title_zh = titles[lesson_id]["zh"]
    if lesson.get("titleZh") != title_zh:
        lesson["titleZh"] = title_zh
        changed = True
    # Guard: English text must stay byte-identical.
    if lesson["content"] != "\n".join(cue["text"] for cue in cues):
        raise SystemExit(f"{lesson_id}: 英文正文与逐句文本不一致，停止写入")
    if changed:
        dump(LESSONS / f"{lesson_id}.json", lesson)
    return changed


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--batch")
    args = parser.parse_args()

    titles = load(TITLES)["lessons"]
    files = sorted(BATCHES.glob("*.json")) if not args.batch else [BATCHES / args.batch]
    files = [f for f in files if f.exists()]
    if not files:
        raise SystemExit("没有找到译文批次文件")

    errors: list[str] = []
    applied = 0
    merged = 0
    for path in files:
        data = load(path)
        for lesson_id, texts in data.items():
            lesson_path = LESSONS / f"{lesson_id}.json"
            if not lesson_path.exists():
                errors.append(f"{lesson_id}: 课程文件不存在（{path.name}）")
                continue
            lesson = load(lesson_path)
            errors.extend(validate(lesson_id, texts, lesson, titles))
            merged += 1
            if not args.check:
                applied += 1 if apply(lesson_id, texts, lesson, titles) else 0

    if errors:
        print(f"发现 {len(errors)} 个问题：")
        for item in errors[:40]:
            print(" -", item)
        raise SystemExit(1)
    print(f"校验通过：{merged} 课，{'检查模式未写入' if args.check else f'已写入 {applied} 课'}")


if __name__ == "__main__":
    main()
