"""Second-pass acceptance: repair OCR, reject absent extras, verify doubtful speech
with independent medium.en recognition. Never publishes unresolved candidates.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor,as_completed
import hashlib
import json
from pathlib import Path
import re
import statistics
import subprocess
import time
import numpy as np
from show_alignment import ROOT,WORK,parse_srt,tokens,decode,cached_emissions,ctc_candidate,format_srt,verify_cues,save,evidence_for_cues

VERSION='shows-medium-en-review-v3'
MODEL=None

def repair_text(text,repair_i=True):
    music=bool(re.search(r'[♪♫]|(?:^|\s)[JjNn][\"\x27’‘“”\ufffd]+',text))
    if music:
        text=re.sub(r'^[♪♫\s]+|[♪♫\s]+$','',text)
        text=re.sub(r'^(?:[JjNn][\"\x27’‘“”\ufffd]+\s*|[nN]\s+)+','',text)
        text=re.sub(r'(?:\s*[JjNn][\"\x27’‘“”\ufffd]+)+$','',text)
        if re.fullmatch(r'[JjNn\"\x27’‘“”\ufffd\s]*',text):text=''
    text=re.sub(r"\b[A-Z][A-Za-z0-9.'’-]*(?: [A-Z][A-Za-z0-9.'’-]*){0,2}:\s+",'',text)
    text=re.sub(r'\s+',' ',text).strip()
    text=re.sub(r'\b0[hH]\b','Oh',text)
    if repair_i:
        text=re.sub(r'\bl\b','I',text)
        text=re.sub(r'\bl([tnf])\b',lambda m:'I'+m[1],text)
    return ('♪ '+text if music and text else text),music

def verify_first_pass_identity(report,job):
    if (report.get('version')!='shows-ctc-fp32-whisper-small-v1'
        or report.get('sourceFingerprint')!=job['sourceFingerprint']
        or report.get('subtitleSha256')!=job['subtitleSha256']):
        raise ValueError('First-pass evidence does not match current inputs')

def initial_boundary(ev,cue):
    asr=ev.get('asr');chosen=ev.get('chosen')
    if asr and asr['coverage']>=.9 and asr['probability']>=.75 and asr['end']>asr['start'] and abs(asr['start']-cue['start'])<=.6:
        return dict(start=max(0,asr['start']-.12),end=asr['end']+.1,rawStart=asr['start'],rawEnd=asr['end'],method='independent-asr')
    if not chosen or chosen['method']!='ctc':return None
    if asr and max(abs(chosen['rawStart']-asr['start']),abs(chosen['rawEnd']-asr['end']))>.25:return None
    ctc=ev.get('ctc')
    if ctc and ctc['confidence']>=.65 and abs(chosen['rawStart']-cue['start'])<=.3 and chosen['rawEnd']<=cue['end']+.3:
        return chosen
    return None

def source_exclusion(cue,duration):
    return 'outside-source-video' if cue['start']>=duration else None

def normalized(text):
    return ['okay' if t in ('ok','okay') else t for t in tokens(text)]

def exact_phrase(text,words,expected):
    wanted=normalized(text);heard=[]
    for word in words:
        for token in normalized(word['word']):heard.append(dict(word,text=token))
    matches=[]
    if not wanted:return None
    for i in range(len(heard)-len(wanted)+1):
        chunk=heard[i:i+len(wanted)]
        if [w['text'] for w in chunk]!=wanted:continue
        if any(w['end']<=w['start'] for w in chunk):continue
        if any(b['start']-a['end']>1.5 for a,b in zip(chunk,chunk[1:])):continue
        probability=statistics.mean(w['probability'] for w in chunk)
        if probability<.45:continue
        matches.append(dict(start=chunk[0]['start'],end=chunk[-1]['end'],coverage=1,probability=probability))
    return min(matches,key=lambda m:abs(m['start']-expected)) if matches else None

def recognize(audio,left,right,job,threads):
    global MODEL
    identity=hashlib.sha256(json.dumps([VERSION,'center',job['sourceFingerprint'],round(left,3),round(right,3)]).encode()).hexdigest()[:24]
    path=WORK/'medium-center-clips'/job['id']/(identity+'.json')
    if path.exists():
        cached=json.loads(path.read_text(encoding='utf-8'))
        if cached.get('version')==VERSION and cached.get('sourceFingerprint')==job['sourceFingerprint'] and cached.get('left')==left and cached.get('right')==right:return cached['words']
    if MODEL is None:
        from faster_whisper import WhisperModel
        MODEL=WhisperModel(str(WORK/'models/medium.en'),device='cpu',compute_type='int8',cpu_threads=threads,local_files_only=True)
    segments,_=MODEL.transcribe(audio[int(left*16000):int(right*16000)],language='en',beam_size=5,
        word_timestamps=True,condition_on_previous_text=False,vad_filter=False,temperature=0.)
    words=[]
    for segment in segments:
        if segment.no_speech_prob>.7 or segment.avg_logprob< -1. or segment.compression_ratio>2.4:continue
        words.extend(dict(word=w.word,start=round(left+w.start,3),end=round(left+w.end,3),probability=round(w.probability,5)) for w in (segment.words or []))
    save(path,dict(version=VERSION,sourceFingerprint=job['sourceFingerprint'],left=left,right=right,words=words))
    return words

def repair_job(job,threads):
    started=time.time();name=job['id']
    source=Path(job['source']);stat=source.stat()
    assert dict(bytes=stat.st_size,mtimeNs=stat.st_mtime_ns)==job['sourceFingerprint'],'Changed original'
    raw=Path(job['rawSubtitle']).read_bytes()
    assert hashlib.sha256(raw).hexdigest()==job['subtitleSha256'],'Changed subtitles'
    old=json.loads((WORK/'reports'/(name+'.json')).read_text(encoding='utf-8'))
    verify_first_pass_identity(old,job)
    cues=parse_srt(raw.decode('utf-16') if raw.startswith((b'\xff\xfe',b'\xfe\xff')) else raw.decode('utf-8-sig'))
    assert len(cues)==old['cues'],'Source cue identity changed'
    duration=old['duration'];flagged={p['index'] for p in old['review']}
    flagged|={i-1 for i in flagged if i>0}
    for cue,ev in zip(cues,old['evidence']):
        assert abs(cue['start']-ev['originalStart'])<.001 and abs(cue['end']-ev['originalEnd'])<.001,'Cue source identity changed'
    outputs={};excluded=[];needs=[];evidence=[];windows=[]
    small=[]
    for p in sorted((WORK/'asr'/name).glob('*.json')):
        item=json.loads(p.read_text(encoding='utf-8'))
        assert item['source']==job['sourceFingerprint'] and item['version']=='shows-ctc-fp32-whisper-small-v1','Stale ASR cache'
        small.extend(item['words'])
    independent=evidence_for_cues([dict(c,text=repair_text(c['text'])[0]) for c in cues],small)
    for i,cue in enumerate(cues):
        text,music=repair_text(cue['text']);reason=source_exclusion(cue,duration)
        if not text:reason='non-speech-ocr-artifact'
        if reason:
            excluded.append(dict(index=i,text=cue['text'],reason=reason));continue
        ev=dict(old['evidence'][i],asr=independent[i]);chosen=initial_boundary(ev,cue);repaired=text!=cue['text']
        if music and job['subtitleSource'].startswith('embedded:'):
            outputs[i]=dict(start=cue['start'],end=min(duration,cue['end']),text=text,method='paired-embedded-lyrics')
            evidence.append(dict(index=i,method='paired-embedded-lyrics'));continue
        if chosen and chosen['end']<=duration and (not repaired or chosen['method']=='independent-asr'):
            outputs[i]=dict(chosen,text=text)
            evidence.append(dict(index=i,method='first-pass-acoustic'));continue
        needs.append(i)
        a,b=cue['start'],min(duration,cue['end'])
        if chosen and abs(chosen['rawStart']-a)<3:
            a=min(a,chosen['rawStart']);b=max(b,chosen['rawEnd'])
        left=max(0,a-1.25);right=min(duration,b+1.25)
        if right-left>24:left=max(0,cue['start']-1);right=min(duration,cue['end']+1)
        if windows and left<=windows[-1]['end']+.3 and right-windows[-1]['start']<=24:
            windows[-1]['end']=max(right,windows[-1]['end']);windows[-1]['indices'].append(i)
        else:windows.append(dict(start=left,end=right,indices=[i]))
    print(f'REPAIR {name}: {len(needs)} speech cues, {len(windows)} windows, {len(excluded)} absent/artifact',flush=True)
    mixed=decode(source)
    logp=cached_emissions(mixed,job,threads)
    audio=np.frombuffer(subprocess.check_output(['ffmpeg','-v','error','-threads','1','-i',str(source),'-map','0:a:0','-af','pan=mono|c0=FC','-ar','16000','-f','f32le','-']),dtype=np.float32)
    assert abs(len(audio)-len(mixed))<=16,'Center channel timeline differs'
    del mixed
    vocab=json.loads((ROOT/'local-media/alignment/models/vocab.json').read_text())
    review=[]
    for n,window in enumerate(windows):
        words=recognize(audio,window['start'],window['end'],job,threads)
        for i in window['indices']:
            cue=cues[i];text,music=repair_text(cue['text']);ev=dict(old['evidence'][i],asr=independent[i])
            medium=exact_phrase(text,words,cue['start'])
            method='medium-exact'
            if medium is None:
                candidate=evidence_for_cues([dict(text=text)],words)[0]
                if candidate and candidate['coverage']>=.85 and candidate['probability']>=.65 and abs(candidate['start']-cue['start'])<1.5:
                    medium=candidate;method='medium-lexical-variant'
            chosen=None;ctc=None
            if medium and abs(medium['start']-cue['start'])<3 and 0<medium['end']-medium['start']<max(12,cue['end']-cue['start']+2):
                ctc=ctc_candidate(logp,text,max(0,medium['start']-.35),min(duration,medium['end']+.35),vocab)
                if ctc and ctc['confidence']>=.35 and abs(ctc['start']-medium['start'])<=.25 and abs(ctc['end']-medium['end'])<=.3:
                    chosen=dict(start=max(0,ctc['start']-.12),end=min(duration,ctc['end']+.08),rawStart=ctc['start'],rawEnd=ctc['end']);method+='-ctc'
                else:chosen=dict(start=max(0,medium['start']-.12),end=min(duration,medium['end']+.1),rawStart=medium['start'],rawEnd=medium['end'])
            else:
                ctc=ctc_candidate(logp,text,max(0,cue['start']-.3),min(duration,cue['end']+.3),vocab)
                if ctc and ctc['confidence']>=.65 and abs(ctc['start']-cue['start'])<=.3 and ctc['end']<=cue['end']+.3:
                    chosen=dict(start=max(0,ctc['start']-.12),end=min(duration,ctc['end']+.08),rawStart=ctc['start'],rawEnd=ctc['end']);method='ctc-source-agreement'
            if chosen:
                outputs[i]=dict(chosen,text=text,method=method)
            else:
                review.append(dict(index=i,text=text,start=cue['start'],end=cue['end'],reason='independent evidence still insufficient'))
            evidence.append(dict(index=i,method=method if chosen else 'review',medium=medium,ctc=ctc))
        if n%10==0:print(f'REPAIR {name} {n+1}/{len(windows)} windows',flush=True)
    # Never sort wrong cues or invent shifted times just to pass monotonicity.
    final=[dict(outputs[i],sourceIndex=i) for i in sorted(outputs)]
    for before,after in zip(final,final[1:]):
        if before['end']>after['start'] and before.get('rawEnd',before['end'])<=after.get('rawStart',after['start']):
            midpoint=(before.get('rawEnd',before['end'])+after.get('rawStart',after['start']))/2
            before['end']=min(before['end'],midpoint);after['start']=max(after['start'],midpoint)
    for problem in verify_cues(final,duration):
        review.append(dict(problem,index=final[problem['index']]['sourceIndex']))
    for before,after in zip(final,final[1:]):
        if before.get('rawEnd',before['end'])>after.get('rawStart',after['start'])+.15:
            review.append(dict(index=after['sourceIndex'],reason='unexplained speech overlap',previousIndex=before['sourceIndex']))
    candidate_path=WORK/'repaired-candidates'/(name+'.srt');candidate_path.parent.mkdir(parents=True,exist_ok=True)
    candidate_path.write_text(format_srt(final),encoding='utf-8')
    report=dict(id=name,version=VERSION,sourceFingerprint=job['sourceFingerprint'],subtitleSha256=job['subtitleSha256'],
        cues=len(final),originalCues=len(cues),excluded=excluded,review=review,evidence=evidence,alignedCues=final,
        outputSha256=hashlib.sha256(candidate_path.read_bytes()).hexdigest(),seconds=round(time.time()-started,1))
    save(WORK/'repair-reports'/(name+'.json'),report)
    if review:return f'REVIEW {name}: {len(review)}'
    (ROOT/'public/shows'/(name+'.srt')).write_bytes(candidate_path.read_bytes())
    return f'PASS {name}: {len(final)} cues'

def task(args):
    try:return repair_job(*args)
    except Exception as error:
        import traceback;traceback.print_exc();return 'ERROR '+args[0]['id']+': '+str(error)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--only',nargs='*');p.add_argument('--workers',type=int,default=3);p.add_argument('--threads',type=int,default=4);a=p.parse_args()
    jobs=json.loads((WORK/'manifest.json').read_text(encoding='utf-8'))['jobs']
    jobs=[j for j in sorted(jobs,key=lambda j:j['duration']) if j['id']!='Youve Got Mail' and (not a.only or j['id'] in a.only)]
    failures=0
    with ProcessPoolExecutor(max_workers=a.workers) as pool:
        for future in as_completed([pool.submit(task,(j,a.threads)) for j in jobs]):
            result=future.result();print(result,flush=True);failures+=not result.startswith('PASS')
    raise SystemExit(1 if failures else 0)
