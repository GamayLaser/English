"""Build a conservative release candidate; distinguish measured speech from
unchanged source-subtitle timing. Never call the latter ASR-confirmed.
"""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor,as_completed
import hashlib
import json
from pathlib import Path
import statistics
import numpy as np
from precision_alignment import ctc_align
from show_alignment import ROOT,WORK,parse_srt,format_srt,verify_cues,evidence_for_cues,save,tokens
from show_alignment import acoustic_text
from alignment_crosscheck import map_words
from repair_show_alignment import repair_text,verify_first_pass_identity,source_exclusion

VERSION='source-checked-asr-consensus-release-v2'

def validate_source_clock(cues,evidence,endpoints=None):
    blocks={};tails={}
    for index,(c,e) in enumerate(zip(cues,evidence)):
        if not e:continue
        if endpoints is not None:
            if 'start' not in endpoints[index] or abs(endpoints[index]['start']-e['start'])>.001:continue
        if e and e['coverage']>=.9 and e['probability']>=.85 and 0<e['end']-e['start']<max(15,c['end']-c['start']+2):
            blocks.setdefault(int(c['start']//60),[]).append(e['start']-c['start'])
            if endpoints is None or ('end' in endpoints[index] and abs(endpoints[index]['end']-e['end'])<.001):
                tails.setdefault(int(c['start']//60),[]).append(e['end']-c['end'])
    medians={minute:round(statistics.median(values),4) for minute,values in blocks.items() if len(values)>=3}
    # An early display lead-in is not a clock shift. A genuine edition/clock
    # offset must move independently observed beginnings AND endings together.
    bad={minute:delta for minute,delta in medians.items() if abs(delta)>.6
         and len(tails.get(minute,[]))>=3 and delta*statistics.median(tails[minute])>0
         and abs(statistics.median(tails[minute]))>.35
         and abs(delta-statistics.median(tails[minute]))<.5
         and statistics.median(abs(v-statistics.median(blocks[minute])) for v in blocks[minute])<=.3
         and statistics.median(abs(v-statistics.median(tails[minute])) for v in tails[minute])<=.3}
    if bad:raise ValueError('Source edition/clock mismatch: '+str(bad))
    return medians

def supported_character_edge(logp,label,span,side):
    a,b,_=span
    probabilities=np.exp(logp[a:b,label])
    if not len(probabilities) or float(probabilities.max())<.7:return None
    supported=np.flatnonzero(probabilities>=max(.35,float(probabilities.max())*.45))
    if not len(supported):return None
    return a+int(supported[0]) if side=='start' else a+int(supported[-1])+1

def source_centered_edges(logp,text,cue,vocab,next_start=None):
    normalized=acoustic_text(text)
    if not normalized:return {}
    first=max(0,int((cue['start']-.4)/.02));end=cue['end']+.4
    if next_start is not None:end=min(end,next_start+.02)
    last=min(len(logp),int(end/.02))
    if last<=first:return {}
    block=logp[first:last]
    try:spans=ctc_align(block,[vocab[c] for c in normalized])
    except (ValueError,KeyError):return {}
    result={}
    first_word=list(range(len(normalized.split('|')[0])))
    last_word=list(range(normalized.rfind('|')+1,len(normalized)))
    for side,indices,charindex in [('start',first_word,0),('end',last_word,len(normalized)-1)]:
        peaks=[float(np.exp(block[spans[i][0]:spans[i][1],vocab[normalized[i]]]).max()) for i in indices if normalized[i]!="'"]
        score=statistics.mean(peaks) if peaks else 0
        edge=supported_character_edge(block,vocab[normalized[charindex]],spans[charindex],side)
        if edge is None or score<.75:continue
        at=(first+edge)*.02
        if side=='start' and cue['start']-.35<=at<cue['end'] and edge>1:
            result.update(start=at,startScore=score)
        if side=='end' and cue['start']<at<=end and edge<len(block)-1:
            result.update(end=at,endScore=score)
    return result

def observed_endpoints(cues,words):
    target=[];owners=[];ranges=[]
    for index,cue in enumerate(cues):
        part=tokens(cue['text']);a=len(target);target.extend(part);owners.extend([index]*len(part));ranges.append((a,len(target)))
    heard=[dict(text=token,start=w['start'],end=w['end'],probability=w['probability']) for w in words for token in tokens(w['word'])]
    mapping,_=map_words(target,heard,owners);result=[]
    for a,b in ranges:
        row={}
        for side,indices in [('start',list(range(a,min(a+2,b)))),('end',list(range(max(a,b-2),b)))]:
            hits=[mapping[i] for i in indices if i in mapping]
            if len(hits)!=len(indices) or not hits:continue
            probability=statistics.mean(w.get('probability',.7) for w in hits)
            if probability<.75 or any(w['end']<=w['start'] for w in hits):continue
            if any(w['end']-w['start']>min(1.3,.45+.1*len(w['text'])) for w in hits):continue
            if any(y['start']-x['end']>(.45 if side=='start' else 1.5) for x,y in zip(hits,hits[1:])):continue
            row[side]=hits[0]['start'] if side=='start' else hits[-1]['end']
            row[side+'Tokens']=len(hits);row[side+'Probability']=probability
        if 'start' not in row and a<b and a in mapping:
            word=mapping[a]
            detached=a+1<b and a+1 in mapping and mapping[a+1]['start']-word['end']>.45
            if not detached and word.get('probability',0)>=.75 and 0<word['end']-word['start']<=min(1.3,.45+.1*len(word['text'])):
                row.update(start=word['start'],startTokens=1,startProbability=word['probability'])
        result.append(row)
    return result

def prepare(job,write=False):
    name=job['id'];source=Path(job['source']);stat=source.stat()
    assert dict(bytes=stat.st_size,mtimeNs=stat.st_mtime_ns)==job['sourceFingerprint'],'Original changed'
    raw=Path(job['rawSubtitle']).read_bytes();assert hashlib.sha256(raw).hexdigest()==job['subtitleSha256']
    old=json.loads((WORK/'reports'/(name+'.json')).read_text(encoding='utf-8'));verify_first_pass_identity(old,job)
    for stage in ['encode','validation','uploaded']:
        report=json.loads((WORK/stage/(name+'.json')).read_text(encoding='utf-8'))
        if stage=='encode':encoding=report
        else:assert report['sha256']==encoding['sha256']
        if stage=='validation':assert report['ok'] and report['fullDecode'] and report['faststart']
        if stage=='uploaded':assert report['verified'] and report['http']['rangeStatus']==206
    assert Path(job['video']).stat().st_size==encoding['bytes']
    cues=parse_srt(raw.decode('utf-16') if raw.startswith((b'\xff\xfe',b'\xfe\xff')) else raw.decode('utf-8-sig'))
    assert len(cues)==old['cues']
    for c,e in zip(cues,old['evidence']):assert abs(c['start']-e['originalStart'])<.001 and abs(c['end']-e['originalEnd'])<.001
    words=[]
    for path in sorted((WORK/'asr'/name).glob('*.json')):
        cache=json.loads(path.read_text(encoding='utf-8'))
        assert cache['version']=='shows-ctc-fp32-whisper-small-v1' and cache['source']==job['sourceFingerprint']
        words.extend(cache['words'])
    text_fixes=json.loads(Path(__file__).with_name('show_text_repairs.json').read_text(encoding='utf-8')).get(name,[])
    replacements={}
    for index,before,after in text_fixes:
        assert cues[index]['text']==before, f'Text repair source mismatch at {index}'
        replacements[index]=after
    cleaned=[dict(c,text=replacements.get(i,repair_text(c['text'])[0])) for i,c in enumerate(cues)]
    asr=evidence_for_cues(cleaned,words)
    endpoints=observed_endpoints(cleaned,words)
    source_clock=validate_source_clock(cues,asr,endpoints)
    pieces=[]
    for path in sorted((WORK/'ctc'/name).glob('[0-9]*.npz')):
        with np.load(path) as cached:
            assert str(cached['source'])==json.dumps(job['sourceFingerprint'],sort_keys=True)
            assert str(cached['version'])=='shows-ctc-fp32-whisper-small-v1'
            pieces.append(cached['logp'])
    logp=np.concatenate(pieces);vocab=json.loads((ROOT/'local-media/alignment/models/vocab.json').read_text(encoding='utf-8'))
    anchors=[dict(index=i,start=e['start'],end=e['end'],delta=e['start']-c['start']) for i,(c,e) in enumerate(zip(cues,asr))
        if e and e['coverage']>=.9 and e['probability']>=.8 and abs(e['start']-c['start'])<.4 and 0<e['end']-e['start']<15]
    assert len(anchors)>=max(20,len(cues)*.25),'Source timing/version not corroborated'
    duration=old['duration'];excluded=[];rows=[];native=[];repairs=[]
    center_path=WORK/'center-boundaries'/(name+'.json');center={}
    assert center_path.exists() or not write,'Complete center-channel review before publishing'
    if center_path.exists():
        payload=json.loads(center_path.read_text(encoding='utf-8'))
        assert payload['version'] in ('dialogue-center-boundaries-v1','dialogue-center-boundaries-v2')
        assert payload['sourceFingerprint']==job['sourceFingerprint'] and payload['subtitleSha256']==job['subtitleSha256']
        center={r['index']:r for r in payload['results'] if 'start' in r
            and not (payload['version']=='dialogue-center-boundaries-v1' and r['method']=='center-independent-medium-prefix')
            and r.get('text',repair_text(cues[r['index']]['text'],repair_i=False)[0])==cleaned[r['index']]['text']}
    second_path=WORK/'repair-reports'/(name+'.json');second={};blocked=set()
    if second_path.exists():
        payload=json.loads(second_path.read_text(encoding='utf-8'))
        if payload.get('version')=='shows-medium-en-review-v3' and payload.get('sourceFingerprint')==job['sourceFingerprint'] and payload.get('subtitleSha256')==job['subtitleSha256']:
            blocked={r['index'] for r in payload['review']}
            blocked|={r['previousIndex'] for r in payload['review'] if 'previousIndex' in r}
            second={c['sourceIndex']:c for c in payload.get('alignedCues',[]) if c['sourceIndex'] not in blocked and c['method'].startswith('medium') and c['text']==cleaned[c['sourceIndex']]['text']}
    def original(i,text,reason):
        cue=cues[i]
        local=sorted(anchors,key=lambda a:abs(a['index']-i))[:8]
        context=[a for a in local if abs(cues[a['index']]['start']-cue['start'])<=45]
        # This category preserves exact supplied timestamps; it is not a new
        # acoustic measurement and is always retained in the acceptance report.
        tier='paired-stream-time' if job['subtitleSource'].startswith('embedded:') else 'supplied-srt-time'
        native.append(dict(index=i,reason=reason,tier=tier,originalStart=cue['start'],originalEnd=cue['end'],localAnchors=context))
        return dict(start=cue['start'],end=cue['end'],text=text,sourceIndices=[i],method=tier)
    for i,(cue,ev) in enumerate(zip(cues,old['evidence'])):
        text,music=repair_text(cue['text']);reason=source_exclusion(cue,duration)
        text=replacements.get(i,text)
        if not text:reason='empty-ocr-music-symbol'
        if reason:excluded.append(dict(index=i,text=cue['text'],reason=reason));continue
        assert 0<=cue['start']<cue['end']<=duration+.05,'Subtitle is partly outside the video'
        if text!=cue['text']:repairs.append(dict(index=i,before=cue['text'],after=text))
        observed=asr[i];ctc=ev.get('ctc');candidate=None
        next_start=None
        if i+1<len(cues):
            next_start=endpoints[i+1].get('start',cues[i+1]['start'])
            if abs(next_start-cues[i+1]['start'])>2.5:next_start=cues[i+1]['start']
        measured=source_centered_edges(logp,text,cue,vocab,next_start) if not music else {}
        if not music and observed and 'start' in endpoints[i] and abs(endpoints[i]['start']-observed['start'])<.001 and observed['coverage']>=.9 and observed['probability']>=.8 and 0<observed['end']-observed['start']<max(15,cue['end']-cue['start']+2):
            agreed=ctc and ctc['confidence']>=.35 and abs(ctc['start']-observed['start'])<=.25 and abs(ctc['end']-observed['end'])<=.35
            complete=observed['coverage']==1 and observed['probability']>=.9 and 'end' in endpoints[i]
            if abs(observed['start']-cue['start'])<=.35 or ((agreed or complete) and abs(observed['start']-cue['start'])<=2.5):
                end=observed['end']+.08;method='independent-asr'+('-ctc-consensus' if agreed else '')
                if 'end' not in endpoints[i] or abs(endpoints[i]['end']-observed['end'])>.001:
                    end=cue['end'];method+='-source-end'
                candidate=dict(start=max(0,observed['start']-.10),end=min(duration,end),rawStart=observed['start'],rawEnd=min(observed['end'],end),text=text,sourceIndices=[i],method=method)
        if candidate is None and i in second:
            c=second[i]
            if abs(c['start']-cue['start'])<=.45:
                candidate=dict(c,text=text,sourceIndices=[i],method='medium-crosscheck')
        if candidate is None and not music and 'start' in endpoints[i]:
            boundary=endpoints[i]
            allowed=1.2 if boundary['startTokens']>=2 and boundary['startProbability']>=.85 else .35
            if abs(boundary['start']-cue['start'])<=allowed:
                end=cue['end'];method='independent-asr-prefix/source-end'
                if 'end' in boundary and boundary['end']>boundary['start'] and abs(boundary['end']-cue['end'])<=.5:
                    end=boundary['end']+.08;method='independent-asr-endpoints'
                candidate=dict(start=max(0,boundary['start']-.1),end=min(duration,end),rawStart=boundary['start'],text=text,sourceIndices=[i],method=method)
                if 'end' in boundary:candidate['rawEnd']=boundary['end']
        if candidate is None and 'start' in measured:
            raw_end=measured.get('end',cue['end'])
            if raw_end>measured['start']:
                candidate=dict(start=max(0,measured['start']-.1),end=min(duration,raw_end+.06 if 'end' in measured else raw_end),rawStart=measured['start'],rawEnd=raw_end,text=text,sourceIndices=[i],method='source-centered-supported-ctc'+('' if 'end' in measured else '/source-end'))
        elif candidate is not None and 'end' in measured and measured['end']>candidate['start']:
            if abs(measured['end']-candidate['end'])<=.5 or candidate['method'].endswith('source-end'):
                candidate['end']=min(duration,measured['end']+.06);candidate['rawEnd']=measured['end'];candidate['method']+='-ctc-end'
        if candidate is None and not music and i in center:
            edge=center[i];end=edge.get('end',cue['end'])
            if cue['start']-.35<=edge['start']<min(cue['end'],end):
                candidate=dict(start=max(0,edge['start']-.1),end=min(duration,end+(.06 if 'end' in edge else 0)),rawStart=edge['start'],text=text,sourceIndices=[i],method=edge['method']+('' if 'end' in edge else '/source-end'))
                if 'end' in edge:candidate['rawEnd']=edge['end']
        if candidate is not None and (candidate['end']<=candidate['start']+.02 or abs(candidate['start']-cue['start'])>2.5):
            candidate=None
        if candidate is None:candidate=original(i,text,'music' if music else 'recognizer-uncertain-preserve-source')
        if not music and candidate['method'] in ('paired-stream-time','supplied-srt-time'):
            if 'end' in endpoints[i] and candidate['start']<endpoints[i]['end']<=cue['end']+.5:
                candidate['end']=min(duration,endpoints[i]['end']+.08);candidate['rawEnd']=endpoints[i]['end'];candidate['method']+='/asr-end'
            elif 'end' in measured and measured['end']>candidate['start']:
                candidate['end']=min(duration,measured['end']+.06);candidate['rawEnd']=measured['end'];candidate['method']+='/ctc-end'
        rows.append(candidate)
    # A disagreement cannot justify moving a cue to earlier unrelated speech.
    # Restore exact source positions rather than sort/relabel wrong candidates.
    for a,b in zip(rows,rows[1:]):
        if a['start']>=b['start']:
            for row in [a,b]:
                i=row['sourceIndices'][0];row.clear();row.update(original(i,cleaned[i]['text'],'restore-source-chronology'))
    # Restoring a neighboring source cue can recreate an earlier pad collision;
    # settle the whole chain, instead of leaving a stale previous boundary.
    for repeat in range(len(rows)+1):
        changed=False
        for a,b in zip(rows,rows[1:]):
            if a['end']<=b['start']:continue
            if a.get('rawEnd',a['end'])<=b.get('rawStart',b['start']):
                split=(a.get('rawEnd',a['end'])+b.get('rawStart',b['start']))/2
                a['end']=min(a['end'],split);b['start']=max(b['start'],split);changed=True
            else:
                ia,ib=a['sourceIndices'][-1],b['sourceIndices'][0]
                if cues[ia]['end']<=cues[ib]['start']:
                    for row,i in [(a,ia),(b,ib)]:row.clear();row.update(original(i,cleaned[i]['text'],'restore-source-no-voice-collision'))
                    changed=True
        if not changed:break
    # Only remove display padding when measured speech does not overlap.
    # If competing measurements conflict with the ordered source track, keep
    # that track intact and document the fallback, never manufacture a delta.
    for a,b in zip(rows,rows[1:]):
        if a['end']<=b['start']:continue
        if a.get('rawEnd',a['end'])<=b.get('rawStart',b['start']):
            split=(a.get('rawEnd',a['end'])+b.get('rawStart',b['start']))/2
            a['end']=min(a['end'],split);b['start']=max(b['start'],split)
        else:
            ia,ib=a['sourceIndices'][0],b['sourceIndices'][0]
            if cues[ia]['end']<=cues[ib]['start']:
                for row,i in [(a,ia),(b,ib)]:row.clear();row.update(original(i,cleaned[i]['text'],'restore-source-no-voice-collision'))
    combined=[]
    for row in rows:
        if combined and 'rawEnd' in combined[-1] and 'rawStart' in row and 0<combined[-1]['rawEnd']-row['rawStart']<=.04:
            previous=combined[-1];split=(previous['rawEnd']+row['rawStart'])/2
            previous['end']=min(previous['end'],split);row['start']=max(row['start'],split)
        if combined and row['start']<combined[-1]['end'] and combined[-1].get('rawEnd',combined[-1]['end'])<=row.get('rawStart',row['start']):
            previous=combined[-1]
            split=(previous.get('rawEnd',previous['end'])+row.get('rawStart',row['start']))/2
            previous['end']=min(previous['end'],split);row['start']=max(row['start'],split)
        if combined and row['start']<combined[-1]['end']:
            previous=combined[-1]
            indices=previous['sourceIndices']+row['sourceIndices']
            assert all(cues[a]['end']>cues[b]['start'] for a,b in zip(indices,indices[1:])),f'Unresolved inferred overlap: {previous} / {row} / sources {[(j,cues[j]) for j in indices]}'
            assert row['end']-previous['start']<=15 and len(previous['text'])+len(row['text'])<300,'Overlapping dialogue requires review'
            previous['end']=max(previous['end'],row['end']);previous['text']+=' '+row['text'];previous['sourceIndices']=indices;previous['method']='source-overlapping-dialogue-group'
            if 'rawEnd' in row:previous['rawEnd']=row['rawEnd']
        else:combined.append(dict(row))
    errors=verify_cues(combined,duration)
    assert not errors,errors
    assert len({i for c in combined for i in c['sourceIndices']})+len(excluded)==len(cues),'Unexplained transcript loss'
    assert all(a['end']<=b['start'] for a,b in zip(combined,combined[1:])), 'Output overlap'
    content=format_srt(combined);digest=hashlib.sha256(content.encode()).hexdigest()
    source_onsets=[dict(outputIndex=i,sourceIndices=c['sourceIndices'],start=c['start'],end=c['end'],method=c['method'])
        for i,c in enumerate(combined) if c['method'].startswith(('paired-stream-time','supplied-srt-time','source-overlapping-dialogue-group'))]
    report=dict(id=name,version=VERSION,sourceFingerprint=job['sourceFingerprint'],subtitleSha256=job['subtitleSha256'],videoSha256=encoding['sha256'],
        cues=len(combined),originalCues=len(cues),outputSha256=digest,methods=dict(Counter(c['method'] for c in combined)),
        textRepairs=repairs,excluded=excluded,sourceTimingPreserved=list({r['index']:r for r in native}.values()),sourceClockMedianOffsets=source_clock,
        checks=dict(inputIdentity=True,completeTextAccounting=True,inVideo=True,noReversedOrder=True,noOverlap=True,remoteMediaVerified=True),
        alignedCues=combined,
        timingEvidence=dict(status='mixed-evidence' if source_onsets else 'acoustic-boundaries',sourceOrGroupedOnsets=source_onsets),
        note='Structural, identity and track-clock checks passed. Source-timed entries are not independently onset-confirmed; this is not a claim of zero per-cue acoustic error.')
    save(WORK/'acceptance'/(name+'.json'),report)
    if write:
        (ROOT/'public/shows'/(name+'.srt')).write_text(content,encoding='utf-8',newline='\n')
        save(ROOT/'public/shows'/(name+'.json'),dict(title=job['title'],subtitleLanguages=['en'],cueGranularity='aligned'))
    return dict(id=name,cues=len(combined),methods=report['methods'],excluded=len(excluded),repairs=len(repairs))

def task(arguments):
    job,write=arguments
    try:return dict(result=prepare(job,write))
    except Exception as error:return dict(error=dict(id=job['id'],error=str(error)))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--write',action='store_true');p.add_argument('--workers',type=int,default=3);args=p.parse_args()
    jobs=json.loads((WORK/'manifest.json').read_text(encoding='utf-8'))['jobs']
    results=[];errors=[]
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futures=[pool.submit(task,(job,args.write)) for job in jobs if job['id']!='Youve Got Mail']
        for future in as_completed(futures):
            item=future.result()
            if 'error' in item:
                errors.append(item['error']);print('ERROR '+item['error']['id']+': '+item['error']['error'],flush=True)
            else:
                results.append(item['result']);print(json.dumps(item['result']),flush=True)
    save(WORK/'acceptance-summary.json',dict(files=results,errors=errors,held=['Youve Got Mail'],written=args.write))
    raise SystemExit(1 if errors or len(results)!=17 else 0)
