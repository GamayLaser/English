"""Independent ASR cross-check of published candidate sentence boundaries.

This never changes cue times. Disagreements are review items, not auto-fixes.
"""
import argparse
import hashlib
from difflib import SequenceMatcher
import json
from pathlib import Path
import re
import subprocess
import numpy as np
from precision_alignment import ROOT, WORK, atomic_json, normalize
from refine_novel_boundaries import end_interval_error
from alignment_crosscheck import map_words, cached_words, normalize_raw_words, exact_clip_endpoint, ASR_CACHE_VERSION

def tokens(text):
    return [w for w in normalize(text).lower().split('|') if w]

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--chapter',required=True)
    ap.add_argument('--threads',type=int,default=2)
    ap.add_argument('--cache-only',action='store_true',help='Build independent raw ASR evidence without reading or changing candidate cues')
    args=ap.parse_args()
    file=ROOT/'public/novel-data/chapters'/(args.chapter+'.json')
    data=json.loads(file.read_text(encoding='utf-8'))
    audio=ROOT/'local-media/novels'/(args.chapter+'.mp3')
    audio_hash=hashlib.sha256(audio.read_bytes()).hexdigest()
    if not args.cache_only and audio_hash!=data.get('alignmentSource',{}).get('audioSha256'):
        raise ValueError('Candidate audio fingerprint differs from current recording')
    cache=WORK/'whisper-check'/(args.chapter+'.json')
    raw_words=None
    if cache.exists():
        try:
            raw_words=cached_words(json.loads(cache.read_text(encoding='utf-8')),audio_hash)
        except (OSError,ValueError):
            pass
    if raw_words is None:
        from faster_whisper import WhisperModel
        model=WhisperModel('small',device='cpu',compute_type='int8',cpu_threads=args.threads,local_files_only=True)
        pcm=subprocess.check_output(['ffmpeg','-v','error','-i',str(audio),'-f','f32le','-ac','1','-ar','16000','-'])
        segments,_=model.transcribe(np.frombuffer(pcm,dtype=np.float32),language='en',beam_size=3,
                                   word_timestamps=True,vad_filter=True,condition_on_previous_text=False)
        raw_words=[]
        for s in segments:
            for w in s.words or []:
                raw_words.append(dict(word=w.word,start=w.start,end=w.end,probability=w.probability))
        atomic_json(cache,dict(version=ASR_CACHE_VERSION,model='small',audioSha256=audio_hash,words=raw_words))
    if args.cache_only:
        print(json.dumps(dict(chapter=args.chapter,cachedRawWords=len(raw_words),audioSha256=audio_hash)),flush=True)
        raise SystemExit(0)
    words=normalize_raw_words(raw_words,tokens)
    target=[]
    bounds=[]
    owners=[]
    for cue in data['cues']:
        lo=len(target)
        target+=tokens(cue['text'])
        owners.extend([cue['index']]*(len(target)-lo))
        bounds.append((lo,len(target)-1))
    mapping,variants=map_words(target,words,owners)
    checks=[]
    unmapped=[]
    alignment_report=json.loads((WORK/'reports'/(args.chapter+'.json')).read_text(encoding='utf-8'))
    for cue,(first,last) in zip(data['cues'],bounds):
        start=mapping.get(first)
        end=mapping.get(last)
        if start is None:
            unmapped.append(dict(index=cue['index'],endpoint='start',word=target[first]))
        if end is None:
            unmapped.append(dict(index=cue['index'],endpoint='end',word=target[last]))
        checks.append(dict(index=cue['index'],text=cue['text'],
                           startDelta=round(cue['startSec']-start['start'],3) if start else None,
                           endDelta=round(cue['endSec']-end['end'],3) if end else None,
                           endIntervalMiss=round(end_interval_error(alignment_report['cues'][cue['index']]['rawEnd'],cue['endSec'],end['end']),3) if end else None,
                           rawEndDelta=round(alignment_report['cues'][cue['index']]['rawEnd']-end['end'],3) if end else None))
    # Final endSec intentionally includes the measured inter-sentence pause.
    # Compare the acoustic character endpoint for content-end disagreements.
    suspect=[c for c in checks if any(c[k] is not None and abs(c[k])>.35 for k in ['startDelta','endIntervalMiss'])]
    resolved=[]
    for check in suspect[:]:
        i=check['index']
        evidence=next((b for b in alignment_report.get('boundaryEvidence',[]) if b['index']==i),None)
        word=mapping.get(bounds[i][0])
        if (evidence and word and evidence['method']=='measured-silence'
                and check['startDelta'] is not None and check['startDelta']>.35
                and (check['endIntervalMiss'] is None or abs(check['endIntervalMiss'])<=.35)
                and word['start']<=evidence['silenceStart']
                and word['end']>=evidence['silenceEnd']-.05
                and evidence['silenceStart']<=data['cues'][i]['startSec']<=evidence['silenceEnd']):
            resolved.append(dict(**check,resolution='ASR assigned preceding silence to the first word',evidence=evidence))
            suspect.remove(check)
    # A short fresh ASR pass can disambiguate currency symbols whose word
    # timestamps omit the spoken unit, or a badly placed full-chapter word.
    clip_path=WORK/'clip-review'/(args.chapter+'.json')
    if suspect and clip_path.exists():
        clip_review=json.loads(clip_path.read_text(encoding='utf-8'))
        if (clip_review.get('audioSha256')==audio_hash and clip_review.get('model')=='small'
                and clip_review.get('method')=='independent-clips-spelled-numbers-v2'):
            for check in suspect[:]:
                cue=data['cues'][check['index']]
                endpoint=exact_clip_endpoint(clip_review['clips'],tokens(cue['text']),tokens)
                raw_end=alignment_report['cues'][check['index']]['rawEnd']
                if (endpoint and abs(cue['startSec']-endpoint['start'])<=.35
                        and abs(end_interval_error(raw_end,cue['endSec'],endpoint['end']))<=.35):
                    resolved.append(dict(**check,resolution='Independent clip ASR matched complete sentence',
                                         evidence=endpoint,method=clip_review['method']))
                    suspect.remove(check)
    report=dict(chapter=args.chapter,candidateSource=data.get('alignmentSource'),
                candidateCuesSha256=hashlib.sha256(json.dumps(data['cues'],ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest(),
                boundaryRefinement=data.get('boundaryRefinement'),matchedWords=len(mapping),totalWords=len(target),
                checkedBoundaries=sum(c[k] is not None for c in checks for k in ['startDelta','endDelta']),
                disagreements=suspect,unmappedEndpoints=unmapped,spellingAndBoundaryVariants=variants,
                asrAudioSha256=audio_hash,asrCacheVersion=ASR_CACHE_VERSION,
                resolvedByWaveform=resolved,checks=checks)
    atomic_json(WORK/'cross-check'/(args.chapter+'.json'),report)
    print(json.dumps({k:v for k,v in report.items() if k!='checks'},ensure_ascii=False),flush=True)
