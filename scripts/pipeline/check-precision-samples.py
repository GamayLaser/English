"""Queue independent ASR samples as the CPU alignment batch finishes them."""
import json
import argparse
from pathlib import Path
import subprocess
import sys
import time
from precision_alignment import ROOT, WORK, VERSION

parser=argparse.ArgumentParser()
parser.add_argument('--cache-only',action='store_true')
args=parser.parse_args()

patterns=['vol-5/001-*','vol-5/024-*','vol-5/077-*','vol-5/107-*','vol-5/115-*','vol-5/136-*','vol-5/150-*',
          'vol-6/001-*','vol-6/075-*','vol-6/102-*','vol-6/150-*']
pending=[]
for pattern in patterns:
    files=list((ROOT/'public/novel-data/chapters').glob(pattern+'.json'))
    assert len(files)==1, pattern
    pending.append(files[0])
while pending:
    ready=[]
    for file in pending:
        data=json.loads(file.read_text(encoding='utf-8'))
        if args.cache_only or data.get('alignment')==VERSION:
            ready.append((file,data['id']))
    if not ready:
        time.sleep(10)
        continue
    for file,chapter in ready:
        if not args.cache_only:
            subprocess.run([sys.executable,str(Path(__file__).with_name('refine_novel_boundaries.py')),'--chapter',chapter],check=True,cwd=ROOT)
        command=[sys.executable,str(Path(__file__).with_name('check-alignment-whisper.py')),'--chapter',chapter,'--threads','2']
        if args.cache_only:
            command.append('--cache-only')
        subprocess.run(command,check=True,cwd=ROOT)
        pending.remove(file)
        print('CHECKED',chapter,'remaining',len(pending),flush=True)
print('All independent ASR samples checked.',flush=True)
