"""Import the 1,236 newly designed Oxford 3000 & Oxford Phrase cards into public/vocab-data and local-media/cards-webp."""
import json
import pathlib
import shutil

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC_ROOT = ROOT.parent / "词卡设计-2026-12-06"
PUB_VOCAB = ROOT / "public" / "vocab-data"
LOCAL_WEBP = ROOT / "local-media" / "cards-webp"


def main():
    LOCAL_WEBP.mkdir(parents=True, exist_ok=True)
    cards = json.loads((SRC_ROOT / "完整卡片清单.json").read_text(encoding="utf-8"))

    buckets = {
        "oxford-a1": [],
        "oxford-a2": [],
        "oxford-b1": [],
        "oxford-b2": [],
        "oxford-phrases": [],
    }

    copied = 0
    for item in cards:
        cid = item["id"]
        webp_rel = item["webp"].replace("\\", "/")
        webp_src = SRC_ROOT / webp_rel
        if not webp_src.exists():
            webp_src = SRC_ROOT / "WebP" / f"{cid}.webp"
        shutil.copy2(webp_src, LOCAL_WEBP / f"{cid}.webp")
        copied += 1

        kind = item.get("kind")
        lvl = (item.get("level") or "").upper()
        if kind == "phrase":
            cat_id = "oxford-phrases"
            entry_type = "phrase"
        else:
            entry_type = "vocabulary"
            cat_id = f"oxford-{lvl.lower()}" if lvl in ("A1", "A2", "B1", "B2") else "oxford-b2"

        definition = (item.get("senseGuidance") or "").strip()
        if not definition:
            source = item.get("source") or "Oxford 3000"
            definition = f"{source} · {lvl}" if lvl else source

        entry = {
            "id": cid,
            "category": cat_id,
            "word": item["word"],
            "pos": item.get("pos") or "",
            "definition": definition,
            "sentence": item.get("usageExample") or "",
            "illustrationKey": cid,
            "entryType": entry_type,
        }
        buckets[cat_id].append(entry)

    for cat_id, items in buckets.items():
        out_path = PUB_VOCAB / "categories" / f"{cat_id}.json"
        out_path.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")

    idx_path = PUB_VOCAB / "index.json"
    idx = json.loads(idx_path.read_text(encoding="utf-8"))
    new_metas = [
        {"id": "oxford-a1", "nameEn": "Oxford 3000 · A1", "nameZh": "核心词汇 · A1 入门", "icon": "book", "description": "CEFR A1 core vocabulary with visual flashcards", "group": "noun", "count": len(buckets["oxford-a1"])},
        {"id": "oxford-a2", "nameEn": "Oxford 3000 · A2", "nameZh": "核心词汇 · A2 基础", "icon": "book", "description": "CEFR A2 core vocabulary with visual flashcards", "group": "noun", "count": len(buckets["oxford-a2"])},
        {"id": "oxford-b1", "nameEn": "Oxford 3000 · B1", "nameZh": "核心词汇 · B1 进阶", "icon": "book", "description": "CEFR B1 core vocabulary with visual flashcards", "group": "noun", "count": len(buckets["oxford-b1"])},
        {"id": "oxford-b2", "nameEn": "Oxford 3000 · B2", "nameZh": "核心词汇 · B2 高阶", "icon": "book", "description": "CEFR B2 core vocabulary with visual flashcards", "group": "noun", "count": len(buckets["oxford-b2"])},
        {"id": "oxford-phrases", "nameEn": "Oxford Phrases", "nameZh": "核心词组 · 高频搭配", "icon": "link", "description": "High-frequency Oxford phrases and collocations", "group": "action", "count": len(buckets["oxford-phrases"])},
    ]
    new_ids = {m["id"] for m in new_metas}
    idx = [m for m in idx if m["id"] not in new_ids] + new_metas
    idx_path.write_text(json.dumps(idx, ensure_ascii=False), encoding="utf-8")

    print("Copied WebPs:", copied, "Buckets:", {k: len(v) for k, v in buckets.items()})


if __name__ == "__main__":
    main()
