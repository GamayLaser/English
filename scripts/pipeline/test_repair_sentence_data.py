import unittest

from repair_sentence_data import repair_entries, merge_categories


class RepairSentenceDataTest(unittest.TestCase):
    def test_merge_keeps_first_id_and_covers_the_complete_audio(self):
        rows = [
            {"id": "a", "word": "Put your clothes", "sentence": "Put your clothes", "sentenceZh": "衣服", "audioUrl": "/a.mp3", "audioStartSec": 10, "audioEndSec": 11, "sentenceReviewNote": "fragment", "sentenceTranslationSource": "pdf:1"},
            {"id": "b", "word": "in the basket.", "sentenceZh": "篮子", "audioUrl": "/a.mp3", "audioStartSec": 11, "audioEndSec": 13},
        ]
        ops = [{"action": "merge", "ids": ["a", "b"], "en": "Put your clothes in the basket.", "zh": "把衣服放进篮子里。"}]
        result = repair_entries(rows, ops)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["id"], "a")
        self.assertEqual((result[0]["audioStartSec"], result[0]["audioEndSec"]), (10, 13))
        self.assertEqual(result[0]["legacyIds"], ["b"])
        self.assertNotIn("sentenceReviewNote", result[0])
        self.assertNotIn("sentenceTranslationSource", result[0])
        self.assertEqual(rows[0]["word"], "Put your clothes")

    def test_merging_different_recordings_is_rejected(self):
        rows = [{"id": "a", "word": "One", "audioUrl": "/a.mp3"}, {"id": "b", "word": "two", "audioUrl": "/b.mp3"}]
        with self.assertRaisesRegex(ValueError, "same recording"):
            repair_entries(rows, [{"action": "merge", "ids": ["a", "b"], "en": "One two.", "zh": "一二。"}])

    def test_title_is_removed_and_duplicate_repairs_preserve_aliases(self):
        result = repair_entries([{"id": "title", "word": "Qichuang"}, {"id": "a", "word": "Wake up!", "sentenceZh": "起床！"}], [{"action": "remove", "id": "title"}])
        self.assertEqual([r["id"] for r in result], ["a"])
        merged = merge_categories(result, [{"id": "old", "word": "Wake up!", "sentenceZh": "起床！"}])
        self.assertEqual(len(merged), 1)
        self.assertIn("old", merged[0]["legacyIds"])


if __name__ == "__main__":
    unittest.main()
