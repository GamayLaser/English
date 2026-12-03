"""Conservative lexical mapping for independent ASR timing checks."""
from difflib import SequenceMatcher
import math

ASR_CACHE_VERSION='raw-asr-words-v3'

def valid_raw_word(word):
    if not isinstance(word,dict) or not isinstance(word.get('word'),str):
        return False
    for field in ['start','end','probability']:
        value=word.get(field)
        if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value):
            return False
    return 0<=word['start']<=word['end'] and 0<=word['probability']<=1

def cached_words(payload,audio_hash,model='small'):
    """Return raw Whisper words only when the recording and schema match."""
    if (isinstance(payload,dict) and payload.get('version')==ASR_CACHE_VERSION
            and payload.get('audioSha256')==audio_hash and payload.get('model')==model
            and isinstance(payload.get('words'),list)
            and all(valid_raw_word(word) for word in payload['words'])):
        return payload['words']
    return None

def normalize_raw_words(words,tokenize):
    """Apply current transcript normalization without changing cached evidence."""
    return [dict(text=token,start=word['start'],end=word['end'],probability=word['probability'])
            for word in words for token in tokenize(word['word'])]


def exact_clip_endpoint(clips, target, tokenize):
    """Return only a unique complete sentence observed by independent clip ASR."""
    found=[]
    for clip in clips:
        raw=clip.get('words',[])
        if not raw or not all(valid_raw_word(w) for w in raw):
            continue
        words=normalize_raw_words(raw,tokenize)
        heard=[w['text'] for w in words]
        for i in range(len(heard)-len(target)+1):
            if heard[i:i+len(target)]==target:
                found.append(dict(start=words[i]['start'],end=words[i+len(target)-1]['end'],
                                  clipStart=clip['clipStart'],clipEnd=clip['clipEnd']))
    return found[0] if len(found)==1 else None

def map_words(target,words,owners):
    """Keep genuine ASR timestamps, recording limited spelling/split variants.

    Missing words stay unmapped. Variants need neighboring exact anchors;
    joined/split words must have identical letters and stay in one sentence.
    No timestamps are interpolated or borrowed from the CTC candidate.
    """
    asr=[w['text'] for w in words]
    ops=SequenceMatcher(None,target,asr,autojunk=False).get_opcodes()
    mapping={}
    variants=[]
    for pos,(tag,a,b,c,d) in enumerate(ops):
        if tag=='equal':
            for i in range(b-a):
                mapping[a+i]=words[c+i]
            continue
        if tag!='replace' or not (0<b-a<=3 and 0<d-c<=3):
            continue
        left=pos>0 and ops[pos-1][0]=='equal'
        right=pos+1<len(ops) and ops[pos+1][0]=='equal'
        if not (left or right) or not (left or a==0) or not (right or b==len(target)):
            continue
        source=target[a:b]
        heard=asr[c:d]
        same_sentence=len(set(owners[a:b]))==1
        contiguous=all(words[i+1]['start']-words[i]['end']<=.25 for i in range(c,d-1))
        if same_sentence and contiguous and ''.join(source)==''.join(heard):
            # The endpoints of a compound are independently observed, even if
            # ASR chooses different spaces. Interior boundaries are not claimed.
            for i in range(a,b):
                mapping[i]=dict(text=target[i],start=words[c]['start'],end=words[d-1]['end'])
            variants.append(dict(source=source,heard=heard,targetStart=a,targetEnd=b,
                                 method='word-boundary-variant'))
        elif b-a==d-c==1:
            ratio=SequenceMatcher(None,source[0],heard[0],autojunk=False).ratio()
            minimum=.6 if min(len(source[0]),len(heard[0]))>=3 else .8
            if ratio>=minimum:
                mapping[a]=words[c]
                variants.append(dict(source=source,heard=heard,targetStart=a,targetEnd=b,
                                     method='spelling-variant',similarity=round(ratio,3)))
    return mapping,variants
