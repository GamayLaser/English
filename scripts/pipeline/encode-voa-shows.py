#!/usr/bin/env python3
"""Re-encode VOA Let's Learn English to h264 720p + AAC 128k (same profile as ingest-shows-batch)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARENT = ROOT.parent
LEVEL1 = PARENT / "Let's Learn English - Level 1"
LEVEL2 = PARENT / "Let's Learn English - Level 2"
OUT_DIR = ROOT / "local-media" / "shows"
WORK = ROOT / "local-media" / "voa-encode"
STAGED_DIR = WORK / "out"
SETTINGS = "h264-crf29-720-aac128-g24-v2-voa"


def staged_mp4(stem: str) -> Path:
    return STAGED_DIR / f"{stem}.mp4"


def staged_partial(stem: str) -> Path:
    return STAGED_DIR / f"{stem}.encode.partial.mp4"


def legacy_show_partial(stem: str) -> Path:
    return OUT_DIR / f"{stem}.encode.partial.mp4"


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


def boost_process_priority() -> None:
    if sys.platform != "win32":
        return
    try:
        import ctypes

        # HIGH_PRIORITY_CLASS — favor ffmpeg/QSV while the machine is idle
        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x00000080)
    except Exception:
        pass


def publish_mp4(partial: Path, target: Path) -> None:
    partial = partial.resolve()
    target = target.resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    os.replace(partial, target)


def install_to_shows(staged: Path, shows_target: Path) -> bool:
    if not staged.exists():
        return False
    bak = shows_target.with_name(shows_target.stem + ".pre-reencode.bak.mp4")
    for attempt in range(8):
        try:
            if shows_target.exists():
                if bak.exists():
                    os.remove(bak)
                os.replace(shows_target, bak)
            os.replace(staged, shows_target)
            if bak.exists():
                try:
                    os.remove(bak)
                except OSError:
                    pass
            return True
        except PermissionError:
            if attempt >= 7:
                return False
            time.sleep(1)
    return False


def finalize_job(
    job: dict,
    partial: Path,
    staged: Path,
    shows_target: Path,
    report: Path,
    expected_duration: float,
    started_at: float,
) -> None:
    info = probe(partial)
    dur = float(info["format"]["duration"])
    if abs(dur - expected_duration) > 0.2:
        raise RuntimeError(f"duration drift {job['stem']}: {dur} vs {expected_duration}")
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    a = next(s for s in info["streams"] if s["codec_type"] == "audio")
    assert v["codec_name"] == "h264" and v["width"] <= 1280 and a["codec_name"] == "aac"
    publish_mp4(partial, staged)
    poster = ROOT / "public" / "shows" / f"{job['stem']}.webp"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-ss", "6", "-i", str(staged), "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "80", str(poster)],
        check=True,
    )
    digest = hashlib.file_digest(staged.open("rb"), "sha256").hexdigest()
    installed = install_to_shows(staged, shows_target)
    report.write_text(
        json.dumps(
            {
                "settings": SETTINGS,
                "sourceFingerprint": job["sourceFingerprint"],
                "bytes": (shows_target if installed and shows_target.exists() else staged).stat().st_size,
                "sha256": digest,
                "duration": dur,
                "seconds": round(time.time() - started_at, 2),
                "width": v["width"],
                "height": v["height"],
                "stagedPath": str(staged),
                "installedToShows": installed,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    out = shows_target if installed and shows_target.exists() else staged
    size_mib = out.stat().st_size / 1024**2
    note = "" if installed else " (staged; shows file locked)"
    print(f"DONE {job['stem']} {size_mib:.1f} MiB{note}", flush=True)


def resume_partial_if_ready(job: dict, partial: Path, staged: Path, shows_target: Path, report: Path) -> bool:
    if not partial.exists():
        return False
    try:
        info = probe(partial)
        dur = float(info["format"]["duration"])
        if abs(dur - job["duration"]) > 0.2:
            return False
        v = next(s for s in info["streams"] if s["codec_type"] == "video")
        a = next(s for s in info["streams"] if s["codec_type"] == "audio")
        if v["codec_name"] != "h264" or v["width"] > 1280 or a["codec_name"] != "aac":
            return False
    except Exception:
        return False
    print("RESUME partial " + job["stem"], flush=True)
    finalize_job(job, partial, staged, shows_target, report, job["duration"], time.time())
    return True


def encode_one(job: dict, use_qsv: bool) -> None:
    source = Path(job["source"])
    shows_target = Path(job["target"])
    stem = job["stem"]
    staged = staged_mp4(stem)
    report = WORK / "reports" / f"{stem}.json"
    partial = staged_partial(stem)
    legacy = legacy_show_partial(stem)
    if legacy.exists() and not partial.exists():
        STAGED_DIR.mkdir(parents=True, exist_ok=True)
        legacy.rename(partial)
    if report.exists():
        old = json.loads(report.read_text(encoding="utf-8"))
        if old.get("settings") == SETTINGS and old.get("sourceFingerprint") == job["sourceFingerprint"]:
            if staged.exists() and old.get("bytes") == staged.stat().st_size:
                print("SKIP " + stem, flush=True)
                return
            if shows_target.exists() and old.get("bytes") == shows_target.stat().st_size:
                print("SKIP " + stem, flush=True)
                return
    video = next(s for s in probe(source)["streams"] if s["codec_type"] == "video")
    ratio = min(1, 1280 / video["width"], 720 / video["height"])
    w = int(video["width"] * ratio) // 2 * 2
    h = int(video["height"] * ratio) // 2 * 2
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    WORK.mkdir(parents=True, exist_ok=True)
    (WORK / "reports").mkdir(parents=True, exist_ok=True)
    if resume_partial_if_ready(job, partial, staged, shows_target, report):
        return
    print("ENCODE " + stem, flush=True)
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
    finalize_job(job, partial, staged, shows_target, report, job["duration"], start)


def install_all_staged(jobs: list[dict]) -> None:
    pending = 0
    for job in jobs:
        staged = staged_mp4(job["stem"])
        shows_target = Path(job["target"])
        if not staged.exists():
            continue
        if install_to_shows(staged, shows_target):
            print("INSTALLED " + job["stem"], flush=True)
        else:
            pending += 1
    if pending:
        print(f"{pending} staged file(s) still not copied into local-media/shows (file lock)", flush=True)


def qsv_available() -> bool:
    try:
        out = subprocess.check_output(["ffmpeg", "-hide_banner", "-encoders"], text=True, stderr=subprocess.DEVNULL)
        return "h264_qsv" in out
    except Exception:
        return False


def main():
    boost_process_priority()
    use_qsv = qsv_available()
    print("encoder:", "h264_qsv" if use_qsv else "libx264", flush=True)
    jobs = discover()
    print(f"{len(jobs)} VOA jobs", flush=True)
    for job in jobs:
        encode_one(job, use_qsv)
    install_all_staged(jobs)


if __name__ == "__main__":
    main()