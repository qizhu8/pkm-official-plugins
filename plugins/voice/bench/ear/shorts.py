"""Short answers (yes, no, other remarks) by several voices, clean, with noise and fast: shorts.py makes them, shortr2.py reads them. DESIGN.md, A yes is one syllable."""
import os,json,numpy as np,soxr,soundfile as sf
os.environ['VKDEV']='0'
from nat import Nat
rng=np.random.default_rng(5)
YZ="是。|是的。|对。|对的。|好。|好的。|好啊。|可以。|行。|没问题。|确认。|发吧。|发送吧。|好的，发吧。|对，发吧。|可以发。|可以发送。|是的，发送。|好的，发送。|嗯，好的。|嗯，发吧。|要。|要的。|发送。|发。|要发送。|发出去。|都发。|开始吧。|没错。|嗯，对。|好，发送。|对对对。|好好好。|可以，发吧。|行，发吧。".split('|')
NZ="不。|不要。|不用。|不用了。|不发。|别发。|不要发。|不要发送。|先别发。|取消。|算了。|停。|停下。|停一下。|等一下。|不是。|不对。|等等。|先不要。|不行。|别，先别发。|不要，取消。".split('|')
YE="Yes.|Yes, please.|Yes, send it.|Send it.|Send.|Yeah.|Yep.|Sure.|Okay.|Go ahead.|Do it.|Correct.|That's right.|Yes, go ahead.".split('|')
NE="No.|Nope.|No, thanks.|Don't.|Don't send it.|Stop.|Cancel.|Never mind.|Not now.|Wait.|No, stop.|Stop it.".split('|')
OZ="什么？|谁？|再说一遍。|改成十二。|发给谁？|今天天气不错。|你在干嘛？|稍微改一下。|第三个。|另外一个。|没听清。|哈哈。|发给开发那个。|等我想想再告诉你。".split('|')
P=[(t,'yes','zh') for t in YZ]+[(t,'no','zh') for t in NZ]+[(t,'yes','en') for t in YE]+[(t,'no','en') for t in NE]+[(t,'other','zh') for t in OZ]
V=['serena','vivian','uncle_fu','ryan','aiden','dylan','eric']
t=Nat('nat2/pkm-natural','qwen3_tts','parts/qwen3tts-1.7b-q8-2026-12-24/model.gguf')
pool=[c for c in json.load(open('../voice-data/clips/manifest.json')) if c['set']!='mixed']
def bab(n):
    b=np.zeros(n,'f4')
    for c in rng.choice(pool,4):
        y,_=sf.read('../voice-data/'+c['wav'],dtype='float32'); y=np.tile(y,n//len(y)+1)[:n]; b+=y/np.sqrt(np.mean(y**2)+1e-9)*.5
    w=np.fft.rfft(rng.standard_normal(n)); f=np.maximum(np.arange(len(w)),20); fan=np.fft.irfft(w/np.sqrt(f),n); return b+fan/np.std(fan)
def room(x):
    n=4000; h=rng.standard_normal(n)*np.exp(-np.arange(n)/16000*6.9/.25)*.05; h[0]=1; return np.convolve(x,h)[:len(x)].astype('f4')
man=[]
for i,(p,k,l) in enumerate(P):
    for j in (0,1):
        v=V[(i*2+j*3)%7]; r,x=t.say(p,l,{'seed':str(3+j),'voice_id':v}); x=soxr.resample(x.astype('f4')/32768,r,16000)
        on=np.where(np.abs(x)>.015)[0]; x=x[max(0,on[0]-800):on[-1]+1600] if len(on) else x
        g=x/np.sqrt(np.mean(x[np.abs(x)>.01]**2)+1e-9)*.06
        for c in ('clean','noise','quick'):
            y=g
            if c=='quick': y=soxr.resample(g,16000*1.0,16000/1.18)  # faster and a little higher
            y=np.concatenate([np.zeros(4800,'f4'),y,np.zeros(8000,'f4')])
            if c!='clean': y=room(y); b=bab(len(y)); y=y+b/np.std(b)*.06*10**(-(8 if c=='noise' else 15)/20)
            n=f'short/{i:03d}{"ab"[j]}-{c}.wav'; sf.write(n,np.clip(y,-1,1),16000,subtype='PCM_16'); man.append(dict(id=n,ref=p,kind=k,lang=l,cond=c,voice=v))
t.close()
# pieces of other people's speech, no answers
for i in range(150):
    c=pool[rng.integers(len(pool))]; x,_=sf.read('../voice-data/'+c['wav'],dtype='float32'); n=int(16000*rng.uniform(.4,1.5)); a=rng.integers(0,max(1,len(x)-n)); y=np.concatenate([np.zeros(3000,'f4'),x[a:a+n],np.zeros(6000,'f4')]); f=f'short/p{i:03d}.wav'; sf.write(f,y,16000,subtype='PCM_16'); man.append(dict(id=f,ref='',kind='piece',lang=c['set'],cond='piece',voice='people'))
json.dump(man,open('shorts.json','w'),ensure_ascii=False)
print(len(P),len(man))
