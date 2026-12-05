"""Offline audiovisual subtitle alignment, with cached independent acoustic evidence.

No AI API calls. Originals and existing library subtitles are never overwritten.
Unresolved cues remain in a review report; only approved files reach public/shows.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
from difflib import SequenceMatcher
import hashlib
import json
import math
from pathlib import Path
import re
import statistics
import subprocess
import time
import unicodedata
import numpy as np
from precision_alignment import ctc_align, emissions, normalize
from alignment_crosscheck import map_words
ROOT=Path(__file__).resolve().parents[2]
WORK=ROOT/'local-media/shows-batch-20261204'
VERSION='shows-ctc-fp32-whisper-small-v1'
ASR=None

def save(path,value):
    path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_suffix('.tmp')
    temp.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    temp.replace(path)

def clean_dialogue(text):
    text=re.sub(r'<[^>]*>|\{[^}]*\}','',text)
    text=re.sub(r'\([^)]*\)|\[[^]]*\]',' ',text)
    text=re.sub(r'(?m)^\s*[-–—]+\s*','',text)
    text=re.sub(r'\b[A-Z][A-Z0-9 .\'’-]{0,28}:\s*','',text)
    text=re.sub(r'(?m)^\s*(?:[A-Z][a-z]+)(?:\s+[A-Z][a-z]+){0,2}:\s*','',text)
    text=re.sub(r'[♪♫]',' ',text)
    text=re.sub(r'\s+',' ',text).strip(' -–—')
    return text if re.search(r'[A-Za-z]',text) else ''

def timestamp(text):
    h,m,s=text.strip().replace(',','.').split(':')
    return int(h)*3600+int(m)*60+float(s)

def parse_srt(text):
    cues=[]
    for block in re.split(r'\n\s*\n',text.replace('\ufeff','').replace('\r\n','\n').strip()):
        lines=block.splitlines()
        at=next((i for i,line in enumerate(lines) if '-->' in line),None)
        if at is None:
            continue
        a,b=lines[at].split('-->')
        body=clean_dialogue('\n'.join(lines[at+1:]))
        if body:
            cues.append(dict(start=timestamp(a),end=timestamp(b.strip().split()[0]),text=body))
    return cues

def format_srt(cues):
    def stamp(t):
        ms=round(max(0,t)*1000)
        return f'{ms//3600000:02d}:{ms//60000%60:02d}:{ms//1000%60:02d},{ms%1000:03d}'
    return '\n\n'.join(f"{i+1}\n{stamp(c['start'])} --> {stamp(c['end'])}\n{c['text']}" for i,c in enumerate(cues))+'\n'

def choose_boundary(ctc,asr):
    if ctc and ctc['confidence']>=.35 and (not asr or abs(ctc['start']-asr['start'])<=.5 or ctc['confidence']>=.65):
        return dict(start=max(0,ctc['start']-.12),end=ctc['end']+.08,rawStart=ctc['start'],rawEnd=ctc['end'],method='ctc')
    if asr and asr['coverage']>=.75 and asr['probability']>=.45 and asr['end']>asr['start']:
        return dict(start=max(0,asr['start']-.10),end=asr['end']+.10,rawStart=asr['start'],rawEnd=asr['end'],method='asr')
    return None

def verify_cues(cues,duration):
    problems=[]
    for index,cue in enumerate(cues):
        if not all(math.isfinite(cue[k]) for k in ['start','end']) or not 0<=cue['start']<cue['end']<=duration+.05:
            problems.append(dict(index=index,reason='invalid bounds'))
        if index and cue['start']<cues[index-1]['start']:
            problems.append(dict(index=index,reason='reversed order'))
    return problems

def tokens(text):
    return [re.sub('[^a-z0-9]','',w.lower()) for w in re.findall(r"[A-Za-z0-9]+(?:['’][A-Za-z]+)?",text)]

def acoustic_text(text):
    text=unicodedata.normalize('NFKD',text).encode('ascii','ignore').decode()
    text=re.sub(r'\bDr\.', 'Doctor',text)
    text=re.sub(r'\bMrs\.', 'Missus',text)
    # Spoken twentieth-century years differ from cardinal numbers.
    from precision_alignment import number_words
    text=re.sub(r'\b19([1-9][0-9])\b',lambda m:'nineteen '+number_words(int(m[1])),text)
    return normalize(text)

def model(threads):
    global ASR
    if ASR is None:
        from faster_whisper import WhisperModel,BatchedInferencePipeline
        ASR=BatchedInferencePipeline(model=WhisperModel('small',device='cpu',compute_type='int8',cpu_threads=threads,local_files_only=True))
    return ASR

def decode(path):
    pcm=subprocess.check_output(['ffmpeg','-v','error','-threads','1','-i',str(path),'-map','0:a:0','-f','f32le','-ac','1','-ar','16000','-'])
    return np.frombuffer(pcm,dtype=np.float32)

def transcribe(audio,threads,offset=0,prompt=None):
    segments,_=model(threads).transcribe(audio,language='en',beam_size=5 if prompt else 3,best_of=1,
        condition_on_previous_text=False,word_timestamps=True,batch_size=8,vad_filter=True,
        initial_prompt=None,vad_parameters={'min_silence_duration_ms':200})
    return [dict(word=w.word,start=round(offset+w.start,3),end=round(offset+w.end,3),probability=round(w.probability,5)) for s in segments for w in (s.words or [])]

def asr_words(audio,job,threads):
    found=[]
    for index,start in enumerate(range(0,len(audio),180*16000)):
        path=WORK/'asr'/job['id']/f'{index:04d}.json'
        if path.exists():
            payload=json.loads(path.read_text(encoding='utf-8'))
            if payload.get('source')==job['sourceFingerprint'] and payload.get('version')==VERSION:
                found.extend(payload['words']);continue
        left=max(0,start-2*16000);right=min(len(audio),start+182*16000)
        words=transcribe(audio[left:right],threads,left/16000)
        words=[w for w in words if start/16000 <= (w['start']+w['end'])/2 < min(len(audio),start+180*16000)/16000]
        save(path,dict(version=VERSION,source=job['sourceFingerprint'],words=words))
        found.extend(words)
        print(f"ASR {job['id']} {right/len(audio):.0%}",flush=True)
    return found

def cached_emissions(audio,job,threads):
    pieces=[];total=(len(audio)-400)//320+1
    for index,center in enumerate(range(0,len(audio),60*16000)):
        path=WORK/'ctc'/job['id']/f'{index:04d}.npz'
        path.parent.mkdir(parents=True,exist_ok=True)
        fingerprint=json.dumps(job['sourceFingerprint'],sort_keys=True)
        piece=None
        if path.exists():
            try:
                with np.load(path) as data:
                    if str(data['source'])==fingerprint and str(data['version'])==VERSION:
                        piece=data['logp']
            except (OSError,ValueError,EOFError):
                pass
        if piece is None:
            left=max(0,center-2*16000);right=min(len(audio),center+62*16000)
            if right-left<400:
                continue
            data=emissions(audio[left:right],threads)
            first=(center-left)//320
            count=min((center+60*16000)//320,total)-center//320
            piece=data[first:first+count]
            partial=path.with_suffix('.partial.npz')
            np.savez_compressed(partial,logp=piece,source=fingerprint,version=VERSION)
            partial.replace(path)
            print(f"CTC {job['id']} {right/len(audio):.0%}",flush=True)
        pieces.append(piece)
    result=np.concatenate(pieces)
    assert len(result)==total,(len(result),total)
    return result

def evidence_for_cues(cues,words):
    target=[];owners=[];ranges=[]
    for index,cue in enumerate(cues):
        part=tokens(cue['text']);start=len(target)
        target.extend(part);owners.extend([index]*len(part));ranges.append((start,len(target)))
    heard=[dict(text=token,start=w['start'],end=w['end'],probability=w['probability']) for w in words for token in tokens(w['word'])]
    mapping,_=map_words(target,heard,owners)
    result=[]
    for a,b in ranges:
        hits=[mapping[i] for i in range(a,b) if i in mapping]
        endpoints=a in mapping and b-1 in mapping
        probability=statistics.mean(h.get('probability',.7) for h in hits) if hits else 0
        result.append(dict(start=mapping[a]['start'],end=mapping[b-1]['end'],coverage=len(hits)/max(1,b-a),probability=probability) if endpoints and hits else None)
    return result

def ctc_candidate(logp,text,start,end,vocab):
    normalized=acoustic_text(text)
    if not normalized or end<=start:
        return None
    first=max(0,int(start/.02));last=min(len(logp),math.ceil(end/.02))
    try:
        spans=ctc_align(logp[first:last],[vocab[c] for c in normalized])
        return dict(start=first*.02+spans[0][0]*.02,end=first*.02+spans[-1][1]*.02,
                    confidence=round(float(np.mean([c[2] for c in spans])),4))
    except (ValueError,KeyError,IndexError):
        return None

def align_job(job,threads):
    start_time=time.time()
    source=Path(job['source'])
    stat=source.stat()
    if dict(bytes=stat.st_size,mtimeNs=stat.st_mtime_ns)!=job['sourceFingerprint']:
        raise ValueError('Source changed since manifest: '+job['id'])
    if hashlib.sha256(Path(job['rawSubtitle']).read_bytes()).hexdigest()!=job['subtitleSha256']:
        raise ValueError('Subtitle changed since manifest: '+job['id'])
    report_path=WORK/'reports'/f"{job['id']}.json"
    public=ROOT/'public/shows'/f"{job['id']}.srt"
    if report_path.exists() and public.exists():
        report=json.loads(report_path.read_text(encoding='utf-8'))
        if report.get('version')==VERSION and report.get('sourceFingerprint')==job['sourceFingerprint'] and report.get('subtitleSha256')==job['subtitleSha256'] and not report.get('review') and report.get('outputSha256')==hashlib.sha256(public.read_bytes()).hexdigest():
            return 'SKIP align '+job['id']
    print('ALIGN '+job['id'],flush=True)
    raw=Path(job['rawSubtitle']).read_bytes()
    text=raw.decode('utf-16') if raw.startswith((b'\xff\xfe',b'\xfe\xff')) else raw.decode('utf-8-sig')
    cues=parse_srt(text)
    if not cues:
        raise ValueError('No spoken English cues: '+job['id'])
    audio=decode(job['source'])
    words=asr_words(audio,job,threads)
    independent=evidence_for_cues(cues,words)
    logp=cached_emissions(audio,job,threads)
    vocab=json.loads((ROOT/'local-media/alignment/models/vocab.json').read_text())
    anchors=[(i,ev['start']-cue['start']) for i,(cue,ev) in enumerate(zip(cues,independent)) if ev and ev['coverage']>=.75 and ev['probability']>=.6 and 0<ev['end']-ev['start']<30]
    if not anchors:
        raise ValueError('No independent anchors: '+job['id'])
    outputs=[];diagnostics=[];review=[]
    for index,(cue,ev) in enumerate(zip(cues,independent)):
        nearby=sorted(anchors,key=lambda a:abs(a[0]-index))[:9]
        delta=statistics.median(a[1] for a in nearby)
        if ev and (ev['end']-ev['start']>30 or abs(ev['start']-cue['start']-delta)>4):
            ev=None
        a,b=(ev['start'],ev['end']) if ev else (cue['start']+delta,cue['end']+delta)
        candidate=ctc_candidate(logp,cue['text'],max(0,a-.8),min(len(audio)/16000,b+.8),vocab)
        chosen=choose_boundary(candidate,ev)
        # Re-recognize uncertain clips independently, with spelling context only.
        if chosen is None or (candidate and ev and max(abs(candidate['start']-ev['start']),abs(candidate['end']-ev['end']))>.5):
            identity=dict(version=VERSION,sourceFingerprint=job['sourceFingerprint'],subtitleSha256=job['subtitleSha256'],model='small-beam5',text=cue['text'],start=max(0,a-1.5),end=min(len(audio)/16000,b+1.5))
            clip_hash=hashlib.sha256(json.dumps(identity,sort_keys=True).encode()).hexdigest()[:20]
            clip_path=WORK/'clips'/job['id']/f'{index:05d}-{clip_hash}.json'
            if clip_path.exists():
                clip=json.loads(clip_path.read_text(encoding='utf-8'))
                assert clip.get('identity')==identity,'Stale clip evidence'
            else:
                left=max(0,a-1.5);right=min(len(audio)/16000,b+1.5)
                clip=dict(identity=identity,start=left,end=right,words=transcribe(audio[int(left*16000):int(right*16000)],threads,left,prompt=cue['text']))
                save(clip_path,clip)
            clip_ev=evidence_for_cues([cue],clip['words'])[0]
            if clip_ev and clip_ev['coverage']>=.9:
                ev=clip_ev
                candidate=ctc_candidate(logp,cue['text'],max(0,ev['start']-.5),min(len(audio)/16000,ev['end']+.5),vocab)
                chosen=choose_boundary(candidate,ev)
        diagnostics.append(dict(index=index,originalStart=cue['start'],originalEnd=cue['end'],ctc=candidate,asr=ev,chosen=chosen))
        if chosen is None:
            review.append(dict(index=index,text=cue['text'],reason='insufficient acoustic evidence'))
            outputs.append(dict(cue))
        else:
            outputs.append(dict(cue,**chosen))
    # Pads may share a short gap, but never move a genuine speech endpoint.
    for before,after in zip(outputs,outputs[1:]):
        if before['end']>after['start'] and before.get('rawEnd',before['end'])<=after.get('rawStart',after['start']):
            midpoint=(before.get('rawEnd',before['end'])+after.get('rawStart',after['start']))/2
            before['end']=min(before['end'],midpoint)
            after['start']=max(after['start'],midpoint)
    for out in outputs:
        out['end']=min(len(audio)/16000,out['end'])
    review.extend(verify_cues(outputs,len(audio)/16000))
    candidate_path=WORK/'candidates'/f"{job['id']}.srt"
    candidate_path.parent.mkdir(parents=True,exist_ok=True)
    candidate_path.write_text(format_srt(outputs),encoding='utf-8')
    report=dict(version=VERSION,id=job['id'],sourceFingerprint=job['sourceFingerprint'],subtitleSha256=job['subtitleSha256'],
        cues=len(cues),anchors=len(anchors),duration=len(audio)/16000,review=review,evidence=diagnostics,
        seconds=round(time.time()-start_time,1),outputSha256=hashlib.sha256(candidate_path.read_bytes()).hexdigest())
    save(report_path,report)
    if review:
        return f"REVIEW {job['id']}: {len(review)}/{len(cues)} cues"
    public.write_bytes(candidate_path.read_bytes())
    return f"DONE align {job['id']}: {len(cues)} cues"

def task(args):
    try:
        return align_job(*args)
    except Exception as error:
        import traceback
        traceback.print_exc()
        return 'ERROR '+args[0]['id']+': '+str(error)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--only',nargs='*')
    parser.add_argument('--workers',type=int,default=1)
    parser.add_argument('--threads',type=int,default=2)
    args=parser.parse_args()
    jobs=json.loads((WORK/'manifest.json').read_text(encoding='utf-8'))['jobs']
    jobs=[j for j in sorted(jobs,key=lambda j:j['duration']) if not args.only or j['id'] in args.only]
    errors=0
    if args.workers==1:
        for job in jobs:
            result=task((job,args.threads))
            print(result,flush=True)
            errors+=not result.startswith(('DONE','SKIP'))
        raise SystemExit(1 if errors else 0)
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futures=[pool.submit(task,(job,args.threads)) for job in jobs]
        for future in as_completed(futures):
            result=future.result()
            print(result,flush=True)
            errors+=not result.startswith(('DONE','SKIP'))
    raise SystemExit(1 if errors else 0)

if __name__=='__main__':
    main()
