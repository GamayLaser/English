import unittest
import numpy as np
from refine_novel_boundaries import boundaries, end_interval_error

class BoundaryTests(unittest.TestCase):
    def test_boundary_is_inside_real_pause_and_does_not_clip_speech(self):
        audio=np.zeros(32000,dtype=np.float32)
        audio[1600:12000]=.1
        audio[16800:29000]=.1
        raw=[dict(rawStart=.12,rawEnd=.68),dict(rawStart=1.12,rawEnd=1.75)]
        times,details=boundaries(audio,raw)
        self.assertGreater(times[1][0],.75)
        self.assertLess(times[1][0],1.05)
        self.assertGreaterEqual(times[1][0],1.0)  # Avoid a noticeable lead-in during a long pause.
        self.assertEqual(times[0][1],times[1][0])
        self.assertEqual(times[-1][1],2.)

    def test_continuous_speech_keeps_monotonic_nonoverlap(self):
        audio=np.ones(32000,dtype=np.float32)*.1
        times,_=boundaries(audio,[dict(rawStart=.1,rawEnd=.7),dict(rawStart=.8,rawEnd=1.8)])
        self.assertEqual(times[0][1],times[1][0])
        self.assertLess(times[0][0],times[0][1])

    def test_asr_word_tail_inside_acoustic_peak_and_pause_is_covered(self):
        self.assertEqual(end_interval_error(217.28,217.89,217.78),0.)
        self.assertLess(end_interval_error(217.28,217.89,218.5),-.35)
        self.assertGreater(end_interval_error(217.28,217.89,216.8),.35)

if __name__=='__main__': unittest.main()
