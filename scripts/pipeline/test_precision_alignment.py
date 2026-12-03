import unittest
import numpy as np
from precision_alignment import ctc_align, sentences, normalize, title_prefix

class AlignmentTests(unittest.TestCase):
    def test_repeated_letters_require_blank(self):
        logits = np.full((7, 3), -12., dtype=np.float32)
        for t, label in enumerate([0, 1, 0, 1, 0, 2, 0]):
            logits[t, label] = 0
        spans = ctc_align(logits, [1, 1, 2])
        self.assertEqual([(s[0], s[1]) for s in spans], [(1, 2), (3, 4), (5, 6)])

    def test_sentence_quotes_and_attribution(self):
        text = '“Will you come?” he asks. Mia nods. “Yes.”'
        self.assertEqual(sentences(text), ['“Will you come?” he asks.', 'Mia nods.', '“Yes.”'])
        self.assertEqual(' '.join(sentences(text)), text)

    def test_impossible_alignment_fails(self):
        with self.assertRaises(ValueError):
            ctc_align(np.zeros((2, 3), dtype=np.float32), [1, 1, 2])

    def test_normalization(self):
        self.assertEqual(normalize('Mia’s twenty-one.'), "MIA'S|TWENTY|ONE")

    def test_numbers_follow_original_tts_pronunciation(self):
        self.assertEqual(normalize('S-10, L201, Room 203 in 2013.'),
                         'S|TEN|L|TWO|HUNDRED|ONE|ROOM|TWO|HUNDRED|THREE|IN|TWO|THOUSAND|THIRTEEN')

    def test_exact_spoken_heading_anchors_story_with_misrecognized_names(self):
        data={'id':'vol-5/115-The-Days-They-Would-Share',
              'title':'Book Five · Chapter 115: The Days They Would Share',
              'story':'In September, Mia leaves Ronan the business telephone for an afternoon.'}
        header='CHAPTER|ONE|HUNDRED|FIFTEEN|THE|DAYS|THEY|WOULD|SHARE'
        decoded=header+'|IN|SEPTEMBER|MELEAVES|RONE|IN|THE|BUSINESS|TELEPHONE'
        self.assertEqual(title_prefix(data,decoded),header)

    def test_asr_ordinals_currency_and_honorifics_keep_spoken_words(self):
        self.assertEqual(normalize('March 12th and 13th'), 'MARCH|TWELFTH|AND|THIRTEENTH')
        self.assertEqual(normalize('€9,600'), 'NINE|THOUSAND|SIX|HUNDRED|EUROS')
        self.assertEqual(normalize('They meet Mr He.'),'THEY|MEET|MISTER|HE')

if __name__ == '__main__':
    unittest.main()
