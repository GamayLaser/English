"""Read-only release verification of the manifested, published media."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shlex
import time

ROOT=Path(__file__).resolve().parents[2]
WORK=ROOT/'local-media/shows-batch-20261204'
spec=importlib.util.spec_from_file_location('upload_shows',Path(__file__).with_name('upload-shows-batch.py'))
upload=importlib.util.module_from_spec(spec);spec.loader.exec_module(upload)

def main():
    jobs=[j for j in json.loads((WORK/'manifest.json').read_text(encoding='utf-8'))['jobs'] if j['id']!='Youve Got Mail']
    index=json.loads((ROOT/'public/shows/index.json').read_text(encoding='utf-8'))['videos']
    assert len(index)==27 and len({v['id'] for v in index})==27
    assert not any(v['id']=='Youve Got Mail' for v in index)
    indexed={v['id']:v for v in index}
    expected={}
    for job in jobs:
        name=job['id'];target=Path(job['video'])
        encoding=json.loads((WORK/'encode'/(name+'.json')).read_text(encoding='utf-8'))
        with target.open('rb') as stream:digest=hashlib.file_digest(stream,'sha256').hexdigest()
        assert digest==encoding['sha256'],name+' local media changed'
        expected[target.name]=digest
        report=json.loads((WORK/'acceptance'/(name+'.json')).read_text(encoding='utf-8'))
        subtitle=(ROOT/'public/shows'/(name+'.srt')).read_bytes()
        assert hashlib.sha256(subtitle).hexdigest()==report['outputSha256']
        assert indexed[name]['subtitleRevision']==report['outputSha256'][:16]
        assert indexed[name]['cueGranularity']=='aligned'
    command='sha256sum -- '+' '.join(shlex.quote(upload.REMOTE+name) for name in expected)
    for attempt in range(4):
        try:
            output=upload.ssh(command)
            break
        except Exception:
            if attempt==3:raise
            time.sleep(5)
    verified={Path(line.split('  ',1)[1]).name:line.split('  ',1)[0] for line in output.splitlines()}
    assert verified==expected,'Remote hashes differ'
    ranges=[]
    for job in jobs:
        for attempt in range(3):
            try:
                ranges.append(dict(id=job['id'],**upload.http_range(job)));break
            except Exception:
                if attempt==2:raise
                time.sleep(3)
        print('VERIFIED '+job['id'],flush=True)
    upload.save(WORK/'release-media-verification.json',dict(files=17,localAndRemoteSha256=expected,httpRanges=ranges,held=['Youve Got Mail']))

if __name__=='__main__':main()
