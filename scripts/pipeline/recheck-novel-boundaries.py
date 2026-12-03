import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import hashlib,json,subprocess
import numpy as np
from faster_whisper import WhisperModel
from precision_alignment import ROOT,WORK,atomic_json
model=WhisperModel('small',device='cpu',compute_type='int8',cpu_threads=2,local_files_only=True)
# Require spelled-out numbers: do not supply any target transcript to ASR.
suppressed=[i for i in range(model.hf_tokenizer.token_to_id('<|endoftext|>')) if any(c.isdigit() or ord(c)>127 or c=='$' for c in model.hf_tokenizer.decode([i]))]
cases={'vol-5/077-A-Smaller-Order':[(40,50),(126,136)],'vol-5/150-A-Home-of-Their-Own':[(50,64)]}
for chapter,clips in cases.items():
 audio=ROOT/'local-media/novels'/(chapter+'.mp3')
 audio_hash=hashlib.sha256(audio.read_bytes()).hexdigest()
 cache=WORK/'clip-review'/(chapter+'.json')
 if cache.exists():
  old=json.loads(cache.read_text(encoding='utf-8'))
  if old.get('audioSha256')==audio_hash and old.get('method')=='independent-clips-spelled-numbers-v2':
   print('Cached independent clips:',chapter,flush=True)
   continue
 evidence=[]
 for start,end in clips:
  pcm=subprocess.check_output(['ffmpeg','-v','error','-ss',str(start),'-t',str(end-start),'-i',str(audio),'-f','f32le','-ac','1','-ar','16000','-'])
  segments,_=model.transcribe(np.frombuffer(pcm,dtype=np.float32),language='en',beam_size=5,word_timestamps=True,vad_filter=False,condition_on_previous_text=False,suppress_tokens=[-1]+suppressed)
  words=[dict(word=w.word,start=round(w.start+start,3),end=round(w.end+start,3),probability=w.probability) for s in segments for w in s.words or []]
  evidence.append(dict(clipStart=start,clipEnd=end,words=words))
 payload=dict(audioSha256=audio_hash,model='small',method='independent-clips-spelled-numbers-v2',clips=evidence)
 atomic_json(WORK/'clip-review'/(chapter+'.json'),payload)
 print(json.dumps(dict(chapter=chapter,**payload),ensure_ascii=False),flush=True)
