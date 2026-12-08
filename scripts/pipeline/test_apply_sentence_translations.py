import unittest

from apply_sentence_translations import apply_translations


class ApplySentenceTranslationsTest(unittest.TestCase):
    def test_canonical_sentence_requires_its_own_manifest_id(self):
        entry = {"id": "canonical", "word": "Hello!", "audioUrl": "/unchanged.mp3"}
        manifest = {"misspelled-id": {"en": "Hello!", "zh": "你好！", "source": "pdf:1"}}
        with self.assertRaisesRegex(ValueError, "Missing translation: canonical"):
            apply_translations([entry], manifest)

    def test_known_id_with_changed_english_is_rejected(self):
        entry = {"id": "canonical", "word": "Don't go!"}
        manifest = {"canonical": {"en": "Go!", "zh": "去吧！", "source": "pdf:1"}}
        with self.assertRaisesRegex(ValueError, "English text changed"):
            apply_translations([entry], manifest)

    def test_source_duplicate_can_explicitly_reuse_exact_english_and_keep_audio(self):
        entry = {"id": "source-duplicate", "word": "Hello!", "audioUrl": "/unchanged.mp3"}
        manifest = {"canonical": {"en": "Hello!", "zh": "你好！", "source": "pdf:1"}}
        result = apply_translations([entry], manifest, allow_text_fallback=True)[0]
        self.assertEqual(result["sentenceZh"], "你好！")
        self.assertEqual(result["id"], entry["id"])
        self.assertEqual(result["audioUrl"], entry["audioUrl"])
        self.assertNotIn("sentenceZh", entry)


if __name__ == "__main__":
    unittest.main()
