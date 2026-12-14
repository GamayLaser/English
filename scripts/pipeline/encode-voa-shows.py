#!/usr/bin/env python3
"""Re-encode VOA Let's Learn English to h264 720p + AAC 128k (same profile as ingest-shows-batch)."""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARENT = ROOT.parent
LEVEL1 = PARENT / "Let's Learn English - Level 1"
LEVEL2 = PARENT / "Let's Learn English - Level 2"
OUT_DIR = ROOT / "local-media" / "shows"
WORK = ROOT / "local-media" / "voa-encode"
SETTINGS = "h264-crf29-720-aac128-g24-v2-voa"


def probe(path: Path) -> dict:
    return json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)]))


def fingerprint(path: Path) -> dict:
    st = path.stat()
    return {"bytes": st.st_size, "mtimeNs": st.st_mtime_ns}


def discover() -> list[dict]:
    index = json.loads((ROOT / "public/shows/index.json").read_text(encoding="utf-8"))
    jobs = []
    for entry in index["videos"]:
        if not re.match(r"^L[12]E", entry["id"]):
            continue
        name = __import__("urllib.parse").parse.unquote(entry["videoUrl"].split("/shows/", 1)[1])
        stem = name.replace(".mp4", "")
        src = None
        for folder, level in ((LEVEL1, 1), (LEVEL2, 2)):
            if not folder.exists():
                continue
            for mp4 in folder.glob("*.mp4"):
                norm = re.sub(r"^P\d+\s*[-_]\s*", "", mp4.stem, flags=re.I)
                m = re.search(r"Lesson\s+(\d+)", norm, re.I)
                if not m:
                    continue
                if f"L{level}E{int(m.group(1)):02d}" in stem:
                    src = mp4
                    break
        if not src:
            src = OUT_DIR / f"{stem}.mp4"
        if not src.exists():
            raise FileNotFoundError(stem)
        info = probe(src)
        jobs.append({
            "id": entry["id"],
            "stem": stem,
            "source": str(src),
            "sourceFingerprint": fingerprint(src),
            "duration": float(info["format"]["duration"]),
            "target": str(OUT_DIR / f"{stem}.mp4"),
        })
    return jobs


def encode_one(job: dict, use_qsv: bool) -> None:
    source = Path(job["source"])
    target = Path(job["target"])
    report = WORK / "reports" / f"{job['stem']}.json"
    partial = target.with_suffix(".encode.partial.mp4")
    if report.exists():
        old = json.loads(report.read_text(encoding="utf-8"))
        if old.get("settings") == SETTINGS and old.get("sourceFingerprint") == job["sourceFingerprint"] and target.exists() and old.get("bytes") == target.stat().st_size:
            print("SKIP " + job["stem"], flush=True)
            return
    video = next(s for s in probe(source)["streams"] if s["codec_type"] == "video")
    ratio = min(1, 1280 / video["width"], 720 / video["height"])
    w = int(video["width"] * ratio) // 2 * 2
    h = int(video["height"] * ratio) // 2 * 2
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    WORK.mkdir(parents=True, exist_ok=True)
    print("ENCODE " + job["stem"], flush=True)
    start = time.time()
    if use_qsv:
        cmd = [
            "ffmpeg", "-y", "-v", "warning", "-hwaccel", "qsv", "-hwaccel_output_format", "qsv", "-extra_hw_frames", "64",
            "-c:v", "h264_qsv", "-i", str(source),
            "-map", "0:v:0", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1",
            "-vf", f"scale_qsv=w={w}:h={h}:format=nv12",
            "-c:v", "h264_qsv", "-preset", "slow", "-global_quality", "29", "-look_ahead", "0", "-async_depth", "4",
            "-g", "24", "-keyint_min", "24",
            "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", "-sn", "-dn", str(partial),
        ]
    else:
        cmd = [
            "ffmpeg", "-y", "-v", "warning", "-i", str(source),
            "-map", "0:v:0", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1",
            "-vf", f"scale={w}:{h}",
            "-c:v", "libx264", "-preset", "slow", "-crf", "29",
            "-g", "24", "-keyint_min", "24",
            "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", "-sn", "-dn", str(partial),
        ]
    subprocess.run(cmd, check=True)
    info = probe(partial)
    dur = float(info["format"]["duration"])
    if abs(dur - job["duration"]) > 0.2:
        raise RuntimeError(f"duration drift {job['stem']}: {dur} vs {job['duration']}")
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    a = next(s for s in info["streams"] if s["codec_type"] == "audio")
    assert v["codec_name"] == "h264" and v["width"] <= 1280 and a["codec_name"] == "aac"
    if target.exists():
        target.unlink()
    partial.replace(target)
    poster = ROOT / "public" / "shows" / f"{job['stem']}.webp"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", "6", "-i", str(target), "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "80", str(poster)], check=True)
    digest = hashlib.file_digest(target.open("rb"), "sha256").hexdigest()
    report.write_text(json.dumps({
        "settings": SETTINGS,
        "sourceFingerprint": job["sourceFingerprint"],
        "bytes": target.stat().st_size,
        "sha256": digest,
        "duration": dur,
        "seconds": round(time.time() - start, 2),
        "width": v["width"],
        "height": v["height"],
    }, indent=2) + "\n", encoding="utf-8")
    print(f"DONE {job['stem']} {target.stat().st_size / 1024**2:.1f} MiB", flush=True)


def qsv_available() -> bool:
    try:
        out = subprocess.check_output(["ffmpeg", "-hide_banner", "-encoders"], text=True, stderr=subprocess.DEVNULL)
        return "h264_qsv" in out
    except Exception:
        return False


def main():
    use_qsv = qsv_available()
    print("encoder:", "h264_qsv" if use_qsv else "libx264", flush=True)
    jobs = discover()
    print(f"{len(jobs)} VOA jobs", flush=True)
    for job in jobs:
        encode_one(job, use_qsv)


if __name__ == "__main__":
    main()