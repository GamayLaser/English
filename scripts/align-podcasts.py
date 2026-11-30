"""
Align podcast transcripts (public/podcast-data/episodes/*.json) with audio
(local-media/podcasts/*.m4a) using faster-whisper word timestamps.

Usage:
  python scripts/align-podcasts.py --episodes 1
  python scripts/align-podcasts.py --all --workers 2 --threads 6
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
from difflib import SequenceMatcher
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import numpy as np

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

ROOT = Path(__file__).resolve().parent.parent
EPISODES_DIR = ROOT / "public" / "podcast-data" / "episodes"
AUDIO_DIR = ROOT / "local-media" / "podcasts"

_MODEL = None


def norm_word(token: str) -> str:
    return re.sub(r"[^a-z0-9]", "", token.lower())


def tokenize_line(text: str) -> list[str]:
    return [norm_word(w) for w in re.findall(r"[A-Za-z0-9'’-]+", text) if norm_word(w)]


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


def align_episode(ep_num: int, model_name: str, cpu_threads: int, force: bool) -> str:
    padded = f"{ep_num:03d}"
    ep_path = EPISODES_DIR / f"{padded}.json"
    audio_path = AUDIO_DIR / f"{padded}.m4a"

    if not ep_path.exists() or not audio_path.exists():
        return f"[Skip] {padded}: missing json or m4a"

    data = json.loads(ep_path.read_text(encoding="utf-8"))
    if not force and isinstance(data.get("cues"), list) and len(data["cues"]) > 0:
        return f"[Skip] {padded}: already aligned ({len(data['cues'])} cues)"

    paragraphs: list[str] = data.get("paragraphs") or []
    lines: list[dict] = []
    target_tokens: list[str] = []
    token_line_idx: list[int] = []

    for p_idx, para in enumerate(paragraphs):
        for raw_line in para.split("\n"):
            text = raw_line.strip()
            if not text:
                continue
            line_idx = len(lines)
            words = tokenize_line(text)
            start_tok = len(target_tokens)
            target_tokens.extend(words)
            token_line_idx.extend([line_idx] * len(words))
            end_tok = len(target_tokens)
            lines.append({
                "id": f"{padded}-{line_idx}",
                "paragraphIndex": p_idx,
                "text": text,
                "startTok": start_tok,
                "endTok": end_tok,
            })

    if not lines:
        return f"[Skip] {padded}: no lines"

    t0 = time.time()
    pcm = subprocess.check_output(
        [
            "ffmpeg", "-v", "error", "-i", str(audio_path),
            "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "1", "-ar", "16000", "-",
        ]
    )
    audio_np = np.frombuffer(pcm, dtype=np.float32)
    duration = float(len(audio_np)) / 16000.0

    model = get_model(model_name, cpu_threads)
    segments, info = model.transcribe(
        audio_np,
        language="en",
        beam_size=1,
        best_of=1,
        temperature=0.0,
        condition_on_previous_text=False,
        without_timestamps=False,
        word_timestamps=True,
        batch_size=8,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 300},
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
    if not duration:
        duration = float(getattr(info, "duration", 0.0) or (asr_words[-1][2] if asr_words else 0.0))

    # Align target tokens -> asr word timestamps
    matched_time: list[tuple[float, float] | None] = [None] * len(target_tokens)
    if target_tokens and asr_tokens:
        sm = SequenceMatcher(None, target_tokens, asr_tokens, autojunk=False)
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == "equal":
                for k in range(i2 - i1):
                    _, st, ed = asr_words[j1 + k]
                    matched_time[i1 + k] = (st, ed)
            elif tag == "replace" and (i2 - i1) > 0 and (j2 - j1) > 0:
                span_start = asr_words[j1][1]
                span_end = asr_words[j2 - 1][2]
                n_tgt = i2 - i1
                for k in range(n_tgt):
                    frac0 = k / n_tgt
                    frac1 = (k + 1) / n_tgt
                    st = span_start + (span_end - span_start) * frac0
                    ed = span_start + (span_end - span_start) * frac1
                    matched_time[i1 + k] = (st, ed)

    # Interpolate any remaining unmatched target tokens monotonically
    anchor_indices = [idx for idx, val in enumerate(matched_time) if val is not None]
    if not anchor_indices:
        # Fallback proportional to token index
        total = max(1, len(target_tokens))
        for idx in range(len(target_tokens)):
            matched_time[idx] = (duration * idx / total, duration * (idx + 1) / total)
    else:
        first_idx = anchor_indices[0]
        first_t = matched_time[first_idx][0]
        for idx in range(first_idx):
            t = first_t * idx / max(1, first_idx)
            t_next = first_t * (idx + 1) / max(1, first_idx)
            matched_time[idx] = (t, max(t + 0.05, t_next))

        for a_pos in range(len(anchor_indices) - 1):
            left = anchor_indices[a_pos]
            right = anchor_indices[a_pos + 1]
            if right - left <= 1:
                continue
            t_left = matched_time[left][1]
            t_right = max(t_left, matched_time[right][0])
            gap_n = right - left
            for step in range(1, gap_n):
                s = t_left + (t_right - t_left) * ((step - 1) / gap_n)
                e = t_left + (t_right - t_left) * (step / gap_n)
                matched_time[left + step] = (s, max(s + 0.04, e))

        last_idx = anchor_indices[-1]
        last_t = matched_time[last_idx][1]
        tail_end = max(last_t + 0.5, duration)
        tail_n = max(1, len(target_tokens) - 1 - last_idx)
        for idx in range(last_idx + 1, len(target_tokens)):
            step = idx - last_idx
            s = last_t + (tail_end - last_t) * ((step - 1) / tail_n)
            e = last_t + (tail_end - last_t) * (step / tail_n)
            matched_time[idx] = (s, max(s + 0.05, e))

    cues: list[dict] = []
    prev_end = 0.0
    for idx, line in enumerate(lines):
        s_tok = line["startTok"]
        e_tok = line["endTok"]
        if e_tok > s_tok:
            raw_start = matched_time[s_tok][0]
            raw_end = matched_time[e_tok - 1][1]
        else:
            raw_start = prev_end
            raw_end = prev_end + 1.0

        start_sec = round(max(prev_end, max(0.0, raw_start - 0.05)), 2)
        end_sec = round(max(start_sec + 0.35, raw_end + 0.08), 2)
        prev_end = start_sec

        cues.append({
            "id": line["id"],
            "paragraphIndex": line["paragraphIndex"],
            "startSec": start_sec,
            "endSec": end_sec,
            "text": line["text"],
        })

    # Tighten endSec so consecutive cues don't overlap highlight ranges
    for idx in range(len(cues) - 1):
        if cues[idx]["endSec"] > cues[idx + 1]["startSec"]:
            cues[idx]["endSec"] = round(max(cues[idx]["startSec"] + 0.1, cues[idx + 1]["startSec"] - 0.02), 2)

    data["cues"] = cues
    ep_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    elapsed = time.time() - t0
    match_ratio = (len(anchor_indices) / max(1, len(target_tokens))) * 100
    return f"[Done] {padded}: {len(cues)} cues, {match_ratio:.1f}% word match in {elapsed:.1f}s"


def _worker(args: tuple[int, str, int, bool]) -> str:
    return align_episode(*args)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--episodes", type=int, nargs="*", help="Specific episode numbers (1..120)")
    parser.add_argument("--all", action="store_true", help="Align all episodes")
    parser.add_argument("--model", default="tiny.en", help="Whisper model size")
    parser.add_argument("--workers", type=int, default=2, help="Parallel worker processes")
    parser.add_argument("--threads", type=int, default=6, help="CPU threads per worker")
    parser.add_argument("--force", action="store_true", help="Re-align episodes that already have cues")
    args = parser.parse_args()

    if args.all:
        ep_nums = sorted(int(p.stem) for p in EPISODES_DIR.glob("*.json") if p.stem.isdigit())
    elif args.episodes:
        ep_nums = args.episodes
    else:
        print("Specify --episodes N ... or --all", file=sys.stderr)
        sys.exit(1)

    if args.workers <= 1 or len(ep_nums) == 1:
        for num in ep_nums:
            print(align_episode(num, args.model, args.threads, args.force), flush=True)
    else:
        tasks = [(num, args.model, args.threads, args.force) for num in ep_nums]
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            futs = [pool.submit(_worker, t) for t in tasks]
            for fut in as_completed(futs):
                print(fut.result(), flush=True)


if __name__ == "__main__":
    main()
