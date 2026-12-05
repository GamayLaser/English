"""Wait for GitHub/Hostinger deployment, then check the public release bytes."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import time
import urllib.request

ROOT=Path(__file__).resolve().parents[2]
WORK=ROOT/'local-media/shows-batch-20261204'
spec=importlib.util.spec_from_file_location('upload_shows',Path(__file__).with_name('upload-shows-batch.py'))
upload=importlib.util.module_from_spec(spec);spec.loader.exec_module(upload)
BASE='https://riverains.top'

def get(path):
    with urllib.request.urlopen(BASE+path,timeout=45) as response:
        assert response.status==200
        return response.read()

def main(wait):
    expected_index=(ROOT/'public/shows/index.json').read_bytes()
    expected_asset=re.search(r'src="(/assets/index-[^"/]+\.js)"',(ROOT/'dist/client/index.html').read_text(encoding='utf-8'))[1]
    deadline=time.time()+wait
    while True:
        try:
            html=get('/?release-check='+str(int(time.time()))).decode()
            assert expected_asset in html,'Frontend deployment pending'
            assert get('/shows/index.json?v=20261205-batch17-1')==expected_index,'Index deployment pending'
            break
        except Exception:
            if time.time()>=deadline:raise
            print('Waiting for deployment',flush=True);time.sleep(15)
    index=json.loads(expected_index)['videos'];assert len(index)==27
    checks=[]
    for item in index:
        if item.get('cueGranularity')!='aligned':continue
        remote=get(item['subtitleUrl']+'?v='+item['subtitleRevision'])
        local=(ROOT/'public/shows'/(item['id']+'.srt')).read_bytes()
        assert remote==local,item['id']+' stale subtitle'
        assert get(item['posterUrl'])==(ROOT/'public/shows'/(item['id']+'.webp')).read_bytes()
        checks.append(dict(id=item['id'],subtitleSha256=hashlib.sha256(remote).hexdigest()))
        print('LIVE '+item['id'],flush=True)
    assert len(checks)==17 and not any(item['id']=='Youve Got Mail' for item in index)
    local_server=hashlib.sha256((ROOT/'dist/server.js').read_bytes()).hexdigest()
    for attempt in range(3):
        try:
            remote_server=upload.ssh('sha256sum /home/u717336399/domains/riverains.top/hbuilds/current/nodejs/dist/server.js').split()[0]
            assert remote_server==local_server,'Server build differs'
            break
        except Exception:
            if attempt==2:raise
            time.sleep(5)
    health=json.loads(get('/api/health'));assert health.get('status')=='ok'
    upload.save(WORK/'live-release-verification.json',dict(verifiedAt=time.strftime('%Y-%m-%dT%H:%M:%S%z'),indexSha256=hashlib.sha256(expected_index).hexdigest(),clientAsset=expected_asset,serverSha256=local_server,checks=checks,health=True,held=['Youve Got Mail']))
    print('PASS live release: 27 listed, 17 new, held movie absent',flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--wait-seconds',type=int,default=600);a=p.parse_args();main(a.wait_seconds)
