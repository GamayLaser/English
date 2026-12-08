"""Repair local sentence text/audio spans from reviewed operations, without APIs."""
from __future__ import annotations

import argparse
from copy import deepcopy
import json
from pathlib import Path
import re

from merge_sentences import map_family_topic, EVERYDAY_TOPIC_MAP

ROOT = Path(__file__).resolve().parents[2]
PRIVATE_FIELDS = {"sentenceTranslationSource", "sentenceReviewNote"}


def unique(values):
    return list(dict.fromkeys(value for value in values if value))


def clean(row):
    return {key: deepcopy(value) for key, value in row.items() if key not in PRIVATE_FIELDS}


def repair_entries(rows: list[dict], operations: list[dict]) -> list[dict]:
    by_id = {row["id"]: row for row in rows}
    positions = {row["id"]: i for i, row in enumerate(rows)}
    updates, removed, covered = {}, set(), set()
    for op in operations:
        ids = op.get("ids") or [op["id"]]
        if any(key not in by_id for key in ids):
            raise ValueError(f"Unknown sentence ID: {ids}")
        if covered.intersection(ids):
            raise ValueError(f"Overlapping operations: {ids}")
        covered.update(ids)
        if op["action"] == "remove":
            removed.update(ids)
            continue
        if op["action"] not in {"merge", "replace", "keep"}:
            raise ValueError(f"Unknown repair action: {op['action']}")
        if not op.get("en", "").strip() or not re.search(r"[\u4e00-\u9fff]", op.get("zh", "")):
            raise ValueError(f"Missing repaired English/Chinese: {ids}")
        parts = [by_id[key] for key in ids]
        if len(parts) > 1:
            if len({row.get("audioUrl") for row in parts}) != 1:
                raise ValueError("Merged fragments must use the same recording")
            if [positions[key] for key in ids] != list(range(positions[ids[0]], positions[ids[0]] + len(ids))):
                raise ValueError(f"Merged fragments must be consecutive: {ids}")
        row = clean(parts[0])
        row.update(word=op["en"].strip(), sentence=op["en"].strip(), exampleAudio=op["en"].strip(), sentenceZh=op["zh"].strip())
        if "audioText" in row:
            row["audioText"] = row["word"]
        aliases = unique([alias for part in parts for alias in [part["word"], *part.get("aliases", [])] if alias != row["word"]])
        if aliases:
            row["aliases"] = aliases
        legacy_ids = unique([*row.get("legacyIds", []), *ids[1:], *[key for part in parts[1:] for key in part.get("legacyIds", [])]])
        if legacy_ids:
            row["legacyIds"] = legacy_ids
        if "audioStartSec" in row:
            row["audioStartSec"] = op.get("audioStartSec", min(part["audioStartSec"] for part in parts))
            row["audioEndSec"] = op.get("audioEndSec", max(part["audioEndSec"] for part in parts))
            if row["audioStartSec"] >= row["audioEndSec"]:
                raise ValueError(f"Invalid repaired audio span: {ids}")
        updates[ids[0]] = row
        removed.update(ids[1:])
    return [updates.get(row["id"], clean(row)) for row in rows if row["id"] not in removed]


def merge_categories(family: list[dict], everyday: list[dict]) -> list[dict]:
    result, seen = [], {}
    for origin, rows in [("family", family), ("everyday", everyday)]:
        for item in rows:
            row = clean(item)
            key = " ".join(row["word"].strip().lower().split())
            if key in seen:
                current = result[seen[key]]
                current["legacyIds"] = unique([*current.get("legacyIds", []), row["id"], *row.get("legacyIds", [])])
                current["aliases"] = unique([*current.get("aliases", []), *row.get("aliases", [])])
                current["legacyDefinitions"] = unique([*current.get("legacyDefinitions", []), row.get("definition", ""), *row.get("legacyDefinitions", [])])
                continue
            raw_topic = re.sub(r"^Ch\d+-\d+\s*", "", row.get("topic", "")).strip()
            row.update(category="sentences", entryType="sentence")
            if origin == "family":
                row["definition"] = raw_topic or row.get("definition", "")
                row["topic"] = map_family_topic(raw_topic)
            else:
                row["topic"] = EVERYDAY_TOPIC_MAP.get(raw_topic, "社交与日常礼貌")
            seen[key] = len(result)
            result.append(row)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operations", type=Path)
    parser.add_argument("--baseline", type=Path, required=True)
    args = parser.parse_args()
    operations = json.loads(args.operations.read_text(encoding="utf-8"))
    family_before = json.loads((args.baseline / "family-sentences.json").read_text(encoding="utf-8"))
    everyday = [clean(row) for row in json.loads((args.baseline / "everyday-sentences.json").read_text(encoding="utf-8"))]
    flagged = {row["id"] for row in family_before if row.get("sentenceReviewNote")}
    covered = {key for op in operations for key in op.get("ids", [op.get("id")])}
    if not flagged <= covered:
        raise ValueError(f"Unresolved flagged IDs: {sorted(flagged - covered)}")
    family = repair_entries(family_before, operations)
    merged = merge_categories(family, everyday)
    if len({row["id"] for row in merged}) != len(merged):
        raise ValueError("Duplicate canonical IDs")
    if any(not re.search(r"[\u4e00-\u9fff]", row.get("sentenceZh", "")) for row in merged):
        raise ValueError("A sentence lacks a Chinese translation")
    categories = ROOT / "public/vocab-data/categories"
    for name, rows in [("family-sentences", family), ("everyday-sentences", everyday), ("sentences", merged)]:
        (categories / f"{name}.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    index_path = ROOT / "public/vocab-data/index.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    next(row for row in index if row["id"] == "sentences")["count"] = len(merged)
    index_path.write_text(json.dumps(index, ensure_ascii=False), encoding="utf-8")
    deleted = {op["id"] for op in operations if op["action"] == "remove"}
    repair_index = {"removedIds": sorted(deleted), "removedEnglish": unique(row["word"] for row in family_before if row["id"] in deleted)}
    (ROOT / "src/features/vocab/sentenceRepairs.json").write_text(json.dumps(repair_index, ensure_ascii=False), encoding="utf-8")
    report = {"before": 9450, "after": len(merged), "familySource": len(family), "everydaySource": len(everyday), "operations": len(operations), "removedInvalidEntries": len(deleted), "abnormalRemaining": 0}
    (args.operations.parent / "repair-summary.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
