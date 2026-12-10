#!/usr/bin/env python3
"""Export EnglishPod 讲解 (podcast) cues into a numbered translation worksheet.

For each requested episode number, writes two files under
local-media/englishpod-zh/:

  ep-111.src.txt   P{i}.{j}|<original English>       (source of truth for keys)
  ep-111.zh.txt    P{i}.{j}|<zh or empty>            (translation worksheet)

{i} = paragraphIndex, {j} = line index inside that paragraph. Every cue is
exactly one line, and cues map 1:1 to paragraph lines.

The zh worksheet is PRE-FILLED for cues whose English exactly matches a line
in the matching dialogue lesson (which already has an approved Chinese
translation). Translators only need to fill the remaining empty lines and
should keep pre-filled lines unless clearly wrong in context.

A leading `#TITLE|` line carries the English title for translation.

Usage:
    python scripts/pipeline/export_englishpod_zh.py --ids 111 112 113
    python scripts/pipeline/export_englishpod_zh.py --from 111 --to 120
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PODCASTS = ROOT / "public/englishpod/podcasts"
LESSONS = ROOT / "public/englishpod/lessons"
WORK = ROOT / "local-media/englishpod-zh"


def line_key(cue: dict, counters: dict[int, int]) -> str:
    p = int(cue.get("paragraphIndex", 0))
    j = counters.get(p, 0)
    counters[p] = j + 1
    return f"P{p}.{j}"


def dialogue_zh_map(num: int) -> dict[str, str]:
    path = LESSONS / f"englishpod-dialogue-{num:04d}.json"
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    out: dict[str, str] = {}
    for c in data.get("cues", []):
        en = str(c.get("text", "")).strip()
        zh = str(c.get("zh", "")).strip()
        if en and zh:
            out.setdefault(en, zh)
    return out


def export_one(num: int) -> int:
    path = PODCASTS / f"englishpod-podcast-{num:04d}.json"
    if not path.exists():
        print(f"[error] 缺少文件 {path.name}", file=sys.stderr)
        return 0
    data = json.loads(path.read_text(encoding="utf-8"))
    cues = data.get("cues", [])
    title = str(data.get("title", ""))

    dlg = dialogue_zh_map(num)

    counters: dict[int, int] = {}
    src_lines = [f"#EP|{num}", f"#TITLE_EN|{title}"]
    zh_lines = [f"#EP|{num}", f"#TITLE|"]
    reused = 0
    for c in cues:
        key = line_key(c, counters)
        en = str(c.get("text", "")).strip()
        src_lines.append(f"{key}|{en}")
        hint = dlg.get(en, "")
        if hint:
            zh_lines.append(f"{key}|{hint}")
            reused += 1
        else:
            zh_lines.append(f"{key}|")

    WORK.mkdir(parents=True, exist_ok=True)
    src_path = WORK / f"ep-{num:03d}.src.txt"
    zh_path = WORK / f"ep-{num:03d}.zh.txt"
    src_path.write_text("\n".join(src_lines) + "\n", encoding="utf-8")
    # Do not overwrite an existing (possibly in-progress) translation.
    if not zh_path.exists():
        zh_path.write_text("\n".join(zh_lines) + "\n", encoding="utf-8")

    print(f"导出 ep-{num:03d}: {len(cues)} 行（对话复用预填 {reused} 行）-> {src_path.name}, {zh_path.name}")
    return len(cues)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", nargs="*", type=int, default=[])
    ap.add_argument("--from", dest="start", type=int)
    ap.add_argument("--to", dest="end", type=int)
    args = ap.parse_args()

    nums: list[int] = list(args.ids)
    if args.start is not None and args.end is not None:
        nums.extend(range(args.start, args.end + 1))
    nums = sorted(set(nums))
    if not nums:
        ap.error("请用 --ids 或 --from/--to 指定集数")

    total = 0
    for n in nums:
        total += export_one(n)
    print(f"合计 {len(nums)} 集 / {total} 行")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
