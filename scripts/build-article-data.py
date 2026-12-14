# -*- coding: utf-8 -*-
"""把文章工作流里已配音的文章做成网站可读取的目录、文稿和音频。"""
from datetime import date, datetime, timedelta, timezone
import hashlib
import math
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BODY = ROOT / "文章工作流" / "02 正文"
AUDIO = ROOT / "文章工作流" / "03 语音生成" / "输出"
SHEET = ROOT / "文章工作流" / "01 选题" / "选题.xlsx"
OUT = ROOT / "english-platform" / "local-media" / "articles"
WORD = re.compile(r"[A-Za-z]+(?:['’\-][A-Za-z]+)*|\d+(?:[.,]\d+)*")
READY = {"待发布", "已发布"}
HEADER = {
    "编号": "id",
    "英文标题": "title",
    "中文标题": "titleZh",
    "类别": "category",
    "难度": "level",
    "英文词数范围": "wordRange",
}


def ready_ids(today=None):
    from openpyxl import load_workbook
    today = today or datetime.now(timezone(timedelta(hours=8))).date()
    book = load_workbook(SHEET, read_only=True, data_only=True)
    entries = {}
    try:
        for row in book["选题库"].iter_rows(min_row=6, max_col=14, values_only=True):
            article_id = str(row[1] or "").strip()
            progress = str(row[8] or "").strip()
            if progress not in READY or article_id == "ART0001":
                continue
            if not re.fullmatch(r"ART[0-9]{4,}", article_id) or article_id in entries:
                raise ValueError(f"无效或重复编号 {article_id}")
            when = row[10] if progress == "已发布" else row[9]
            if not when and progress == "待发布":
                continue  # 由人排期
            if isinstance(when, datetime):
                when = when.date()
            if not isinstance(when, date):
                when = date.fromisoformat(str(when).strip())
            if when > today:
                continue
            genre = str(row[13] or "").strip()
            if not genre or row[7] not in {"通过", "同题分级"}:
                raise ValueError(f"{article_id} 缺少体裁或查重未通过")
            entries[article_id] = {"genre": genre, "publishedAt": when.isoformat()}
    finally:
        book.close()
    return entries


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
    for article_id, fields in sorted(allowed.items()):
        meta = header_of(BODY / f"{article_id}.md")
        if meta.get("id") != article_id or any(not meta.get(key) for key in HEADER.values()):
            raise ValueError(f"{article_id} 正文信息缺失或编号不一致")
        alignment_path = AUDIO / article_id / "alignment.json"
        mp3 = AUDIO / article_id / "voice.mp3"
        if not alignment_path.is_file() or not mp3.is_file() or not mp3.stat().st_size:
            raise ValueError(f"{article_id} 缺少对齐或音频")
        alignment = json.loads(alignment_path.read_text(encoding="utf-8"))
        if alignment.get("check") != "通过":
            raise ValueError(f"{article_id} 对齐未通过")
        cues = []
        words = 0
        for cue in alignment.get("cues") or []:
            text = str(cue.get("en") or "").strip()
            if not text or not str(cue.get("zh") or "").strip():
                raise ValueError(f"{article_id} 缺少英文或译文")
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
            raise ValueError(f"{article_id} 没有可用语句")
        duration = float(alignment.get("durationSec") or cues[-1]["endSec"])
        previous = 0
        for cue in cues:
            if not (math.isfinite(duration) and previous <= cue["startSec"] < cue["endSec"] <= duration + 0.01):
                raise ValueError(f"{article_id} 时间轴错误 {cue['id']}")
            previous = cue["endSec"]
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
        record.update(fields)
        digest = hashlib.sha256(json.dumps([record, cues], sort_keys=True).encode())
        digest.update(mp3.read_bytes())
        record["revision"] = digest.hexdigest()[:16]
        folder = OUT / record["revision"]
        (folder / "articles").mkdir(parents=True, exist_ok=True)
        (folder / "audio").mkdir(exist_ok=True)
        (folder / "articles" / record["file"]).write_text(
            json.dumps({**record, "cues": cues}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        shutil.copyfile(mp3, folder / "audio" / f"{article_id}.mp3")
        articles.append(record)
    if not articles:
        print("暂无到期可发布的文章，保留原目录")
        return None
    articles.sort(key=lambda item: item["number"])
    index = OUT / "index.json"
    temp = index.with_suffix(".tmp")
    temp.write_text(json.dumps({"articles": articles}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(index)
    print(f"生成 {len(articles)} 篇，仅写入本地目录")
    return articles


if __name__ == "__main__":
    main()
