"""Update ONLY books 5/6; preserve all other volumes and source paragraphs."""
import hashlib
import json
from pathlib import Path
import re
import shutil

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'public/novel-data'
index = json.loads((DATA/'index.json').read_text(encoding='utf-8'))
summary = []
for num, folder, name in [(5,'第五卷','Book Five · Our Own Home'), (6,'第六卷','Book Six')]:
    vol = f'vol-{num}'
    sources = sorted((ROOT.parent / folder).glob('*.md'))
    assert len(sources) == 150, (vol,len(sources))
    chapters = []
    changed = 0
    for source in sources:
        text = source.read_text(encoding='utf-8-sig').replace('\r\n','\n')
        title = re.search(r'^##\s+(.+)$',text,re.M)[1]
        assert '<!-- STORY_START -->' in text and '<!-- STORY_END -->' in text
        story, guide = text.split('<!-- STORY_START -->',1)[1].split('<!-- STORY_END -->',1)
        story, guide = story.strip(), guide.strip()
        file = DATA/'chapters'/vol/(source.stem+'.json')
        old = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {}
        chapter_id = f'{vol}/{source.stem}'
        data = dict(id=chapter_id, volumeId=vol, title=title,
                    wordCount=len(re.findall(r"[A-Za-z]+(?:['’-][A-Za-z]+)*",story)),story=story,studyGuide=guide)
        if old.get('story') != story:
            changed += 1
        elif old.get('alignment', '').startswith('ctc-wav2vec2-'):
            data = {**old, **data}
        file.parent.mkdir(parents=True,exist_ok=True)
        file.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        audio = list(source.parent.glob(source.stem+'-*-0.85.mp3'))
        assert len(audio) == 1, (source, audio)
        dest = ROOT/'local-media/novels'/vol/(source.stem+'.mp3')
        dest.parent.mkdir(parents=True,exist_ok=True)
        if not dest.exists() or hashlib.sha256(dest.read_bytes()).digest() != hashlib.sha256(audio[0].read_bytes()).digest():
            shutil.copyfile(audio[0],dest)
        chapters.append(dict(id=chapter_id,file=f'{vol}/{source.stem}.json',title=title,wordCount=data['wordCount']))
    meta = dict(id=vol,name=name,chapters=chapters)
    (DATA/'volumes'/f'{vol}.json').write_text(json.dumps(meta,ensure_ascii=False),encoding='utf-8')
    entry = dict(id=vol,name=name,file=f'volumes/{vol}.json',chapterCount=len(chapters))
    existing = next((i for i,v in enumerate(index['volumes']) if v['id']==vol),None)
    if existing is None:
        index['volumes'].append(entry)
    else:
        index['volumes'][existing] = entry
    summary.append(dict(volume=vol,chapters=len(chapters),updatedStories=changed))
(DATA/'index.json').write_text(json.dumps(index,ensure_ascii=False),encoding='utf-8')
print(json.dumps(summary))
