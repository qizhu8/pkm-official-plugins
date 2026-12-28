import json,sys,time,re,os,resource,threading,psutil,numpy as np,soundfile as sf
from num2words import num2words; import cn2an, zhconv
name=sys.argv[1]; TH=int(os.environ.get('TH','4')); M=json.load(open('clips/manifest.json')); M=M[::int(os.environ.get('STEP','1'))]; import sherpa_onnx as so
R='models/'
def load(p): d,_=sf.read(p,dtype='float32'); return d
FILL=set('呃嗯啊哦呀吧呢嘛哈诶哎唉um uh er mm hmm ah eh oh'.replace('um','').strip()) 
def norm(t,lang):
    t=re.sub(r'<\|.*?\|>','',t); t=re.sub(r'(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])','',t); t=zhconv.convert(t,'zh-cn').lower()
    t=re.sub(r'(?<=\d),(?=\d{3})','',t).replace('%',' percent ' if lang=='en' else '%')
    def n(m):
        x=m.group(0)
        try: return ' '+num2words(float(x) if '.' in x else int(x)).replace('-',' ').replace(',','')+' ' if lang=='en' else cn2an.an2cn(x)
        except Exception: return x
    t=re.sub(r'\d+(\.\d+)?',n,t); t=t.replace("'",'').replace('’','')
    toks=re.findall(r'[\u4e00-\u9fff]|[a-z]+',t)
    return [x for x in toks if x not in set('呃嗯啊哦呀诶哎唉') and x not in ('um','uh','er','mm','hmm','ah','eh','oh')]
def ed(a,b):
    p=list(range(len(b)+1))
    for i,x in enumerate(a,1):
        q=[i]
        for j,y in enumerate(b,1): q.append(min(p[j]+1,q[-1]+1,p[j-1]+(x!=y)))
        p=q
    return p[-1]
t0=time.time(); stream=False
if name=='sensevoice':
    d=R+'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/'; r=so.OfflineRecognizer.from_sense_voice(d+'model.int8.onnx',d+'tokens.txt',num_threads=TH,use_itn=True)
elif name=='xasr':
    d=R+'sherpa-onnx-x-asr-zipformer-transducer-zh-en-punct-int8-2026-06-03/'; r=so.OfflineRecognizer.from_transducer(d+'encoder-epoch-99-avg-1.int8.onnx',d+'decoder-epoch-99-avg-1.onnx',d+'joiner-epoch-99-avg-1.int8.onnx',d+'tokens.txt',num_threads=TH)
elif name=='qwen3':
    d=R+'sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/'; r=so.OfflineRecognizer.from_qwen3_asr(conv_frontend=d+'conv_frontend.onnx',encoder=d+'encoder.int8.onnx',decoder=d+'decoder.int8.onnx',tokenizer=d+'tokenizer',num_threads=TH)
elif name=='xasr-stream':
    d=R+'xasr-stream/deployment/models/chunk-480ms-model/'; q='.int8' if os.path.exists(d+'encoder-480ms.int8.onnx') else ''; stream=True
    r=so.OnlineRecognizer.from_transducer(tokens=d+'tokens.txt',encoder=d+f'encoder-480ms{q}.onnx',decoder=d+'decoder-480ms.onnx',joiner=d+'joiner-480ms.onnx',num_threads=TH)
elif name=='paraformer-stream':
    d=R+'sherpa-onnx-streaming-paraformer-bilingual-zh-en/'; stream=True
    r=so.OnlineRecognizer.from_paraformer(tokens=d+'tokens.txt',encoder=d+'encoder.int8.onnx',decoder=d+'decoder.int8.onnx',num_threads=TH)
elif name.startswith('wcpp-'):
    from pywhispercpp.model import Model; w=Model(f'ggml/ggml-{name[5:]}.bin',n_threads=TH,print_progress=False,print_realtime=False,redirect_whispercpp_logs_to=None)
elif name.startswith('fw-'):
    from faster_whisper import WhisperModel; w=WhisperModel(name[3:],device='cpu',compute_type='int8',cpu_threads=TH)
def run(x):
    if name.startswith('wcpp-'): return ''.join(s.text for s in w.transcribe(x,language='auto',single_segment=True,no_context=True))
    if name.startswith('fw-'): return ''.join(s.text for s in w.transcribe(x,beam_size=1,without_timestamps=True,condition_on_previous_text=False)[0])
    if not stream: s=r.create_stream(); s.accept_waveform(16000,x); r.decode_stream(s); return s.result.text
    s=r.create_stream(); global tail
    for i in range(0,len(x),1600):
        s.accept_waveform(16000,x[i:i+1600])
        while r.is_ready(s): r.decode_stream(s)
    t=time.time(); s.accept_waveform(16000,np.zeros(int(16000*0.8),dtype='float32')); s.input_finished()
    while r.is_ready(s): r.decode_stream(s)
    tail=time.time()-t; return r.get_result(s) if isinstance(r.get_result(s),str) else r.get_result(s).text
run(load(M[0]['wav'])); loadt=time.time()-t0
out={};cpu0=time.process_time()
res=[]
for m in M:
    x=load(m['wav']); t=time.time(); c=time.process_time(); h=run(x); dt=time.time()-t; c=time.process_time()-c
    a,b=norm(m['ref'],m['set']),norm(h,m['set']); res.append((m['set'],ed(a,b),len(a),dt,m['dur'],h,tail if stream else dt,c))
json.dump([(r[0],r[5],m['ref']) for r,m in zip(res,M)],open(f'out-asr-{name}.json','w'),ensure_ascii=False,indent=0)
line=[f'{name:18s} load {loadt:5.1f}s']
for s in ('zh','en','mixed'):
    x=[r for r in res if r[0]==s]; line.append(f'{s} err {100*sum(r[1] for r in x)/sum(r[2] for r in x):5.1f}%')
l=sorted(r[6] for r in res); short=sorted(r[6] for r in res if r[4]<6)
line.append(f'after-end p50 {l[len(l)//2]*1000:.0f} p90 {l[int(len(l)*.9)]*1000:.0f} ms (<6s clips p50 {short[len(short)//2]*1000:.0f}) RTF {sum(r[3] for r in res)/sum(r[4] for r in res):.3f} cpu-s/audio-s {sum(r[7] for r in res)/sum(r[4] for r in res):.2f} peakRSS {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024:.0f}MB')
print(' | '.join(line),flush=True)
