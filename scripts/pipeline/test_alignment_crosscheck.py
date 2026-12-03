import unittest
from alignment_crosscheck import map_words, cached_words, normalize_raw_words, exact_clip_endpoint, ASR_CACHE_VERSION

def words(*items):
    return [dict(text=text,start=i*.3,end=(i+1)*.3) for i,text in enumerate(items)]

class CrosscheckTests(unittest.TestCase):
    def test_clip_requires_unique_complete_independent_sentence(self):
        raw=[dict(word=w,start=i,end=i+.4,probability=.95)
             for i,w in enumerate(['before','the','whole','order','euros','after'])]
        clip=dict(clipStart=0,clipEnd=6,words=raw)
        target=['the','whole','order','euros']
        self.assertEqual(exact_clip_endpoint([clip],target,str.split),
                         dict(start=1,end=4.4,clipStart=0,clipEnd=6))
        self.assertIsNone(exact_clip_endpoint([clip],['the','whole','euros'],str.split))
        self.assertIsNone(exact_clip_endpoint([clip,clip],target,str.split))

    def test_compound_split_preserves_full_independent_word_span(self):
        mapping,variants=map_words(['the','pushchair','does'],words('the','push','chair','does'),[0,0,1])
        self.assertEqual(mapping[1]['start'],.3)
        self.assertAlmostEqual(mapping[1]['end'],.9)
        self.assertEqual(variants[0]['method'],'word-boundary-variant')

    def test_observed_asr_spelling_variants_keep_asr_timestamps(self):
        for source,heard in [('softening','soffing'),('sewing','sowing'),('ronan','ronin'),("hana's","hanna's"),('you',"you've")]:
            mapping,variants=map_words(['before',source,'after'],words('before',heard,'after'),[0,0,0])
            self.assertEqual(mapping[1]['start'],.3)
            self.assertEqual(mapping[1]['end'],.6)
            self.assertEqual(variants[0]['source'],[source])

    def test_missing_or_unrelated_words_remain_unchecked(self):
        mapping,_=map_words(['the','small','box'],words('the','box'),[0,0,0])
        self.assertNotIn(1,mapping)
        mapping,_=map_words(['before','mia','after'],words('before','ronan','after'),[0,0,0])
        self.assertNotIn(1,mapping)

    def test_merge_cannot_cross_sentence_boundary(self):
        mapping,_=map_words(['the','push','chair','moves'],words('the','pushchair','moves'),[0,0,1,1])
        self.assertNotIn(1,mapping)
        self.assertNotIn(2,mapping)

    def test_cache_requires_matching_audio_hash_and_schema(self):
        raw=[dict(word=' €13',start=.3,end=.6,probability=.9)]
        payload=dict(version=ASR_CACHE_VERSION,audioSha256='old',model='small',words=raw)
        self.assertIsNone(cached_words(payload,'new'))
        self.assertEqual(cached_words(payload,'old'),payload['words'])
        self.assertIsNone(cached_words(payload['words'],'old'))
        self.assertIsNone(cached_words({**payload,'version':'old-schema'},'old'))
        self.assertIsNone(cached_words({**payload,'version':'audio-hash-normalized-words-v2'},'old'))
        self.assertIsNone(cached_words({**payload,'model':'medium'},'old'))
        self.assertIsNone(cached_words({**payload,'words':words('hello')},'old'))

    def test_raw_cache_preserves_currency_ordinals_and_retokenizes_on_reuse(self):
        raw=[dict(word=' €13',start=.3,end=.6,probability=.9),
             dict(word=' 13th',start=.6,end=.9,probability=.8)]
        payload=dict(version=ASR_CACHE_VERSION,audioSha256='same',model='small',words=raw)
        self.assertEqual(ASR_CACHE_VERSION,'raw-asr-words-v3')
        cached=cached_words(payload,'same')
        self.assertEqual([w['word'] for w in cached],[' €13',' 13th'])
        before=normalize_raw_words(cached,lambda word: ['old'])
        after=normalize_raw_words(cached,lambda word: ['thirteen','euros'] if '€' in word else ['thirteenth'])
        self.assertEqual([w['text'] for w in before],['old','old'])
        self.assertEqual([w['text'] for w in after],['thirteen','euros','thirteenth'])
        self.assertEqual([(w['start'],w['end']) for w in after],[(.3,.6),(.3,.6),(.6,.9)])
        self.assertEqual(cached,raw)
        self.assertEqual(cached[0]['probability'],.9)

    def test_raw_cache_rejects_malformed_word_records(self):
        raw=dict(word=' hello',start=.3,end=.6,probability=.9)
        payload=dict(version=ASR_CACHE_VERSION,audioSha256='same',model='small',words=[raw])
        for bad in [{k:v for k,v in raw.items() if k!='probability'},
                    {**raw,'word':None},{**raw,'start':'0.3'},
                    {**raw,'end':float('nan')},{**raw,'end':.2}]:
            self.assertIsNone(cached_words({**payload,'words':[bad]},'same'))

if __name__=='__main__':unittest.main()
