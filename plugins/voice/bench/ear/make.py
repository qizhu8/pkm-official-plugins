import json,os,sys,numpy as np,soxr,soundfile as sf
from scipy.signal import resample_poly
from sents import TEST,DEV
from nat import Nat
os.makedirs('wav',exist_ok=True); rng=np.random.default_rng(7)
A='../voice-ear/plugins/voice/assets/'; G='../free-voices/m/gguf/'
Q=['serena','uncle_fu','ryan','vivian','aiden']; V=['vox-m1','vox-f2','vox-m2','vox-f1']
P='bin1/pkm-natural'
def parts(n,voice):
    out=[]
    for i,p in enumerate(TEXT.split('|')):
        r,x=(n.say(p.strip(),'zh' if ZH else 'en',{'seed':'11','voice_id':voice}) if voice in Q else n.say(p.strip(),'',{'seed':'11','retry_badcase':'false'},voice=A+voice+'.wav'))
        x=x.astype('f4')/32768
        if i: out.append(np.zeros(int(16000*.7),'f4'))
        out.append(soxr.resample(x,r,16000))
    return np.concatenate(out)
def level(x,db): return x*10**((db-10*np.log10(np.mean(x[np.abs(x)>.01]**2)+1e-9))/20)
def babble(n):
    # other people far away and a fan
    fl=json.load(open('../voice-data/clips/manifest.json')); b=np.zeros(n,'f4')
    for c in rng.choice([c for c in fl if c['set']!='mixed'],4):
        y,_=sf.read('../voice-data/'+c['wav'],dtype='float32'); y=np.tile(y,n//len(y)+1)[:n]; b+=y/np.sqrt(np.mean(y**2)+1e-9)*.5
    w=np.fft.rfft(rng.standard_normal(n)); f=np.maximum(np.arange(len(w)),20); fan=np.fft.irfft(w/np.sqrt(f),n); return b+fan/np.std(fan)
def room(x):
    n=int(.25*16000); h=rng.standard_normal(n)*np.exp(-np.arange(n)/16000*6.9/.25)*.05; h[0]=1; return np.convolve(x,h)[:len(x)].astype('f4')
def write(name,x): 
    x=np.concatenate([np.zeros(4800),x,np.zeros(4800)]); sf.write(f'wav/{name}.wav',np.clip(x,-1,1),16000,subtype='PCM_16')
def stretch(x,f,w=512,h=256,k=160):
    out=np.zeros(int(len(x)/f)+w*2); win=np.hanning(w); norm=np.zeros_like(out); at=0; prev=0
    for o in range(0,len(out)-w,h):
        t=int(o*f)
        if o:
            want=x[prev+h:prev+h+w]; lo=max(0,t-k); c=x[lo:t+k+w]
            if len(c)<w or len(want)<w: break
            t=lo+int(np.argmax(np.correlate(c,want,'valid')))
        if t+w>len(x): break
        out[o:o+w]+=x[t:t+w]*win; norm[o:o+w]+=win; prev=t; at=o+w
    return (out[:at]/np.maximum(norm[:at],1e-3)).astype('f4')
man=[]
jobs=[('T',i,s) for i,s in enumerate(TEST)]+[('D',i,s) for i,s in enumerate(DEV)]
for eng,voices in (('qwen',Q),('vox',V)):
    n=Nat(P,'qwen3_tts' if eng=='qwen' else 'voxcpm2',G+('Qwen3-TTS-12Hz-1.7B-CustomVoice-GGUF/qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf' if eng=='qwen' else 'VoxCPM2-GGUF/voxcpm2-q8_0.gguf'))
    for k,i,s in jobs:
        TEXT=s[0]; ZH=any('\u4e00'<=c<='\u9fff' for c in TEXT); v=voices[i%len(voices)]
        # Each sentence by both engines: one of the two clean, the other fast (1.2) in a room with noise.
        hard=(i+(eng=='vox'))%2==1; x=parts(n,v)
        if hard:
            x=stretch(x,1.2)
        x=level(x,-24)
        if hard: b=babble(len(x)); x=room(x); x=x+b/np.std(b)*10**((-24-12)/20)
        name=f'{k}{i:02d}-{"b" if hard else "a"}-{v}'; write(name,x); man.append(dict(id=name,set='test' if k=='T' else 'dev',n=i,wav=f'wav/{name}.wav',ref=s[1],terms=s[2],nums=s[3],voice=v,hard=hard,dur=len(x)/16000)); print(name,round(len(x)/16000,1),flush=True)
    n.close()
json.dump(man,open('manifest.json','w'),ensure_ascii=False,indent=0)
