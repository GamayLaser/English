"""Small unattended progress file; never publishes or changes learning data."""
import argparse
import csv
import json
from pathlib import Path
import subprocess
import time

ROOT=Path(__file__).resolve().parents[2]
WORK=ROOT/'local-media/shows-batch-20261204'

def read(path):
    try:return json.loads(path.read_text(encoding='utf-8'))
    except (OSError,ValueError):return None

def status():
    jobs=(read(WORK/'manifest.json') or {}).get('jobs',[])
    counts={stage:0 for stage in ['encode','reports','validation','uploaded']}
    review=[];missing=[]
    for job in jobs:
        absent=[]
        for stage in counts:
            record=read(WORK/stage/f"{job['id']}.json")
            if record:
                counts[stage]+=1
                if stage=='reports' and record.get('review'):
                    review.append(dict(id=job['id'],cues=len(record['review'])))
            else:absent.append(stage)
        if absent:missing.append(dict(id=job['id'],stages=absent))
    tasks={}
    try:
        output=subprocess.check_output(['tasklist','/FI','IMAGENAME eq python.exe','/FO','CSV','/NH'],text=True,creationflags=subprocess.CREATE_NO_WINDOW)
        alive={int(row[1]) for row in csv.reader(output.splitlines()) if len(row)>1 and row[1].isdigit()}
    except (OSError,subprocess.SubprocessError):alive=None
    for name in ['encode','align','upload']:
        try:pid=int((WORK/f'{name}.pid').read_text().strip());tasks[name]=None if alive is None else pid in alive
        except (OSError,ValueError):tasks[name]=False
    done=bool(jobs) and all(value==len(jobs) for value in counts.values())
    stopped=not done and all(value is False for value in tasks.values())
    result=dict(total=len(jobs),counts=counts,running=tasks,review=review,missing=missing,finished=done,stopped=stopped,published=False)
    lines=['影视批处理状态（此文件自动更新）','',f"视频总数：{len(jobs)}",f"压缩完成：{counts['encode']}",f"全片与音轨校验：{counts['validation']}",f"服务器上传及校验：{counts['uploaded']}",f"字幕对齐报告：{counts['reports']}",f"有待复查的文件：{len(review)}",'']
    lines+=['全部批处理已结束，等待 Codex 最终检查。' if done else '有任务提前停止，请返回 Codex 查看异常。' if stopped else '正在处理，请保持电脑开机并保持网络连接。']
    lines+=['原片不会删除；本脚本不会推送 Git 或发布网站。','有异常的字幕不会被当作通过；详细证据保存在 reports 文件夹。']
    if review:lines+=['','待复查：']+[f"{row['id']}：{row['cues']} 处" for row in review]
    if stopped and missing:lines+=['','尚未完成：']+[f"{row['id']}：{', '.join(row['stages'])}" for row in missing]
    (WORK/'状态.txt').write_text('\n'.join(lines)+'\n',encoding='utf-8-sig')
    (WORK/'status.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    return result

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--watch',action='store_true');args=parser.parse_args()
    import ctypes
    if args.watch:ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
    try:
        while True:
            result=status()
            if not args.watch or result['finished'] or result['stopped']:
                print(json.dumps(result,ensure_ascii=True));break
            time.sleep(15)
    finally:
        if args.watch:ctypes.windll.kernel32.SetThreadExecutionState(0x80000000)
