"""Align and extract English sentences from 《美国家庭万用亲子英文》 MP3 files."""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import numpy as np

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

ROOT = Path(__file__).resolve().parents[2]
SRC_DIR = ROOT.parent / "美国家庭万用亲子英文mp3"
WORK_DIR = ROOT / "local-media" / "family-work"
DRAFTS_DIR = WORK_DIR / "drafts"
MEDIA_OUT_DIR = ROOT / "local-media" / "family-sentences"

CJK_RE = re.compile(r"[\u3400-\u9fff]")
INTRO_RE = re.compile(r"^(?:part|chapter|unit|section)\s*\d+$", re.I)
SENT_END_RE = re.compile(r"[.!?][\"'”’\)]*$")

_MODEL = None


def get_model(threads: int):
    global _MODEL
    if _MODEL is None:
        from faster_whisper import WhisperModel
        _MODEL = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=threads, local_files_only=True)
    return _MODEL


def slug_for_mp3(path: Path) -> str:
    m = re.match(r"^(Ch\d+-\d+)", path.stem, re.I)
    if m:
        return m.group(1).lower()
    return re.sub(r"[^a-z0-9]+", "-", path.stem.lower()).strip("-") or "track"


def decode_pcm(path: Path) -> np.ndarray:
    pcm = subprocess.check_output([
        "ffmpeg", "-v", "error", "-threads", "1", "-i", str(path),
        "-map", "0:a:0", "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "1", "-ar", "16000", "-",
    ])
    return np.frombuffer(pcm, dtype=np.float32)


def split_sentence_words(words: list[dict]) -> list[list[dict]]:
    groups: list[list[dict]] = []
    cur: list[dict] = []
    for w in words:
        if cur and (w["start"] - cur[-1]["end"] > 0.85 or len(cur) >= 32):
            groups.append(cur)
            cur = []
        cur.append(w)
        if SENT_END_RE.search(w["word"].strip()):
            groups.append(cur)
            cur = []
    if cur:
        groups.append(cur)
    return groups


def process_file(src_str: str, threads: int) -> dict:
    src = Path(src_str)
    slug = slug_for_mp3(src)
    draft_path = DRAFTS_DIR / f"{slug}.json"
    if draft_path.exists():
        return {"slug": slug, "status": "skip", "cues": 0}

    t0 = time.time()
    audio = decode_pcm(src)
    duration = round(len(audio) / 16000.0, 3)

    model = get_model(threads)
    segments, _ = model.transcribe(
        audio,
        language="en",
        beam_size=2,
        condition_on_previous_text=False,
        word_timestamps=True,
        vad_filter=False,
    )

    cues = []
    for seg in segments:
        seg_text = (seg.text or "").strip()
        if not seg_text or CJK_RE.search(seg_text) or INTRO_RE.match(seg_text):
            continue
        seg_words = [
            {"word": w.word, "start": round(w.start, 3), "end": round(w.end, 3)}
            for w in (seg.words or [])
            if (w.word or "").strip()
        ]
        if not seg_words:
            continue
        for grp in split_sentence_words(seg_words):
            text = re.sub(r"\s+", " ", "".join(x["word"] for x in grp)).strip()
            if not text or CJK_RE.search(text) or INTRO_RE.match(text):
                continue
            if not re.search(r"[A-Za-z]{2,}", text):
                continue
            s = max(0.0, round(grp[0]["start"] - 0.05, 3))
            e = min(duration, round(grp[-1]["end"] + 0.08, 3))
            if cues and s < cues[-1]["endSec"]:
                mid = round((cues[-1]["endSec"] + s) / 2.0, 3)
                if mid > cues[-1]["startSec"] + 0.05 and e > mid + 0.05:
                    cues[-1]["endSec"] = mid
                    s = mid
                else:
                    s = cues[-1]["endSec"]
            if e <= s:
                e = min(duration, s + 0.25)
            cues.append({
                "id": f"family-{slug}-{len(cues) + 1:03d}",
                "text": text,
                "startSec": s,
                "endSec": e,
            })

    # Stage ASCII MP3 copy
    MEDIA_OUT_DIR.mkdir(parents=True, exist_ok=True)
    mp3_dest = MEDIA_OUT_DIR / f"{slug}.mp3"
    if not mp3_dest.exists():
        shutil.copy2(src, mp3_dest)

    payload = {
        "slug": slug,
        "sourceName": src.stem,
        "audioUrl": f"/family-sentences/{slug}.mp3",
        "duration": duration,
        "cues": cues,
    }
    DRAFTS_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=DRAFTS_DIR, prefix=slug + ".", suffix=".tmp", delete=False
    ) as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write("\n")
        tmp = Path(f.name)
    tmp.replace(draft_path)
    return {"slug": slug, "status": "done", "cues": len(cues), "sec": round(time.time() - t0, 1)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--threads", type=int, default=2)
    args = parser.parse_args()

    mp3s = sorted(p for p in SRC_DIR.rglob("*.mp3") if "book title" not in p.stem.lower())
    print(f"Found {len(mp3s)} MP3 tracks in {SRC_DIR}", flush=True)
    t0 = time.time()
    done = 0
    total_cues = 0
    with ProcessPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(process_file, str(p), args.threads) for p in mp3s]
        for f in as_completed(futs):
            res = f.result()
            done += 1
            total_cues += res.get("cues", 0)
            if res["status"] == "done" and (done % 20 == 0 or done == len(mp3s)):
                print(f"[{done}/{len(mp3s)}] ({time.time() - t0:.1f}s) last={res['slug']} cues={res['cues']}", flush=True)
    print(f"Finished {done} tracks in {time.time() - t0:.1f}s, new cues={total_cues}", flush=True)


if __name__ == "__main__":
    main()
