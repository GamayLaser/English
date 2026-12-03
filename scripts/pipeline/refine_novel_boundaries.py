"""Place sentence transitions inside measured silence, without cutting tails.

Run after precision_alignment.py. This is an acoustic boundary pass, not a
word-count/time-ratio fallback. Continuous speech uses adjacent character
anchors and is recorded separately for review.
"""
import json
import argparse
import hashlib
import subprocess
import numpy as np
from precision_alignment import ROOT, WORK, VERSION, atomic_json

REFINEMENT='waveform-pause-v2'

def end_interval_error(character_end, pause_boundary, asr_end):
    # A CTC final-character peak precedes the acoustic tail; the final cue
    # ends in the following pause. A word endpoint inside that range is covered.
    if asr_end < character_end:
        return character_end-asr_end
    if asr_end > pause_boundary:
        return pause_boundary-asr_end
    return 0.

def boundaries(audio, raw):
    hop=160  # 10ms
    padded=np.pad(audio,(0,(-len(audio))%hop))
    rms=np.sqrt(np.mean(padded.reshape(-1,hop)**2,axis=1))
    quiet=rms<.0015
    changes=np.diff(np.concatenate(([False],quiet,[False])).astype(np.int8))
    runs=[(a*.01,b*.01) for a,b in zip(np.flatnonzero(changes==1),np.flatnonzero(changes==-1)) if b-a>=4]
    first=raw[0]['rawStart']
    lead=[(max(a,first-.8),min(b,first-.02)) for a,b in runs
          if min(b,first-.02)-max(a,first-.8)>=.04]
    if lead:
        a,b=max(lead,key=lambda x:x[1])
        starts=[max(a,b-.04)]
        details=[dict(index=0,method='measured-silence',silenceStart=round(a,3),silenceEnd=round(b,3))]
    else:
        starts=[max(0.,first-.12)]
        details=[dict(index=0,method='first-character',right=first)]
    for i in range(1,len(raw)):
        left,right=raw[i-1]['rawEnd'],raw[i]['rawStart']
        candidates=[]
        for a,b in runs:
            # The end anchor is a character peak; the word can continue after
            # it. Only an actual quiet run is evidence that speech has ended.
            lo=max(a,left-.02)
            hi=min(b,right-.02)
            if hi-lo>=.04:
                candidates.append((lo,hi))
        if candidates:
            a,b=max(candidates,key=lambda x:x[1])
            boundary=max(a,b-.04)
            details.append(dict(index=i,method='measured-silence',silenceStart=round(a,3),silenceEnd=round(b,3)))
        else:
            boundary=(left+right)/2
            details.append(dict(index=i,method='adjacent-characters',left=left,right=right))
        if boundary<=starts[-1]:
            raise ValueError(f'Non-monotonic boundary {i}')
        starts.append(boundary)
    end=len(audio)/16000
    times=[(round(s,3),round(starts[i+1] if i+1<len(starts) else end,3)) for i,s in enumerate(starts)]
    if any(b<=a for a,b in times):
        raise ValueError('Nonpositive sentence span')
    return times,details

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--chapter')
    args=parser.parse_args()
    count=sentences=continuous=0
    pattern=args.chapter+'.json' if args.chapter else 'vol-[56]/*.json'
    for file in sorted((ROOT/'public/novel-data/chapters').glob(pattern)):
        data=json.loads(file.read_text(encoding='utf-8'))
        if data.get('alignment')!=VERSION:
            continue
        report_path=WORK/'reports'/(data['id']+'.json')
        report=json.loads(report_path.read_text(encoding='utf-8'))
        if report.get('review'):
            raise ValueError(f"Unresolved review: {data['id']}")
        pcm=subprocess.check_output(['ffmpeg','-v','error','-i',str(ROOT/'local-media/novels'/(data['id']+'.mp3')),
                                     '-f','f32le','-ac','1','-ar','16000','-'])
        times,details=boundaries(np.frombuffer(pcm,dtype=np.float32),report['cues'])
        for cue,(start,end) in zip(data['cues'],times):
            cue.update(startSec=start,endSec=end)
        data['boundaryRefinement']=REFINEMENT
        report.update(boundaryRefinement=REFINEMENT,boundaryEvidence=details,
                      refinedCuesSha256=hashlib.sha256(json.dumps(data['cues'],ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest())
        atomic_json(report_path,report)
        atomic_json(file,data)
        count+=1
        sentences+=len(times)
        continuous+=sum(d['method']=='adjacent-characters' for d in details)
    print(json.dumps(dict(chapters=count,sentences=sentences,continuousTransitions=continuous)),flush=True)
