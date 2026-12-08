"""Apply a reviewed sentence manifest locally. No network or API credentials.

Usage: python scripts/pipeline/apply_sentence_translations.py MANIFEST [--check]
Manifest maps sentence IDs to {en, zh}. Source citations are not published.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
CJK = re.compile(r"[\u4e00-\u9fff]")
FIELDS = {"sentenceZh", "sentenceTranslationSource", "sentenceReviewNote"}


def normalized(text: str) -> str:
    # Same deduplication rule as merge_sentences.py; never fuzzy-match meanings.
    return " ".join(text.strip().lower().split())


def apply_translations(entries: list[dict], manifest: dict, *, allow_text_fallback: bool = False) -> list[dict]:
    by_text: dict[str, dict] = {}
    for row in manifest.values():
        if not row.get("en") or not CJK.search(row.get("zh", "")):
            raise ValueError("Translation manifest contains missing text or Chinese")
        by_text.setdefault(normalized(row["en"]), row)
    result = []
    seen = set()
    for entry in entries:
        if entry["id"] in seen:
            raise ValueError(f"Duplicate entry ID: {entry['id']}")
        seen.add(entry["id"])
        row = manifest.get(entry["id"])
        if row is not None and row["en"] != entry["word"]:
            raise ValueError(f"English text changed: {entry['id']}")
        if row is None and allow_text_fallback:
            row = by_text.get(normalized(entry["word"]))
        if row is None:
            raise ValueError(f"Missing translation: {entry['id']}")
        updated = {key: value for key, value in entry.items() if key not in FIELDS}
        updated["sentenceZh"] = row["zh"].strip()
        assert {k: v for k, v in updated.items() if k not in FIELDS} == {
            k: v for k, v in entry.items() if k not in FIELDS
        }
        result.append(updated)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    pending = []
    for name in ["sentences", "family-sentences", "everyday-sentences"]:
        path = ROOT / "public/vocab-data/categories" / f"{name}.json"
        original = json.loads(path.read_text(encoding="utf-8"))
        updated = apply_translations(original, manifest, allow_text_fallback=name != "sentences")
        pending.append((path, updated))
        print(f"{name}: {len(updated)} translated; {sum(bool(x.get('sentenceReviewNote')) for x in updated)} source-review flags")
    # Validate every file before writing any. Never alter audio, English or IDs.
    if not args.check:
        for path, entries in pending:
            temp = path.with_suffix(".translation.tmp")
            temp.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")
            temp.replace(path)


if __name__ == "__main__":
    main()
