"""Verify and upload only the explicitly manifested new videos, atomically."""
import argparse
import hashlib
import json
from pathlib import Path
import shlex
import subprocess
import time
import urllib.parse
import urllib.request
import urllib.error
import numpy as np

ROOT=Path(__file__).resolve().parents[2]
WORK=ROOT/'local-media/shows-batch-20261204'
HOST='u717336399@145.223.108.123'
REMOTE='/home/u717336399/domains/riverains.top/english-media/shows/'
OPTIONS=['-o','KexAlgorithms=curve25519-sha256','-o','StrictHostKeyChecking=yes','-o',f'UserKnownHostsFile={ROOT}/local-media/deploy/known_hosts',
         '-o','ConnectTimeout=30','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=3',
         '-o','IdentitiesOnly=yes','-o','BatchMode=yes','-i',str(ROOT/'local-media/deploy/hostinger_ed25519')]

def save(path,value):
    path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_suffix('.tmp')
    temp.write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8')
    temp.replace(path)

def ssh(command):
    return subprocess.check_output(['ssh','-p','65002',*OPTIONS,HOST,command],text=True,timeout=180).strip()

def sample(path,start):
    return np.frombuffer(subprocess.check_output(['ffmpeg','-v','error','-threads','1','-ss',str(start),'-t','2','-i',str(path),
        '-map','0:a:0','-f','f32le','-ac','1','-ar','8000','-']),dtype=np.float32)

def audio_lag(source,target,start):
    a,b=sample(source,start),sample(target,start)
    n=min(len(a),len(b));a=a[:n];b=b[:n]
    a=a-a.mean();b=b-b.mean()
    if np.linalg.norm(a)<1e-4 or np.linalg.norm(b)<1e-4:
        return None
    best=(-2,None)
    for lag in range(-640,641):
        x,y=(a[lag:],b[:n-lag]) if lag>=0 else (a[:n+lag],b[-lag:])
        denominator=float(np.linalg.norm(x)*np.linalg.norm(y))
        score=float(np.dot(x,y))/denominator if denominator else 0
        if score>best[0]:best=(score,lag)
    return dict(at=round(start,3),correlation=round(best[0],4),lagMs=round(best[1]/8,3))

def verify(job,encoding):
    target=Path(job['video']);path=WORK/'validation'/f"{job['id']}.json"
    if path.exists():
        old=json.loads(path.read_text(encoding='utf-8'))
        if old.get('sha256')==encoding['sha256'] and old.get('ok'):
            return old
    print('VERIFY '+job['id'],flush=True)
    result=subprocess.run(['ffmpeg','-v','error','-xerror','-threads','2','-i',str(target),'-map','0:v:0','-map','0:a:0','-f','null','-'],capture_output=True,text=True)
    if result.returncode or result.stderr.strip():
        raise ValueError('Decode failed: '+result.stderr[-1000:])
    atoms=[]
    with target.open('rb') as stream:
        offset=0
        while offset<target.stat().st_size:
            stream.seek(offset);header=stream.read(8)
            size=int.from_bytes(header[:4],'big');kind=header[4:8].decode('ascii','replace')
            if size==1:size=int.from_bytes(stream.read(8),'big')
            if size<8:break
            atoms.append(kind);offset+=size
    assert 'moov' in atoms and 'mdat' in atoms and atoms.index('moov')<atoms.index('mdat'),'Missing faststart'
    checks=[audio_lag(job['source'],target,job['duration']*fraction) for fraction in [.1,.5,.85]]
    checks=[check for check in checks if check is not None]
    assert len(checks)>=2 and all(abs(check['lagMs'])<=40 and check['correlation']>=.75 for check in checks),checks
    report=dict(ok=True,sha256=encoding['sha256'],fullDecode=True,faststart=True,audioChecks=checks)
    save(path,report);return report

def http_range(job):
    target=Path(job['video']);size=target.stat().st_size
    url='https://riverains.top/api/media/shows/'+urllib.parse.quote(target.name,safe='')
    with target.open('rb') as stream:
        for offset in [0,size//2]:
            request=urllib.request.Request(url,headers={'Range':f'bytes={offset}-{offset+1023}'})
            with urllib.request.urlopen(request,timeout=90) as response:
                stream.seek(offset)
                assert response.status==206 and response.read()==stream.read(1024)
                assert response.headers['Content-Range']==f'bytes {offset}-{offset+1023}/{size}'
    return dict(url=url,rangeStatus=206,checkedOffsets=[0,size//2],bytes=size)

def upload(job,encoding):
    target=Path(job['video']);record=WORK/'uploaded'/f"{job['id']}.json"
    if record.exists():
        old=json.loads(record.read_text(encoding='utf-8'))
        if old.get('sha256')==encoding['sha256'] and old.get('verified'):
            return
    verify(job,encoding)
    final=REMOTE+target.name;partial=final+'.upload-20261204.part'
    existing=ssh(f'if test -f {shlex.quote(final)}; then sha256sum -- {shlex.quote(final)}; fi')
    if existing:
        assert existing.split()[0]==encoding['sha256'],'Refusing to overwrite different existing media: '+final
    else:
        print('UPLOAD '+job['id'],flush=True)
        # OpenSSH reput requires the remote resume target to exist.
        ssh('touch -- '+shlex.quote(partial))
        batch=WORK/'upload.sftp'
        batch.write_text(f'reput "{target.as_posix()}" "{partial}"\n',encoding='utf-8')
        with (WORK/'upload-transfer.log').open('a',encoding='utf-8') as log:
            subprocess.run(['sftp','-P','65002',*OPTIONS,'-b',str(batch),HOST],stdout=log,stderr=log,check=True,timeout=7200)
        actual=ssh('sha256sum -- '+shlex.quote(partial)).split()[0]
        assert actual==encoding['sha256'],'Remote checksum mismatch: '+job['id']
        ssh('mv -- '+shlex.quote(partial)+' '+shlex.quote(final))
    http=http_range(job)
    save(record,dict(verified=True,sha256=encoding['sha256'],http=http))
    print('DONE upload '+job['id'],flush=True)

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--once',action='store_true')
    parser.add_argument('--wait-for-encoding',action='store_true',help='Defer decode validation until encoding finishes, keeping at most two heavy tasks.')
    parser.add_argument('--retry-network',action='store_true',help='Keep retrying transient transport failures with bounded backoff.')
    args=parser.parse_args()
    jobs=json.loads((WORK/'manifest.json').read_text(encoding='utf-8'))['jobs']
    failures={}
    blocked=set();retry_at={}
    while True:
        if args.wait_for_encoding and not all((WORK/'encode'/f"{job['id']}.json").exists() for job in jobs):
            if args.once:return
            time.sleep(15)
            continue
        complete=0
        for job in sorted(jobs,key=lambda j:j['duration']):
            report=WORK/'encode'/f"{job['id']}.json"
            if not report.exists():continue
            if job['id'] in blocked or retry_at.get(job['id'],0)>time.time():continue
            try:
                upload(job,json.loads(report.read_text(encoding='utf-8')))
                complete+=1
            except Exception as error:
                failures[job['id']]=failures.get(job['id'],0)+1
                print(f"ERROR upload {job['id']} attempt {failures[job['id']]}: {error}",flush=True)
                transient=isinstance(error,(subprocess.SubprocessError,urllib.error.URLError,OSError))
                if args.retry_network and transient:
                    retry_at[job['id']]=time.time()+min(900,30*2**min(failures[job['id']]-1,5))
                elif failures[job['id']]>=3:
                    blocked.add(job['id'])
        if complete==len(jobs):
            print(f'ALL uploaded {complete}',flush=True);return
        if args.once or blocked:
            raise SystemExit(1 if failures else 0)
        time.sleep(15)

if __name__=='__main__':main()
