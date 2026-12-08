#!/usr/bin/env python3
"""
Process VOA "Let's Learn English - Level 1 & Level 2" local MP4 videos:
1. Fetch official Conversation dialogue texts from learningenglish.voanews.com
   (Level 1: /p/5644.html, Level 2: /p/6765.html) and cache locally.
2. Transcribe each video with faster-whisper word timestamps, align the official
   VOA dialogue lines to exact speech timings (preserving any intro/practice
   segments outside the dialogue), and write aligned .srt subtitles.
3. Optional DeepSeek bilingual Chinese translation (--translate).
4. Extract .webp poster frame with ffmpeg, link/copy MP4 to local-media/shows/,
   write .srt + .json into public/shows/, and rebuild public/shows/index.json.

Usage:
  python scripts/pipeline/import_voa_lets_learn.py
  python scripts/pipeline/import_voa_lets_learn.py --limit 3 --model base.en
  python scripts/pipeline/import_voa_lets_learn.py --translate
"""

from __future__ import annotations

import argparse
import difflib
import html as htmllib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
PARENT_DIR = ROOT.parent
LEVEL1_DIR = PARENT_DIR / "Let's Learn English - Level 1"
LEVEL2_DIR = PARENT_DIR / "Let's Learn English - Level 2"
SHOWS_MEDIA_DIR = ROOT / "local-media" / "shows"
SHOWS_PUBLIC_DIR = ROOT / "public" / "shows"
CACHE_DIR = ROOT / "local-media" / "voa-cache"

VOA_BASE = "https://learningenglish.voanews.com"
LEVEL1_INDEX_URL = f"{VOA_BASE}/p/5644.html"
LEVEL2_INDEX_URL = f"{VOA_BASE}/p/6765.html"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"


def fetch_text(url: str, cache_file: Path | None = None) -> str:
    if cache_file and cache_file.exists():
        return cache_file.read_text(encoding="utf-8", errors="ignore")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as resp:
        data = resp.read().decode("utf-8", errors="ignore")
    if cache_file:
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(data, encoding="utf-8")
    return data


def parse_index_lessons(index_url: str, level: int) -> dict[int, str]:
    cache_file = CACHE_DIR / f"index-level-{level}.html"
    page_html = fetch_text(index_url, cache_file)
    links = list(dict.fromkeys(re.findall(r'href="(/a/[^"]+)"', page_html)))
    by_lesson: dict[int, str] = {}
    word_nums = {
        "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
        "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    }
    for href in links:
        slug = href.lower()
        m = re.search(r"lesson-(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b", slug)
        if not m:
            continue
        raw = m.group(1)
        num = int(raw) if raw.isdigit() else word_nums.get(raw, 0)
        if num > 0 and num not in by_lesson:
            by_lesson[num] = f"{VOA_BASE}{href}"
    if level == 1 and 17 not in by_lesson:
        for href in links:
            if "are-you-free-on-friday" in href.lower():
                by_lesson[17] = f"{VOA_BASE}{href}"
                break
    return by_lesson


def extract_voa_dialogue(lesson_url: str, cache_key: str) -> list[str]:
    cache_file = CACHE_DIR / f"{cache_key}.html"
    page_html = fetch_text(lesson_url, cache_file)
    idx = page_html.find("Conversation")
    if idx < 0:
        idx = page_html.find('class="wsw"')
    if idx < 0:
        return []
    chunk = page_html[idx : idx + 22000]
    # Trim at common post-dialogue sections
    for stop_marker in ("Listening Quiz", "Speaking Practice", "Learning Strategy", "New Words", "Practice", "Quiz -"):
        s_idx = chunk.find(stop_marker, 100)
        if s_idx > 0:
            chunk = chunk[:s_idx]
    text = htmllib.unescape(re.sub(r"<[^>]+>", "\n", chunk))
    lines: list[str] = []
    skip_prefixes = (
        "Conversation", "Embed", "share", "The code has been copied", "The URL has been copied",
        "No media source", "Direct link", "Pop-out player", "64 kbps", "128 kbps",
        "VOA - Voice of America", "by", "width", "height", "px", "Share", "Copy link",
        "Facebook", "Twitter", "Learn the alphabet", "renderExternalContent", "http",
    )
    for raw in text.splitlines():
        line = re.sub(r"\s+", " ", raw).strip()
        if not line or len(line) < 2:
            continue
        if any(line.startswith(p) for p in skip_prefixes):
            continue
        if re.match(r"^Lesson\s+\d+\s*[-:]", line, re.I):
            continue
        if re.match(r"^[0-9]+p\s*\|", line, re.I):
            continue
        # Strip speaker prefix like "Anna: " / "Pete: " / "Ms. Weaver: "
        cleaned = re.sub(r"^(?:[A-Z][a-zA-Z.]{0,14}(?:\s+[A-Z][a-zA-Z.]{0,14})?)\s*:\s+", "", line).strip()
        if cleaned and re.search(r"[A-Za-z]", cleaned):
            lines.append(cleaned)
    return lines


def norm_word(w: str) -> str:
    return re.sub(r"[^a-z0-9']", "", w.lower())


def tokenize_sentence(s: str) -> list[str]:
    return [t for t in (norm_word(x) for x in s.split()) if t]


def format_srt_time(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    h = ms_total // 3600000
    m = (ms_total % 3600000) // 60000
    s = (ms_total % 60000) // 1000
    ms = ms_total % 1000
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def build_aligned_cues(whisper_segments: list[Any], dialogue_lines: list[str]) -> list[dict[str, Any]]:
    # Flatten whisper words
    w_words: list[dict[str, Any]] = []
    seg_cues: list[dict[str, Any]] = []
    for seg in whisper_segments:
        text = re.sub(r"\s+", " ", seg.text).strip()
        if not text:
            continue
        seg_cues.append({"start": float(seg.start), "end": float(seg.end), "en": text})
        if getattr(seg, "words", None):
            for w in seg.words:
                nw = norm_word(w.word)
                if nw:
                    w_words.append({"w": nw, "start": float(w.start), "end": float(w.end)})

    if not dialogue_lines or not w_words:
        return seg_cues

    # Build VOA word list with line index
    d_tokens: list[tuple[int, str]] = []
    for line_idx, line in enumerate(dialogue_lines):
        for tok in tokenize_sentence(line):
            d_tokens.append((line_idx, tok))

    if not d_tokens:
        return seg_cues

    d_seq = [t[1] for t in d_tokens]
    w_seq = [w["w"] for w in w_words]
    matcher = difflib.SequenceMatcher(None, d_seq, w_seq, autojunk=False)
    blocks = [b for b in matcher.get_matching_blocks() if b.size > 0]
    matched_tokens = sum(b.size for b in blocks)
    if matched_tokens < max(6, int(len(d_seq) * 0.4)):
        return seg_cues

    # Map each VOA token index -> matched whisper word index
    d_to_w: dict[int, int] = {}
    for b in blocks:
        for offset in range(b.size):
            d_to_w[b.a + offset] = b.b + offset

    # Compute start/end for each VOA line
    line_ranges: list[tuple[int, int]] = []
    cursor = 0
    for line in dialogue_lines:
        cnt = len(tokenize_sentence(line))
        line_ranges.append((cursor, cursor + cnt))
        cursor += cnt

    dialogue_cues: list[dict[str, Any]] = []
    last_end = 0.0
    for line_idx, (t_start, t_end) in enumerate(line_ranges):
        matched_w_indices = [d_to_w[i] for i in range(t_start, t_end) if i in d_to_w]
        if matched_w_indices:
            # Keep only the tight primary cluster in case one stray word matched far away.
            anchor_idx = matched_w_indices[0]
            clustered = [
                wi for wi in matched_w_indices
                if abs(w_words[wi]["start"] - w_words[anchor_idx]["start"]) <= 14.0
            ]
            use_indices = clustered or [anchor_idx]
            s_sec = w_words[min(use_indices)]["start"]
            e_sec = w_words[max(use_indices)]["end"]
        else:
            s_sec = last_end + 0.05
            e_sec = s_sec + 1.8
        s_sec = max(s_sec, last_end)
        e_sec = max(e_sec, s_sec + 0.4)
        last_end = e_sec
        dialogue_cues.append({"start": s_sec, "end": e_sec, "en": dialogue_lines[line_idx]})

    if not dialogue_cues:
        return seg_cues

    combined = list(dialogue_cues)
    for seg in seg_cues:
        overlaps = any(
            not (seg["end"] <= dc["start"] + 0.15 or seg["start"] >= dc["end"] - 0.15)
            for dc in dialogue_cues
        )
        if not overlaps:
            combined.append(seg)
    combined.sort(key=lambda c: (c["start"], c["end"]))
    return combined


def load_deepseek_key() -> tuple[str, str]:
    api_key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
    model = os.environ.get("DEEPSEEK_MODEL", "deepseek-chat").strip() or "deepseek-chat"
    if not api_key:
        for env_path in (ROOT / ".env", ROOT / ".dev.vars"):
            if env_path.exists():
                for line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
                    m = re.match(r"^\s*DEEPSEEK_API_KEY\s*=\s*(.+?)\s*$", line)
                    if m:
                        api_key = m.group(1).strip().strip("\"'")
                    m2 = re.match(r"^\s*DEEPSEEK_MODEL\s*=\s*(.+?)\s*$", line)
                    if m2:
                        model = m2.group(1).strip().strip("\"'")
    return api_key, model


def translate_cues_zh(cues: list[dict[str, Any]], api_key: str, model: str) -> None:
    if not api_key or not cues:
        return
    batch_size = 30
    for i in range(0, len(cues), batch_size):
        batch = cues[i : i + batch_size]
        numbered = "\n".join(f"{idx + 1}. {c['en']}" for idx, c in enumerate(batch))
        prompt = (
            "Translate the following English subtitle lines into natural, concise Simplified Chinese. "
            "Return ONLY a JSON array of strings with the exact same length and order.\n\n"
            f"{numbered}"
        )
        payload = json.dumps({
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.2,
        }).encode("utf-8")
        req = urllib.request.Request(
            "https://api.deepseek.com/chat/completions",
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            content = data["choices"][0]["message"]["content"].strip()
            m = re.search(r"\[.*\]", content, re.S)
            if m:
                arr = json.loads(m.group(0))
                if isinstance(arr, list) and len(arr) == len(batch):
                    for c, zh in zip(batch, arr):
                        c["zh"] = str(zh).strip()
        except Exception as exc:
            print(f"    [warn] translation batch failed: {exc}")


def write_srt(cues: list[dict[str, Any]], out_path: Path) -> None:
    blocks: list[str] = []
    for idx, cue in enumerate(cues, start=1):
        lines = [str(idx), f"{format_srt_time(cue['start'])} --> {format_srt_time(cue['end'])}", cue["en"]]
        if cue.get("zh"):
            lines.append(cue["zh"])
        blocks.append("\n".join(lines))
    out_path.write_text("\n\n".join(blocks) + "\n", encoding="utf-8")


def extract_poster(video_path: Path, out_webp: Path) -> None:
    if out_webp.exists() and out_webp.stat().st_size > 1000:
        return
    subprocess.run(
        [
            "ffmpeg", "-y", "-ss", "00:00:06", "-i", str(video_path),
            "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "80", str(out_webp),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )


def link_or_copy(src: Path, dst: Path) -> None:
    if dst.exists() and dst.stat().st_size == src.stat().st_size:
        return
    if dst.exists():
        dst.unlink()
    try:
        os.link(src, dst)
    except OSError:
        shutil.copy2(src, dst)


def discover_videos() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    if LEVEL1_DIR.exists():
        for mp4 in sorted(LEVEL1_DIR.glob("*.mp4")):
            m = re.match(r"Lesson\s+(\d+)\s+(.+)$", mp4.stem, re.I)
            if not m:
                continue
            num = int(m.group(1))
            raw_title = re.sub(r"\s*\(\d+\)\s*$", "", m.group(2)).strip()
            stem = f"L1E{num:02d} - {raw_title}"
            items.append({
                "level": 1,
                "lesson": num,
                "title": f"Let's Learn English L1E{num:02d} - {raw_title}",
                "stem": stem,
                "src": mp4,
            })
    if LEVEL2_DIR.exists():
        for mp4 in sorted(LEVEL2_DIR.glob("*.mp4")):
            m = re.search(r"Lesson\s+(\d+)[_:\s]+(.+)$", mp4.stem, re.I)
            if not m:
                continue
            num = int(m.group(1))
            raw_title = re.sub(r"\s*\(\d+\)\s*$", "", m.group(2)).strip()
            stem = f"L2E{num:02d} - {raw_title}"
            items.append({
                "level": 2,
                "lesson": num,
                "title": f"Let's Learn English L2E{num:02d} - {raw_title}",
                "stem": stem,
                "src": mp4,
            })
    items.sort(key=lambda x: (x["level"], x["lesson"]))
    return items


def decode_audio_ffmpeg(video_path: Path):
    import numpy as np
    cmd = [
        "ffmpeg", "-nostdin", "-threads", "0", "-i", str(video_path),
        "-f", "s16le", "-ac", "1", "-acodec", "pcm_s16le", "-ar", "16000", "-",
    ]
    out = subprocess.check_output(cmd, stderr=subprocess.DEVNULL)
    return np.frombuffer(out, np.int16).flatten().astype(np.float32) / 32768.0


def main() -> int:
    parser = argparse.ArgumentParser(description="Import & align VOA Let's Learn English videos into Shows")
    parser.add_argument("--model", default="base.en", help="faster-whisper model (default: base.en)")
    parser.add_argument("--limit", type=int, default=0, help="Process only first N videos (0 = all)")
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing .srt files")
    parser.add_argument("--translate", action="store_true", help="Translate cues into Chinese with DeepSeek")
    args = parser.parse_args()

    videos = discover_videos()
    if not videos:
        print("No VOA Level 1/Level 2 videos found.")
        return 1
    if args.limit > 0:
        videos = videos[: args.limit]

    SHOWS_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    SHOWS_PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    print("Fetching VOA lesson indexes...")
    l1_urls = parse_index_lessons(LEVEL1_INDEX_URL, 1)
    l2_urls = parse_index_lessons(LEVEL2_INDEX_URL, 2)
    print(f"Found VOA URLs: Level 1={len(l1_urls)}, Level 2={len(l2_urls)}, local videos={len(videos)}")

    from faster_whisper import WhisperModel
    print(f"Loading faster-whisper model ({args.model}, int8)...")
    model = WhisperModel(args.model, device="cpu", compute_type="int8", cpu_threads=max(4, (os.cpu_count() or 4) // 2))
    api_key, ds_model = load_deepseek_key() if args.translate else ("", "")

    for idx, item in enumerate(videos, start=1):
        stem = item["stem"]
        dst_mp4 = SHOWS_MEDIA_DIR / f"{stem}.mp4"
        out_srt = SHOWS_PUBLIC_DIR / f"{stem}.srt"
        out_json = SHOWS_PUBLIC_DIR / f"{stem}.json"
        out_webp = SHOWS_PUBLIC_DIR / f"{stem}.webp"

        print(f"[{idx}/{len(videos)}] {stem}")
        link_or_copy(item["src"], dst_mp4)
        extract_poster(item["src"], out_webp)

        if out_srt.exists() and not args.overwrite:
            print("  -> .srt already exists, skipping alignment")
            continue

        lesson_url = (l1_urls if item["level"] == 1 else l2_urls).get(item["lesson"])
        dialogue_lines = extract_voa_dialogue(lesson_url, f"L{item['level']}E{item['lesson']:02d}") if lesson_url else []

        t0 = time.time()
        audio_arr = decode_audio_ffmpeg(item["src"])
        segs_iter, _ = model.transcribe(audio_arr, language="en", word_timestamps=True, vad_filter=True)
        whisper_segments = list(segs_iter)
        cues = build_aligned_cues(whisper_segments, dialogue_lines)
        if args.translate and api_key:
            translate_cues_zh(cues, api_key, ds_model)
        write_srt(cues, out_srt)

        langs = ["en", "zh"] if any(c.get("zh") for c in cues) else ["en"]
        meta = {
            "title": item["title"],
            "subtitleLanguages": langs,
            "cueGranularity": "aligned",
        }
        out_json.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"  -> {len(cues)} cues ({'VOA+Whisper' if dialogue_lines else 'Whisper'}) in {time.time() - t0:.1f}s")

    print("Rebuilding public/shows/index.json...")
    subprocess.run(["node", str(ROOT / "scripts" / "build-shows-index.mjs")], cwd=str(ROOT), check=True)
    print("All done!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
