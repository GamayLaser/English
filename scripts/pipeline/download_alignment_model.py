"""Resumable ranged model download, verified by ONNX Runtime on load."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import requests
import time
import hashlib

ROOT=Path(__file__).resolve().parents[2]
dest=ROOT/'local-media/alignment/models/onnx/model.onnx'
dest.parent.mkdir(parents=True,exist_ok=True)
expected='e46614273f03ff4b87923a965e417fa72004825522cb007c9c25633b8475490d'
for name in ['vocab.json','config.json','preprocessor_config.json']:
    target=dest.parent.parent/name
    if not target.exists():
        response=requests.get(f'https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/main/{name}',timeout=(25,60))
        response.raise_for_status()
        response.json()  # Reject HTML error pages before saving.
        target.write_bytes(response.content)
if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest()==expected:
    print('Verified full-precision model already available.',flush=True)
    raise SystemExit(0)
url='https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/main/onnx/model.onnx?download=true'
r=requests.get(url,headers={'Range':'bytes=0-0'},stream=True,timeout=(25,60))
assert r.status_code==206, r.status_code
total=int(r.headers['Content-Range'].split('/')[-1])
r.close()
print('Total',total,flush=True)
size=8*1024*1024
parts=dest.parent/'parts'
parts.mkdir(exist_ok=True)
def part(i):
    first=i*size
    last=min(total,first+size)-1
    p=parts/str(i)
    if p.exists() and p.stat().st_size==last-first+1:
        return p
    for attempt in range(5):
        try:
            res=requests.get(url,headers={'Range':f'bytes={first}-{last}'},timeout=(25,90))
            assert (res.status_code==206 and len(res.content)==last-first+1
                    and res.headers.get('Content-Range','').startswith(f'bytes {first}-{last}/'))
            p.write_bytes(res.content)
            print('Part',i,'OK',flush=True)
            return p
        except Exception as e:
            print('Retry',i,type(e).__name__,flush=True)
            time.sleep(2)
    raise RuntimeError(f'Part {i} failed')
with ThreadPoolExecutor(max_workers=4) as pool:
    files=list(pool.map(part,range((total+size-1)//size)))
with dest.with_suffix('.tmp').open('wb') as output:
    for p in files:
        output.write(p.read_bytes())
dest.with_suffix('.tmp').replace(dest)
assert hashlib.sha256(dest.read_bytes()).hexdigest() == expected, 'Model checksum mismatch'
print('DONE',dest.stat().st_size,flush=True)
