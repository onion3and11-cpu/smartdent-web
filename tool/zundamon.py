"""用官方 Voiceger（voiceger_v2）錄製兒童台詞。每句錄完用語音辨識聽一遍，不像就重錄，留最好的一次。
用法：python zundamon.py <voiceger 路徑> <分組編號> <總組數>"""
import json,os,random,sys
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.abspath(sys.argv[1]); SHARD,TOTAL=int(sys.argv[2]),int(sys.argv[3]); OUT=os.getcwd()
G=os.path.join(ROOT,'GPT-SoVITS'); P=os.path.join(G,'GPT_SoVITS','pretrained_models')
GPT=os.path.join(G,'GPT_weights_v2','zudamon_style_1-e15.ckpt'); SOV=os.path.join(G,'SoVITS_weights_v2','zudamon_style_1_e8_s96.pth')
os.environ.update(gpt_path=GPT,sovits_path=SOV,bert_path=os.path.join(P,'chinese-roberta-wwm-ext-large'),cnhubert_base_path=os.path.join(P,'chinese-hubert-base'),is_half='False',version='v2')
sys.argv=sys.argv[:1]; sys.path[:0]=[HERE,G,os.path.join(G,'GPT_SoVITS')]
os.chdir(G)
import numpy as np, torch
from opencc import OpenCC
from polish import Ear,close,save
from AR.modules.activation import MhaPatched
from GPT_SoVITS.inference_webui import change_gpt_weights,change_sovits_weights,get_tts_wav
REF_TEXT='私はいつもミネラルウォーターを持ち歩いています。'
REF={'':'01_ref_emoNormal026.wav','gentle':'02_ref_emoAma026.wav'}
t2s=OpenCC('t2s')
spoken=lambda t: t2s.convert(t.replace(' ','').replace('·','，'))
lines=json.load(open(os.path.join(HERE,'lines.json'),encoding='utf8'))['zundamon']
limit=int(os.environ.get('SD_LIMIT') or 0)
if limit: lines=lines[:limit]
lines=[l for l in lines if not os.path.exists(os.path.join(OUT,'out','voice','zundamon',l['id']+'.mp3'))][SHARD::TOTAL]; ear=Ear(); rep=[]
with MhaPatched():
    change_gpt_weights(gpt_path=GPT); change_sovits_weights(sovits_path=SOV)
    for n,l in enumerate(lines):
        ref=os.path.join(ROOT,'reference',REF.get(l['tone'],REF[''])); best=None; size=len(l['text'])
        for turn in range(int(os.environ.get('SD_TURNS') or 6)):
            seed=int(os.environ.get('SD_SEED') or 1000)+turn*7919; random.seed(seed); np.random.seed(seed); torch.manual_seed(seed)
            say=spoken(l['say'])
            if turn%4==3: ref=os.path.join(ROOT,'reference',REF['gentle'])
            else: ref=os.path.join(ROOT,'reference',REF.get(l['tone'],REF['']))
            if size<=8 and turn%3: say='，'+say if turn%3==2 else say.rstrip('。')+'！'
            try: sr,a=list(get_tts_wav(ref_wav_path=ref,prompt_text=REF_TEXT,prompt_language='Japanese',text=say,text_language='Chinese',top_k=15,top_p=.9 if turn%2 else 1,temperature=.7 if turn%2 else .9))[-1]
            except Exception as e: print('ERR',l['text'],repr(e)[:200],flush=True); continue
            a=a.astype(np.float32)/32768; tmp=os.path.join(OUT,'tmp',l['id']+'.mp3'); sec=save(a,sr,tmp); heard=ear.hear(tmp); score=close(l['text'],heard)
            pace=size/max(sec-.2,.1); fit=score-(.25 if pace<1.8 or pace>9.5 else 0)
            if best is None or fit>best[0]: best=(fit,score,sec,heard,turn); os.makedirs(os.path.join(OUT,'voice','zundamon'),exist_ok=True); os.replace(tmp,os.path.join(OUT,'voice','zundamon',l['id']+'.mp3'))
            if best[0]>=(.95 if size<8 else .9): break
        if best is None: raise SystemExit('錄不出來：'+l['text'])
        rep.append(dict(voice='zundamon',id=l['id'],text=l['text'],heard=best[3],score=round(best[1],3),sec=round(best[2],2),turns=best[4]+1))
        print(n+1,'/',len(lines),rep[-1]['score'],l['text'],'→',best[3],flush=True)
os.makedirs(os.path.join(OUT,'report'),exist_ok=True)
json.dump(rep,open(os.path.join(OUT,'report',f'zundamon-{SHARD}.json'),'w',encoding='utf8'),ensure_ascii=False,indent=0)
