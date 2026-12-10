#!/usr/bin/env python3
"""Validate a numbered zh worksheet and apply it into an EnglishPod 讲解 episode JSON.

Checks (fail hard, write nothing on error):
  1. zh worksheet key sequence == source worksheet key sequence (no missing/extra/reorder).
  2. Every translated line is non-empty and contains a CJK character.
  3. Source English texts still match the episode JSON cues exactly (English untouched).
  4. After applying, cue count / paragraph line counts match and no English field changed.

Writes back, preserving key order and JSON formatting:
  - cue.zh for every cue
  - titleZh from the #TITLE| line
  - zhParagraphs derived from cue.zh grouped by paragraphIndex
  - translation metadata (method / sourceSha256 / dialogueReusedIndices / externalModelApiCallsDuringContinuation)

Usage:
    python scripts/pipeline/apply_englishpod_zh.py --ids 111 112 113
    python scripts/pipeline/apply_englishpod_zh.py --from 111 --to 120
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PODCASTS = ROOT / "public/englishpod/podcasts"
WORK = ROOT / "local-media/englishpod-zh"

CJK = re.compile(r"[\u4e00-\u9fff]")
KEY = re.compile(r"^P(\d+)\.(\d+)\|(.*)$")


def parse_worksheet(path: Path) -> tuple[list[str], list[str], dict[str, str], str]:
    """Return (ordered_keys, english_or_zh_values, raw_by_key, title)."""
    keys: list[str] = []
    vals: list[str] = []
    by_key: dict[str, str] = {}
    title = ""
    for raw in path.read_text(encoding="utf-8").splitlines():
        if raw.startswith("#TITLE|"):
            title = raw[len("#TITLE|"):].strip()
            continue
        if raw.startswith("#TITLE_EN|") or raw.startswith("#EP|"):
            continue
        if not raw.strip():
            continue
        m = KEY.match(raw)
        if not m:
            print(f"[error] 无法解析行: {raw[:60]!r}", file=sys.stderr)
            raise ValueError("bad line")
        key = f"P{m.group(1)}.{m.group(2)}"
        value = m.group(3).strip()
        keys.append(key)
        vals.append(value)
        by_key[key] = value
    return keys, vals, by_key, title


def apply_one(num: int) -> bool:
    ep_path = PODCASTS / f"englishpod-podcast-{num:04d}.json"
    src_path = WORK / f"ep-{num:03d}.src.txt"
    zh_path = WORK / f"ep-{num:03d}.zh.txt"
    for p in (ep_path, src_path, zh_path):
        if not p.exists():
            print(f"[error] ep-{num:03d} 缺少文件 {p.name}", file=sys.stderr)
            return False

    data = json.loads(ep_path.read_text(encoding="utf-8"))
    cues = data.get("cues", [])
    src_keys, src_vals, _, _ = parse_worksheet(src_path)
    zh_keys, zh_vals, _, title_zh = parse_worksheet(zh_path)

    # 1. key sequence must match exactly
    if src_keys != zh_keys:
        print(f"[error] ep-{num:03d} 键序不一致：src {len(src_keys)} 行 / zh {len(zh_keys)} 行", file=sys.stderr)
        for i in range(max(len(src_keys), len(zh_keys))):
            a = src_keys[i] if i < len(src_keys) else "<无>"
            b = zh_keys[i] if i < len(zh_keys) else "<无>"
            if a != b:
                print(f"  首个差异 @{i}: src={a} zh={b}", file=sys.stderr)
                break
        return False

    # 2. every zh line must be non-empty and contain CJK
    bad = [k for k, v in zip(zh_keys, zh_vals) if not v or not CJK.search(v)]
    if bad:
        print(f"[error] ep-{num:03d} 有 {len(bad)} 行缺中文：", file=sys.stderr)
        for k in bad[:40]:
            print(f"  {k}", file=sys.stderr)
        return False
    if not title_zh or not CJK.search(title_zh):
        print(f"[error] ep-{num:03d} 标题缺中文：{title_zh!r}", file=sys.stderr)
        return False

    # 3. English texts unchanged vs episode JSON
    if len(src_vals) != len(cues):
        print(f"[error] ep-{num:03d} 源行数 {len(src_vals)} != cues {len(cues)}", file=sys.stderr)
        return False
    for i, (sv, cue) in enumerate(zip(src_vals, cues)):
        if sv != str(cue.get("text", "")).strip():
            print(f"[error] ep-{num:03d} 英文被改动 @{i}: src={sv[:60]!r} json={cue.get('text','')[:60]!r}", file=sys.stderr)
            return False

    # 4. apply translations
    groups: dict[int, list[str]] = defaultdict(list)
    for cue, zh in zip(cues, zh_vals):
        cue["zh"] = zh
        groups[int(cue.get("paragraphIndex", 0))].append(zh)

    paras = data.get("paragraphs", [])
    zh_paragraphs = ["\n".join(groups[i]) for i in range(len(paras))]

    for i, para in enumerate(paras):
        if len(para.split("\n")) != len(groups[i]):
            print(f"[error] ep-{num:03d} 段落 {i} 行数不一致: EN {len(para.split(chr(10)))} != ZH {len(groups[i])}", file=sys.stderr)
            return False

    english_fingerprint = "\n".join(p["text"] if isinstance(p, dict) else p for p in paras) + "\n" + "\n".join(c["text"] for c in cues)
    data["titleZh"] = title_zh
    data["zhParagraphs"] = zh_paragraphs
    data["translation"] = {
        "method": "session-translation-with-dialogue-reuse",
        "sourceSha256": hashlib.sha256(english_fingerprint.encode("utf-8")).hexdigest(),
        "dialogueReusedIndices": [],
        "externalModelApiCallsDuringContinuation": 0,
    }

    ep_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 5. post-write verification: re-read and confirm English untouched
    check = json.loads(ep_path.read_text(encoding="utf-8"))
    assert [c["text"] for c in check["cues"]] == [c["text"] for c in cues], "English cue changed after write"
    assert check["paragraphs"] == paras, "English paragraph changed after write"
    assert check["cues"][0]["startSec"] == cues[0]["startSec"], "timing changed after write"

    print(f"应用 ep-{num:03d}: {len(cues)} 行 / {len(paras)} 段，标题「{title_zh}」-> {ep_path.name}")
    return True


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

    failed: list[int] = []
    for n in nums:
        if not apply_one(n):
            failed.append(n)
    if failed:
        print(f"[失败] {len(failed)} 集未应用: {failed}", file=sys.stderr)
        return 1
    print(f"全部 {len(nums)} 集应用成功")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
