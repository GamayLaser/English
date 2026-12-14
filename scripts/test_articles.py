import importlib.util
import json
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from openpyxl import Workbook

spec = importlib.util.spec_from_file_location("publish_articles", Path(__file__).with_name("publish-articles.py"))
pub = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pub)
data = pub.articles


class ArticleTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        data.SHEET = root / "plan.xlsx"
        data.BODY = root
        data.AUDIO = root / "voice"
        data.OUT = root / "result"
        book = Workbook()
        sheet = book.active
        sheet.title = "选题库"
        today = date(2026, 1, 2)
        for number, status, when in [
            (1, "已发布", today), (2, "待发布", today), (3, "待复核", today),
            (4, "待发布", today + timedelta(days=1)), (5, "待发布", None), (6, "已发布", today),
        ]:
            row = number + 5
            for column, value in [(2, f"ART{number:04}"), (8, "通过"), (9, status),
                                  (11 if status == "已发布" else 10, when), (14, "故事与记叙文")]:
                sheet.cell(row, column, value)
        book.save(data.SHEET)
        book.close()
        self.today = today

    def test_schedule_and_preservation(self):
        rows = data.ready_ids(self.today)
        self.assertEqual(set(rows), {"ART0002", "ART0006"})
        self.assertEqual(rows["ART0002"]["publishedAt"], "2026-01-02")
        with self.assertRaises(ValueError):
            pub.delta([], {"articles": [{"id": "ART0006"}]})

    def test_revision_and_invalid_alignment(self):
        from unittest.mock import patch
        with patch.object(data, "ready_ids", return_value={"ART0002": data.ready_ids(self.today)["ART0002"]}):
            (data.BODY / "ART0002.md").write_text("编号：ART0002\n英文标题：Try\n中文标题：试试\n类别：生活\n难度：1-10\n英文词数范围：100-200\n", encoding="utf8")
            folder = data.AUDIO / "ART0002"
            folder.mkdir(parents=True)
            cue = {"en":"Try this.", "zh":"试试看。", "startSec":0, "endSec":1, "id":1}
            (folder / "alignment.json").write_text(json.dumps({"check":"通过","cues":[cue]}), encoding="utf8")
            (folder / "voice.mp3").write_bytes(b"audio")
            old = data.main()
            self.assertEqual(pub.delta(data.main(), {"articles": old}), [])
            (folder / "voice.mp3").write_bytes(b"changed")
            self.assertEqual(len(pub.delta(data.main(), {"articles": old})), 1)
            index = data.OUT / "index.json"
            previous = index.read_bytes()
            (folder / "alignment.json").write_text("{}")
            with self.assertRaises(ValueError):
                data.main()
            self.assertEqual(index.read_bytes(), previous)
