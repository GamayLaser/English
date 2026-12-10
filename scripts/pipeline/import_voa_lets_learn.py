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
    if level == 2:
        # The index links lesson 1 to a "lesson plans" overview instead of the lesson.
        by_lesson[1] = f"{VOA_BASE}/a/lets-learn-english-level-2-lesson1/3960391.html"
    return by_lesson


def extract_voa_dialogue(lesson_url: str, cache_key: str) -> list[str]:
    cache_file = CACHE_DIR / f"{cache_key}.html"
    page_html = fetch_text(lesson_url, cache_file)

    # Start right after the "Conversation" heading. Older pages only have class="wsw".
    heading = re.search(
        r"<h2[^>]*>\s*(?:<[^>]+>\s*)*Conversation\s*(?:</[^>]+>\s*)*</h2>",
        page_html,
        re.I,
    )
    if heading:
        chunk = page_html[heading.end():]
    else:
        idx = page_html.find('class="wsw"')
        if idx < 0:
            return []
        chunk = page_html[idx:]

    # The conversation is the content before the next section heading.
    nxt = re.search(r"<h2[^>]*>", chunk, re.I)
    if nxt:
        chunk = chunk[: nxt.start()]

    # Drop image captions, bullet summaries and vocabulary tables: page layout,
    # not speech.
    chunk = re.sub(r"<figcaption[^>]*>.*?</figcaption>", "\n", chunk, flags=re.I | re.S)
    chunk = re.sub(r"<(ul|ol)[^>]*>.*?</\1>", "\n", chunk, flags=re.I | re.S)
    chunk = re.sub(r"<table[^>]*>.*?</table>", "\n", chunk, flags=re.I | re.S)

    # Keep inline markup (strong/em) from splitting a sentence: only block
    # boundaries become line breaks.
    chunk = re.sub(r"<br\s*/?>", "\n", chunk, flags=re.I)
    chunk = re.sub(r"</?(?:div|p|li|h[1-6]|tr|blockquote|section|article)[^>]*>", "\n", chunk, flags=re.I)
    chunk = re.sub(r"<[^>]+>", "", chunk)
    text = htmllib.unescape(chunk)

    lines: list[str] = []
    skip_prefixes = (
        "Conversation", "Embed", "share", "The code has been copied", "The URL has been copied",
        "No media source", "Direct link", "Pop-out player", "64 kbps", "128 kbps",
        "VOA - Voice of America", "by", "width", "height", "px", "Share", "Copy link",
        "Facebook", "Twitter", "Learn the alphabet", "renderExternalContent", "http", "Download",
    )
    for raw in text.splitlines():
        line = re.sub(r"\s+", " ", raw).strip()
        if not line or len(line) < 2:
            continue
        if any(line.startswith(p) for p in skip_prefixes):
            continue
        if re.match(r"^Let['’]?s Learn English Lesson\s+\d+", line, re.I):
            continue
        if re.match(r"^Level\s+\d+\s*[-–:]\s*Lesson\s+\d+", line, re.I):
            continue
        if re.match(r"^Lesson\s+\d+\s*[-:]", line, re.I):
            continue
        if re.match(r"^[0-9]+p\s*\|", line, re.I):
            continue
        if re.search(r"kbps|media source|Pop-out player|Direct link", line, re.I):
            continue
        # Strip speaker prefix like "Anna: " / "Pete: " / "Ms. Weaver: " / "Dr. Jill: "
        cleaned = re.sub(
            r"^(?:[A-Z][a-zA-Z.'’\-]*(?:\s+[A-Z][a-zA-Z.'’\-]*){0,3})\s*:\s*",
            "",
            line,
        ).strip()
        if cleaned and re.search(r"[A-Za-z]", cleaned):
            # Pure stage directions ("(Anna meets Pete outside.)") are not spoken.
            if re.match(r"^\([^)]*\)[.!]?$", cleaned):
                continue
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


def build_aligned_cues(
    whisper_segments: list[Any], dialogue_lines: list[str]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Align official VOA lines to whisper word timings.

    Returns (cues, stats). Lines with no reliable word match are interpolated
    between their aligned neighbours so the official text never drifts.
    """
    w_words: list[dict[str, Any]] = []
    seg_cues: list[dict[str, Any]] = []
    for seg in whisper_segments:
        text = re.sub(r"\s+", " ", seg.text).strip()
        if not text:
            continue
        if float(seg.end) - float(seg.start) < 0.12:
            continue
        seg_cues.append({
            "start": float(seg.start),
            "end": float(seg.end),
            "en": text,
            "noSpeech": float(getattr(seg, "no_speech_prob", 0.0) or 0.0),
            "logprob": float(getattr(seg, "avg_logprob", 0.0) or 0.0),
        })
        for w in getattr(seg, "words", None) or []:
            nw = norm_word(w.word)
            if nw:
                w_words.append({"w": nw, "start": float(w.start), "end": float(w.end)})

    if not dialogue_lines or not w_words:
        return seg_cues, {"mode": "whisper", "lines": len(dialogue_lines), "matchRatio": 0.0}

    # Build the official word stream, remembering which line each word belongs to.
    d_tokens: list[tuple[int, str]] = []
    for line_idx, line in enumerate(dialogue_lines):
        for tok in tokenize_sentence(line):
            d_tokens.append((line_idx, tok))
    if not d_tokens:
        return seg_cues, {"mode": "whisper", "lines": len(dialogue_lines), "matchRatio": 0.0}

    d_seq = [t[1] for t in d_tokens]
    w_seq = [w["w"] for w in w_words]

    # Many VOA videos open with vocabulary pre-rolls ("ALWAYS", "MOVIE", ...).
    # Anchor on the opening dialogue text so the official lines align to the
    # actual conversation instead of the teaching clips.
    anchor = 0
    prefix: list[str] = []
    for line in dialogue_lines:
        prefix.extend(tokenize_sentence(line))
        if len(prefix) >= 24:
            break
    prefix = prefix[:40]
    if prefix and w_seq:
        lm = difflib.SequenceMatcher(None, prefix, w_seq, autojunk=False).find_longest_match(
            0, len(prefix), 0, len(w_seq)
        )
        if lm.size >= max(5, int(len(prefix) * 0.35)):
            anchor = max(0, lm.b - 4)

    w_used = w_seq[anchor:]
    matcher = difflib.SequenceMatcher(None, d_seq, w_used, autojunk=False)
    blocks = [b for b in matcher.get_matching_blocks() if b.size > 0]
    matched_tokens = sum(b.size for b in blocks)
    match_ratio = matched_tokens / max(1, len(d_seq))

    # A very low match means the downloaded video is not the lesson on the VOA
    # page (e.g. a vocabulary/grammar compilation). Keep whisper cues rather
    # than forcing wrong official text onto the audio.
    if match_ratio < 0.3:
        fallback: list[dict[str, Any]] = []
        audio_end = max((s["end"] for s in seg_cues), default=0.0)
        for seg in sorted(seg_cues, key=lambda s: (s["start"], s["end"])):
            if seg.get("noSpeech", 0.0) > 0.65 or seg.get("logprob", 0.0) < -1.2:
                continue
            if seg["end"] - seg["start"] < 0.4:
                continue
            if seg["end"] - seg["start"] < 0.8 and seg["start"] > audio_end - 1.2:
                continue
            if fallback and seg["start"] < fallback[-1]["end"] - 0.05:
                if seg["end"] - seg["start"] > fallback[-1]["end"] - fallback[-1]["start"]:
                    fallback[-1] = {"start": seg["start"], "end": seg["end"], "en": seg["en"]}
                continue
            fallback.append({"start": seg["start"], "end": seg["end"], "en": seg["en"]})
        return fallback, {
            "mode": "whisper-fallback",
            "lines": len(dialogue_lines),
            "tokens": len(d_seq),
            "matchedTokens": matched_tokens,
            "matchRatio": round(match_ratio, 4),
            "unalignedLines": len(dialogue_lines),
            "avgConfidence": 0.0,
            "cues": len(fallback),
            "lowLines": [],
        }

    d_to_w: dict[int, int] = {}
    for b in blocks:
        for offset in range(b.size):
            d_to_w[b.a + offset] = anchor + b.b + offset

    line_ranges: list[tuple[int, int]] = []
    cursor = 0
    for line in dialogue_lines:
        cnt = len(tokenize_sentence(line))
        line_ranges.append((cursor, cursor + cnt))
        cursor += cnt

    def cluster_time(idxs: list[int], tokens: int = 0) -> tuple[float, float, int]:
        """Tightest cluster of matched word indices (drops stray matches).

        The span is capped so a chain of sparse matches cannot stretch one
        subtitle line across a long montage/pause.
        """
        ordered = sorted(idxs)
        clusters: list[list[int]] = [[ordered[0]]]
        for wi in ordered[1:]:
            prev = clusters[-1][-1]
            time_gap = w_words[wi]["start"] - w_words[prev]["end"]
            if time_gap <= 3.0 and wi - prev <= 12:
                clusters[-1].append(wi)
            else:
                clusters.append([wi])
        max_span = max(6.0, min(35.0, 0.6 * tokens + 3.0))
        best: list[int] = []
        for cluster in clusters:
            if w_words[cluster[-1]]["end"] - w_words[cluster[0]]["start"] <= max_span:
                candidate = cluster
            else:
                candidate = []
                left = 0
                for right in range(len(cluster)):
                    while (
                        right > left
                        and w_words[cluster[right]]["end"] - w_words[cluster[left]]["start"] > max_span
                    ):
                        left += 1
                    if right - left + 1 > len(candidate):
                        candidate = cluster[left : right + 1]
            if len(candidate) > len(best):
                best = candidate
        return w_words[best[0]]["start"], w_words[best[-1]]["end"], len(best)

    meta: list[dict[str, Any]] = []
    for line_idx, (t_start, t_end) in enumerate(line_ranges):
        idxs = sorted(d_to_w[i] for i in range(t_start, t_end) if i in d_to_w)
        item: dict[str, Any] = {
            "line": line_idx,
            "tokens": max(1, t_end - t_start),
            "start": None,
            "end": None,
            "confidence": 0.0,
        }
        if idxs:
            start, end, count = cluster_time(idxs, item["tokens"])
            item["start"] = start
            item["end"] = end
            item["confidence"] = count / item["tokens"]
        meta.append(item)

    # Second pass: the global matcher can bind a run of repeated phrases to the
    # wrong occurrence, producing implausibly compressed cues. Re-align every
    # unreliable run locally against the whisper words between its neighbours.
    def reliable(item: dict[str, Any]) -> bool:
        return (
            item["start"] is not None
            and item["confidence"] >= 0.5
            and (item["end"] - item["start"]) / max(1, item["tokens"]) >= 0.16
        )

    n = len(meta)
    for _ in range(2):
        i = 0
        while i < n:
            if reliable(meta[i]):
                i += 1
                continue
            j = i
            while j < n and not reliable(meta[j]):
                j += 1
            prev_end = w_words[0]["start"] - 0.5
            if i > 0:
                k = i - 1
                while k >= 0 and not reliable(meta[k]):
                    k -= 1
                if k >= 0:
                    prev_end = meta[k]["end"]
            next_start = meta[j]["start"] if j < n and reliable(meta[j]) else None
            win = [
                k for k, w in enumerate(w_words)
                if w["start"] >= prev_end - 0.05 and (next_start is None or w["start"] <= next_start + 0.05)
            ]
            local_d: list[str] = []
            local_ranges: list[tuple[int, int]] = []
            cursor = 0
            for li in range(i, j):
                toks = tokenize_sentence(dialogue_lines[li])
                local_ranges.append((cursor, cursor + len(toks)))
                local_d.extend(toks)
                cursor += len(toks)
            local_w = [w_words[k]["w"] for k in win]
            if local_d and len(local_w) >= max(3, int(len(local_d) * 0.5)):
                local_blocks = difflib.SequenceMatcher(
                    None, local_d, local_w, autojunk=False
                ).get_matching_blocks()
                local_map: dict[int, int] = {}
                for b in local_blocks:
                    for off in range(b.size):
                        local_map[b.a + off] = win[b.b + off]
                local_matched = sum(b.size for b in local_blocks)
                if local_matched >= max(3, int(len(local_d) * 0.5)):
                    for li_local, li in enumerate(range(i, j)):
                        ts, te = local_ranges[li_local]
                        idxs = [local_map[t] for t in range(ts, te) if t in local_map]
                        if idxs:
                            start, end, count = cluster_time(idxs, meta[li]["tokens"])
                            meta[li]["start"] = start
                            meta[li]["end"] = end
                            meta[li]["confidence"] = count / meta[li]["tokens"]
            i = j

    # Interpolate lines still without any matched word between aligned neighbours.
    i = 0
    while i < n:
        if meta[i]["start"] is not None:
            i += 1
            continue
        j = i
        while j < n and meta[j]["start"] is None:
            j += 1
        prev_end = meta[i - 1]["end"] if i > 0 else 0.0
        next_start = meta[j]["start"] if j < n else None
        group = meta[i:j]
        total_tokens = sum(g["tokens"] for g in group)

        if next_start is not None:
            span = max(0.35 * len(group), next_start - prev_end - 0.1)
            cursor = prev_end + 0.05
            for g in group:
                dur = max(0.35, span * g["tokens"] / total_tokens)
                g["start"] = cursor
                g["end"] = cursor + dur
                cursor = g["end"] + 0.02
            if cursor - 0.02 > next_start:
                scale = (next_start - prev_end - 0.1) / max(0.1, cursor - 0.02 - prev_end)
                scale = min(1.0, max(0.25, scale))
                cursor = prev_end + 0.05
                for g in group:
                    dur = max(0.3, (g["end"] - g["start"]) * scale)
                    g["start"] = cursor
                    g["end"] = cursor + dur
                    cursor = g["end"] + 0.02
        else:
            cursor = prev_end + 0.05
            for g in group:
                dur = min(9.0, max(0.6, 0.34 * g["tokens"]))
                g["start"] = cursor
                g["end"] = cursor + dur
                cursor = g["end"] + 0.02
        i = j

    # Enforce monotonic, non-overlapping cues.
    last_end = -1.0
    for g in meta:
        g["start"] = max(float(g["start"]), last_end + 0.02)
        g["end"] = max(float(g["end"]), g["start"] + 0.35)
        last_end = g["end"]
    for k in range(n - 1):
        if meta[k]["end"] > meta[k + 1]["start"] - 0.02:
            meta[k]["end"] = max(meta[k]["start"] + 0.05, meta[k + 1]["start"] - 0.02)

    dialogue_cues = [
        {"start": g["start"], "end": g["end"], "en": dialogue_lines[g["line"]]}
        for g in meta
    ]

    # Preserve intro/practice speech that is outside the official dialogue.
    combined = list(dialogue_cues)
    audio_end = max((s["end"] for s in seg_cues), default=0.0)
    extras: list[dict[str, Any]] = []
    for seg in sorted(seg_cues, key=lambda s: (s["start"], s["end"])):
        if seg.get("noSpeech", 0.0) > 0.65 or seg.get("logprob", 0.0) < -1.2:
            continue
        if seg["end"] - seg["start"] < 0.4:
            continue
        # Drop trailing decoder hallucinations ("you") in the last second.
        if seg["end"] - seg["start"] < 0.8 and seg["start"] > audio_end - 1.2:
            continue
        overlaps = any(
            not (seg["end"] <= dc["start"] + 0.05 or seg["start"] >= dc["end"] - 0.05)
            for dc in dialogue_cues
        )
        if overlaps:
            continue
        # Chunk overlap can yield the same utterance twice; keep the longer copy.
        if extras and seg["start"] < extras[-1]["end"] - 0.05:
            if seg["end"] - seg["start"] > extras[-1]["end"] - extras[-1]["start"]:
                extras[-1] = {"start": seg["start"], "end": seg["end"], "en": seg["en"]}
            continue
        extras.append({"start": seg["start"], "end": seg["end"], "en": seg["en"]})
    combined.extend(extras)
    combined.sort(key=lambda c: (c["start"], c["end"]))

    stats = {
        "mode": "voa+whisper",
        "lines": len(dialogue_lines),
        "tokens": len(d_seq),
        "matchedTokens": matched_tokens,
        "matchRatio": round(match_ratio, 4),
        "unalignedLines": sum(1 for g in meta if g["confidence"] == 0.0),
        "avgConfidence": round(sum(g["confidence"] for g in meta) / max(1, n), 4),
        "cues": len(combined),
        "lowLines": [
            {
                "i": g["line"],
                "conf": round(g["confidence"], 2),
                "start": round(float(g["start"]), 2),
                "text": dialogue_lines[g["line"]][:70],
            }
            for g in meta if g["confidence"] < 0.5
        ][:12],
        "lineTimes": [
            {
                "i": g["line"],
                "s": round(float(g["start"]), 2),
                "e": round(float(g["end"]), 2),
                "c": round(g["confidence"], 2),
            }
            for g in meta
        ],
    }
    return combined, stats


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
    seen: set[tuple[int, int]] = set()

    def add(level: int, num: int, raw_title: str, mp4: Path) -> None:
        if (level, num) in seen:
            return
        raw_title = re.sub(r"\s*\(\d+\)\s*$", "", raw_title).strip()
        raw_title = re.sub(r"^[-–:_\s]+", "", raw_title).strip()
        stem = f"L{level}E{num:02d} - {raw_title}"
        items.append({
            "level": level,
            "lesson": num,
            "title": f"Let's Learn English L{level}E{num:02d} - {raw_title}",
            "stem": stem,
            "src": mp4,
        })
        seen.add((level, num))

    if LEVEL1_DIR.exists():
        for mp4 in sorted(LEVEL1_DIR.glob("*.mp4")):
            # Handles both "Lesson 12 ..." and "P12-Lesson 12 ...".
            name = re.sub(r"^P\d+\s*[-_]\s*", "", mp4.stem, flags=re.I)
            m = re.match(r"Lesson\s+(\d+)\s*(?:[-–:_]\s*)?(.+)$", name, re.I)
            if not m:
                continue
            add(1, int(m.group(1)), m.group(2), mp4)

    if LEVEL2_DIR.exists():
        for mp4 in sorted(LEVEL2_DIR.glob("*.mp4")):
            name = re.sub(r"^P\d+\s*[-_]\s*", "", mp4.stem, flags=re.I)
            m = re.search(r"Lesson\s+(\d+)\s*(?:[-–:_]\s*)?(.+)$", name, re.I)
            if not m:
                continue
            add(2, int(m.group(1)), m.group(2), mp4)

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


class _Word:
    __slots__ = ("word", "start", "end")

    def __init__(self, word: str, start: float, end: float) -> None:
        self.word = word
        self.start = start
        self.end = end


class _Segment:
    __slots__ = ("text", "start", "end", "words", "no_speech_prob", "avg_logprob")

    def __init__(
        self, text: str, start: float, end: float, words: list[_Word],
        no_speech_prob: float, avg_logprob: float,
    ) -> None:
        self.text = text
        self.start = start
        self.end = end
        self.words = words
        self.no_speech_prob = no_speech_prob
        self.avg_logprob = avg_logprob


def transcribe_chunked(model: Any, audio: Any, chunk_sec: float = 120.0, overlap: float = 2.0) -> list[_Segment]:
    """Transcribe long audio in overlapping chunks.

    Whole-file decoding can stop early or drift on long videos; chunking keeps
    word timestamps local and reliable. A small overlap avoids losing a word at
    each boundary.
    """
    sample_rate = 16000
    total = len(audio) / sample_rate
    out: list[_Segment] = []
    pos = 0.0
    while pos < total:
        end = min(total, pos + chunk_sec + overlap)
        chunk = audio[int(pos * sample_rate): int(end * sample_rate)]
        segments, _ = model.transcribe(
            chunk, language="en", word_timestamps=True, vad_filter=True,
            condition_on_previous_text=False,
        )
        cutoff = 0.0 if pos == 0 else pos + overlap * 0.5
        for seg in segments:
            seg_start = pos + float(seg.start)
            seg_end = pos + float(seg.end)
            if seg_end <= cutoff:
                continue
            words = [
                _Word(str(w.word), pos + float(w.start), pos + float(w.end))
                for w in (seg.words or [])
                if pos + float(w.end) > cutoff
            ]
            out.append(_Segment(
                text=seg.text,
                start=max(seg_start, cutoff),
                end=seg_end,
                words=words,
                no_speech_prob=float(getattr(seg, "no_speech_prob", 0.0) or 0.0),
                avg_logprob=float(getattr(seg, "avg_logprob", 0.0) or 0.0),
            ))
        pos += chunk_sec
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Import & align VOA Let's Learn English videos into Shows")
    parser.add_argument("--model", default="small", help="faster-whisper model (default: small)")
    parser.add_argument("--cpu-threads", type=int, default=0, help="Whisper CPU threads (0 = auto)")
    parser.add_argument("--limit", type=int, default=0, help="Process only first N videos (0 = all)")
    parser.add_argument("--level", type=int, choices=(1, 2), default=0, help="Only one course level")
    parser.add_argument("--start", type=int, default=0, help="First lesson number (inclusive)")
    parser.add_argument("--end", type=int, default=0, help="Last lesson number (inclusive)")
    parser.add_argument("--ids", nargs="+", type=int, default=[], help="Only these lesson numbers")
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing .srt files")
    parser.add_argument("--no-index", action="store_true", help="Skip rebuilding public/shows/index.json")
    parser.add_argument("--translate", action="store_true", help="Translate cues into Chinese with DeepSeek")
    parser.add_argument("--report", default="local-media/voa-align-report.jsonl", help="Alignment report path")
    args = parser.parse_args()

    videos = discover_videos()
    if not videos:
        print("No VOA Level 1/Level 2 videos found.")
        return 1
    if args.level:
        videos = [v for v in videos if v["level"] == args.level]
    if args.start:
        videos = [v for v in videos if v["lesson"] >= args.start]
    if args.end:
        videos = [v for v in videos if v["lesson"] <= args.end]
    if args.ids:
        wanted = set(args.ids)
        videos = [v for v in videos if v["lesson"] in wanted]
    if args.limit > 0:
        videos = videos[: args.limit]
    if not videos:
        print("No videos matched the requested range.")
        return 1

    SHOWS_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    SHOWS_PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    print("Fetching VOA lesson indexes...")
    l1_urls = parse_index_lessons(LEVEL1_INDEX_URL, 1)
    l2_urls = parse_index_lessons(LEVEL2_INDEX_URL, 2)
    print(f"Found VOA URLs: Level 1={len(l1_urls)}, Level 2={len(l2_urls)}, local videos={len(videos)}")

    from faster_whisper import WhisperModel
    threads = args.cpu_threads or max(4, (os.cpu_count() or 4) // 2)
    print(f"Loading faster-whisper model ({args.model}, int8, {threads} threads)...")
    model = WhisperModel(args.model, device="cpu", compute_type="int8", cpu_threads=threads)
    api_key, ds_model = load_deepseek_key() if args.translate else ("", "")
    report_path = ROOT / args.report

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
        if not dialogue_lines:
            print(f"  [warn] no VOA dialogue text for L{item['level']}E{item['lesson']:02d}")

        t0 = time.time()
        audio_arr = decode_audio_ffmpeg(item["src"])
        whisper_segments = transcribe_chunked(model, audio_arr)
        cues, stats = build_aligned_cues(whisper_segments, dialogue_lines)
        if args.translate and api_key:
            translate_cues_zh(cues, api_key, ds_model)
        write_srt(cues, out_srt)

        langs = ["en", "zh"] if any(c.get("zh") for c in cues) else ["en"]
        meta = {
            "title": item["title"],
            "subtitleLanguages": langs,
        }
        if stats.get("mode") != "whisper-fallback":
            meta["cueGranularity"] = "aligned"
        out_json.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        stats.update({"stem": stem, "level": item["level"], "lesson": item["lesson"], "seconds": round(time.time() - t0, 1)})
        with report_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(stats, ensure_ascii=False) + "\n")

        flag = ""
        if stats.get("matchRatio", 0) < 0.75 or stats.get("unalignedLines", 0) > max(2, stats.get("lines", 0) * 0.1):
            flag = "  [check]"
        print(
            f"  -> {len(cues)} cues, match {stats.get('matchRatio', 0):.0%}, "
            f"unaligned {stats.get('unalignedLines', 0)}/{stats.get('lines', 0)}, "
            f"{stats['seconds']}s{flag}"
        )

    if not args.no_index:
        print("Rebuilding public/shows/index.json...")
        subprocess.run(["node", str(ROOT / "scripts" / "build-shows-index.mjs")], cwd=str(ROOT), check=True)
    print("All done!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
