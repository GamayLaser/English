"""
Verify novel audio alignment quality after align-novel-audio.py.

Checks per chapter:
  - cue count == paragraph count
  - timestamps strictly increasing and within audio duration
  - words-per-second in a plausible spoken range
  - alignment method is Whisper (not the old fallback)
  - audio file exists

Usage:
  py scripts/verify-novel-alignment.py
  py scripts/verify-novel-alignment.py --volume vol-1
"""
import argparse
import glob
import json
import re
import statistics
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHAPTERS_DIR = ROOT / "public" / "novel-data" / "chapters"
AUDIO_DIR = ROOT / "local-media" / "novels"

MIN_WPS = 1.0
MAX_WPS = 7.0


def token_count(text: str) -> int:
    return len(re.findall(r"[A-Za-z0-9']+", text))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--volume", help="e.g. vol-1")
    args = ap.parse_args()

    pattern = f"{args.volume}/*.json" if args.volume else "vol-*/*.json"
    files = sorted(CHAPTERS_DIR.glob(pattern))
    files = [f for f in files if f.parent.name in ("vol-1", "vol-2", "vol-3")]

    problems = []
    rates = []
    methods = {}
    whisper_count = 0

    for f in files:
        data = json.loads(f.read_text(encoding="utf-8"))
        cues = data.get("cues", [])
        method = data.get("alignment", "none")
        methods[method] = methods.get(method, 0) + 1
        if method.startswith("whisper"):
            whisper_count += 1

        audio = AUDIO_DIR / f"{data['id']}.mp3".replace("/", "\\")
        if not audio.exists() and not (AUDIO_DIR / f"{data['id']}.mp3").exists():
            problems.append((data["id"], "音频文件缺失"))
            continue

        paras = [p.strip() for p in (data.get("story") or "").split("\n\n") if p.strip()]
        if len(cues) != len(paras):
            problems.append((data["id"], f"cue数{len(cues)}≠段落数{len(paras)}"))
            continue

        duration = data.get("audioDurationSec", 0)
        prev_start = -1.0
        bad_cue = None
        for i, cue in enumerate(cues):
            s, e = cue["startSec"], cue["endSec"]
            if s < prev_start - 0.01:
                bad_cue = f"cue{i}起点回退 {s}<{prev_start}"
                break
            if e <= s:
                bad_cue = f"cue{i}时长非正 {s}-{e}"
                break
            if duration and e > duration + 0.5:
                bad_cue = f"cue{i}超出音频时长 {e}>{duration}"
                break
            w = token_count(cue["text"])
            d = e - s
            if d > 0:
                wps = w / d
                rates.append(wps)
                if wps < MIN_WPS or wps > MAX_WPS:
                    bad_cue = f"cue{i}语速异常 {wps:.1f}词/秒 ({w}词/{d:.1f}s)"
            prev_start = s
        if bad_cue:
            problems.append((data["id"], bad_cue))

    print(f"校验章节: {len(files)}")
    print(f"对齐方法: {methods}")
    print(f"Whisper 覆盖率: {whisper_count}/{len(files)} ({whisper_count/max(1,len(files))*100:.1f}%)")
    if rates:
        print(f"词/秒: 中位数={statistics.median(rates):.2f} "
              f"范围={min(rates):.2f}-{max(rates):.2f} 标准差={statistics.stdev(rates):.2f}")
    print(f"问题数: {len(problems)}")
    for cid, msg in problems[:25]:
        print(f"  {cid}: {msg}")
    if len(problems) > 25:
        print(f"  ... 另有 {len(problems)-25} 条")


if __name__ == "__main__":
    main()
