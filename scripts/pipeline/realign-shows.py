"""
Align public/shows/*.srt subtitle timestamps to local-media/shows/*.mp4 audio tracks
using faster-whisper word timestamps, while preserving official cleaned SRT text.

Usage:
  python scripts/pipeline/realign-shows.py --all --workers 4 --threads 4
  python scripts/pipeline/realign-shows.py --files "S01E01 - Pilot.srt"
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
from difflib import SequenceMatcher
from pathlib import Path
import os
import re
import statistics
import subprocess
import sys
import time
import numpy as np

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

ROOT = Path(__file__).resolve().parent.parent.parent
SHOWS_SRT_DIR = ROOT / "public" / "shows"
SHOWS_VIDEO_DIR = ROOT / "local-media" / "shows"

_MODEL = None


def norm_word(token: str) -> str:
    return re.sub(r"[^a-z0-9]", "", token.lower())


def tokenize_text(text: str) -> list[str]:
    return [norm_word(w) for w in re.findall(r"[A-Za-z0-9'’-]+", text) if norm_word(w)]


def parse_ts(raw: str) -> float:
    p = raw.strip().replace(",", ".").split(":")
    if len(p) == 3:
        return int(p[0]) * 3600 + int(p[1]) * 60 + float(p[2])
    if len(p) == 2:
        return int(p[0]) * 60 + float(p[1])
    return float(p[0])


def fmt_ts(sec: float) -> str:
    total_ms = max(0, int(round(sec * 1000)))
    ms = total_ms % 1000
    s = (total_ms // 1000) % 60
    m = (total_ms // 60000) % 60
    h = total_ms // 3600000
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def parse_srt_blocks(text: str) -> list[dict]:
    blocks = re.split(r"\n{2,}", text.replace("\ufeff", "").replace("\r\n", "\n").strip())
    cues = []
    for block in blocks:
        lines = [l.strip() for l in block.split("\n") if l.strip()]
        if not lines:
            continue
        ts_idx = next((i for i, l in enumerate(lines) if "-->" in l), -1)
        if ts_idx < 0:
            continue
        parts = lines[ts_idx].split("-->")
        if len(parts) < 2:
            continue
        start = parse_ts(parts[0])
        end = parse_ts(parts[1].split()[0])
        body = lines[ts_idx + 1:]
        if not body or end <= start:
            continue
        cues.append({"start": start, "end": end, "lines": body})
    return cues


def get_model(model_name: str, cpu_threads: int):
    global _MODEL
    if _MODEL is None:
        from faster_whisper import BatchedInferencePipeline, WhisperModel
        base = WhisperModel(
            model_name,
            device="cpu",
            compute_type="int8",
            cpu_threads=cpu_threads,
            local_files_only=True,
        )
        _MODEL = BatchedInferencePipeline(model=base)
    return _MODEL


def realign_show(srt_name: str, model_name: str, cpu_threads: int) -> str:
    srt_path = SHOWS_SRT_DIR / srt_name
    stem = srt_path.stem
    video_path = SHOWS_VIDEO_DIR / f"{stem}.mp4"
    if not srt_path.exists() or not video_path.exists():
        return f"[Skip] {srt_name}: missing srt or mp4"

    cues = parse_srt_blocks(srt_path.read_text(encoding="utf-8"))
    if not cues:
        return f"[Skip] {srt_name}: empty"

    t0 = time.time()
    pcm = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(video_path),
        "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "1", "-ar", "16000", "-",
    ])
    audio = np.frombuffer(pcm, dtype=np.float32)

    model = get_model(model_name, cpu_threads)
    segments, _ = model.transcribe(
        audio,
        language="en",
        beam_size=1,
        best_of=1,
        temperature=0.0,
        condition_on_previous_text=False,
        word_timestamps=True,
        batch_size=8,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 200},
    )

    asr_words: list[tuple[str, float, float]] = []
    for seg in segments:
        if not seg.words:
            continue
        for w in seg.words:
            nw = norm_word(w.word)
            if nw:
                asr_words.append((nw, float(w.start), float(w.end)))
    asr_tokens = [w[0] for w in asr_words]

    target_tokens: list[str] = []
    cue_ranges: list[tuple[int, int]] = []
    for cue in cues:
        en_text = " ".join(l for l in cue["lines"] if not re.search(r"[\u4e00-\u9fff]", l))
        words = tokenize_text(en_text)
        s_idx = len(target_tokens)
        target_tokens.extend(words)
        cue_ranges.append((s_idx, len(target_tokens)))

    matched: list[tuple[float, float] | None] = [None] * len(target_tokens)
    if target_tokens and asr_tokens:
        sm = SequenceMatcher(None, target_tokens, asr_tokens, autojunk=False)
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == "equal":
                for k in range(i2 - i1):
                    _, st, ed = asr_words[j1 + k]
                    matched[i1 + k] = (st, ed)

    # First pass: estimate global median delta to reject out-of-window false matches
    deltas = []
    for idx, (s_tok, e_tok) in enumerate(cue_ranges):
        hits = [matched[t] for t in range(s_tok, e_tok) if matched[t] is not None]
        if len(hits) >= max(2, (e_tok - s_tok) // 2):
            d = hits[0][0] - cues[idx]["start"]
            if abs(d) < 8.0:
                deltas.append(d)
    median_delta = statistics.median(deltas) if deltas else 0.0

    # Second pass: collect validated anchors per cue
    anchored_starts: list[float | None] = [None] * len(cues)
    anchored_ends: list[float | None] = [None] * len(cues)
    for idx, (s_tok, e_tok) in enumerate(cue_ranges):
        orig_s = cues[idx]["start"]
        orig_e = cues[idx]["end"]
        valid_pairs = [
            (t, matched[t])
            for t in range(s_tok, e_tok)
            if matched[t] is not None and abs((matched[t][0] - orig_s) - median_delta) <= 3.0
        ]
        if valid_pairs:
            a_s = max(0.0, valid_pairs[0][1][0] - 0.04)
            last_tok_idx, last_hit = valid_pairs[-1]
            # Only trust ASR end if one of the final 2 tokens of the cue matched in-window
            tail_matched = (e_tok - 1 - last_tok_idx) <= 1
            if tail_matched:
                a_e = max(a_s + 0.45, last_hit[1] + 0.12)
            else:
                a_e = max(a_s + 0.45, orig_e + (a_s - orig_s))
            anchored_starts[idx] = a_s
            anchored_ends[idx] = a_e

    # Apply anchored times or interpolated delta for unanchored (e.g. music/offscreen) cues
    snapped_count = 0
    for idx, cue in enumerate(cues):
        if anchored_starts[idx] is not None:
            cue["start"] = anchored_starts[idx]
            cue["end"] = anchored_ends[idx]
            snapped_count += 1
        else:
            cue["start"] = max(0.0, cue["start"] + median_delta)
            cue["end"] = max(cue["start"] + 0.45, cue["end"] + median_delta)

    # Enforce strict monotonic non-overlapping bounds
    for idx in range(len(cues) - 1):
        if cues[idx]["end"] > cues[idx + 1]["start"] - 0.02:
            if cues[idx + 1]["start"] - cues[idx]["start"] >= 0.25:
                cues[idx]["end"] = cues[idx + 1]["start"] - 0.02
            else:
                cues[idx + 1]["start"] = cues[idx]["end"] + 0.02
                if cues[idx + 1]["end"] <= cues[idx + 1]["start"]:
                    cues[idx + 1]["end"] = cues[idx + 1]["start"] + 0.5

    out = "\n\n".join(
        f"{i + 1}\n{fmt_ts(c['start'])} --> {fmt_ts(c['end'])}\n" + "\n".join(c["lines"])
        for i, c in enumerate(cues)
    ) + "\n"
    srt_path.write_text(out, encoding="utf-8")
    elapsed = time.time() - t0
    return f"[Done] {srt_name}: {snapped_count}/{len(cues)} snapped (median={median_delta:+.2f}s) in {elapsed:.1f}s"


def _worker(args):
    return realign_show(*args)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--files", nargs="*")
    parser.add_argument("--model", default="small")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()

    if args.all:
        targets = sorted(p.name for p in SHOWS_SRT_DIR.glob("*.srt"))
    elif args.files:
        targets = args.files
    else:
        print("Specify --all or --files", file=sys.stderr)
        sys.exit(1)

    if args.workers <= 1 or len(targets) == 1:
        for name in targets:
            print(realign_show(name, args.model, args.threads), flush=True)
    else:
        tasks = [(name, args.model, args.threads) for name in targets]
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            for res in pool.map(_worker, tasks):
                print(res, flush=True)


if __name__ == "__main__":
    main()
