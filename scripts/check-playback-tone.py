"""Verify sustained output on the emulator's virtual speaker, independently of playback state."""
from array import array
from math import pi, sin, cos, hypot
from pathlib import Path
import sys

samples = array("h", Path(sys.argv[1]).read_bytes())
# 100 ms per window, shorter blocks tolerate small emulator clock variations.
basis = [(cos(2*pi*440*i/8000), sin(2*pi*440*i/8000)) for i in range(200)]
def tone(block):
    return hypot(sum(v*c for v,(c,s) in zip(block,basis)),
                 sum(v*s for v,(c,s) in zip(block,basis))) / 100

hits = [max(tone(samples[i+j:i+j+200]) for j in range(0,800,200)) > 3
        for i in range(0,len(samples)-799,800)]
print(f"Virtual output {len(hits)/10:.1f}s, peak {max(samples,default=0)}, 440 Hz present {sum(hits)/10:.1f}s")
print(''.join('+' if hit else '.' for hit in hits))
# Require the tone throughout ten consecutive seconds, including well after the reported cutout.
if not any(sum(hits[i:i+100]) >= 90 and '00000' not in ''.join(str(int(v)) for v in hits[i:i+100])
           for i in range(len(hits)-99)):
    sys.exit("No sustained 440 Hz output for ten seconds")
