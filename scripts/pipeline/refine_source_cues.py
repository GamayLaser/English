"""Recheck source-timed cues on the isolated dialogue channel; resumable, offline."""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import json
import subprocess
import time
import numpy as np
from show_alignment import ROOT,WORK,parse_srt,save
from precision_alignment import emissions
from finalize_shows_batch import source_centered_edges,observed_endpoints
from repair_show_alignment import repair_text,recognize

VERSION='dialogue-center-boundaries-v2'

def refine(job,threads):
    name=job['id'];began=time.time()
    stat=__import__('pathlib').Path(job['source']).stat()
    assert dict(bytes=stat.st_size,mtimeNs=stat.st_mtime_ns)==job['sourceFingerprint']
    acceptance=json.loads((WORK/'acceptance'/(name+'.json')).read_text(encoding='utf-8'))
    raw=__import__('pathlib').Path(job['rawSubtitle']).read_bytes()
    assert hashlib.sha256(raw).hexdigest()==job['subtitleSha256']
    cues=parse_srt(raw.decode('utf-16') if raw.startswith((b'\xff\xfe',b'\xfe\xff')) else raw.decode('utf-8-sig'))
    selected=sorted({r['index'] for r in acceptance['sourceTimingPreserved'] if repair_text(cues[r['index']]['text'])[1] is False})
    windows=[]
    for i in selected:
        c=cues[i];left=max(0,round(c['start']-1.5,2));right=min(job['duration'],round(c['end']+1.5,2))
        if windows and left<=windows[-1]['right'] and right-windows[-1]['left']<=20:
            windows[-1]['right']=right;windows[-1]['indices'].append(i)
        else:windows.append(dict(left=left,right=right,indices=[i]))
    audio=np.frombuffer(subprocess.check_output(['ffmpeg','-v','error','-threads','1','-i',job['source'],'-map','0:a:0','-af','pan=mono|c0=FC','-ar','16000','-f','f32le','-']),dtype=np.float32)
    vocab=json.loads((ROOT/'local-media/alignment/models/vocab.json').read_text(encoding='utf-8'))
    results=[]
    print(f'CENTER {name}: {len(selected)} cues, {len(windows)} windows',flush=True)
    for n,w in enumerate(windows):
        identity=dict(version=VERSION,sourceFingerprint=job['sourceFingerprint'],subtitleSha256=job['subtitleSha256'],window=w)
        key=hashlib.sha256(json.dumps(identity,sort_keys=True).encode()).hexdigest()[:24]
        path=WORK/'center-boundary-cache'/name/(key+'.json')
        if path.exists():
            cache=json.loads(path.read_text(encoding='utf-8'))
            if cache.get('identity')==identity:results.extend(cache['results']);continue
        left,right=w['left'],w['right'];block=emissions(audio[int(left*16000):int(right*16000)],threads)
        rows=[]
        for i in w['indices']:
            c=cues[i];text,_=repair_text(c['text'])
            next_start=cues[i+1]['start']-left if i+1<len(cues) else None
            edges=source_centered_edges(block,text,dict(start=c['start']-left,end=c['end']-left),vocab,next_start)
            row=dict(index=i,text=text,method='center-supported-ctc',**edges)
            for side in ['start','end']:
                if side in row:row[side]=round(row[side]+left,3)
            rows.append(row)
        medium_key=hashlib.sha256(json.dumps(['shows-medium-en-review-v3','center',job['sourceFingerprint'],round(left,3),round(right,3)]).encode()).hexdigest()[:24]
        if any('start' not in r for r in rows) and (WORK/'medium-center-clips'/name/(medium_key+'.json')).exists():
            words=recognize(audio,left,right,job,threads)
            # Map every nearby source cue, so repeated short words have context.
            local=[i for i,c in enumerate(cues) if c['start']<right and c['end']>left]
            endpoints=observed_endpoints([dict(cues[i],text=repair_text(cues[i]['text'])[0]) for i in local],words)
            lookup=dict(zip(local,endpoints))
            for row in rows:
                c=cues[row['index']];e=lookup.get(row['index'],{})
                if 'start' not in row and 'start' in e and abs(e['start']-c['start'])<=.7 and e['startProbability']>=.8:
                    row.update(start=e['start'],startScore=e['startProbability'],method='center-independent-medium-prefix')
                    if 'end' in e and c['start']<e['end']<=c['end']+.4:row['end']=e['end']
        save(path,dict(identity=identity,results=rows));results.extend(rows)
        if n%20==0:print(f'CENTER {name}: {n+1}/{len(windows)}',flush=True)
    report=dict(version=VERSION,sourceFingerprint=job['sourceFingerprint'],subtitleSha256=job['subtitleSha256'],results=results,seconds=round(time.time()-began,1))
    save(WORK/'center-boundaries'/(name+'.json'),report)
    return dict(id=name,checked=len(results),measuredStarts=sum('start' in r for r in results),seconds=report['seconds'])

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--workers',type=int,default=3);p.add_argument('--threads',type=int,default=4);p.add_argument('--only',nargs='*');a=p.parse_args()
    jobs=json.loads((WORK/'manifest.json').read_text(encoding='utf-8'))['jobs']
    jobs=[j for j in jobs if j['id']!='Youve Got Mail' and (not a.only or j['id'] in a.only)]
    with ProcessPoolExecutor(max_workers=a.workers) as pool:
        futures=[pool.submit(refine,j,a.threads) for j in sorted(jobs,key=lambda j:j['duration'])]
        for future in as_completed(futures):print(json.dumps(future.result()),flush=True)
