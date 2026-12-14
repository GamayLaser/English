#!/usr/bin/env python3
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INDEX = json.loads((ROOT / "public/vocab-data/index.json").read_text(encoding="utf-8"))
existing = json.loads((ROOT / "public/vocab-data/meaning-zh.json").read_text(encoding="utf-8"))
missing = []
for cat in INDEX:
    if cat.get("group") == "sentence":
        continue
    p = ROOT / "public/vocab-data/categories" / f"{cat['id']}.json"
    if not p.exists():
        continue
    for e in json.loads(p.read_text(encoding="utf-8")):
        if e.get("entryType") == "sentence":
            continue
        if e["id"] not in existing:
            missing.append({"id": e["id"], "word": e.get("word", "")})
out = ROOT / "scripts/data/meaning-zh-missing-full.json"
out.write_text(json.dumps(missing, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(len(missing), "->", out)