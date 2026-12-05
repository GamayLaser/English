"""Compare episode OCR with the supplied dialogue PDFs; write review proposals."""
from collections import Counter
from difflib import SequenceMatcher
import hashlib
import json
from pathlib import Path
import re
from pypdf import PdfReader
from show_alignment import ROOT,WORK,parse_srt,tokens,save
from repair_show_alignment import repair_text

jobs=json.loads((WORK/'manifest.json').read_text(encoding='utf-8'))['jobs']
episodes=[j for j in jobs if j['id'].startswith('S01E')]
texts={}
for job in episodes:
    pdf=Path(job['source']).with_suffix('.pdf')
    text=' '.join(p.extract_text() for p in PdfReader(pdf).pages)
    text=re.sub(r'\([^)]*\)|www\.\S+|[A-Z][A-Z .]+:', ' ',text)
    texts[job['id']]=dict(text=text,pdf=str(pdf),sha256=hashlib.sha256(pdf.read_bytes()).hexdigest())
known=set(tokens(' '.join(t['text'] for t in texts.values())))
for job in episodes:
    name=job['id'];raw=Path(job['rawSubtitle']).read_text(encoding='utf-8-sig');cues=parse_srt(raw)
    heard=[]
    for p in (WORK/'asr'/name).glob('*.json'):
        heard.extend(w['word'] for w in json.loads(p.read_text(encoding='utf-8'))['words'] if w['probability']>=.5)
    vocabulary=known|set(tokens(' '.join(heard)))
    source=[(t,i) for i,c in enumerate(cues) for t in tokens(repair_text(c['text'])[0])]
    a=[w[0] for w in source];b=tokens(texts[name]['text']);ops=SequenceMatcher(None,a,b,autojunk=False).get_opcodes();proposals=[]
    for n,(tag,i,j,k,l) in enumerate(ops):
        if tag!='replace' or not (1<=j-i<=3 and 1<=l-k<=3):continue
        if n==0 or n+1==len(ops) or ops[n-1][0]!='equal' or ops[n+1][0]!='equal':continue
        if ops[n-1][2]-ops[n-1][1]<2 or ops[n+1][2]-ops[n+1][1]<2:continue
        if len({source[x][1] for x in range(i,j)})!=1:continue
        old,new=a[i:j],b[k:l]
        if not any(len(t)>=4 and t not in vocabulary for t in old):continue
        if SequenceMatcher(None,''.join(old),''.join(new)).ratio()<.45:continue
        cue_index=source[i][1]
        proposals.append(dict(index=cue_index,sourceTokens=old,pdfTokens=new,text=cues[cue_index]['text']))
    save(WORK/'ocr-proposals'/(name+'.json'),dict(id=name,pdf=texts[name],sourceFingerprint=job['sourceFingerprint'],subtitleSha256=job['subtitleSha256'],proposals=proposals))
    for p in proposals:print(json.dumps(dict(id=name,**p)),flush=True)
