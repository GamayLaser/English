"""Resumable, original-preserving media preparation. Does not publish the library."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / 'local-media/shows-batch-20261204'
SETTINGS = 'h264-qsv-icq29-720-aac128-g24-v2'

def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    temp.replace(path)

def probe(path):
    return json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(path)]))

def fingerprint(path):
    s = path.stat()
    return dict(bytes=s.st_size, mtimeNs=s.st_mtime_ns)

def prepare(source):
    jobs = []
    for path in sorted(source.iterdir()):
        if path.suffix.lower() not in ('.mkv','.mp4'):
            continue
        match = re.fullmatch(r'S1-(\d+)',path.stem)
        stem = f'S01E{int(match[1]):02d} - Young Sheldon' if match else path.stem
        title = f'S01E{int(match[1]):02d} · Young Sheldon' if match else path.stem
        info = probe(path)
        job = dict(id=stem, title=title, source=str(path), sourceFingerprint=fingerprint(path),
                   duration=float(info['format']['duration']), video=str(ROOT/'local-media/shows'/f'{stem}.mp4'))
        raw = WORK/'source-subtitles'/f'{stem}.srt'
        raw.parent.mkdir(parents=True,exist_ok=True)
        if path.with_suffix('.srt').exists():
            original=path.with_suffix('.srt').read_bytes()
            raw.write_bytes(original)
            job['subtitleSource']='external-srt'
        else:
            subtitles=[s for s in info['streams'] if s['codec_type']=='subtitle' and s['codec_name'] in ('subrip','ass','webvtt','mov_text')]
            preferred=next((s for s in subtitles if s.get('tags',{}).get('language')=='eng' and 'SDH' not in s.get('tags',{}).get('title','')),None)
            if preferred is None:
                raise RuntimeError(f'No English text subtitle in {path.name}')
            subprocess.run(['ffmpeg','-y','-v','error','-i',str(path),'-map',f"0:{preferred['index']}",str(raw)],check=True)
            job['subtitleSource']=f"embedded:{preferred['index']}"
        job['rawSubtitle']=str(raw)
        job['subtitleSha256']=hashlib.sha256(raw.read_bytes()).hexdigest()
        jobs.append(job)
    save(WORK/'manifest.json',dict(settings=SETTINGS,jobs=jobs))
    print(json.dumps(dict(prepared=len(jobs),hours=round(sum(j['duration'] for j in jobs)/3600,2))),flush=True)

def encode(job):
    source, target = Path(job['source']),Path(job['video'])
    if fingerprint(source) != job['sourceFingerprint']:
        raise RuntimeError(f'Source changed: {source.name}')
    report = WORK/'encode'/f"{job['id']}.json"
    if target.exists() and report.exists():
        old=json.loads(report.read_text(encoding='utf-8'))
        if old.get('settings') in (SETTINGS,'h264-qsv-icq29-la1-720-aac128-g24-v1') and old.get('sourceFingerprint')==job['sourceFingerprint'] and old.get('bytes')==target.stat().st_size:
            print('SKIP encode '+job['id'],flush=True)
            return
    target.parent.mkdir(parents=True,exist_ok=True)
    partial=target.with_suffix('.partial.mp4')
    log=WORK/'encode'/f"{job['id']}.log"
    progress=WORK/'encode'/f"{job['id']}.progress"
    log.parent.mkdir(parents=True,exist_ok=True)
    start=time.time()
    print('ENCODE '+job['id'],flush=True)
    original_video=next(s for s in probe(source)['streams'] if s['codec_type']=='video')
    ratio=min(1,1280/original_video['width'],720/original_video['height'])
    width=int(original_video['width']*ratio)//2*2
    height=int(original_video['height']*ratio)//2*2
    with log.open('w',encoding='utf-8') as stream:
        subprocess.run(['ffmpeg','-y','-v','warning','-nostats','-progress',str(progress),
            '-hwaccel','qsv','-hwaccel_output_format','qsv','-extra_hw_frames','64','-c:v','h264_qsv','-i',str(source),
            '-map','0:v:0','-map','0:a:0','-map_metadata','-1','-map_chapters','-1',
            '-vf',f'scale_qsv=w={width}:h={height}:format=nv12',
            '-c:v','h264_qsv','-preset','slow','-global_quality','29','-look_ahead','0','-async_depth','4',
            '-g','24','-keyint_min','24','-c:a','aac','-b:a','128k','-ac','2','-movflags','+faststart','-sn','-dn',str(partial)],
            stdout=stream,stderr=stream,check=True)
    info=probe(partial)
    duration=float(info['format']['duration'])
    assert abs(duration-job['duration']) < .15, (job['id'],duration,job['duration'])
    video=next(s for s in info['streams'] if s['codec_type']=='video')
    audio=next(s for s in info['streams'] if s['codec_type']=='audio')
    assert video['codec_name']=='h264' and video['width']<=1280 and video['height']<=720
    assert audio['codec_name']=='aac' and audio['channels']==2
    partial.replace(target)
    poster=ROOT/'public/shows'/f"{job['id']}.webp"
    subprocess.run(['ffmpeg','-y','-v','error','-ss','135','-i',str(target),'-frames:v','1','-vf','scale=640:-2','-quality','80',str(poster)],check=True)
    digest=hashlib.file_digest(target.open('rb'),'sha256').hexdigest()
    save(report,dict(settings=SETTINGS,sourceFingerprint=job['sourceFingerprint'],bytes=target.stat().st_size,
        sha256=digest,duration=duration,seconds=round(time.time()-start,2),video=video['codec_name'],width=video['width'],height=video['height']))
    print(f"DONE encode {job['id']} {target.stat().st_size/1024**2:.1f} MiB",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('phase',choices=['prepare','encode'])
    parser.add_argument('--source',type=Path,default=ROOT.parent)
    parser.add_argument('--only',nargs='*')
    args=parser.parse_args()
    WORK.mkdir(parents=True,exist_ok=True)
    if args.phase=='prepare':
        prepare(args.source)
    else:
        jobs=json.loads((WORK/'manifest.json').read_text(encoding='utf-8'))['jobs']
        for job in sorted(jobs,key=lambda item:item['duration']):
            if not args.only or job['id'] in args.only:
                encode(job)

if __name__=='__main__':
    main()
