#!/usr/bin/env python3
"""Deprecated: do not auto-fill meaning-zh from CC-CEDICT. Use merge-meaning-zh-reviewed.py."""
from __future__ import annotations

import gzip
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CEDICT_PATH = ROOT / "scripts" / "data" / "cedict_ts.u8"
CEDICT_URL = "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz"
OUT = ROOT / "public" / "vocab-data" / "meaning-zh.json"
INDEX = ROOT / "public" / "vocab-data" / "index.json"
CURATED = ROOT / "scripts" / "data" / "meaning-zh-curated.json"

LINE_RE = re.compile(
    r"^(?P<trad>\S+)\s+(?P<simp>\S+)\s+\[(?P<pin>[^\]]+)\]\s+/(?P<eng>.+)/$"
)


def ensure_cedict() -> None:
    CEDICT_PATH.parent.mkdir(parents=True, exist_ok=True)
    if CEDICT_PATH.exists() and CEDICT_PATH.stat().st_size > 1_000_000:
        return
    print("Downloading CC-CEDICT…", flush=True)
    with urllib.request.urlopen(CEDICT_URL, timeout=120) as resp:
        data = gzip.decompress(resp.read())
    CEDICT_PATH.write_bytes(data)
    print(f"Saved {CEDICT_PATH}", flush=True)


def parse_cedict() -> dict[str, list[tuple[str, str]]]:
    """english_key -> list of (simplified, full_english_gloss) sorted by preference."""
    index: dict[str, list[tuple[str, str]]] = {}
    for line in CEDICT_PATH.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        m = LINE_RE.match(line)
        if not m:
            continue
        simp = m.group("simp")
        eng_blob = m.group("eng")
        for part in eng_blob.split("/"):
            part = part.strip()
            if not part:
                continue
            key = part.lower()
            index.setdefault(key, []).append((simp, part))
            # also index first comma segment and parenthetical-stripped forms
            head = re.split(r"[,;]", part, maxsplit=1)[0].strip().lower()
            if head and head != key:
                index.setdefault(head, []).append((simp, part))
            bare = re.sub(r"\([^)]*\)", "", head).strip()
            if bare and bare != head:
                index.setdefault(bare, []).append((simp, part))
            if bare.startswith("to ") and len(bare) > 3:
                index.setdefault(bare[3:].strip(), []).append((simp, part))
    return index


def normalize_term(word: str) -> str:
    return re.sub(r"\s+", " ", word.strip().lower())


def spelling_variants(key: str) -> list[str]:
    variants = [key]
    if "ou" in key:
        variants.append(key.replace("ou", "o"))
    if key.endswith("ise"):
        variants.append(key[:-3] + "ize")
    elif key.endswith("ize"):
        variants.append(key[:-3] + "ise")
    if key.endswith("our"):
        variants.append(key[:-3] + "or")
    return list(dict.fromkeys(variants))


def lookup(term: str, index: dict[str, list[tuple[str, str]]]) -> str:
    key = normalize_term(term)
    if not key:
        return ""
    for variant in spelling_variants(key):
        if variant in index:
            return index[variant][0][0]
    # exact
    if key in index:
        return index[key][0][0]
    # without parenthetical
    key2 = re.sub(r"\([^)]*\)", "", key).strip()
    if key2 in index:
        return index[key2][0][0]
    # phrases: try sliding windows longest-first
    if " " in key:
        parts = key.split()
        for size in range(len(parts), 0, -1):
            for start in range(0, len(parts) - size + 1):
                chunk = " ".join(parts[start : start + size])
                if chunk in index:
                    return index[chunk][0][0]
        # compound: join Chinese of each token
        bits: list[str] = []
        for p in parts:
            if p in index:
                bits.append(index[p][0][0])
            elif re.sub(r"[^a-z']", "", p) and re.sub(r"[^a-z']", "", p) in index:
                bits.append(index[re.sub(r"[^a-z']", "", p)][0][0])
        if len(bits) == len(parts):
            return "".join(bits) if len(bits) <= 3 else "·".join(bits)
    # hyphenated
    if "-" in key:
        for variant in [key.replace("-", " "), key.replace("-", "")]:
            if variant in index:
                return index[variant][0][0]
    return ""


def manual_overrides() -> dict[str, str]:
    """Curated glosses where CEDICT is weak (beauty/industry)."""
    return {
        "handpiece": "治疗手柄",
        "diode laser": "半导体激光",
        "intense pulsed light": "强脉冲光",
        "product catalog": "产品目录",
        "price list": "价目表",
        "out of": "从…里面出来",
        "wake up": "醒来",
    }


def load_curated() -> dict[str, str]:
    if not CURATED.exists():
        return {}
    data = json.loads(CURATED.read_text(encoding="utf-8"))
    return {str(k): str(v) for k, v in data.items()}


def main() -> None:
    print(
        "CEDICT auto-build is disabled. Run: python scripts/pipeline/merge-meaning-zh-reviewed.py",
        file=sys.stderr,
    )
    raise SystemExit(2)
    ensure_cedict()
    index = parse_cedict()
    overrides = manual_overrides()
    curated = load_curated()
    meta = json.loads(INDEX.read_text(encoding="utf-8"))
    out: dict[str, str] = {}
    missing: list[str] = []
    for cat in meta:
        if cat.get("group") == "sentence":
            continue
        path = ROOT / "public" / "vocab-data" / "categories" / f"{cat['id']}.json"
        if not path.exists():
            continue
        for entry in json.loads(path.read_text(encoding="utf-8")):
            if entry.get("entryType") == "sentence":
                continue
            eid = entry["id"]
            word = str(entry.get("word", "")).strip()
            zh = (
                curated.get(eid)
                or overrides.get(normalize_term(word))
                or lookup(word, index)
            )
            if zh:
                out[eid] = zh
            else:
                missing.append(word)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"meaning-zh: {len(out)} / {len(out) + len(missing)} entries", flush=True)
    if missing:
        miss_file = ROOT / "scripts" / "data" / "meaning-zh-missing.txt"
        miss_file.write_text("\n".join(sorted(set(missing))[:500]) + "\n", encoding="utf-8")
        print(f"Missing sample ({min(500, len(set(missing)))} unique) -> {miss_file}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(exc, file=sys.stderr)
        raise SystemExit(1) from exc