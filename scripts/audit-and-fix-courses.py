#!/usr/bin/env python3
"""审计并保守修复 小说/播客/影视/赖世雄/EnglishPod 的明显文本与时间轴问题（纯本地、确定性、幂等）。

用法：python3 scripts/audit-and-fix-courses.py [--dry-run]
修复规则（只修高置信度问题，详见 docs/data-vocab-alignment.md）：
  T  时间轴：本句 endSec 与下一句 startSec 重叠或间隔 < 30ms 时，把本句结尾收回到 下一句开头-30ms，
     前提是收回量 <= 60ms 且本句仍 >= 0.5s，避免单句循环带出下一句开头，同时不切本句尾音。
  M  断句（EnglishPod 对话课、赖世雄）：上一句无句末标点、下一句以小写字母开头、间隔 <= 0.35s、
     合并后 <= 12s 且 <= 32 词时合并，中英文一起合并。
  P  句末标点（EnglishPod 对话课、赖世雄）：>= 3 词、无句末标点、下一句以大写开头或为最后一句时补 . 或 ?。
小说只做 T（中文按 zhParagraphs 下标对齐，不改条目数）；影视电影字幕的断句已由前端 srtParser 运行时合并，只做 T。
报告写入 scripts/data/course-fix-report.json。
"""
import glob, json, os, re, sys, collections

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(ROOT, 'public')
DRY = '--dry-run' in sys.argv
GUARD = 0.03
MAX_TRIM = 0.06
MIN_DUR = 0.5
END_PUNCT = re.compile(r'[.!?…。！？"”’\')\]:;]$')
QUESTION = re.compile(r"^((what|where|why|how|who|when|which)('s|'re| (is|are|was|were|do|does|did|can|could|would|will|should|have|has|about|if|much|many|long|often|old|far))|do|does|did|is|are|am|was|were|can|could|would|will|should|shall|have|has|may|might|isn't|aren't|don't|doesn't|didn't|won't|can't|couldn't|wouldn't|shouldn't)\b", re.I)

stats = collections.defaultdict(lambda: collections.Counter())
examples = collections.defaultdict(list)

def ex(module, kind, item):
    if len(examples[module + ':' + kind]) < 8: examples[module + ':' + kind].append(item)

def fix_timing(cues, module):
    changed = 0
    for i in range(len(cues) - 1):
        a, b = cues[i], cues[i + 1]
        gap = b['startSec'] - a['endSec']
        if gap >= GUARD: continue
        target = round(b['startSec'] - GUARD, 2)
        if a['endSec'] - target > MAX_TRIM + 1e-9 or target - a['startSec'] < MIN_DUR: 
            stats[module]['timingSkippedUnsafe'] += 1
            continue
        if target < a['endSec']:
            ex(module, 'timing', [a.get('text', '')[:60], a['endSec'], target, b['startSec']])
            a['endSec'] = target
            changed += 1
            stats[module]['overlap' if gap < 0 else 'tightBoundary'] += 1
    return changed

def words(t): return re.findall(r"[A-Za-z']+", t)

def fix_text(cues, module):
    changed = 0
    i = 0
    while i < len(cues) - 1:
        a, b = cues[i], cues[i + 1]
        ta, tb = a['text'].strip(), b['text'].strip()
        if (ta and tb and not END_PUNCT.search(ta) and re.match(r'[a-z]', tb)
                and not re.match(r'^(i|i\'m|i\'ll)\b', tb)
                and b['startSec'] - a['endSec'] <= 0.35
                and b['endSec'] - a['startSec'] <= 12 and len(words(ta)) + len(words(tb)) <= 32):
            ex(module, 'merge', [ta, tb])
            a['text'] = ta + ' ' + tb
            za, zb = (a.get('zh') or '').strip(), (b.get('zh') or '').strip()
            if za and zb and za != zb: a['zh'] = (za.rstrip('。.') + '，' + zb) if not re.search(r'[，,、]$', za) else za + zb
            elif zb: a['zh'] = zb
            a['endSec'] = b['endSec']
            del cues[i + 1]
            stats[module]['mergedBrokenSentence'] += 1
            changed += 1
            continue
        i += 1
    for i, a in enumerate(cues):
        t = a['text'].strip()
        nxt = cues[i + 1]['text'].strip() if i + 1 < len(cues) else ''
        if (t and not END_PUNCT.search(t) and len(words(t)) >= 3 and re.search(r'[A-Za-z]$', t)
                and not re.search(r'\.(com|net|org)$', t, re.I)
                and len(words(t)) <= 25 and not re.match(r'(lesson|unit)\b', t, re.I)
                and sum(1 for w in words(t) if w[0].isupper()) / len(words(t)) < 0.6
                and (not nxt or re.match(r'[A-Z"“]', nxt))):
            mark = '?' if QUESTION.match(t) else '.'
            ex(module, 'punct', [t, mark])
            a['text'] = t + mark
            stats[module]['addedEndPunctuation'] += 1
            changed += 1
    return changed

def save_json(path, data, original_text):
    if DRY: return
    indent = 2 if original_text.lstrip().startswith('{\n') or '\n  ' in original_text[:200] else None
    out = json.dumps(data, ensure_ascii=False, indent=indent)
    if indent is None and ', ' not in original_text[:300]: out = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    if original_text.endswith('\n'): out += '\n'
    with open(path, 'w', encoding='utf-8') as f: f.write(out)

def process_json(pattern, module, list_key='cues', text_fix=False):
    files_changed = 0
    for path in sorted(glob.glob(os.path.join(PUB, pattern))):
        raw = open(path, encoding='utf-8').read()
        data = json.loads(raw)
        cues = data if list_key is None else data.get(list_key)
        if not cues: continue
        stats[module]['files'] += 1; stats[module]['cuesBefore'] += len(cues)
        before_texts = [c['text'] for c in cues]
        before_zh = [c.get('zh', '') for c in cues]
        changed = 0
        if text_fix: changed += fix_text(cues, module)
        changed += fix_timing(cues, module)
        stats[module]['cuesAfter'] += len(cues)
        if changed:
            files_changed += 1
            if text_fix and isinstance(data, dict) and data.get('content') is not None:
                # 正文与条目逐行一致时同步重建正文；不一致则不动正文
                if data['content'].split('\n') == before_texts:
                    data['content'] = '\n'.join(c['text'] for c in cues)
                    stats[module]['contentRebuilt'] += 1
                if isinstance(data.get('contentZh'), str) and data['contentZh'].split('\n') == before_zh:
                    data['contentZh'] = '\n'.join(c.get('zh', '') for c in cues)
            save_json(path, data, raw)
    stats[module]['filesChanged'] = files_changed

TS_RE = re.compile(r'^(\d\d):(\d\d):(\d\d)[,.](\d{3})\s*-->\s*(\d\d):(\d\d):(\d\d)[,.](\d{3})(.*)$')
def to_sec(h, m, s, ms): return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000
def fmt(sec):
    ms = int(round(sec * 1000)); h, ms = divmod(ms, 3600000); m, ms = divmod(ms, 60000); s, ms = divmod(ms, 1000)
    return '%02d:%02d:%02d,%03d' % (h, m, s, ms)

def process_srt(module='shows'):
    files_changed = 0
    for path in sorted(glob.glob(os.path.join(PUB, 'shows', '*.srt'))):
        raw = open(path, encoding='utf-8-sig').read()
        bom = open(path, 'rb').read(3) == b'\xef\xbb\xbf'
        nl = '\r\n' if '\r\n' in raw else '\n'
        lines = raw.split(nl)
        cues = []
        for li, line in enumerate(lines):
            m = TS_RE.match(line.strip())
            if m:
                g = m.groups()
                text = lines[li + 1] if li + 1 < len(lines) else ''
                cues.append({'li': li, 'startSec': to_sec(*g[0:4]), 'endSec': to_sec(*g[4:8]), 'tail': g[8], 'text': text})
        stats[module]['files'] += 1; stats[module]['cuesBefore'] += len(cues); stats[module]['cuesAfter'] += len(cues)
        orig_end = [c['endSec'] for c in cues]
        if fix_timing(cues, module):
            for c, oe in zip(cues, orig_end):
                if abs(c['endSec'] - oe) > 1e-9:
                    lines[c['li']] = fmt(c['startSec']) + ' --> ' + fmt(c['endSec']) + c['tail']
            files_changed += 1
            if not DRY:
                with open(path, 'w', encoding='utf-8-sig' if bom else 'utf-8', newline='') as f: f.write(nl.join(lines))
    stats[module]['filesChanged'] = files_changed

def two_speaker_audit():
    hits = collections.Counter()
    for path in glob.glob(os.path.join(PUB, 'shows', '*.srt')):
        for line in open(path, encoding='utf-8-sig'):
            if re.search(r'[.?!]\s+[-–—]\s+\S', line) and not re.search(r'[\u4e00-\u9fff]', line): hits['shows'] += 1
    for pat, mod in (('englishpod/lessons/*.json', 'englishpodDialogue'), ('american-english/lessons/*.json', 'laiShixiong')):
        for path in glob.glob(os.path.join(PUB, pat)):
            for c in json.load(open(path, encoding='utf-8')).get('cues', []):
                if re.search(r'[.?!]\s+[-–—]\s+\S|\b[A-Z][a-z]+:\s.*\b[A-Z][a-z]+:\s', c['text']): hits[mod] += 1
    return dict(hits)

def main():
    process_json('podcast-data/cues/*.json', 'podcast', list_key=None)
    process_json('englishpod/podcasts/*.json', 'englishpodPodcast')
    process_json('englishpod/lessons/*.json', 'englishpodDialogue', text_fix=True)
    process_json('american-english/lessons/*.json', 'laiShixiong', text_fix=True)
    process_json('novel-data/chapters/*/*.json', 'novel')
    process_srt('shows')
    report = {'dryRun': DRY, 'rules': {'guardSec': GUARD, 'maxTrimSec': MAX_TRIM, 'minCueSec': MIN_DUR},
              'stats': {k: dict(v) for k, v in stats.items()}, 'twoSpeakerInlineTurns': two_speaker_audit(),
              'examples': dict(examples)}
    json.dump(report, open(os.path.join(ROOT, 'scripts', 'data', 'course-fix-report.dry-run.json' if DRY else 'course-fix-report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps(report['stats'], ensure_ascii=False, indent=1))
    print(json.dumps(report['twoSpeakerInlineTurns']))

if __name__ == '__main__':
    main()
