"""Release gate for every sentence in books 5/6. Exit nonzero on any issue."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
from precision_alignment import ROOT, WORK, VERSION, sentences, normalize, expected_heading
from refine_novel_boundaries import REFINEMENT
from alignment_crosscheck import ASR_CACHE_VERSION

errors=[]
count=cue_count=0
changed=[]
catalog=json.loads((ROOT/'public/novel-data/index.json').read_text(encoding='utf-8'))
for volume,folder in [('vol-5','第五卷'),('vol-6','第六卷')]:
    files=sorted((ROOT/'public/novel-data/chapters'/volume).glob('*.json'))
    if len(files)!=150:
        errors.append(f'{volume}: expected 150 chapters')
    entry=next((v for v in catalog['volumes'] if v['id']==volume),None)
    if not entry or entry.get('file')!=f'volumes/{volume}.json' or entry.get('chapterCount')!=150:
        errors.append(f'{volume}: invalid public catalog entry')
    volume_catalog=json.loads((ROOT/'public/novel-data/volumes'/f'{volume}.json').read_text(encoding='utf-8'))
    if [c['id'] for c in volume_catalog['chapters']]!=[f'{volume}/{f.stem}' for f in files]:
        errors.append(f'{volume}: chapter catalog order or coverage mismatch')
    for file in files:
        data=json.loads(file.read_text(encoding='utf-8'))
        source=(ROOT.parent/folder/(file.stem+'.md')).read_text(encoding='utf-8-sig')
        story=source.split('<!-- STORY_START -->')[1].split('<!-- STORY_END -->')[0].strip()
        if data['story']!=story:
            errors.append(f'{file.stem}: source mismatch')
        if volume=='vol-5':
            old=json.loads(subprocess.check_output(['git','show','HEAD:'+file.relative_to(ROOT).as_posix()],cwd=ROOT))
            if old['story']!=story:
                changed.append(file.stem)
        expected=[s for p in story.split('\n\n') for s in sentences(p)]
        cues=data.get('cues',[])
        if [c['text'] for c in cues]!=expected:
            errors.append(f'{file.stem}: sentence coverage mismatch')
        previous=0
        for i,cue in enumerate(cues):
            if not (cue['index']==i and previous<=cue['startSec']<cue['endSec']<=data['audioDurationSec']):
                errors.append(f'{file.stem}: invalid time at {i}')
            previous=cue['endSec']
        if data.get('alignment')!=VERSION:
            errors.append(f'{file.stem}: alignment not approved')
        else:
            if data.get('boundaryRefinement')!=REFINEMENT:
                errors.append(f'{file.stem}: waveform boundary pass missing')
            audio=ROOT/'local-media/novels'/(data['id']+'.mp3')
            fingerprint=hashlib.sha256(audio.read_bytes()).hexdigest()
            text_fingerprint=hashlib.sha256(data['story'].encode()).hexdigest()
            spoken_fingerprint=hashlib.sha256((expected_heading(data)+'|'+normalize(data['story'])).encode()).hexdigest()
            if fingerprint!=data['alignmentSource']['audioSha256']:
                errors.append(f'{file.stem}: audio fingerprint mismatch')
            report=json.loads((WORK/'reports'/(data['id']+'.json')).read_text(encoding='utf-8'))
            cues_fingerprint=hashlib.sha256(json.dumps(cues,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
            if (data['alignmentSource'].get('textSha256')!=text_fingerprint
                    or data['alignmentSource'].get('spokenTokensSha256')!=spoken_fingerprint
                    or report.get('spokenTokensSha256')!=spoken_fingerprint
                    or report.get('audioSha256')!=fingerprint or report.get('textSha256')!=text_fingerprint
                    or report.get('boundaryRefinement')!=REFINEMENT
                    or report.get('refinedCuesSha256')!=cues_fingerprint):
                errors.append(f'{file.stem}: stale source or boundary evidence')
            if report['review']:
                errors.append(f'{file.stem}: unresolved review')
            number=int(file.stem[:3])
            samples={'vol-5':{1,24,77,107,115,136,150},'vol-6':{1,75,102,150}}
            if number in samples[volume]:
                cross=WORK/'cross-check'/(data['id']+'.json')
                if not cross.exists():
                    errors.append(f'{file.stem}: independent sample check missing')
                else:
                    check=json.loads(cross.read_text(encoding='utf-8'))
                    if (check.get('candidateSource')!=data['alignmentSource']
                            or check.get('candidateCuesSha256')!=hashlib.sha256(json.dumps(cues,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
                            or check.get('boundaryRefinement')!=REFINEMENT
                            or check.get('asrAudioSha256')!=fingerprint
                            or check.get('asrCacheVersion')!=ASR_CACHE_VERSION
                            or check.get('checkedBoundaries')!=2*len(cues)
                            or check.get('unmappedEndpoints')
                            or check['matchedWords']/max(1,check['totalWords'])<.9
                            or check['disagreements']):
                        errors.append(f'{file.stem}: independent check needs review')
        count+=1
        cue_count+=len(cues)
print(json.dumps(dict(chapters=count,sentences=cue_count,changedBook5Stories=changed,errorCount=len(errors)),ensure_ascii=False))
for e in errors[:20]:
    print(e)
raise SystemExit(bool(errors))
