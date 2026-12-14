"""Deterministic Oxford 3000 / Oxford Phrases -> thematic category classifier."""
from __future__ import annotations

import re
from typing import Iterable

OXFORD_SOURCES = frozenset(
    {"oxford-a1", "oxford-a2", "oxford-b1", "oxford-b2", "oxford-phrases"}
)

# (category_id, weight, regex) — 先命中高权重规则；同分时列表靠前的优先
TEXT_RULES: list[tuple[str, int, re.Pattern]] = []
_PHRASE_RULES: list[tuple[str, int, re.Pattern]] = []

def _compile_rules(rows: Iterable[tuple[str, int, str]]) -> list[tuple[str, int, re.Pattern]]:
    out = []
    for cat, w, pat in rows:
        out.append((cat, w, re.compile(pat, re.I)))
    return out


# 释义 / 例句 / 单词 合并匹配
_TEXT_RAW = [
    # —— 人物 · 身体 · 健康 ——
    ("body-parts", 12, r"\b(ankle|wrist|elbow|knee|shoulder|thigh|calf|hip|forehead|cheek|jaw|chin|lip|tooth|teeth|tongue|throat|lung|kidney|liver|bone|muscle|skin|blood|vein|nerve)\b"),
    ("body-parts", 10, r"\b(hand|foot|feet|finger|toe|head|face|eye|ear|nose|mouth|arm|leg|neck|back|chest|stomach|heart|brain)\b"),
    ("body-parts", 8, r"\b(body part|anatomy|bodily|human body)\b"),
    ("people-family", 10, r"\b(mother|father|parent|child|son|daughter|sibling|brother|sister|husband|wife|spouse|family|relative|grand|cousin|nephew|niece|baby|infant|teenager|adult|man|woman|boy|girl|friend|neighbor|neighbour)\b"),
    ("people-family", 7, r"\b(marriage|wedding|divorce|kinship)\b"),
    ("jobs", 11, r"\b(doctor|nurse|teacher|student|driver|farmer|chef|cook|waiter|lawyer|judge|police|soldier|engineer|scientist|artist|writer|journalist|reporter|actor|singer|manager|director|president|minister|secretary|assistant|employee|employer|worker|staff)\b"),
    ("jobs", 9, r"\b(occupation|profession|career|job|workplace|colleague)\b"),
    ("jobs", 8, r"\b(er|ist|ian)\b.*\b(person|someone)\b|\b(actor|pilot|mechanic|plumber|electrician|architect|accountant|dentist|surgeon|pharmacist)\b"),
    ("personal-info", 9, r"\b(passport|identity|id card|nationality|citizenship|address|phone number|email address|date of birth|age|gender)\b"),
    ("personal-care", 9, r"\b(shampoo|soap|toothbrush|toothpaste|razor|makeup|cosmetic|perfume|lotion|moisturizer|hygiene|groom)\b"),
    ("healthcare-items", 11, r"\b(hospital|clinic|medicine|medical|surgery|symptom|disease|illness|infection|vaccine|prescription|pharmacy|ambulance|therapy|patient|diagnos)\b"),
    ("healthcare-items", 9, r"\b(pain|injury|wound|fever|flu|cold|cancer|virus|bacteria|mental health|depression|anxiety)\b"),
    ("people-descriptions", 8, r"\b(personalit|character trait|behavio|attitude|confident|shy|polite|rude|intelligent|stupid|lazy|hardworking)\b"),
    # —— 家居 · 饮食 · 购物 ——
    ("home-rooms", 10, r"\b(bedroom|bathroom|kitchen|living room|dining room|garage|balcony|hallway|stairs|roof|basement|attic|furniture|sofa|couch|mattress|cupboard|wardrobe)\b"),
    ("household-items", 9, r"\b(towel|blanket|pillow|sheet|lamp|mirror|curtain|carpet|rug|bin|trash|laundry|vacuum|broom|mop)\b"),
    ("kitchen-items", 10, r"\b(pot|pan|kettle|oven|microwave|fridge|refrigerator|freezer|knife|fork|spoon|plate|bowl|cup|mug|utensil|blender|toaster)\b"),
    ("food-items", 11, r"\b(apple|banana|orange|bread|rice|meat|beef|pork|chicken|fish|egg|cheese|butter|sugar|salt|pepper|vegetable|fruit|potato|tomato|onion|carrot|wheat|grain|meal|breakfast|lunch|dinner|snack|recipe|ingredient)\b"),
    ("food-items", 8, r"\b(food|edible|cuisine|dish|nutrition|calorie)\b"),
    ("drinks-dining", 9, r"\b(coffee|tea|juice|milk|water|beer|wine|whisky|whiskey|beverage|drink|soda|cola)\b"),
    ("restaurant", 9, r"\b(restaurant|cafe|menu|waiter|tip|dining out|takeaway|takeout)\b"),
    ("money-shopping", 10, r"\b(price|cost|pay|payment|cash|credit card|debit|discount|shop|store|mall|supermarket|market|purchase|buy|sell|customer|receipt|tax|currency|dollar|euro|pound|afford|budget|income|salary|wage|profit|loss|invest|stock|bank|loan|debt|wealth|economy|financial)\b"),
    ("clothes", 10, r"\b(shirt|trousers|pants|jeans|dress|skirt|jacket|coat|sweater|hoodie|sock|shoe|boot|hat|cap|glove|scarf|belt|tie|underwear|swimsuit|uniform|fabric|textile|wear\b.*\bclothes)\b"),
    ("objects-parts", 8, r"\b(component|part of|handle|button|switch|lid|cover|container|package|box|bag)\b"),
    # —— 出行 · 城镇 · 自然 ——
    ("transport", 11, r"\b(car|bus|train|plane|aircraft|boat|ship|bicycle|bike|motorbike|taxi|truck|vehicle|metro|subway|railway|highway|traffic|parking|fuel|petrol|gasoline|airport|flight|pilot|passenger|ticket|fare)\b"),
    ("travel-facilities", 9, r"\b(hotel|hostel|reservation|booking|luggage|passport control|customs|border|platform|gate|departure|arrival)\b"),
    ("town-places", 10, r"\b(city|town|village|street|road|building|shop|library|museum|cinema|theater|theatre|church|temple|school|university|office|hospital|police station|post office|park|stadium|gallery|mall|pedestrian)\b"),
    ("geography", 10, r"\b(mountain|river|lake|ocean|sea|island|coast|beach|desert|forest|valley|region|continent|country|border|map|geograph)\b"),
    ("nature-weather", 10, r"\b(weather|rain|snow|wind|storm|cloud|sun|temperature|climate|season|spring|summer|autumn|fall|winter|plant|tree|flower|grass|leaf|garden|nature|environment|pollution)\b"),
    ("animals", 11, r"\b(dog|cat|bird|horse|cow|pig|sheep|goat|chicken|duck|fish|animal|pet|wildlife|insect|bee|butterfly|lion|tiger|bear|elephant|monkey|snake|zoo|species|mammal)\b"),
    ("materials", 9, r"\b(wood|metal|steel|iron|gold|silver|plastic|glass|paper|stone|rock|concrete|rubber|leather|cotton|wool|silk|material|substance|fabric)\b"),
    ("celebrations", 9, r"\b(birthday|christmas|festival|holiday|celebrat|party|wedding|anniversary|firework)\b"),
    ("sports-hobbies", 10, r"\b(football|soccer|basketball|tennis|golf|hockey|baseball|cricket|rugby|swim|run|marathon|gym|yoga|hobby|game|sport|player|team|coach|score|championship|match|stadium|exercise)\b"),
    # —— 学习 · 工作 · 科技 ——
    ("school-office", 10, r"\b(school|classroom|student|teacher|university|college|exam|test|homework|lesson|degree|diploma|paper|pen|pencil|notebook|textbook|desk|office|meeting|conference)\b"),
    ("technology", 11, r"\b(computer|software|hardware|internet|website|online|digital|data|database|email|app|smartphone|phone|screen|keyboard|program|code|algorithm|technology|device|robot|artificial intelligence|ai\b|cyber|network|server|download|upload)\b"),
    ("work-business", 10, r"\b(business|company|corporation|industry|market|trade|contract|agreement|negotiat|client|customer|supplier|export|import|brand|advertis|marketing|manager|director|employee|employer|salary|profit|strategy|organiz|committee|election|government|politic|law|legal|court|crime|prison|military|war|peace|security|responsibil)\b"),
    ("tools-measurement", 9, r"\b(tool|hammer|screwdriver|drill|measure|meter|metre|kilogram|gram|litre|liter|inch|mile|degree celsius|temperature scale|unit)\b"),
    ("ideas-concepts", 8, r"\b(concept|idea|theory|principle|method|process|system|structure|relationship|situation|circumstance|context|tradition|culture|society|history|science|research|study|education|knowledge|information|fact|truth|reason|purpose|advantage|disadvantage|opportunity|risk|choice|decision|problem|solution|success|failure|quality|importance|difference|similarity)\b"),
    ("language-learning", 9, r"\b(language|grammar|vocabulary|pronunciation|translation|fluent|phrase|idiom|accent|dialect)\b"),
    # —— 描述 · 情绪 · 状态 ——
    ("feelings", 11, r"\b(happy|sad|angry|afraid|fear|worry|anxious|excited|bored|tired|lonely|love|hate|enjoy|pleasure|pain|stress|emotion|feeling|depress|hope|surprise|shame|proud|jealous|grateful)\b"),
    ("feelings", 8, r"\b(mood|mental|psycholog|feel\b.*\b(emotion|feeling))\b"),
    ("condition-state", 9, r"\b(state|status|condition|available|ready|broken|empty|full|open|closed|clean|dirty|wet|dry|hot|cold|warm|cool|alive|dead|awake|asleep|safe|dangerous)\b"),
    ("size-quality", 9, r"\b(big|small|large|huge|tiny|long|short|wide|narrow|high|low|heavy|light|fast|slow|easy|hard|difficult|simple|complex|strong|weak|beautiful|ugly|nice|good|bad|great|excellent|perfect|normal|strange|usual|special|important|necessary|possible|impossible|likely|obvious|clear|dark|bright|loud|quiet|strict|intense|dramatic)\b"),
    ("food-taste", 8, r"\b(sweet|sour|bitter|salty|spicy|tasty|delicious|flavour|flavor)\b"),
    ("colors-shapes", 10, r"\b(red|blue|green|yellow|black|white|brown|grey|gray|pink|orange|purple|colour|color|shape|circle|square|triangle|round|straight)\b"),
    ("weather-conditions", 9, r"\b(sunny|rainy|cloudy|windy|foggy|humid|dry|stormy|freezing|mild)\b"),
    # —— 时间 · 数量 · 方位 ——
    ("time-day", 9, r"\b(morning|afternoon|evening|night|midnight|noon|dawn|dusk|today|tonight|tomorrow|yesterday)\b"),
    ("week-seasons", 9, r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|weekday|season)\b"),
    ("months-calendar", 9, r"\b(january|february|march|april|may|june|july|august|september|october|november|december|calendar|month|year|date)\b"),
    ("time-frequency", 10, r"\b(always|never|often|sometimes|usually|rarely|frequently|daily|weekly|monthly|already|yet|still|soon|later|before|after|during|while|until|since|ago|recently|immediately|eventually|afterwards)\b"),
    ("order-quantity", 9, r"\b(number|amount|quantity|percent|half|double|triple|pair|dozen|several|enough|plenty|lack|increase|decrease|total|average|maximum|minimum|limit)\b"),
    ("prepositions-place", 10, r"\b(above|below|under|over|beneath|beside|next to|between|among|inside|outside|within|without|behind|in front of)\b"),
    ("prepositions-movement", 10, r"\b(into|onto|through|across|along|towards|toward|away from|up\b|down\b|off\b|out of)\b"),
    ("place-expressions", 8, r"\b(everywhere|somewhere|nowhere|here|there|left|right|north|south|east|west|direction)\b"),
    ("relation-words", 9, r"\b(although|though|however|therefore|because|unless|whether|despite|instead|moreover|furthermore|nevertheless|whereas|meanwhile)\b"),
    # —— 动词动作 ——
    ("daily-routines", 10, r"\b(wake|sleep|brush|shower|bath|breakfast|commute|dress|get up|go to bed)\b"),
    ("body-actions", 10, r"\b(walk|run|jump|sit|stand|lie|bend|stretch|kick|throw|catch|climb|dance|swim|fall|rise|move|turn|nod|shake|wave|hug|kiss|touch|grab|pull|push|lift|carry)\b"),
    ("cooking-actions", 10, r"\b(cook|bake|fry|boil|roast|grill|chop|slice|peel|stir|mix|pour|heat|defrost)\b"),
    ("home-housework", 9, r"\b(clean|wash|wipe|sweep|vacuum|tidy|organize|organise|repair|fix|paint|decorate)\b"),
    ("hands-tasks", 8, r"\b(hold|grip|twist|fold|cut|tape|glue|sew|knit|open|close|lock|unlock)\b"),
    ("communication-verbs", 10, r"\b(say|speak|talk|tell|ask|answer|explain|describe|agree|disagree|suggest|argue|promise|apologise|apologize|introduce|discuss|debate|persuade|complain|reply|whisper|shout|announce|declare|claim|mention|repeat|mean|understand|know|believe|think|remember|forget|learn|teach|study|read|write|listen|hear|see|watch|notice|imagine|wonder|decide|consider)\b"),
    ("digital-actions", 10, r"\b(click|type|scroll|delete|save|copy|paste|login|log in|sign up|stream|post\b|upload|download|search online|back up)\b"),
    ("everyday-actions", 7, r"\b(bring|take|give|get|put|set|keep|leave|stay|start|stop|begin|end|finish|continue|change|happen|occur|exist|become|seem|appear|disappear|include|contain|involve|require|allow|prevent|avoid|cause|create|make|do|use|try|help|need|want|like|prefer|choose|find|lose|win|show|hide|follow|lead|join|share|borrow|lend|pay|spend|save|waste|grow|build|destroy|break|damage|solve|achieve|reach|arrive|return|visit|travel|move)\b"),
]

_PHRASE_RAW = [
    ("travel-phrases", 12, r"\b(get to|arrive|on the way|check in|check out|pick up|drop off|far from|near to|traffic|directions?|turn (left|right))\b"),
    ("meal-shopping-phrases", 11, r"\b(order|menu|pay for|look for|try on|on sale|how much|a bottle of|a cup of|grocery)\b"),
    ("health-phrases", 11, r"\b(feel sick|see a doctor|take medicine|pain in|emergency|first aid)\b"),
    ("social-phrases", 10, r"\b(nice to meet|how are you|thank you|you're welcome|sorry|excuse me|see you|keep in touch|get in touch|hang out)\b"),
    ("time-phrases", 11, r"\b(on time|in time|at the moment|for a while|once in a while|from time to time|by the time|as soon as|in the end|at first|so far|up to now|one day)\b"),
    ("situation-phrases", 10, r"\b(in case|as long as|even if|whether or not|on purpose|by accident|in private|in public|the fact that)\b"),
    ("organising-phrases", 10, r"\b(in addition|on the other hand|as well as|as a result|for example|such as|in other words|first of all|last but not least)\b"),
    ("verb-patterns", 11, r"\b(aim to|able to|used to|going to|have to|ought to|supposed to|be going to|make sb|let sb|allow sb)\b"),
    ("question-patterns", 10, r"\b(how often|how long|how many|how much|what kind of|what if|why don't)\b"),
    ("reference-comparison", 10, r"\b(one another|each other|the same as|compared to|rather than|instead of|as well as)\b"),
    ("reference-quantity", 9, r"\b(a number of|a lot of|plenty of|a bit of|one of the)\b"),
    ("adjective-phrases", 10, r"\b(afraid of|proud of|good at|bad at|interested in|keen on|fond of|tired of|full of|short of)\b"),
    ("everyday-phrases", 8, r"\b(look after|take care of|wait for|talk to|listen to|put away|throw away|pick up|give up|find out|work out|carry on|go on|hold on)\b"),
    ("scene-phrases", 8, r"\b(at home|at school|at work|on holiday|on vacation|free time|after school|before class)\b"),
    ("work-business", 9, r"\b(apply for|deal with|in charge of|set up|take over|in terms of|when it comes to|apply to|case study|accused of|charged with|for the benefit of)\b"),
    ("organising-phrases", 11, r"\b(as a whole|as far as|as for|as if|as much as|as of|as part of|as such|as follows|apart from|after all|and so on|all but|by no means|by means of|due to|based on|according to|in spite of|despite|with regard to|in addition to|on behalf of|for that matter|at the expense of|at this stage|at the time|at some point)\b"),
    ("reference-comparison", 10, r"\b(all over the world|all the way|all the more|all about|one another|each other|black and white|for life|compared with|rather than)\b"),
    ("verb-patterns", 11, r"\b(access to|act as|aimed at|appeal to|apply to|be attributed to|be charged with|be derived from|be entitled to|be meant to|bound to|bring sth about|bring about|come into|consist of|contribute to|decide on|dedicated to|deprive|dispose of|draw attention|engage in|exposure to|fall in love|fall off|come on|be going on|dispose of)\b"),
    ("ideas-concepts", 10, r"\b(climate change|exposure to|contribute to|engage in)\b"),
    ("situation-phrases", 9, r"\b(draw attention|fall in love|for life|for that matter|bad for|good for)\b"),
    ("everyday-phrases", 8, r"\b(get rid of|find out|give up|look for|take part|take place|pay attention)\b"),
    ("scene-phrases", 8, r"\b(all over the world|art gallery)\b"),
    ("adjective-phrases", 9, r"\b(bad for|good for|dedicated to|aimed at|entitled to)\b"),
]

TEXT_RULES = _compile_rules(_TEXT_RAW)
_PHRASE_RULES = _compile_rules(_PHRASE_RAW)

# 单词精确表（多义词优先于宽泛规则）
HEAD_WORD_MAP: dict[str, str] = {
    "ability": "ideas-concepts",
    "advantage": "ideas-concepts",
    "advertise": "work-business",
    "advertisement": "work-business",
    "affect": "ideas-concepts",
    "airline": "transport",
    "alternative": "ideas-concepts",
    "ancient": "ideas-concepts",
    "appearance": "people-descriptions",
    "architect": "jobs",
    "architecture": "school-office",
    "army": "work-business",
    "athlete": "sports-hobbies",
    "audio": "technology",
    "award": "celebrations",
    "background": "ideas-concepts",
    "baseball": "sports-hobbies",
    "behaviour": "people-descriptions",
    "behavior": "people-descriptions",
    "benefit": "ideas-concepts",
    "construct": "everyday-actions",
    "danger": "condition-state",
    "election": "work-business",
    "emerge": "everyday-actions",
    "gang": "people-family",
    "gallery": "town-places",
    "hockey": "sports-hobbies",
    "invest": "money-shopping",
    "mall": "town-places",
    "producer": "work-business",
    "region": "geography",
    "reporter": "jobs",
    "season": "nature-weather",
    "shame": "feelings",
    "stadium": "sports-hobbies",
    "strict": "size-quality",
    "technique": "ideas-concepts",
    "test": "school-office",
    "wealth": "money-shopping",
    "intense": "size-quality",
    "aspect": "ideas-concepts",
    "association": "ideas-concepts",
    "achievement": "ideas-concepts",
    "basis": "ideas-concepts",
    "routine": "daily-routines",
    "leisure": "sports-hobbies",
    "literature": "school-office",
    "psychologist": "jobs",
    "poet": "jobs",
    "critic": "jobs",
    "organizer": "jobs",
    "organiser": "jobs",
    "visitor": "people-family",
    "participant": "people-family",
    "competitor": "sports-hobbies",
    "league": "sports-hobbies",
    "prize": "celebrations",
    "scene": "ideas-concepts",
    "topic": "language-learning",
    "version": "technology",
    "script": "school-office",
    "session": "school-office",
    "edition": "school-office",
    "review": "work-business",
    "protest": "work-business",
    "finance": "money-shopping",
    "supply": "work-business",
    "force": "ideas-concepts",
    "fault": "ideas-concepts",
    "incident": "ideas-concepts",
    "episode": "ideas-concepts",
    "position": "ideas-concepts",
    "style": "ideas-concepts",
    "joke": "social-phrases",
    "luck": "ideas-concepts",
    "heaven": "ideas-concepts",
}

POS_FALLBACK = {
    "v": "everyday-actions",
    "n": "ideas-concepts",
    "adj": "size-quality",
    "adv": "manner-degree",
    "prep": "prepositions-place",
    "conj": "relation-words",
    "pron": "reference-quantity",
    "det": "reference-quantity",
    "num": "order-quantity",
}


def _head_word(word: str) -> str:
    w = re.sub(r"\([^)]*\)", " ", word.lower())
    w = re.sub(r"\b(sth|sb|somebody|something|oneself)\b", " ", w)
    w = re.sub(r"[^a-z'\-\s]", " ", w)
    parts = [p for p in w.split() if p and p not in {"to", "the", "a", "an"}]
    return parts[0] if parts else word.strip().lower()


def _pos_bucket(pos: str) -> str:
    p = (pos or "").lower().replace(".", " ")
    for token in p.split():
        token = token.strip(",")
        if token in POS_FALLBACK:
            return POS_FALLBACK[token]
        if token.startswith("v"):
            return "everyday-actions"
        if token.startswith("n"):
            return "general-nouns"
        if token.startswith("adj"):
            return "size-quality"
        if token.startswith("adv"):
            return "manner-degree"
    return "general-nouns"


def classify_oxford_entry(entry: dict, source_category: str) -> str:
    word = entry.get("word") or ""
    is_phrase = source_category == "oxford-phrases" or bool(re.search(r"\s", word.strip()))
    head = _head_word(word)
    if head in HEAD_WORD_MAP:
        return HEAD_WORD_MAP[head]

    blob = " ".join(
        filter(None, [word, entry.get("pos"), entry.get("definition"), entry.get("sentence")])
    )

    rules = _PHRASE_RULES if is_phrase else TEXT_RULES
    best_cat = ""
    best_score = 0
    for cat, weight, pat in rules:
        if pat.search(blob):
            if weight > best_score:
                best_score = weight
                best_cat = cat
    if best_cat:
        return best_cat

    if is_phrase:
        low = word.lower()
        if re.search(
            r"\b(as |according|due to|based on|in terms|whether|therefore|however|whereas|despite|unless|although)\b",
            low,
        ):
            return "organising-phrases"
        if re.search(r"\bbe\b|\b(sth|sb)\b", low):
            return "verb-patterns"
        return "everyday-phrases"

    return _pos_bucket(entry.get("pos") or "")