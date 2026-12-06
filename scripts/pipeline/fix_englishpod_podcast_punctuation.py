"""Restore punctuation and natural sentence segmentation for EnglishPod podcast transcripts.

Uses 1-800-BAD-CODE/xlm-roberta_punctuation_fullstop_truecase (ONNX, CPU) ONLY on
runs of cues that are missing terminal punctuation, cut mid-sentence, or form long
unpunctuated run-ons, while keeping clean already-punctuated cues untouched.
"""
import json
import pathlib
import re
import time
from difflib import SequenceMatcher
from punctuators.models import PunctCapSegModelONNX

ROOT = pathlib.Path(__file__).resolve().parents[2]
PODCASTS_DIR = ROOT / "public" / "englishpod" / "podcasts"
MODEL_ID = "1-800-BAD-CODE/xlm-roberta_punctuation_fullstop_truecase"


def norm_tok(w: str) -> str:
    return re.sub(r"[^a-z0-9]", "", w.lower())


def is_clean_cue(cue: dict, next_cue: dict | None) -> bool:
    t = cue["text"].strip()
    if not t:
        return True
    if t[-1] not in ".!?\"'":
        return False
    if next_cue and next_cue["text"].strip()[:1].islower():
        return False
    words = t.split()
    if len(words) >= 24 and not re.search(r"[.!?]\s+[A-Z]", t):
        return False
    return True


def cue_word_timings(cues: list[dict]) -> list[dict]:
    """Expand a run of cues into per-word timings."""
    out = []
    for c in cues:
        words = c["text"].split()
        if not words:
            continue
        start = float(c["startSec"])
        end = float(c["endSec"])
        dur = max(0.05, end - start)
        weights = [max(1, len(norm_tok(w))) for w in words]
        total_w = sum(weights)
        acc = 0
        for i, (w, wt) in enumerate(zip(words, weights)):
            w_start = start + dur * (acc / total_w)
            acc += wt
            w_end = end if i == len(words) - 1 else start + dur * (acc / total_w)
            out.append({"word": w, "norm": norm_tok(w), "startSec": round(w_start, 2), "endSec": round(w_end, 2)})
    return out


def align_sentences_to_words(sentences: list[str], orig_words: list[dict]) -> list[dict]:
    """Align punctuated sentences from model back onto orig_words to preserve exact spellings & timings."""
    # Flatten model tokens with sentence index + punctuation info
    pred_tokens = []
    for s_idx, sent in enumerate(sentences):
        parts = sent.strip().split()
        for p_idx, tok in enumerate(parts):
            pred_tokens.append({
                "text": tok,
                "norm": norm_tok(tok),
                "sent": s_idx,
                "is_first": p_idx == 0,
                "end_punct": re.search(r"([.,?!]+)$", tok).group(1) if re.search(r"([.,?!]+)$", tok) else "",
            })

    orig_norms = [w["norm"] for w in orig_words]
    pred_norms = [p["norm"] for p in pred_tokens]
    matcher = SequenceMatcher(None, orig_norms, pred_norms, autojunk=False)

    orig_to_pred: dict[int, dict] = {}
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                orig_to_pred[i1 + k] = pred_tokens[j1 + k]
        elif tag == "replace":
            n = min(i2 - i1, j2 - j1)
            for k in range(n):
                orig_to_pred[i1 + k] = pred_tokens[j1 + k]

    # Assign each orig word a sentence id
    cur_sent = 0
    buckets: dict[int, list[tuple[dict, dict | None]]] = {}
    for i, ow in enumerate(orig_words):
        pt = orig_to_pred.get(i)
        if pt is not None:
            cur_sent = pt["sent"]
        buckets.setdefault(cur_sent, []).append((ow, pt))

    new_cues = []
    for s_idx in sorted(buckets):
        items = buckets[s_idx]
        if not items:
            continue
        rendered = []
        for idx, (ow, pt) in enumerate(items):
            raw = ow["word"]
            core = raw.rstrip(".,?!;:")
            if idx == 0 and core and core[0].islower():
                core = core[0].upper() + core[1:]
            punct = ""
            if pt and pt["end_punct"]:
                punct = pt["end_punct"]
            elif raw != core:
                punct = raw[len(core):]
            rendered.append(core + punct)
        text = " ".join(rendered).strip()
        if text and text[-1] not in ".!?\"'":
            text += "."
        start_sec = items[0][0]["startSec"]
        end_sec = max(start_sec + 0.1, items[-1][0]["endSec"])
        new_cues.append({"startSec": round(start_sec, 2), "endSec": round(end_sec, 2), "text": text})
    return new_cues


def rebuild_paragraphs(cues: list[dict], ep_id: str) -> tuple[list[str], list[dict]]:
    """Group cues into natural 4-7 sentence paragraphs (or break on pauses >= 1.1s)."""
    paragraphs: list[str] = []
    cur_group: list[dict] = []
    out_cues: list[dict] = []

    def flush():
        if not cur_group:
            return
        p_idx = len(paragraphs)
        paragraphs.append("\n".join(c["text"] for c in cur_group))
        for c in cur_group:
            out_cues.append({
                "id": f"{ep_id}-{len(out_cues)}",
                "paragraphIndex": p_idx,
                "startSec": c["startSec"],
                "endSec": c["endSec"],
                "text": c["text"],
            })
        cur_group.clear()

    for i, c in enumerate(cues):
        if i > 0:
            prev = cues[i - 1]
            if c["startSec"] < prev["endSec"]:
                c["startSec"] = prev["endSec"]
            if c["endSec"] <= c["startSec"]:
                c["endSec"] = round(c["startSec"] + 0.1, 2)
            gap = c["startSec"] - prev["endSec"]
            if len(cur_group) >= 6 or (len(cur_group) >= 3 and gap >= 1.1):
                flush()
        cur_group.append(c)
    flush()
    return paragraphs, out_cues


def main():
    t0 = time.time()
    files = sorted(PODCASTS_DIR.glob("englishpod-podcast-*.json"))
    print(f"Scanning {len(files)} podcast files...", flush=True)

    # Collect all runs needing punctuation restoration across all files
    file_plans = []
    texts_to_infer: list[str] = []
    for f in files:
        data = json.loads(f.read_text(encoding="utf-8"))
        cues = data.get("cues", [])
        segments = []  # list of (needs_fix: bool, cue_list: list[dict], word_list: list[dict] | None)
        i = 0
        while i < len(cues):
            nxt = cues[i + 1] if i + 1 < len(cues) else None
            if is_clean_cue(cues[i], nxt):
                segments.append((False, [cues[i]], None))
                i += 1
            else:
                run = [cues[i]]
                j = i + 1
                while j < len(cues):
                    prev_t = run[-1]["text"].strip()
                    curr_t = cues[j]["text"].strip()
                    gap = float(cues[j]["startSec"]) - float(run[-1]["endSec"])
                    if (
                        (prev_t and prev_t[-1] not in ".!?\"'")
                        or curr_t[:1].islower()
                        or (not is_clean_cue(cues[j], cues[j + 1] if j + 1 < len(cues) else None) and gap <= 1.2)
                    ) and len(run) < 12:
                        run.append(cues[j])
                        j += 1
                    else:
                        break
                words = cue_word_timings(run)
                if words:
                    texts_to_infer.append(" ".join(w["word"] for w in words))
                    segments.append((True, run, words))
                i = j
        file_plans.append((f, data, segments))

    print(f"Runs needing punctuation/re-segmentation: {len(texts_to_infer)}", flush=True)
    inferred_all: list[list[str]] = []
    if texts_to_infer:
        model = PunctCapSegModelONNX.from_pretrained(MODEL_ID)
        batch_size = 32
        for start in range(0, len(texts_to_infer), batch_size):
            batch = texts_to_infer[start:start + batch_size]
            res = model.infer(batch)
            inferred_all.extend(res)
            if (start // batch_size) % 20 == 0:
                print(f"Inferred {min(start + batch_size, len(texts_to_infer))}/{len(texts_to_infer)}", flush=True)

    infer_cursor = 0
    total_cues = 0
    no_punct = 0
    mid_cuts = 0
    updated_files = 0

    for f, data, segments in file_plans:
        rebuilt_cues = []
        changed = False
        for needs_fix, run, words in segments:
            if not needs_fix:
                c = run[0]
                rebuilt_cues.append({
                    "startSec": round(float(c["startSec"]), 2),
                    "endSec": round(float(c["endSec"]), 2),
                    "text": c["text"].strip(),
                })
            else:
                changed = True
                sents = inferred_all[infer_cursor]
                infer_cursor += 1
                rebuilt_cues.extend(align_sentences_to_words(sents, words))

        paragraphs, out_cues = rebuild_paragraphs(rebuilt_cues, data["id"])
        for idx, c in enumerate(out_cues):
            total_cues += 1
            t = c["text"].strip()
            if t and t[-1] not in ".!?\"'":
                no_punct += 1
                if idx + 1 < len(out_cues) and out_cues[idx + 1]["text"].strip()[:1].islower():
                    mid_cuts += 1

        if changed or len(paragraphs) != len(data.get("paragraphs", [])):
            data["paragraphs"] = paragraphs
            data["cues"] = out_cues
            data["wordCount"] = sum(len(c["text"].split()) for c in out_cues)
            tmp = f.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            tmp.replace(f)
            updated_files += 1

    print(
        f"Done in {time.time() - t0:.1f}s. Updated {updated_files} files. "
        f"Final cues: {total_cues}, NoEndPunct: {no_punct}, MidCuts: {mid_cuts}",
        flush=True,
    )


if __name__ == "__main__":
    main()
