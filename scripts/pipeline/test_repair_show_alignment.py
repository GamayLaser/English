import unittest
from repair_show_alignment import repair_text, exact_phrase, source_exclusion, initial_boundary, verify_first_pass_identity

class RepairTests(unittest.TestCase):
    def test_ocr_role_and_music_marks_are_repaired_without_rewriting_dialogue(self):
        self.assertEqual(repair_text('JULl: But that day, we started.'),("But that day, we started.",False))
        self.assertEqual(repair_text('j” I am a mighty little man j“'),('♪ I am a mighty little man',True))
        self.assertEqual(repair_text("j'j'"),('',True))
    def test_bonus_subtitles_outside_video_are_explicitly_excluded(self):
        self.assertEqual(source_exclusion({'start':5393.5,'end':5395.5},5386.3),'outside-source-video')
        self.assertIsNone(source_exclusion({'start':5030,'end':5032},5386.3))
    def test_phrase_requires_every_word_and_nonzero_observed_duration(self):
        heard=[dict(word=' Okay,',start=1.,end=1.3,probability=.9),dict(word=' Dad.',start=1.4,end=1.7,probability=.9)]
        self.assertEqual(exact_phrase('Okay, Dad.',heard,1.)['start'],1.)
        self.assertIsNone(exact_phrase('Okay, Mom.',heard,1.))
        self.assertIsNone(exact_phrase('Okay.',[{**heard[0],'end':1.}],1.))
    def test_repeated_phrase_uses_local_source_position(self):
        heard=[dict(word='No',start=t,end=t+.2,probability=.9) for t in [1.,3.]]
        self.assertEqual(exact_phrase('No.',heard,3.)['start'],3.)
    def test_strong_asr_prevents_early_ctc_seek(self):
        ev={'chosen':{'start':1.98,'end':5.84,'rawStart':2.1,'rawEnd':5.76,'method':'ctc'},'asr':{'start':2.88,'end':5.64,'coverage':1.,'probability':.935}}
        result=initial_boundary(ev,{'start':2.879,'end':5.8})
        self.assertAlmostEqual(result['start'],2.76)
        self.assertEqual(result['method'],'independent-asr')
    def test_old_report_cannot_be_relabelled_as_current_source(self):
        job={'sourceFingerprint':{'bytes':10},'subtitleSha256':'new'}
        with self.assertRaises(ValueError):verify_first_pass_identity({'version':'shows-ctc-fp32-whisper-small-v1','sourceFingerprint':{'bytes':10},'subtitleSha256':'old'},job)
    def test_ocr_oh_and_alternative_music_markers(self):
        self.assertEqual(repair_text('0h, darn.')[0],'Oh, darn.')
        self.assertEqual(repair_text("n I bet I could be your hero j'j'"),('♪ I bet I could be your hero',True))
    def test_time_expression_is_not_a_speaker_label(self):
        self.assertEqual(repair_text('At 10:15 tomorrow morning.')[0],'At 10:15 tomorrow morning.')
    def test_lowercase_ell_ocr_does_not_replace_real_words(self):
        self.assertEqual(repair_text("l'm here. lt's true. ln case l don't see you, leave later.")[0],"I'm here. It's true. In case I don't see you, leave later.")

if __name__=='__main__':unittest.main()
