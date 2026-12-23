"""把原始錄音修剪、調整音量並轉成 mp3；同時用語音辨識檢查有沒有唸錯。"""
import json,os,re,subprocess,sys,tempfile
import numpy as np, soundfile as sf
from pypinyin import lazy_pinyin

def plain(s): return re.sub(r'[^\u4e00-\u9fff0-9A-Za-z]','',s)
DIG=dict(zip('0123456789','零一二三四五六七八九'))
def number(m):
    n=int(m.group())
    if n<10: return DIG[str(n)]
    if n<100: return ('' if n<20 else DIG[str(n//10)])+'十'+('' if n%10==0 else DIG[str(n%10)])
    return ''.join(DIG[c] for c in m.group())
def sound(s): return lazy_pinyin(re.sub(r'\d+',number,plain(s)))
def close(a,b):
    a,b=sound(a),sound(b)
    if not a: return 0.0
    d=list(range(len(b)+1))
    for i,x in enumerate(a,1):
        prev,d[0]=d[0],i
        for j,y in enumerate(b,1): prev,d[j]=d[j],min(d[j]+1,d[j-1]+1,prev+(x!=y))
    return max(0.0,1-d[-1]/max(len(a),len(b)))

class Ear:
    def __init__(self):
        from faster_whisper import WhisperModel
        self.m=WhisperModel('small',device='cpu',compute_type='int8')
    def hear(self,path):
        seg,_=self.m.transcribe(path,language='zh',beam_size=3,condition_on_previous_text=False)
        return ''.join(s.text for s in seg)

def trim(a,sr):
    a=a.astype(np.float32)
    if a.ndim>1: a=a.mean(1)
    w=max(1,int(sr*.01)); n=len(a)//w
    if n<3: return a
    e=np.sqrt((a[:n*w].reshape(n,w)**2).mean(1)+1e-12); on=np.where(e>max(e.max()*.02,.0015))[0]
    if not len(on): return a
    s=max(0,on[0]*w-int(sr*.04)); t=min(len(a),(on[-1]+1)*w+int(sr*.09)); a=a[s:t].copy()
    f=int(sr*.008); a[:f]*=np.linspace(0,1,f); a[-f:]*=np.linspace(1,0,f)
    return a
def level(a,sr):
    w=int(sr*.05); n=max(1,len(a)//w); e=np.sqrt((a[:n*w].reshape(n,-1)**2).mean(1)); loud=e[e>e.max()*.2]
    rms=float(np.sqrt((loud**2).mean())) if len(loud) else .1
    g=min(10**(-19/20)/max(rms,1e-4),12); a=a*g; p=np.abs(a).max()
    return np.tanh(a/ .95)*.89 if p>.89 else a
def save(a,sr,out):
    os.makedirs(os.path.dirname(out),exist_ok=True)
    a=level(trim(a,sr),sr); a=np.concatenate([a,np.zeros(int(sr*.12),np.float32)])
    with tempfile.NamedTemporaryFile(suffix='.wav',delete=False) as t: pass
    sf.write(t.name,a,sr)
    subprocess.run(['ffmpeg','-v','error','-y','-i',t.name,'-ac','1','-ar','32000','-b:a','48k','-map_metadata','-1',out],check=True); os.unlink(t.name)
    return len(a)/sr

if __name__=='__main__':
    # Azure：整批修剪、檢查
    lines=json.load(open(os.path.join(os.path.dirname(__file__),'lines.json'),encoding='utf8')); ear=Ear(); rep=[]
    for vid in ('hsiaochen','yunjhe'):
        for l in lines[vid]:
            src=f'raw/{vid}/{l["id"]}.wav'
            if not os.path.exists(src): continue
            a,sr=sf.read(src); out=f'voice/{vid}/{l["id"]}.mp3'; sec=save(a,sr,out); h=ear.hear(out)
            rep.append(dict(voice=vid,id=l['id'],text=l['text'],heard=h,score=round(close(l['text'],h),3),sec=round(sec,2)))
    os.makedirs('report',exist_ok=True); json.dump(rep,open('report/azure.json','w',encoding='utf8'),ensure_ascii=False,indent=0)
    low=[r for r in rep if r['score']<.7]; print(len(rep),'句，需人工確認',len(low))
    for r in low[:60]: print(r['score'],r['text'],'→',r['heard'])
