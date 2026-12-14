# -*- coding: utf-8 -*-
"""把文章工作流里已配音的文章做成网站可读取的目录、文稿和音频。"""
import hashlib
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BODY = ROOT / "文章工作流" / "02 正文"
AUDIO = ROOT / "文章工作流" / "03 语音生成" / "输出"
SHEET = ROOT / "文章工作流" / "01 选题" / "选题.xlsx"
OUT = ROOT / "english-platform" / "public" / "article-data"
REVISION_TS = ROOT / "english-platform" / "src" / "features" / "articles" / "revision.ts"
WORD = re.compile(r"[A-Za-z]+(?:['’\-][A-Za-z]+)*|\d+(?:[.,]\d+)*")
READY = {"待复核", "待发布", "已发布"}
HEADER = {
    "编号": "id",
    "英文标题": "title",
    "中文标题": "titleZh",
    "类别": "category",
    "难度": "level",
    "英文词数范围": "wordRange",
}


def ready_ids():
    try:
        from openpyxl import load_workbook
    except ImportError:
        return None
    try:
        book = load_workbook(SHEET, read_only=True, data_only=True)
    except OSError:
        return None
    sheet = book["选题库"]
    ids = set()
    for row in sheet.iter_rows(min_row=6, max_col=9, values_only=True):
        article_id = str(row[1] or "").strip()
        progress = str(row[8] or "").strip()
        if article_id.startswith("ART") and progress in READY:
            ids.add(article_id)
    book.close()
    return ids


def header_of(path: Path):
    meta = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            break
        if "：" not in line:
            continue
        key, value = line.split("：", 1)
        field = HEADER.get(key.strip())
        if field:
            meta[field] = value.strip()
    return meta


def main():
    allowed = ready_ids()
    articles = []
    out_articles = OUT / "articles"
    out_audio = OUT / "audio"
    if OUT.exists():
        shutil.rmtree(OUT)
    out_articles.mkdir(parents=True)
    out_audio.mkdir(parents=True)
    for path in sorted(BODY.glob("ART*.md")):
        meta = header_of(path)
        article_id = meta.get("id") or path.stem
        if allowed is None:
            if article_id == "ART0001":
                continue
        elif article_id not in allowed:
            continue
        alignment_path = AUDIO / article_id / "alignment.json"
        mp3 = AUDIO / article_id / "voice.mp3"
        if not alignment_path.is_file() or not mp3.is_file():
            continue
        alignment = json.loads(alignment_path.read_text(encoding="utf-8"))
        if alignment.get("check") != "通过":
            continue
        cues = []
        words = 0
        for cue in alignment.get("cues") or []:
            text = str(cue.get("en") or "").strip()
            if not text:
                continue
            words += len(WORD.findall(text))
            cues.append({
                "id": f"{article_id}-{cue.get('id')}",
                "paragraphIndex": int(cue.get("paragraph") or 1),
                "startSec": round(float(cue.get("startSec") or 0), 3),
                "endSec": round(float(cue.get("endSec") or 0), 3),
                "text": text,
                "zh": str(cue.get("zh") or "").strip(),
            })
        if not cues:
            continue
        duration = float(alignment.get("durationSec") or cues[-1]["endSec"])
        number = int(article_id[3:])
        record = {
            "id": article_id,
            "number": number,
            "title": meta.get("title") or article_id,
            "titleZh": meta.get("titleZh") or "",
            "category": meta.get("category") or "",
            "level": meta.get("level") or "",
            "wordRange": meta.get("wordRange") or "",
            "file": f"{article_id}.json",
            "audioUrl": f"/article-data/audio/{article_id}.mp3",
            "wordCount": words,
            "durationSec": round(duration, 3),
        }
        payload = {**record, "cues": cues}
        (out_articles / f"{article_id}.json").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        shutil.copy2(mp3, out_audio / f"{article_id}.mp3")
        articles.append(record)
    articles.sort(key=lambda item: item["number"])
    (OUT / "index.json").write_text(
        json.dumps({"articles": articles}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    digest = hashlib.sha256((OUT / "index.json").read_bytes()).hexdigest()[:12]
    REVISION_TS.parent.mkdir(parents=True, exist_ok=True)
    REVISION_TS.write_text(
        f'export const ARTICLE_DATA_REVISION = "{digest}";\n',
        encoding="utf-8",
    )
    print(f"articles {len(articles)} revision {digest}")


if __name__ == "__main__":
    main()
