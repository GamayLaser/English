#!/usr/bin/env python3
"""Full-coverage verifier for EnglishPod 讲解 Chinese translations.

Checks every requested episode:
  - titleZh present with CJK
  - every cue has non-empty zh containing CJK
  - cue count, ids, order and English text/timings match the pristine source
    from git HEAD (so original English/timelines are provably untouched)
  - zhParagraphs present and derived 1:1 from cue.zh by paragraphIndex
  - each paragraph's zh line count == english line count

Usage:
    python scripts/pipeline/verify_englishpod_zh.py --from 111 --to 365
    python scripts/pipeline/verify_englishpod_zh.py --ids 111 112 113
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PODCASTS = ROOT / "public/englishpod/podcasts"
CJK = re.compile(r"[\u4e00-\u9fff]")


def head_json(rel: str) -> dict:
    out = subprocess.check_output(
        ["git", "show", f"HEAD:{rel}"], cwd=ROOT, stderr=subprocess.DEVNULL
    )
    return json.loads(out.decode("utf-8"))


def verify_one(num: int) -> tuple[bool, str]:
    rel = f"public/englishpod/podcasts/englishpod-podcast-{num:04d}.json"
    path = ROOT / rel
    data = json.loads(path.read_text(encoding="utf-8"))
    base = head_json(rel)

    cues = data.get("cues", [])
    bcues = base.get("cues", [])

    if [c.get("id") for c in cues] != [c.get("id") for c in bcues]:
        return False, "cue id/顺序被改动"
    if [c.get("text") for c in cues] != [c.get("text") for c in bcues]:
        return False, "英文正文被改动"
    if [(c.get("startSec"), c.get("endSec")) for c in cues] != [
        (c.get("startSec"), c.get("endSec")) for c in bcues
    ]:
        return False, "时间轴被改动"
    if data.get("paragraphs") != base.get("paragraphs"):
        return False, "英文段落被改动"
    if data.get("title") != base.get("title"):
        return False, "英文标题被改动"

    title_zh = str(data.get("titleZh", ""))
    if not CJK.search(title_zh):
        return False, "titleZh 缺中文"

    bad = [c.get("id") for c in cues if not CJK.search(str(c.get("zh", "")))]
    if bad:
        return False, f"{len(bad)} 条 cue 缺中文（首个 {bad[0]}）"

    groups: dict[int, list[str]] = defaultdict(list)
    for c in cues:
        groups[int(c.get("paragraphIndex", 0))].append(c["zh"])
    paras = data.get("paragraphs", [])
    expected = ["\n".join(groups[i]) for i in range(len(paras))]
    if data.get("zhParagraphs") != expected:
        return False, "zhParagraphs 与 cue.zh 不一致"
    for i, para in enumerate(paras):
        if len(para.split("\n")) != len(groups[i]):
            return False, f"段落 {i} 行数不一致"

    return True, "OK"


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

    failed: list[tuple[int, str]] = []
    total_cues = 0
    for n in nums:
        ok, msg = verify_one(n)
        if not ok:
            failed.append((n, msg))
        else:
            with open(PODCASTS / f"englishpod-podcast-{n:04d}.json", encoding="utf-8") as f:
                total_cues += len(json.load(f)["cues"])
    print(f"通过 {len(nums) - len(failed)}/{len(nums)} 集，中文 cue 共 {total_cues} 条")
    if failed:
        print(f"[失败 {len(failed)} 集]", file=sys.stderr)
        for n, msg in failed:
            print(f"  ep-{n:03d}: {msg}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
