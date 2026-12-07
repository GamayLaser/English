"""Merge everyday-sentences (1,500) and family-sentences (8,365) into one unified, deduplicated sentences category."""
import collections
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
PUB_VOCAB = ROOT / "public" / "vocab-data"

EVERYDAY_TOPIC_MAP = {
    "Home & Daily Routines": "日常起居与作息",
    "Time & Plans": "日常起居与作息",
    "Food & Dining": "餐饮与厨房",
    "Greetings & Politeness": "社交与日常礼貌",
    "Introductions & Chat": "社交与日常礼貌",
    "Replies & Polite Refusals": "社交与日常礼貌",
    "Help, Requests & Boundaries": "社交与日常礼貌",
    "Feelings & Support": "情绪与鼓励沟通",
    "Opinions & Discussion": "情绪与鼓励沟通",
    "Understanding & Learning": "学习与校园",
    "Weather & Outdoors": "休闲游戏与户外",
    "Shopping & Everyday Services": "购物与消费",
    "Online Shopping & Delivery": "购物与消费",
    "Money & Banking": "购物与消费",
    "Airports & Flights": "出行与旅行",
    "Hotels & Accommodation": "出行与旅行",
    "Travel & Directions": "出行与旅行",
    "Health & Appointments": "健康与安全",
    "Emergencies & Personal Safety": "健康与安全",
    "Public Places & Personal Safety": "健康与安全",
    "Work & Collaboration": "工作与商务沟通",
    "Phone & Messages": "工作与商务沟通",
    "Professional Messages": "工作与商务沟通",
    "Internet & Devices": "工作与商务沟通",
    "Beauty Equipment Selection": "工作与商务沟通",
    "Customer Discovery": "工作与商务沟通",
    "Device Troubleshooting & Support": "工作与商务沟通",
    "Installation & Operator Training": "工作与商务沟通",
    "Orders & Payment": "工作与商务沟通",
    "Quotes & Product Options": "工作与商务沟通",
    "Shipping & Documents": "工作与商务沟通",
    "Trade After-sales": "工作与商务沟通",
}

FAMILY_RULES = [
    (re.compile(r"起床|睡|刷牙|洗臉|洗澡|穿衣|換衣|廁所|尿|大便|早安|晚安|賴床|作息|頭髮|梳|鏡子"), "日常起居与作息"),
    (re.compile(r"吃|飯|早餐|午餐|晚餐|點心|零食|水果|喝|水|牛奶|飲料|菜|湯|廚房|碗|筷|匙|餓|飽|口渴|餐廳|點餐"), "餐饮与厨房"),
    (re.compile(r"打掃|收拾|整理|家務|掃地|拖地|洗碗|洗衣|垃圾|房間|客廳|沙發|門|窗|燈|冷氣|家電|玩具收"), "居家与家务"),
    (re.compile(r"打招呼|道謝|謝謝|對不起|道歉|禮貌|拜訪|客人|朋友|介紹|請問|幫忙|借|還"), "社交与日常礼貌"),
    (re.compile(r"開心|生氣|哭|難過|怕|鼓勵|稱讚|誇|加油|抱|愛|想念|情緒|脾氣|安撫|乖|棒"), "情绪与鼓励沟通"),
    (re.compile(r"上學|學校|老師|同學|作業|功課|讀書|看書|寫字|英文|數學|考試|書包|幼稚園|畫畫|上色|故事"), "学习与校园"),
    (re.compile(r"玩|遊戲|公園|溜滑梯|秋千|球|運動|騎車|游泳|電視|手機|平板|音樂|唱歌|動物|寵物|天氣|雨|雪|風|太陽|週末|節|聖誕|新年|中秋|生日"), "休闲游戏与户外"),
    (re.compile(r"買|逛街|超市|商店|錢|付|結帳|挑選|便宜|貴"), "购物与消费"),
    (re.compile(r"車|公車|捷運|火車|飛機|走路|過馬路|紅綠燈|出門|回家|旅行|旅遊|海邊|動物園"), "出行与旅行"),
    (re.compile(r"生病|發燒|咳嗽|感冒|藥|醫生|醫院|看病|痛|受傷|流血|小心|危險|安全"), "健康与安全"),
]


def map_family_topic(raw: str) -> str:
    for pat, label in FAMILY_RULES:
        if pat.search(raw):
            return label
    return "家庭与日常对话"


def norm_sentence(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())


def main():
    fam = json.loads((PUB_VOCAB / "categories" / "family-sentences.json").read_text(encoding="utf-8"))
    ev = json.loads((PUB_VOCAB / "categories" / "everyday-sentences.json").read_text(encoding="utf-8"))

    seen: set[str] = set()
    merged: list[dict] = []

    # Family sentences first so real MP3 audio entries take precedence on duplicates
    for item in fam:
        key = norm_sentence(item.get("word", ""))
        if not key or key in seen:
            continue
        seen.add(key)
        raw_topic = re.sub(r"^Ch\d+-\d+\s*", "", item.get("topic") or "").strip()
        merged.append({
            **item,
            "category": "sentences",
            "entryType": "sentence",
            "definition": raw_topic or item.get("definition", ""),
            "topic": map_family_topic(raw_topic),
        })

    for item in ev:
        key = norm_sentence(item.get("word", ""))
        if not key or key in seen:
            continue
        seen.add(key)
        raw_topic = (item.get("topic") or "").strip()
        merged.append({
            **item,
            "category": "sentences",
            "entryType": "sentence",
            "topic": EVERYDAY_TOPIC_MAP.get(raw_topic, "社交与日常礼貌"),
        })

    out_file = PUB_VOCAB / "categories" / "sentences.json"
    out_file.write_text(json.dumps(merged, ensure_ascii=False), encoding="utf-8")

    idx_path = PUB_VOCAB / "index.json"
    idx = json.loads(idx_path.read_text(encoding="utf-8"))
    idx = [c for c in idx if c.get("group") != "sentence"]
    idx.insert(0, {
        "id": "sentences",
        "nameEn": "Everyday & Family Sentences",
        "nameZh": "实用情境句子",
        "icon": "message-circle",
        "description": "精选日常与家庭高频实用句，部分配备真人原声",
        "group": "sentence",
        "count": len(merged),
    })
    idx_path.write_text(json.dumps(idx, ensure_ascii=False), encoding="utf-8")

    counts = collections.Counter(x["topic"] for x in merged)
    print(f"Merged sentences: {len(merged)} (deduped {len(fam) + len(ev) - len(merged)})")
    print("Categories:", dict(counts.most_common()))


if __name__ == "__main__":
    main()
