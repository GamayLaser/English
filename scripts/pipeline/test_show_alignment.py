import unittest
from show_alignment import clean_dialogue, parse_srt, format_srt, choose_boundary, verify_cues

class ShowAlignmentTests(unittest.TestCase):
    def test_sdh_and_speaker_labels_do_not_become_spoken_words(self):
        self.assertEqual(clean_dialogue('MAN: (ON P.A.)\nUnited Airlines announcing'),'United Airlines announcing')
        self.assertEqual(clean_dialogue('(TIRES SCREECH)'), '')
        self.assertEqual(clean_dialogue('- What?\nMARY: I said, "Hi."'),'What? I said, "Hi."')

    def test_unicode_and_multiline_subtitle_round_trip(self):
        cues=parse_srt('\ufeff1\n00:00:02,010 --> 00:00:04,090\nBRYCE: It\'s good.\n\n2\n00:00:05,000 --> 00:00:06,000\n(LAUGHS)\n')
        self.assertEqual(len(cues),1)
        self.assertEqual(cues[0]['text'],"It's good.")
        restored=parse_srt(format_srt(cues))
        self.assertEqual(restored[0]['start'],2.01)
        self.assertEqual(restored[0]['end'],4.09)

    def test_low_confidence_ctc_cannot_move_a_line_to_unrelated_speech(self):
        result=choose_boundary({'start':12.0,'end':14.0,'confidence':.12}, {'start':10.0,'end':11.5,'coverage':1,'probability':.9})
        self.assertEqual(result['method'],'asr')
        self.assertLess(result['start'],10.0)

    def test_weak_evidence_is_flagged_instead_of_interpolated(self):
        self.assertIsNone(choose_boundary({'start':12.,'end':14.,'confidence':.12},None))

    def test_strong_acoustic_boundaries_preserve_preroll(self):
        result=choose_boundary({'start':10.,'end':11.,'confidence':.8},{'start':10.1,'end':11.1,'coverage':1,'probability':.9})
        self.assertEqual(result['method'],'ctc')
        self.assertAlmostEqual(result['start'],9.88)

    def test_invalid_or_reversed_cues_fail_validation(self):
        self.assertTrue(verify_cues([{'start':2,'end':1,'text':'bad'}],10))
        self.assertTrue(verify_cues([{'start':11,'end':12,'text':'bad'}],10))
        self.assertFalse(verify_cues([{'start':1,'end':2,'text':'good'}],10))

if __name__=='__main__':
    unittest.main()
