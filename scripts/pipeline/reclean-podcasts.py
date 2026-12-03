"""
Clean broken Podcast sentence splits / false periods AND re-align every cue
to local-media/podcasts/*.m4a using faster-whisper word timestamps + prosody punctuation.

Reads:
  public/podcast-data/episodes/{ep}.json
  public/podcast-data/cues/{ep}.json (merged into episode if needed)
  local-media/podcasts/{ep}.m4a

Writes updated clean paragraphs -> public/podcast-data/episodes/{ep}.json
Updates sentence-level cues     -> public/podcast-data/cues/{ep}.json

Usage:
  python scripts/pipeline/reclean-podcasts.py --episodes 1
  python scripts/pipeline/reclean-podcasts.py --all --workers 4 --threads 4
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
from difflib import SequenceMatcher
import gc
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import numpy as np

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

ROOT = Path(__file__).resolve().parent.parent.parent
EPISODES_DIR = ROOT / "public" / "podcast-data" / "episodes"
CUES_DIR = ROOT / "public" / "podcast-data" / "cues"
AUDIO_DIR = ROOT / "local-media" / "podcasts"

NON_TERMINAL_LAST_WORDS = {
    "a", "an", "the", "and", "or", "but", "so", "yet", "nor", "for", "of", "in",
    "on", "at", "by", "from", "to", "with", "into", "onto", "about", "after",
    "before", "during", "until", "while", "since", "because", "although", "if",
    "unless", "whether", "which", "who", "whom", "whose", "what", "when",
    "where", "why", "how", "i", "we", "they", "he", "she", "my",
    "our", "your", "their", "his", "its", "is", "are", "was", "were",
    "am", "be", "been", "being", "will", "would", "can", "could", "shall",
    "should", "may", "might", "must", "have", "has", "had", "do", "does", "did",
    "very", "also",
}

KEEP_UPPER_PREFIXES = (
    "I", "I'm", "I've", "I'll", "I'd",
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
    "January", "February", "March", "April", "May", "June", "July", "August",
    "September", "October", "November", "December",
    "English", "Christmas", "Thanksgiving", "Halloween", "Easter",
    "Mr.", "Mrs.", "Ms.", "Dr.", "Emma", "Jack", "Sarah", "Tom", "Nora",
)

_MODEL = None


def norm_word(token: str) -> str:
    return re.sub(r"[^a-z0-9]", "", token.lower())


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


def tokenize_paragraph(para: str) -> list[dict]:
    """Extract raw word items from a paragraph while preserving original break/punct hints."""
    items = []
    lines = [l.strip() for l in para.split("\n") if l.strip()]
    for l_idx, line in enumerate(lines):
        # Fix ",." typo (e.g. "will,.")
        line = re.sub(r",\.", ",", line)
        raw_parts = line.split()
        for w_idx, raw in enumerate(raw_parts):
            nw = norm_word(raw)
            if not nw:
                continue
            is_line_end = (w_idx == len(raw_parts) - 1) and (l_idx < len(lines) - 1)
            items.append({
                "raw": raw,
                "norm": nw,
                "had_break_after": is_line_end,
            })
    return items


def clean_end_punct(raw: str) -> str:
    m = re.search(r"([.!?]+|,)$", raw)
    return m.group(1) if m else ""


def strip_trailing_punct(raw: str) -> str:
    return re.sub(r"[.,!?]+$", "", raw)


def should_keep_cap(word: str, asr_raw: str | None) -> bool:
    core = strip_trailing_punct(word)
    if not core or not core[0].isupper():
        return False
    if core in KEEP_UPPER_PREFIXES or re.match(r"^(?:[A-Z]-){1,}[A-Z]$", core):
        return True
    if core.isupper() and len(core) <= 5:
        return True
    if asr_raw:
        asr_core = strip_trailing_punct(asr_raw.strip())
        if asr_core and asr_core[0].isupper():
            return True
        if asr_core and asr_core[0].islower():
            return False
    return False


def lowercase_first(raw: str) -> str:
    if not raw:
        return raw
    for idx, ch in enumerate(raw):
        if ch.isalpha():
            return raw[:idx] + ch.lower() + raw[idx + 1:]
    return raw


def uppercase_first(raw: str) -> str:
    if not raw:
        return raw
    for idx, ch in enumerate(raw):
        if ch.isalpha():
            return raw[:idx] + ch.upper() + raw[idx + 1:]
    return raw


def clean_and_align_episode(ep_num: int, model_name: str, cpu_threads: int) -> str:
    padded = f"{ep_num:03d}"
    ep_path = EPISODES_DIR / f"{padded}.json"
    cue_path = CUES_DIR / f"{padded}.json"
    audio_path = AUDIO_DIR / f"{padded}.m4a"
    if not ep_path.exists() or not audio_path.exists():
        return f"[Skip] {padded}: missing episode json or m4a"

    data = json.loads(ep_path.read_text(encoding="utf-8"))
    paragraphs: list[str] = data.get("paragraphs") or []
    if not paragraphs:
        return f"[Skip] {padded}: no paragraphs"

    t0 = time.time()
    pcm = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(audio_path),
        "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "1", "-ar", "16000", "-",
    ])
    audio_np = np.frombuffer(pcm, dtype=np.float32).copy()
    del pcm
    duration = float(len(audio_np)) / 16000.0

    model = get_model(model_name, cpu_threads)
    segments, _ = model.transcribe(
        audio_np,
        language="en",
        beam_size=1,
        best_of=1,
        temperature=0.0,
        condition_on_previous_text=False,
        without_timestamps=False,
        word_timestamps=True,
        batch_size=16,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 200},
    )

    asr_words: list[tuple[str, str, float, float]] = []
    for seg in segments:
        if not seg.words:
            continue
        for w in seg.words:
            raw_w = w.word.strip()
            nw = norm_word(raw_w)
            if nw:
                asr_words.append((raw_w, nw, float(w.start), float(w.end)))
    del audio_np
    gc.collect()
    asr_tokens = [w[1] for w in asr_words]

    # Flatten paragraph word items
    para_items: list[list[dict]] = []
    all_items: list[dict] = []
    for p_idx, para in enumerate(paragraphs):
        items = tokenize_paragraph(para)
        if not items:
            continue
        for it in items:
            it["p_idx"] = p_idx
            it["global_idx"] = len(all_items)
            all_items.append(it)
        para_items.append(items)

    target_tokens = [it["norm"] for it in all_items]
    matched_asr_idx: list[int | None] = [None] * len(target_tokens)
    matched_time: list[tuple[float, float] | None] = [None] * len(target_tokens)

    if target_tokens and asr_tokens:
        sm = SequenceMatcher(None, target_tokens, asr_tokens, autojunk=False)
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == "equal":
                for k in range(i2 - i1):
                    _, _, st, ed = asr_words[j1 + k]
                    matched_asr_idx[i1 + k] = j1 + k
                    matched_time[i1 + k] = (st, ed)
            elif tag == "replace" and (i2 - i1) > 0 and (j2 - j1) > 0:
                span_start = asr_words[j1][2]
                span_end = asr_words[j2 - 1][3]
                n_tgt = i2 - i1
                for k in range(n_tgt):
                    st = span_start + (span_end - span_start) * (k / n_tgt)
                    ed = span_start + (span_end - span_start) * ((k + 1) / n_tgt)
                    matched_time[i1 + k] = (st, ed)
                    if n_tgt == (j2 - j1):
                        matched_asr_idx[i1 + k] = j1 + k

    # Interpolate any unmatched token timestamps monotonically
    anchors = [idx for idx, val in enumerate(matched_time) if val is not None]
    if not anchors:
        total = max(1, len(target_tokens))
        for idx in range(len(target_tokens)):
            matched_time[idx] = (duration * idx / total, duration * (idx + 1) / total)
    else:
        first_idx = anchors[0]
        first_t = matched_time[first_idx][0]
        for idx in range(first_idx):
            s = first_t * idx / max(1, first_idx)
            e = first_t * (idx + 1) / max(1, first_idx)
            matched_time[idx] = (s, max(s + 0.04, e))

        for pos in range(len(anchors) - 1):
            l_idx, r_idx = anchors[pos], anchors[pos + 1]
            if r_idx - l_idx <= 1:
                continue
            t_l = matched_time[l_idx][1]
            t_r = max(t_l, matched_time[r_idx][0])
            gap_n = r_idx - l_idx
            for step in range(1, gap_n):
                s = t_l + (t_r - t_l) * ((step - 1) / gap_n)
                e = t_l + (t_r - t_l) * (step / gap_n)
                matched_time[l_idx + step] = (s, max(s + 0.03, e))

        last_idx = anchors[-1]
        last_t = matched_time[last_idx][1]
        tail_end = max(last_t + 0.3, duration)
        tail_n = max(1, len(target_tokens) - 1 - last_idx)
        for idx in range(last_idx + 1, len(target_tokens)):
            step = idx - last_idx
            s = last_t + (tail_end - last_t) * ((step - 1) / tail_n)
            e = last_t + (tail_end - last_t) * (step / tail_n)
            matched_time[idx] = (s, max(s + 0.04, e))

    # Reconstruct clean complete sentences inside each paragraph
    new_paragraphs: list[str] = []
    cues: list[dict] = []
    prev_cue_start = 0.0

    for new_p_idx, items in enumerate(para_items):
        sentences: list[tuple[str, int, int]] = []  # (text, first_global_idx, last_global_idx)
        buf_words: list[str] = []
        sent_start_g = items[0]["global_idx"]

        for k, it in enumerate(items):
            g_idx = it["global_idx"]
            asr_i = matched_asr_idx[g_idx]
            asr_raw = asr_words[asr_i][0] if asr_i is not None else None
            raw = it["raw"]
            orig_punct = clean_end_punct(raw)
            asr_punct = clean_end_punct(asr_raw) if asr_raw else ""

            is_last_in_para = k == len(items) - 1
            next_it = items[k + 1] if not is_last_in_para else None
            next_asr_i = matched_asr_idx[next_it["global_idx"]] if next_it else None
            next_asr_raw = asr_words[next_asr_i][0] if next_asr_i is not None else None

            pause_after = 0.0
            if not is_last_in_para:
                pause_after = max(0.0, matched_time[g_idx + 1][0] - matched_time[g_idx][1])

            # Adjust capitalization at start of sentence vs mid-sentence continuation
            word_out = raw
            if not buf_words:
                word_out = uppercase_first(word_out)
            else:
                prev_ended_clause = False
                if word_out[0].isupper() and not should_keep_cap(word_out, asr_raw):
                    word_out = lowercase_first(word_out)

            # Decide whether sentence ends RIGHT AFTER this word
            word_lower = it["norm"]
            non_terminal = word_lower in NON_TERMINAL_LAST_WORDS
            orig_terminal = orig_punct in (".", "?", "!") or orig_punct.endswith((".", "?", "!"))
            asr_terminal = asr_punct in (".", "?", "!") or asr_punct.endswith((".", "?", "!"))

            end_sentence = False
            if is_last_in_para:
                end_sentence = True
                if not orig_terminal:
                    base = strip_trailing_punct(word_out)
                    word_out = base + (asr_punct if asr_terminal else ".")
            else:
                # 1. Original line had ? or ! -> keep sentence break (unless clearly non-terminal stub)
                if "?" in orig_punct or "!" in orig_punct:
                    end_sentence = True
                # 2. Original had "." (possibly false period from auto-captions!)
                elif "." in orig_punct:
                    if non_terminal or word_out.endswith(",.") or (word_lower in ("you", "it", "that", "this") and len(buf_words) == 0):
                        # Keep only if speaker clearly paused (>= 0.42s) & ASR confirmed sentence end (e.g. "It is." / "It is delicious.")
                        end_sentence = asr_terminal and pause_after >= 0.42 and len(buf_words) >= 1
                    elif it["had_break_after"]:
                        next_asr_lower = bool(next_asr_raw and strip_trailing_punct(next_asr_raw)[0:1].islower())
                        if len(buf_words) >= 4:
                            # Long clause: split unless ASR shows clear mid-sentence continuation
                            end_sentence = not (next_asr_lower and pause_after < 0.25 and not asr_terminal)
                        else:
                            # Short 1-4 word fragment: keep only if ASR confirms sentence end or clear pause
                            end_sentence = asr_terminal or pause_after >= 0.25
                    else:
                        end_sentence = True
                # 3. Original had NO terminal punctuation, e.g. "You Our question of the day."
                else:
                    if asr_terminal and next_it and next_it["raw"][0].isupper() and not non_terminal:
                        base = strip_trailing_punct(word_out)
                        word_out = base + (asr_punct if len(asr_punct) == 1 else ".")
                        end_sentence = True

            if not end_sentence and not is_last_in_para and "." in clean_end_punct(word_out):
                # Remove bogus period when merging continuation!
                if word_out.endswith(",."):
                    word_out = word_out[:-1]
                elif asr_punct == ",":
                    word_out = strip_trailing_punct(word_out) + ","
                else:
                    word_out = strip_trailing_punct(word_out)

            buf_words.append(word_out)

            if end_sentence:
                sent_text = " ".join(buf_words).strip()
                sentences.append((sent_text, sent_start_g, g_idx))
                buf_words = []
                if not is_last_in_para:
                    sent_start_g = g_idx + 1

        new_paragraphs.append("\n".join(s[0] for s in sentences))
        for s_idx, (s_text, g_start, g_end) in enumerate(sentences):
            raw_start = matched_time[g_start][0]
            raw_end = matched_time[g_end][1]
            start_sec = round(max(prev_cue_start, max(0.0, raw_start - 0.02)), 2)
            end_sec = round(max(start_sec + 0.25, raw_end + 0.04), 2)
            prev_cue_start = start_sec
            cues.append({
                "id": f"{padded}-{len(cues)}",
                "paragraphIndex": new_p_idx,
                "startSec": start_sec,
                "endSec": end_sec,
                "text": s_text,
            })

    # Tighten cue boundaries cleanly with zero overlaps
    for idx in range(len(cues) - 1):
        if cues[idx]["endSec"] > cues[idx + 1]["startSec"]:
            cues[idx]["endSec"] = round(max(cues[idx]["startSec"] + 0.1, cues[idx + 1]["startSec"] - 0.01), 2)

    data["paragraphs"] = new_paragraphs
    data.pop("cues", None)
    ep_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    CUES_DIR.mkdir(parents=True, exist_ok=True)
    cue_path.write_text(json.dumps(cues, ensure_ascii=False), encoding="utf-8")

    del audio_np
    gc.collect()
    elapsed = time.time() - t0
    match_pct = (sum(1 for x in matched_asr_idx if x is not None) / max(1, len(target_tokens))) * 100
    return f"[Done] {padded}: {len(cues)} cues, {match_pct:.1f}% matched in {elapsed:.1f}s"


def _worker(args):
    return clean_and_align_episode(*args)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--episodes", type=int, nargs="*")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--model", default="tiny.en")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--threads", type=int, default=5)
    args = parser.parse_args()

    if args.all:
        ep_nums = sorted(int(p.stem) for p in EPISODES_DIR.glob("*.json") if p.stem.isdigit())
    elif args.episodes:
        ep_nums = args.episodes
    else:
        print("Specify --episodes or --all", file=sys.stderr)
        sys.exit(1)

    if args.workers <= 1 or len(ep_nums) == 1:
        for num in ep_nums:
            print(clean_and_align_episode(num, args.model, args.threads), flush=True)
    else:
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            futs = [pool.submit(_worker, (num, args.model, args.threads)) for num in ep_nums]
            for fut in as_completed(futs):
                print(fut.result(), flush=True)


if __name__ == "__main__":
    main()
