import unittest
from finalize_shows_batch import observed_endpoints,validate_source_clock,supported_character_edge

class FinalizeTests(unittest.TestCase):
    def test_missing_middle_word_does_not_invent_missing_boundaries(self):
        cues=[dict(text='Run some chicken wire along the bottom.')]
        words=[dict(word=w,start=t,end=t+.15,probability=.95) for w,t in [('Run',10.),('some',10.2),('the',11.),('bottom',11.2)]]
        row=observed_endpoints(cues,words)[0]
        self.assertEqual(row['start'],10.)
        self.assertEqual(row['end'],11.35)
    def test_wrong_edition_clock_cannot_be_hidden_by_filtering_anchors(self):
        cues=[dict(start=100+i*4,end=102+i*4) for i in range(5)]
        evidence=[dict(start=c['start']-60,end=c['end']-60,coverage=1.,probability=.95) for c in cues]
        with self.assertRaises(ValueError):validate_source_clock(cues,evidence)
    def test_low_probability_forced_padding_is_not_a_speech_onset(self):
        import numpy as np
        logp=np.log(np.array([[.99,.01],[.98,.02],[.1,.9],[.2,.8]],dtype=np.float32))
        self.assertEqual(supported_character_edge(logp,1,(0,4,.4),'start'),2)
        self.assertIsNone(supported_character_edge(np.log(np.array([[.9,.1],[.95,.05]],dtype=np.float32)),1,(0,2,.1),'start'))
    def test_word_timestamp_stretched_over_silence_is_not_timing_evidence(self):
        cues=[dict(text='The good thing about Vietnam.')]
        words=[dict(word=w,start=a,end=b,probability=.99) for w,a,b in [('The',10.,23.),('good',23.,23.2),('thing',23.2,23.5),('about',23.5,23.7),('Vietnam',23.7,24.2)]]
        self.assertNotIn('start',observed_endpoints(cues,words)[0])
    def test_first_word_detached_across_silence_is_not_a_reliable_prefix(self):
        cues=[dict(text='So you look for answers.')]
        words=[dict(word=w,start=a,end=b,probability=.99) for w,a,b in [('So',10.,10.1),('you',11.4,11.5),('look',11.5,11.7),('for',11.7,11.8),('answers',11.8,12.1)]]
        self.assertNotIn('start',observed_endpoints(cues,words)[0])
    def test_scattered_caption_lead_ins_are_not_a_coherent_edition_clock(self):
        cues=[dict(start=100+i*6,end=104+i*6) for i in range(6)]
        evidence=[dict(start=c['start']+d,end=c['end']-.8,coverage=1.,probability=.95) for c,d in zip(cues,[-.2,.25,-2.2,-1.9,-.03,-1.45])]
        validate_source_clock(cues,evidence)

if __name__=='__main__':unittest.main()
