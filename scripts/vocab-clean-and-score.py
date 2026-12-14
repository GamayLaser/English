#!/usr/bin/env python3
"""Cadence 词库清洗：去重、重新分类、100 分制难度评分（纯本地、确定性、可重复运行）。

用法：python3 scripts/vocab-clean-and-score.py [--rebuild-frequency]
- 词频表 scripts/data/word-zipf.json 由站内课程语料（播客/EnglishPod/赖世雄/小说/影视字幕）统计得到，
  默认复用已提交的表保证结果可复现；--rebuild-frequency 才会重新统计。
- 报告写入 scripts/data/vocab-clean-report.json。
"""
import glob, json, math, os, re, sys, unicodedata, collections

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
from oxford_theme_classify import OXFORD_SOURCES, classify_oxford_entry

VD = os.path.join(ROOT, 'public', 'vocab-data')
DATA = os.path.join(ROOT, 'scripts', 'data')
ZIPF_FILE = os.path.join(DATA, 'word-zipf.json')
CHAPTER_ZH = json.load(open(os.path.join(DATA, 'sentence-chapter-zh.json'), encoding='utf-8'))

WORD_RE = re.compile(r"[a-z]+(?:'[a-z]+)?")

def tokens(s):
    s = unicodedata.normalize('NFKC', s or '').lower().replace('\u2019', "'").replace('\u2018', "'")
    return WORD_RE.findall(s)

# ---------- 词频 ----------
def build_frequency():
    counter = collections.Counter()
    pub = os.path.join(ROOT, 'public')
    def add(text):
        counter.update(tokens(text))
    for f in glob.glob(os.path.join(pub, 'podcast-data/cues/*.json')):
        for c in json.load(open(f, encoding='utf-8')): add(c.get('text'))
    for pat in ['englishpod/podcasts/*.json', 'englishpod/lessons/*.json', 'american-english/lessons/*.json', 'novel-data/chapters/*/*.json']:
        for f in glob.glob(os.path.join(pub, pat)):
            for c in json.load(open(f, encoding='utf-8')).get('cues', []) or []: add(c.get('text'))
    for f in glob.glob(os.path.join(pub, 'shows/*.srt')):
        for line in open(f, encoding='utf-8-sig'):
            if re.search(r'[A-Za-z]', line) and not re.search(r'[\u4e00-\u9fff]', line) and '-->' not in line: add(line)
    total = sum(counter.values())
    out = {w: round(math.log10(n / total * 1e6) + 3, 2) for w, n in counter.most_common(40000) if n >= 2}
    os.makedirs(DATA, exist_ok=True)
    json.dump(out, open(ZIPF_FILE, 'w', encoding='utf-8'), separators=(',', ':'), sort_keys=True)
    return out

ZIPF = build_frequency() if ('--rebuild-frequency' in sys.argv or not os.path.exists(ZIPF_FILE)) else json.load(open(ZIPF_FILE, encoding='utf-8'))

CEFR_BY_CATEGORY = {'oxford-a1': 'A1', 'oxford-a2': 'A2', 'oxford-b1': 'B1', 'oxford-b2': 'B2'}
CEFR_SCORE = {'A1': 12, 'A2': 30, 'B1': 50, 'B2': 68}
SPECIALIST = re.compile(r'^(beauty|trade)-')
AFFIX = re.compile(r'(tion|sion|ment|ness|ity|ous|ive|ize|ise|ance|ence|able|ible|ical|ology|ure)$')
PREFIX = re.compile(r'^(un|dis|mis|pre|re|over|under|inter|trans|micro|anti|non)')
FUNCTION = set('a an the to of in on at for and or but is are am be was were do does did i you he she it we they my your his her its our their me him us them this that these those with by from as not no yes so up out off'.split())

def syllables(w):
    w = w.lower()
    groups = re.findall(r'[aeiouy]+', w)
    n = len(groups)
    if w.endswith('e') and not w.endswith(('le', 'ee')) and n > 1: n -= 1
    return max(1, n)

def zipf_of(w):
    if w in ZIPF: return ZIPF[w]
    # 屈折变化回退到词干
    for suf, rep in (("'s", ''), ('ies', 'y'), ('es', ''), ('s', ''), ('ed', ''), ('ed', 'e'), ('ing', ''), ('ing', 'e'), ('er', ''), ('est', ''), ('ly', '')):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            base = w[: len(w) - len(suf)] + rep
            if base in ZIPF: return ZIPF[base] - 0.3
    return 1.2

def clamp(x):
    return int(max(1, min(100, round(x))))

def word_score(w, category=None, entry=None):
    w = w.lower()
    z = zipf_of(w)
    freq = (7.0 - z) / 5.2 * 100          # zipf 7 -> 0, zipf 1.8 -> 100
    s = 0.7 * freq
    s += max(0, len(w) - 6) * 2.0
    s += max(0, syllables(w) - 2) * 4.0
    if AFFIX.search(w) and len(w) > 6: s += 4
    if PREFIX.search(w) and len(w) > 6: s += 2
    cefr = (entry or {}).get('cefrLevel') or CEFR_BY_CATEGORY.get(category or '')
    if cefr: s = 0.5 * s + 0.5 * CEFR_SCORE[cefr]
    if category and SPECIALIST.match(category): s += 10
    return clamp(s)

def phrase_score(text, category=None, pos='', entry=None):
    toks = tokens(text)
    content = [t for t in toks if t not in FUNCTION] or toks or ['x']
    ws = [word_score(t, entry=entry) for t in content]
    s = 0.55 * (sum(ws) / len(ws)) + 0.3 * max(ws) + max(0, len(toks) - 2) * 2.5
    if re.search(r'phr|idiom', pos or '', re.I): s += 5   # 短语动词/习语的语义不透明度
    if category and SPECIALIST.match(category): s += 8
    return clamp(s)

CLAUSE = re.compile(r"\b(which|who|whom|whose|that|because|although|though|while|whereas|unless|whether|if|when|since|so that|in order to)\b", re.I)

def sentence_score(text):
    toks = tokens(text)
    if not toks: return 1
    content = [t for t in toks if t not in FUNCTION] or toks
    ws = sorted(word_score(t) for t in content)
    avg = sum(ws) / len(ws)
    top = ws[-1]
    n = len(toks)
    s = 0.45 * avg + 0.3 * top + min(42, n * 2.8)
    s += 5 * len(CLAUSE.findall(text)) + 2 * len(re.findall(r'[,;:]', text))
    return clamp(s - 10)

def band(score):
    if score <= 25: return '入门'
    if score <= 50: return '基础'
    if score <= 75: return '进阶'
    return '高阶'

# ---------- 分类体系 ----------
THEMES = [
    ('actions', '日常动作 · 动词', ['daily-routines', 'body-actions', 'everyday-actions', 'hands-tasks', 'home-housework', 'cooking-actions', 'communication-verbs', 'digital-actions', 'core-verbs', 'verb-combinations']),
    ('scene-phrases', '情景短语 · 常用句型', ['travel-phrases', 'everyday-phrases', 'scene-phrases', 'meal-shopping-phrases', 'social-phrases', 'health-phrases', 'time-phrases', 'situation-phrases', 'verb-patterns', 'organising-phrases', 'question-patterns', 'reference-comparison', 'reference-quantity']),
    ('people', '人物 · 身体 · 健康', ['body-parts', 'people-family', 'people-descriptions', 'jobs', 'personal-info', 'personal-care', 'healthcare-items']),
    ('home-food', '家居 · 饮食 · 购物', ['home-rooms', 'household-items', 'kitchen-items', 'objects-parts', 'food-items', 'drinks-dining', 'restaurant', 'money-shopping', 'clothes']),
    ('places', '出行 · 城镇 · 自然', ['town-places', 'transport', 'travel-facilities', 'geography', 'nature-weather', 'animals', 'materials', 'celebrations', 'sports-hobbies']),
    ('describe', '描述 · 情绪 · 状态', ['feelings', 'condition-state', 'size-quality', 'food-taste', 'colors-shapes', 'weather-conditions', 'adjective-phrases', 'manner-degree']),
    ('time-space', '时间 · 数量 · 方位', ['time-day', 'week-seasons', 'months-calendar', 'time-frequency', 'order-quantity', 'prepositions-place', 'prepositions-movement', 'place-expressions', 'relation-words']),
    ('study-work', '学习 · 工作 · 科技', ['school-office', 'language-learning', 'work-business', 'technology', 'tools-measurement', 'ideas-concepts', 'general-nouns']),
    ('trade', '行业专项 · 外贸', ['trade-sales', 'trade-orders', 'trade-shipping', 'trade-quality', 'trade-phrases']),
    ('beauty', '行业专项 · 美容仪器', ['beauty-devices', 'beauty-skin', 'beauty-components', 'beauty-parameters', 'beauty-phrases', 'beauty-applications', 'beauty-hair', 'beauty-body', 'beauty-facial', 'beauty-consultation']),
]
# 过碎或重叠的分类并入更清晰的上级分类（条目 id 不变，只改 category 字段）
MERGE_CATEGORIES = {'linking-adverbs': 'time-frequency'}
GROUP_FIX = {}

SCENES = ['高频口语', '晨间起居', '睡前夜间', '饮食用餐', '家务整理', '购物消费', '外出交通', '学习校园', '游戏运动', '节日天气', '情绪性格', '管教安全', '健康身体', '社交问候', '育儿成长', '工作商务']
# 情景句子：按原书章节标题（繁体）确定性归类，顺序即优先级
SCENE_RULES = [
    ('高频口语', r'最常使用|^父母$|叮嚀|嘮叨|爸爸的解釋|無所事事|^找東西$|^要東西$|^認同$'),
    ('育儿成长', r'懷孕|預產期|寶寶|出生|雙胞胎|餵牛奶|換尿布|抱／背|牙牙|翻身|^坐$|爬行|長牙|走路|副食品|排便訓練|奶瓶|舔手指|嬰兒|性別|男孩／女孩|弟弟妹妹|吃醋|哄在哭'),
    ('健康身体', r'健康|疼痛|痛的時候|累的|摔倒|割到|流鼻血|感冒|發燒|牙齒|傳染|蟲咬|醫院|吃藥|疲勞|對身體好|有害的食物'),
    ('学习校园', r'英文|幼稚園|學校|上學|校車|作業|書包|才藝|家教|數學|科學|社會|體育|朗讀|閱讀|講故事|故事情節|單字|登場人物|DVD|班級|老師|座位|課|遲到|考試|成績|得獎|競賽|家長|畢業|教室|寫字|拿鉛筆|^顏色$|^數字$|^圖形$|^大小$|^身體$|動物／植物|^日期$|^星期$|^時間$|^季節$|^位置$|^職業$|^學習$|升級|觀摩|郊遊|同班|收集貼紙|伙食|校慶'),
    ('购物消费', r'超市|零用錢|買東西'),
    ('管教安全', r'說謊|拖拉|頑皮|吵鬧|頂嘴|沒禮貌|鬧彆扭|處罰|和解|指出錯誤|教訓|告誡|危險|不要碰|塗鴉|陌生人|很髒|打人|坐姿|不專心|吵架|霸凌|不公平|表示討厭|再多玩|放回原位|吃飯禮儀|禮節'),
    ('情绪性格', r'高興|期待|傷心|心煩|生氣|驚嚇|害怕|擔心|性格|意志|喜歡|外表|外貌|身材|臉部|髮型|個頭|體重|稱讚|鼓勵|愛你|紓解壓力|稱呼|安慰'),
    ('社交问候', r'打招呼|自我介紹|介紹|感謝|恭喜|道歉|朋友|電話|手機|簡訊|信|年齡|名字'),
    ('睡前夜间', r'睡|洗澡|洗頭|擦乳液|日記|下班'),
    ('晨间起居', r'起床|洗臉|刷牙|廁所|衣服|梳頭|穿鞋|催促|上班|尿尿|大便|便祕|放屁|鼻屎|嗝|噴嚏|呵欠|指甲|洗手|早晨|電梯'),
    ('饮食用餐', r'餐|吃|點心|肚子餓|洗菜|剪／切|加熱|塗抹|盛在|食物'),
    ('家务整理', r'吸塵器|掃地|整理|打掃|洗碗|晾|燙|花草|修東西|房間|跑腿|剪刀'),
    ('游戏运动', r'玩|遊戲|躲貓貓|剪刀石頭布|捉|扮家家酒|畫畫|上色|美術|摺紙|黏土|積木|遊樂|球|跳繩|腳踏車|直排輪|體操|唱歌|CD|電視|照相|貼紙|運動會|休息時間'),
    ('节日天气', r'節|過年|生日|週末|休假|假日|休息日|放假|教會|教堂|寺廟|天|風和日麗|沙塵暴|計畫'),
    ('外出交通', r'馬路|車|地鐵|公園|爬山|海邊|游泳池|公廁|銀行|消防|警察|電影院|書店|圖書館|美容室|桑拿|博物館|回家|接小孩|晚回家'),
]
OLD_TOPIC_TO_SCENE = {
    '家庭与日常对话': '高频口语', '休闲游戏与户外': '游戏运动', '学习与校园': '学习校园', '日常起居与作息': '晨间起居',
    '社交与日常礼貌': '社交问候', '工作与商务沟通': '工作商务', '餐饮与厨房': '饮食用餐', '出行与旅行': '外出交通',
    '情绪与鼓励沟通': '情绪性格', '健康与安全': '健康身体', '购物与消费': '购物消费', '居家与家务': '家务整理',
}

def scene_for(e):
    if e['id'].startswith('family-'):
        title = e.get('definition', '')
        for scene, pat in SCENE_RULES:
            if re.search(pat, title): return scene
        return '高频口语'
    t = e.get('topic', '')
    return t if t in SCENES else OLD_TOPIC_TO_SCENE.get(t, '高频口语')

# ---------- 去重 ----------
def norm_key(text):
    s = unicodedata.normalize('NFKC', text or '').lower()
    s = s.replace('\u2019', "'").replace('\u2018', "'").replace('\u201c', '"').replace('\u201d', '"')
    question = s.strip().endswith('?')          # 问句与陈述句含义不同（如 Okay? / Okay.），不合并
    s = re.sub(r"[^\w\s']+", ' ', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s + ('?' if question else '')

def richness(e):
    return (1 if e.get('audioUrl') else 0, len(e.get('sentenceZh') or ''), len(e.get('context') or []), len(json.dumps(e, ensure_ascii=False)))

def merge_into(keep, other):
    legacy = list(dict.fromkeys((keep.get('legacyIds') or []) + [other['id']] + (other.get('legacyIds') or [])))
    keep['legacyIds'] = [x for x in legacy if x != keep['id']]
    aliases = list(dict.fromkeys((keep.get('aliases') or []) + ([other['word']] if other['word'] != keep['word'] else []) + (other.get('aliases') or [])))
    if aliases: keep['aliases'] = aliases
    for k, v in other.items():
        if k not in keep or keep[k] in (None, '', []):
            keep[k] = v

def main():
    index = json.load(open(os.path.join(VD, 'index.json'), encoding='utf-8'))
    cats = {c['id']: json.load(open(os.path.join(VD, 'categories', c['id'] + '.json'), encoding='utf-8')) for c in index}
    report = {'before': {}, 'after': {}}
    def mode(e):
        if e.get('entryType') == 'sentence': return 'sentence'
        return 'phrase' if re.search(r'\s', e['word'].strip()) else 'word'
    allE = [e for L in cats.values() for e in L]
    report['before'] = dict(collections.Counter(mode(e) for e in allE), categories=len(index))
    report['before']['sentenceTopics'] = dict(collections.Counter(e.get('topic') for e in cats['sentences']))

    # 0) 牛津分级词条并入主题分类（保留 cefrLevel 供难度评分）
    oxford_moves = collections.Counter()
    for oid in list(OXFORD_SOURCES):
        if oid not in cats:
            continue
        for e in cats.pop(oid):
            lvl = CEFR_BY_CATEGORY.get(oid)
            if lvl:
                e['cefrLevel'] = lvl
            new_cat = classify_oxford_entry(e, oid)
            e['category'] = new_cat
            oxford_moves[new_cat] += 1
            cats.setdefault(new_cat, []).append(e)
        index = [c for c in index if c['id'] != oid]
        p = os.path.join(VD, 'categories', oid + '.json')
        if os.path.exists(p):
            os.remove(p)
    report['oxfordReassign'] = dict(oxford_moves)

    # 1) 合并过碎分类
    for src, dst in MERGE_CATEGORIES.items():
        if src in cats:
            for e in cats[src]: e['category'] = dst
            cats[dst].extend(cats.pop(src))
            index = [c for c in index if c['id'] != src]
            p = os.path.join(VD, 'categories', src + '.json')
            if os.path.exists(p): os.remove(p)

    # 2) 去重：单词/词组按 (规范化文本, 词性, 释义) 完全一致才视为重复；同形异义（cook v./n.）保留
    removed = collections.Counter(); homographs = 0; dup_examples = []
    seen = {}
    for cid, L in cats.items():
        kept = []
        for e in L:
            m = mode(e)
            if m == 'sentence':
                key = (m, norm_key(e['word']))
            else:
                key = (m, norm_key(e['word']), re.sub(r'\W', '', (e.get('pos') or '').lower()), norm_key(e.get('definition')))
            if key in seen:
                keep = seen[key]
                a, b = (keep, e) if richness(keep) >= richness(e) else (e, keep)
                if a is e:   # 新条目更完整：原地替换
                    merge_into(e, keep)
                    for L2 in cats.values():
                        for i, x in enumerate(L2):
                            if x is keep: L2[i] = e
                    seen[key] = e
                else:
                    merge_into(keep, e)
                removed[m] += 1
                if len(dup_examples) < 40: dup_examples.append([keep['word'], e['word']])
                if a is e: kept_e = None
                continue
            seen[key] = e
            kept.append(e)
        cats[cid] = kept
    # 统计同形异义（保留）
    by_text = collections.Counter((mode(e), norm_key(e['word'])) for L in cats.values() for e in L if mode(e) != 'sentence')
    homographs = sum(1 for v in by_text.values() if v > 1)

    # 3) 情景句子重新分场景
    for e in cats['sentences']:
        e['topic'] = scene_for(e)
        if e['id'].startswith('family-') and e.get('definition') in CHAPTER_ZH:
            e['subtopic'] = CHAPTER_ZH[e['definition']]

    # 4) 难度评分
    for cid, L in cats.items():
        for e in L:
            m = mode(e)
            if m == 'sentence': s = sentence_score(e['word'])
            elif m == 'phrase': s = phrase_score(e['word'], cid, e.get('pos', ''), e)
            else: s = word_score(e['word'], cid, e)
            e['difficultyScore'] = s
            e['difficultyBand'] = band(s)

    # 5) 索引与分类元数据
    theme_of = {}
    for order, (tid, label, ids) in enumerate(THEMES):
        for pos, cid in enumerate(ids): theme_of[cid] = (tid, label, order * 100 + pos)
    for c in index:
        L = cats[c['id']]
        c['count'] = len(L)
        if c['group'] == 'sentence':
            c['theme'], c['themeLabel'], c['themeOrder'] = 'sentences', '情景句子', 0
            c['scenes'] = [s for s in SCENES if any(e['topic'] == s for e in L)]
        else:
            if c['id'] not in theme_of: raise SystemExit('分类未归入主题: ' + c['id'])
            c['theme'], c['themeLabel'], c['themeOrder'] = theme_of[c['id']]
            c['group'] = GROUP_FIX.get(c['id'], c['group'])
        cnt = collections.Counter(mode(e) for e in L)
        c['wordCount'], c['phraseCount'], c['sentenceCount'] = cnt.get('word', 0), cnt.get('phrase', 0), cnt.get('sentence', 0)
        c['difficultyAvg'] = round(sum(e['difficultyScore'] for e in L) / len(L)) if L else 0
    index.sort(key=lambda c: c['themeOrder'])

    for cid, L in cats.items():
        with open(os.path.join(VD, 'categories', cid + '.json'), 'w', encoding='utf-8') as f:
            json.dump(L, f, ensure_ascii=False, indent=None if cid != 'sentences' else None)
    json.dump(index, open(os.path.join(VD, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False)

    allE = [e for L in cats.values() for e in L]
    report['after'] = dict(collections.Counter(mode(e) for e in allE), categories=len(index))
    report['after']['sentenceTopics'] = dict(collections.Counter(e['topic'] for e in cats['sentences']))
    report['removedDuplicates'] = dict(removed)
    report['homographsKept'] = homographs
    report['duplicateExamples'] = dup_examples
    report['mergedCategories'] = MERGE_CATEGORIES
    dist = {}
    for m in ('word', 'phrase', 'sentence'):
        xs = [e['difficultyScore'] for e in allE if mode(e) == m]
        dist[m] = {b: sum(1 for e in allE if mode(e) == m and e['difficultyBand'] == b) for b in ('入门', '基础', '进阶', '高阶')}
        dist[m]['mean'] = round(sum(xs) / len(xs), 1)
    report['difficulty'] = dist
    json.dump(report, open(os.path.join(DATA, 'vocab-clean-report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in report.items() if k != 'duplicateExamples'}, ensure_ascii=False))

if __name__ == '__main__':
    main()
