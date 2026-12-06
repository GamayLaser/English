"""Local CTC forced alignment; no duration interpolation or paid model calls.

Model: https://huggingface.co/Xenova/wav2vec2-base-960h
CTC graph includes blanks and repeated-character constraints.
Audio is inferred in overlapping 20-second windows on an exact 20ms grid.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
from zipfile import BadZipFile
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / 'local-media/alignment'
VERSION = 'ctc-wav2vec2-fp32-v2'
SESSION = None

def number_words(n):
    # Checked against the original en-us espeak-ng phonemizer: years use
    # 'two thousand thirteen', identifiers L201 use 'L two hundred one'.
    ones = ['zero','one','two','three','four','five','six','seven','eight','nine','ten',
            'eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen']
    tens = ['', '', 'twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety']
    if n < 20:
        return ones[n]
    if n < 100:
        return tens[n//10] + (' ' + ones[n%10] if n%10 else '')
    if n < 1000:
        return ones[n//100] + ' hundred' + (' ' + number_words(n%100) if n%100 else '')
    if n < 1_000_000:
        return number_words(n//1000) + ' thousand' + (' ' + number_words(n%1000) if n%1000 else '')
    if n < 1_000_000_000:
        return number_words(n//1_000_000) + ' million' + (' ' + number_words(n%1_000_000) if n%1_000_000 else '')
    raise ValueError(f'Unreviewed numeric pronunciation: {n}')

def ordinal_words(n):
    word=number_words(n)
    last=word.split()[-1]
    irregular={'one':'first','two':'second','three':'third','five':'fifth',
               'eight':'eighth','nine':'ninth','twelve':'twelfth'}
    ending=irregular.get(last,last[:-1]+'ieth' if last.endswith('y') else last+'th')
    return word[:-len(last)]+ending

def normalize(text):
    text = text.upper().replace('’', "'").replace('‘', "'")
    text = re.sub(r'\bMR\.?(?=\s|$)','MISTER',text)
    text = re.sub(r'\b\d{1,3}(?:,\d{3})+\b',lambda m:m[0].replace(',',''),text)
    currency={'€':'EUROS','$':'DOLLARS','£':'POUNDS','¥':'YUAN'}
    text = re.sub(r'([€$£¥])\s*(\d+)',lambda m:m[2]+' '+currency[m[1]],text)
    for symbol,word in currency.items():
        text=text.replace(symbol,' '+word+' ')
    text = re.sub(r'\b(\d+)(ST|ND|RD|TH)\b',lambda m:ordinal_words(int(m[1])).upper(),text)
    text = re.sub(r'\d+', lambda m: ' ' + number_words(int(m[0])).upper() + ' ', text)
    return '|'.join(re.findall(r"[A-Z]+(?:'[A-Z]+)*", text))

def sentences(text):
    # Keep dialogue attribution with the quoted sentence. Never drop quote marks.
    return [s.strip() for s in re.split(r'(?<=[.!?])\s+(?=[“"A-Z])|(?<=[”"])\s+(?=[“"A-Z])', text) if s.strip()]

def expected_heading(data):
    number=int(data['id'].split('/')[-1][:3])
    english_title=data['title'].split(':',1)[-1]
    return 'CHAPTER|'+normalize(number_words(number))+'|'+normalize(english_title)

def title_prefix(data, decoded):
    # Prefer an exact acoustic transcription of the known spoken heading.
    # This avoids rejecting a correct title boundary when the first sentence
    # contains names with several plausible ASR spellings.
    expected=expected_heading(data)
    if decoded.startswith(expected+'|'):
        return expected
    from difflib import SequenceMatcher
    target='|'.join(normalize(data['story']).split('|')[:7])
    lead=decoded[:500]
    match=SequenceMatcher(None,target,lead,autojunk=False).find_longest_match()
    if match.size<min(15,len(target)):
        raise ValueError(f"Cannot locate story after title: {data['id']}")
    return lead[:max(0,match.b-match.a)].strip('|')

def ctc_align_reference(logp, tokens):
    tokens = np.asarray(tokens, dtype=np.int32)
    states = np.zeros(2 * len(tokens) + 1, dtype=np.int32)
    states[1::2] = tokens
    n = len(states)
    skip = np.zeros(n, dtype=bool)
    skip[2:] = (states[2:] != 0) & (states[2:] != states[:-2])
    prev = np.full(n, -np.inf, dtype=np.float32)
    prev[0] = 0
    trace = np.empty((len(logp), n), dtype=np.uint8)
    for t, row in enumerate(logp):
        one = np.concatenate(([-np.inf], prev[:-1]))
        two = np.concatenate(([-np.inf, -np.inf], prev[:-2]))
        two[~skip] = -np.inf
        best = np.maximum(prev, one)
        move = (one > prev).astype(np.uint8)
        move[two > best] = 2
        prev = np.maximum(best, two) + row[states]
        trace[t] = move
    state = n - 1 if prev[-1] >= prev[-2] else n - 2
    if not np.isfinite(prev[state]):
        raise ValueError('No valid CTC path')
    frames = [[] for _ in tokens]
    for t in range(len(logp) - 1, -1, -1):
        if state % 2:
            frames[state // 2].append(t)
        state -= int(trace[t, state])
    spans = []
    for label, points in zip(tokens, frames):
        if not points:
            raise ValueError('Missing character alignment')
        lo, hi = min(points), max(points) + 1
        spans.append((lo, hi, float(np.exp(logp[points, label]).mean())))
    return spans


def ctc_align(logp, tokens):
    if not len(tokens) or not len(logp):
        raise ValueError('No alignable speech characters')
    # Keep the low-overhead reference path for short sentence windows. Long
    # complete sequences use the exactly equivalent, reachability-pruned graph.
    if len(tokens) >= 256 and len(logp) >= 512:
        from ctc_exact import align
        return align(logp, tokens)
    return ctc_align_reference(logp, tokens)

def emissions(audio, threads):
    global SESSION
    import onnxruntime as ort
    if SESSION is None:
        print('Loading acoustic model', flush=True)
        opt = ort.SessionOptions()
        opt.intra_op_num_threads = threads
        opt.inter_op_num_threads = 1
        SESSION = ort.InferenceSession(str(WORK / 'models/onnx/model.onnx'), opt, providers=['CPUExecutionProvider'])
    pieces = []
    # 320 samples/frame, receptive field 400 samples. Overlap preserves context.
    core, context = 16_000 * 16, 16_000 * 2
    total_frames = (len(audio) - 400) // 320 + 1
    for center in range(0, len(audio), core):
        left = max(0, center - context)
        right = min(len(audio), center + core + context)
        if right - left < 400:
            continue
        chunk = audio[left:right].copy()
        chunk = (chunk - chunk.mean()) / np.sqrt(chunk.var() + 1e-7)
        feed = {'input_values': chunk[None].astype(np.float32)}
        if any(i.name == 'attention_mask' for i in SESSION.get_inputs()):
            feed['attention_mask'] = np.ones((1, len(chunk)), dtype=np.int64)
        out = SESSION.run(None, feed)[0][0]
        first = (center - left) // 320
        last_global = min((center + core) // 320, total_frames)
        pieces.append(out[first:first + last_global - center // 320])
    logits = np.concatenate(pieces)
    if len(logits) != total_frames:
        raise ValueError(f'Frame grid mismatch {len(logits)} != {total_frames}')
    logits -= logits.max(axis=1, keepdims=True)
    return logits - np.log(np.exp(logits).sum(axis=1, keepdims=True))

def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temp.replace(path)

def align_file(file, threads):
    started = time.time()
    data = json.loads(file.read_text(encoding='utf-8'))
    audio_file = ROOT / 'local-media/novels' / (data['id'] + '.mp3')
    fingerprint = hashlib.sha256(audio_file.read_bytes()).hexdigest()
    text_hash = hashlib.sha256(data['story'].encode()).hexdigest()
    spoken_hash = hashlib.sha256((expected_heading(data)+'|'+normalize(data['story'])).encode()).hexdigest()
    report_path = WORK / 'reports' / (data['id'] + '.json')
    if report_path.exists():
        old = json.loads(report_path.read_text(encoding='utf-8'))
        if (old.get('version') == VERSION and not old.get('review')
                and data.get('alignment') == VERSION
                and data.get('alignmentSource',{}).get('spokenTokensSha256') == spoken_hash
                and old.get('audioSha256') == fingerprint and old.get('textSha256') == text_hash):
            return f"SKIP {data['id']}"
    pcm = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(audio_file), '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'])
    print(f"Decoded {data['id']}", flush=True)
    audio = np.frombuffer(pcm, dtype=np.float32)
    cache = WORK / 'emissions-fp32' / (data['id'] + '.npz')
    cache.parent.mkdir(parents=True, exist_ok=True)
    if cache.exists():
        try:
            with np.load(cache) as saved:
                logp = saved['logp'] if str(saved['audio_hash']) == fingerprint else None
        except (OSError, ValueError, EOFError, BadZipFile):
            logp = None
    else:
        logp = None
    if logp is None:
        logp = emissions(audio, threads)
        partial = cache.with_suffix('.partial.npz')
        np.savez_compressed(partial, logp=logp, audio_hash=fingerprint)
        partial.replace(cache)
    vocab = json.loads((WORK / 'models/vocab.json').read_text())
    # Audio starts with Chapter [number in words], title; use greedy CTC decode
    # of the lead-in for its spoken wording, then force the exact story.
    greedy = logp.argmax(axis=1)
    inv = {v:k for k,v in vocab.items()}
    decoded = ''.join(inv[int(v)] for i,v in enumerate(greedy) if v and (i == 0 or v != greedy[i-1]))
    prefix = title_prefix(data,decoded)
    units = []
    for para_idx, para in enumerate(data['story'].split('\n\n')):
        for sent in sentences(para):
            units.append((sent, para_idx))
    texts = ([prefix] if prefix else []) + [normalize(s) for s,p in units]
    transcript = '|'.join(texts)
    spans = ctc_align(logp, [vocab[c] for c in transcript])
    offset = len(prefix) + 1 if prefix else 0
    cues, diagnostics = [], []
    for i, (text, para_idx) in enumerate(units):
        length = len(normalize(text))
        chars = spans[offset:offset+length]
        raw_start, raw_end = chars[0][0] * .02, chars[-1][1] * .02
        confidence = float(np.mean([c[2] for c in chars]))
        # CTC character peaks lag acoustic onset; seek into silence before the
        # first character. Bound by the midpoint to the preceding character.
        previous_end = spans[offset-2][1] * .02 if offset >= 2 else 0
        start = max(previous_end, raw_start - .12)
        end = min(len(audio)/16000, raw_end + .08)
        cues.append(dict(id=f"{data['id']}-s{i}", index=i, paragraphIndex=para_idx,
                         startSec=round(start, 3), endSec=round(end, 3), text=text))
        diagnostics.append(dict(index=i, confidence=round(confidence,4), rawStart=raw_start, rawEnd=raw_end))
        offset += length + 1
    for a,b in zip(cues, cues[1:]):
        a['endSec'] = min(a['endSec'], b['startSec'])
    problems = []
    for c,d in zip(cues,diagnostics):
        if c['endSec'] <= c['startSec'] or d['confidence'] < .35:
            problems.append(c['index'])
    report = dict(id=data['id'],version=VERSION,audioSha256=fingerprint,textSha256=text_hash,spokenTokensSha256=spoken_hash,
                  titleTranscript=prefix,durationSec=len(audio)/16000,cues=diagnostics,review=problems,
                  greedyTranscript=decoded,elapsedSec=round(time.time()-started,2))
    atomic_json(report_path, report)
    if problems:
        raise ValueError(f"{data['id']}: review cues {problems}")
    data.update(cues=cues, cueGranularity='sentence', alignment=VERSION,
                audioUrl='/novels/' + data['id'] + '.mp3', audioDurationSec=round(len(audio)/16000,3),
                alignmentSource=dict(audioSha256=fingerprint,textSha256=text_hash,spokenTokensSha256=spoken_hash))
    data.pop('boundaryRefinement',None)
    atomic_json(file, data)
    return f"OK {data['id']}: {len(cues)} sentences, {time.time()-started:.1f}s"

def task(args):
    try:
        return align_file(*args)
    except Exception as e:
        return f'ERROR {args[0].stem}: {e}'

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--chapter')
    ap.add_argument('--workers',type=int,default=2)
    ap.add_argument('--threads',type=int,default=2)
    args = ap.parse_args()
    files = sorted((ROOT/'public/novel-data/chapters').glob(args.chapter + '.json' if args.chapter else 'vol-[56]/*.json'))
    errors = 0
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for future in as_completed([pool.submit(task,(f,args.threads)) for f in files]):
            line = future.result()
            print(line,flush=True)
            errors += line.startswith('ERROR')
    raise SystemExit(1 if errors else 0)
