#!/usr/bin/env python3
"""Build public/vocab-data/meaning-zh.json (id -> 中文词条释义) for words/phrases via DeepSeek."""
from __future__ import annotations

import json
import os
import re
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public" / "vocab-data" / "meaning-zh.json"
INDEX = ROOT / "public" / "vocab-data" / "index.json"


def api_key() -> str:
    if os.environ.get("DEEPSEEK_API_KEY"):
        return os.environ["DEEPSEEK_API_KEY"]
    env_file = ROOT.parent / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            m = re.match(r"^\s*DEEPSEEK_API_KEY\s*=\s*(.+?)\s*$", line)
            if m:
                return m.group(1).strip().strip("\"'")
    return ""


def translate_batch(items: list[tuple[str, str]], key: str) -> dict[str, str]:
    lines = "\n".join(f"{i + 1}. {word}" for i, (_, word) in enumerate(items))
    prompt = (
        "将以下英文单词或短语译为简洁的简体中文释义（仅词条本身，不要例句）。"
        "返回与输入等长的 JSON 数组字符串，每项只有中文释义。\n\n"
        f"{lines}"
    )
    payload = json.dumps({
        "model": os.environ.get("DEEPSEEK_MODEL", "deepseek-chat"),
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.2,
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.deepseek.com/chat/completions",
        data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    content = data["choices"][0]["message"]["content"].strip()
    m = re.search(r"\[.*\]", content, re.S)
    if not m:
        raise RuntimeError("Bad model response")
    arr = json.loads(m.group(0))
    return {items[i][0]: str(arr[i]).strip() for i in range(len(items))}


def main():
    key = api_key()
    if not key:
        raise SystemExit("Set DEEPSEEK_API_KEY to build meaning-zh.json")
    existing: dict[str, str] = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    cats = json.loads(INDEX.read_text(encoding="utf-8"))
    pending: list[tuple[str, str]] = []
    for meta in cats:
        if meta.get("group") == "sentence":
            continue
        path = ROOT / "public" / "vocab-data" / "categories" / f"{meta['id']}.json"
        if not path.exists():
            continue
        for entry in json.loads(path.read_text(encoding="utf-8")):
            if entry.get("entryType") == "sentence":
                continue
            eid = entry["id"]
            if eid in existing and existing[eid]:
                continue
            word = str(entry.get("word", "")).strip()
            if word:
                pending.append((eid, word))
    batch_size = 40
    for i in range(0, len(pending), batch_size):
        batch = pending[i : i + batch_size]
        print(f"translate {i}-{i + len(batch)} / {len(pending)}", flush=True)
        existing.update(translate_batch(batch, key))
        OUT.write_text(json.dumps(existing, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        time.sleep(0.5)
    print(f"done {len(existing)} entries", flush=True)


if __name__ == "__main__":
    main()