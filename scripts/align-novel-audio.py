"""
Align novel chapter text (public/novel-data/chapters/**/*.json) with local TTS
audio (local-media/novels/**/*.mp3) using faster-whisper word timestamps.

This is the same approach as align-podcasts.py: transcribe with word-level
timestamps, then use difflib.SequenceMatcher to map the source text tokens to
ASR word timestamps. This gives word-accurate cue boundaries even when TTS
reads several sentences inside one paragraph.

Requires the Python environment with faster-whisper installed (e.g. `py`).

Usage:
  py scripts/align-novel-audio.py --chapter vol-1/001-The-Red-Bike
  py scripts/align-novel-audio.py --volume vol-1 --workers 2 --threads 6
  py scripts/align-novel-audio.py --all --workers 2 --threads 6
  py scripts/align-novel-audio.py --chapter vol-1/001-The-Red-Bike --dry-run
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

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

ROOT = Path(__file__).resolve().parent.parent
CHAPTERS_DIR = ROOT / "public" / "novel-data" / "chapters"
AUDIO_DIR = ROOT / "local-media" / "novels"

_MODEL = None


def norm_word(token: str) -> str:
    return re.sub(r"[^a-z0-9]", "", token.lower())


def tokenize_text(text: str) -> list[str]:
    return [norm_word(w) for w in re.findall(r"[A-Za-z0-9'’-]+", text) if norm_word(w)]


def split_story(text: str) -> list[str]:
    """The novel story is stored as one paragraph per line."""
    return [p.strip() for p in (text or "").split("\n\n") if p.strip()]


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


def align_chapter(chapter_file: Path, model_name: str, cpu_threads: int,
                  force: bool, dry_run: bool) -> str:
    try:
        data = json.loads(chapter_file.read_text(encoding="utf-8"))
    except Exception as e:
        return f"[ERROR] {chapter_file.name}: bad json - {e}"

    # Only skip chapters with a clean Whisper alignment. Chapters carrying a
    # "+boundaryfix" suffix were produced by the deprecated heuristic patcher
    # and must be redone by real Whisper, not skipped.
    alignment = str(data.get("alignment", ""))
    if (alignment.startswith("whisper") and "+" not in alignment
            and not force and not dry_run):
        return f"[Skip] {chapter_file.name}: already whisper-aligned"

    chapter_id = data.get("id", "")
    paragraphs = split_story(data.get("story", ""))
    if not paragraphs:
        return f"[Skip] {chapter_file.name}: empty story"

    audio_path = AUDIO_DIR / f"{chapter_id}.mp3".replace("/", os.sep)
    if not audio_path.exists():
        return f"[Skip] {chapter_file.name}: audio missing"

    # Build token list and map each token to its paragraph index, same as
    # align-podcasts.py but grouped by paragraph instead of line.
    target_tokens: list[str] = []
    token_para_idx: list[int] = []
    for p_idx, para in enumerate(paragraphs):
        words = tokenize_text(para)
        target_tokens.extend(words)
        token_para_idx.extend([p_idx] * len(words))

    if not target_tokens:
        return f"[Skip] {chapter_file.name}: no tokens"

    t0 = time.time()
    try:
        pcm = subprocess.check_output([
            "ffmpeg", "-v", "error", "-i", str(audio_path),
            "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "1", "-ar", "16000", "-",
        ])
    except Exception as e:
        return f"[ERROR] {chapter_file.name}: ffmpeg - {e}"

    import numpy as np
    audio_np = np.frombuffer(pcm, dtype=np.float32)
    duration = float(len(audio_np)) / 16000.0

    try:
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
    except Exception as e:
        return f"[ERROR] {chapter_file.name}: whisper - {e}"

    asr_tokens = [w[0] for w in asr_words]
    if not duration:
        duration = float(getattr(info, "duration", 0.0) or (asr_words[-1][2] if asr_words else 0.0))

    if dry_run:
        ratio = len(asr_tokens) / max(1, len(target_tokens)) * 100
        return (f"[Dry] {chapter_file.name}: {len(paragraphs)} paras / "
                f"{len(target_tokens)} tokens / {len(asr_words)} ASR words / "
                f"{ratio:.0f}% / {duration:.1f}s")

    # Align target tokens to ASR word timestamps (identical logic to podcasts).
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

    anchor_indices = [i for i, v in enumerate(matched_time) if v is not None]
    if not anchor_indices:
        total = max(1, len(target_tokens))
        for i in range(total):
            matched_time[i] = (duration * i / total, duration * (i + 1) / total)
    else:
        first_idx = anchor_indices[0]
        first_t = matched_time[first_idx][0]
        for i in range(first_idx):
            t = first_t * i / max(1, first_idx)
            t_next = first_t * (i + 1) / max(1, first_idx)
            matched_time[i] = (t, max(t + 0.05, t_next))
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
        for i in range(last_idx + 1, len(target_tokens)):
            step = i - last_idx
            s = last_t + (tail_end - last_t) * ((step - 1) / tail_n)
            e = last_t + (tail_end - last_t) * (step / tail_n)
            matched_time[i] = (s, max(s + 0.05, e))

    # Aggregate word-level times into paragraph-level cues.
    para_times: list[list[tuple[float, float]]] = [[] for _ in paragraphs]
    for tok_idx, para_idx in enumerate(token_para_idx):
        para_times[para_idx].append(matched_time[tok_idx])

    cues = []
    prev_end = 0.0
    for p_idx, para in enumerate(paragraphs):
        times = para_times[p_idx]
        if times:
            raw_start = times[0][0]
            raw_end = times[-1][1]
        else:
            raw_start = prev_end
            raw_end = prev_end + 1.0
        # Give short paragraphs enough highlight time: at least one second per
        # 4 words and never under 0.4s. Whisper's raw_end is often extremely
        # short for a 1-3 word line, which otherwise yields absurd wps values.
        word_count = len(para_times[p_idx])
        min_span = max(0.4, word_count / 4.0)
        start_sec = round(max(prev_end, max(0.0, raw_start - 0.05)), 2)
        end_sec = round(max(start_sec + min_span, raw_end + 0.08), 2)
        # Clamp to the real audio duration; keep a positive span if we hit it.
        if duration and end_sec > duration:
            end_sec = round(duration, 2)
        if end_sec <= start_sec:
            end_sec = round(start_sec + 0.1, 2)
        # Advance by END of this cue, not its start. Using start_sec here lets
        # a short cue share its start with the next one and collapse to 0.1s.
        prev_end = end_sec
        cues.append({
            "id": f"{chapter_id}-{p_idx}",
            "index": p_idx,
            "startSec": start_sec,
            "endSec": end_sec,
            "text": para,
        })

    # Tighten endSec so consecutive highlight ranges don't overlap.
    for i in range(len(cues) - 1):
        if cues[i]["endSec"] > cues[i + 1]["startSec"]:
            cues[i]["endSec"] = round(
                max(cues[i]["startSec"] + 0.1, cues[i + 1]["startSec"] - 0.02), 2)

    match_ratio = len(anchor_indices) / max(1, len(target_tokens)) * 100
    data["cues"] = cues
    data["audioUrl"] = f"/novels/{chapter_id}.mp3"
    data["audioDurationSec"] = round(duration, 2)
    data["alignment"] = f"whisper-{model_name}"
    chapter_file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return (f"[Done] {chapter_file.name}: {len(cues)} cues / "
            f"{match_ratio:.1f}% word match / {duration:.1f}s / {time.time()-t0:.1f}s")


def _worker(args):
    return align_chapter(*args)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--chapter", help="e.g. vol-1/001-The-Red-Bike")
    ap.add_argument("--volume", help="e.g. vol-1")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--model", default="tiny.en", help="Whisper model size")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--threads", type=int, default=6)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    if args.chapter:
        files = [CHAPTERS_DIR / f"{args.chapter}.json"]
    elif args.volume:
        files = sorted((CHAPTERS_DIR / args.volume).glob("*.json"))
    elif args.all:
        files = sorted(CHAPTERS_DIR.glob("vol-*/*.json"))
    else:
        ap.error("specify --all, --volume, or --chapter")

    files = [f for f in files if f.exists() and f.parent.name in ("vol-1", "vol-2", "vol-3")]
    if not files:
        print("No chapter files found")
        return

    print(f"Aligning {len(files)} chapters with {args.model} "
          f"(workers={args.workers}, threads={args.threads})", flush=True)

    tasks = [(f, args.model, args.threads, args.force, args.dry_run) for f in files]
    ok = err = skip = 0
    if args.workers <= 1:
        results = [align_chapter(*t) for t in tasks]
    else:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            results = [f.result() for f in as_completed([pool.submit(_worker, t) for t in tasks])]

    for line in results:
        print(line, flush=True)
        if line.startswith("[Done]") or line.startswith("[Dry]"):
            ok += 1
        elif line.startswith("[ERROR]"):
            err += 1
        else:
            skip += 1
    print(f"\nDone: ok={ok} skip={skip} error={err}", flush=True)
    if err:
        sys.exit(1)


if __name__ == "__main__":
    main()
