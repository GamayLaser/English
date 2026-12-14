#!/usr/bin/env python3
"""Write public/vocab-data/meaning-zh.json from image-reviewed glosses only."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REVIEWED = ROOT / "scripts" / "data" / "meaning-zh-reviewed.json"
OUT = ROOT / "public" / "vocab-data" / "meaning-zh.json"


def main() -> None:
    if not REVIEWED.exists():
        print(f"Missing {REVIEWED}", file=sys.stderr)
        raise SystemExit(1)
    raw = json.loads(REVIEWED.read_text(encoding="utf-8"))
    out: dict[str, str] = {}
    for key, value in raw.items():
        if key.startswith("_"):
            continue
        zh = str(value).strip()
        if zh:
            parts = [p.strip() for p in zh.split("；") if p.strip()]
            if len(parts) > 3:
                zh = "；".join(parts[:3])
            out[str(key)] = zh
    OUT.write_text(
        json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"meaning-zh.json: {len(out)} reviewed entries", flush=True)


if __name__ == "__main__":
    main()