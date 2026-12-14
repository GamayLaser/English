#!/usr/bin/env python3
"""Report review progress and export next batch metadata for manual/vision review."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REVIEWED = ROOT / "scripts" / "data" / "meaning-zh-reviewed.json"
INDEX = ROOT / "public" / "vocab-data" / "index.json"
WEBP = ROOT / "local-media" / "cards-webp"


def load_reviewed() -> set[str]:
    if not REVIEWED.exists():
        return set()
    raw = json.loads(REVIEWED.read_text(encoding="utf-8"))
    return {k for k in raw if not str(k).startswith("_")}


def iter_entries():
    meta = json.loads(INDEX.read_text(encoding="utf-8"))
    for cat in meta:
        if cat.get("group") == "sentence":
            continue
        path = ROOT / "public" / "vocab-data" / "categories" / f"{cat['id']}.json"
        if not path.exists():
            continue
        for entry in json.loads(path.read_text(encoding="utf-8")):
            if entry.get("entryType") == "sentence":
                continue
            yield cat["id"], entry


def main() -> None:
    category_filter = sys.argv[1] if len(sys.argv) > 1 else ""
    limit = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    reviewed = load_reviewed()
    pending: list[dict] = []
    total = 0
    for cat_id, entry in iter_entries():
        total += 1
        eid = entry["id"]
        if eid in reviewed:
            continue
        if category_filter and cat_id != category_filter:
            continue
        image_id = entry.get("imageId") or eid
        webp = WEBP / f"{image_id}.webp"
        pending.append(
            {
                "id": eid,
                "category": cat_id,
                "word": entry.get("word", ""),
                "definition": entry.get("definition", ""),
                "senseLabel": entry.get("senseLabel", ""),
                "image": str(webp) if webp.exists() else None,
            }
        )
    print(f"Total headwords: {total}", flush=True)
    print(f"Reviewed: {len(reviewed)}", flush=True)
    print(f"Pending: {total - len(reviewed)}", flush=True)
    if category_filter:
        print(f"Pending in {category_filter}: {len(pending)}", flush=True)
    batch = pending[:limit] if limit > 0 else pending
    out_path = ROOT / "scripts" / "data" / "meaning-zh-review-batch.json"
    out_path.write_text(
        json.dumps(batch, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(batch)} entries -> {out_path}", flush=True)


if __name__ == "__main__":
    main()