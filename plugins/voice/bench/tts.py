import sys,time,os,json,re,resource,numpy as np,soundfile as sf,sherpa_onnx as so
name=sys.argv[1]; TH=int(os.environ.get('TH','4')); R='models/'
TXT=[('zh','好的，我看一下。'),('zh','今天下午三点你有一个会，在七楼的会议室。'),('zh','我找到了两篇相关的笔记，第一篇讲的是检索的方法，第二篇是上个月的实验结果。'),
('en','Sure, let me check.'),('en','You have a meeting at three this afternoon, in the room on the seventh floor.'),('en','I found two notes about this. The first one explains the method, and the second one has the results from last month.'),
('mixed','这个 plugin 的 test 已经跑完了。'),('mixed','我建议先把 README 更新一下，然后再发 pull request。'),('mixed','你的 Work Item 还在 review，owner 是 David，预计 Friday 可以 merge。')]
sid=0; t=time.time()
def O(m): 
    c=so.OfflineTtsConfig(model=m,max_num_sentences=1); return so.OfflineTts(c)
if name.startswith('kokoro'):
    d=R+('kokoro-int8-multi-lang-v1_1/' if 'int8' in name else 'kokoro-multi-lang-v1_1/'); f='model.int8.onnx' if 'int8' in name else 'model.onnx'; sid=int(os.environ.get('SID','3'))
    tts=O(so.OfflineTtsModelConfig(kokoro=so.OfflineTtsKokoroModelConfig(model=d+f,voices=d+'voices.bin',tokens=d+'tokens.txt',data_dir=d+'espeak-ng-data',lexicon=d+'lexicon-us-en.txt,'+d+'lexicon-zh.txt'),num_threads=TH))
elif name.startswith('melo'):
    d=R+'vits-melo-tts-zh_en/'; f='model.int8.onnx' if 'int8' in name else 'model.onnx'
    tts=O(so.OfflineTtsModelConfig(vits=so.OfflineTtsVitsModelConfig(model=d+f,lexicon=d+'lexicon.txt',tokens=d+'tokens.txt',dict_dir=d+'dict' if os.path.isdir(d+'dict') else ''),num_threads=TH))
elif name.startswith('matcha'):
    d=R+'matcha-icefall-zh-en/'
    tts=O(so.OfflineTtsModelConfig(matcha=so.OfflineTtsMatchaModelConfig(acoustic_model=d+'model-steps-3.onnx',vocoder=R+'vocos-16khz-univ.onnx',lexicon=d+'lexicon.txt',tokens=d+'tokens.txt',data_dir=d+'espeak-ng-data'),num_threads=TH))
load=time.time()-t; tts.generate('你好。',sid=sid); os.makedirs('tts-out',exist_ok=True)
c0=time.process_time(); rows=[]
for i,(l,x) in enumerate(TXT):
    ts=[]
    for _ in range(3): t=time.time(); a=tts.generate(x,sid=sid,speed=1.0); ts.append(time.time()-t)
    s=np.array(a.samples); sf.write(f'tts-out/{name}-{i}.wav',s,a.sample_rate); rows.append((l,x,sorted(ts)[1],len(s)/a.sample_rate))
cpu=(time.process_time()-c0)/3/sum(r[3] for r in rows)
# round trip with an independent recogniser
del tts
rss=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024
json.dump(rows,open(f'out-tts-{name}.json','w'),ensure_ascii=False)
print(f"{name:14s} load {load:4.1f}s | first(short 1 sentence) zh {rows[0][2]*1000:.0f} en {rows[3][2]*1000:.0f} ms | normal zh {rows[1][2]*1000:.0f} en {rows[4][2]*1000:.0f} mix {rows[7][2]*1000:.0f} ms | RTF {sum(r[2] for r in rows)/sum(r[3] for r in rows):.3f} cpu {cpu:.2f} | peakRSS {rss:.0f}MB | sr {a.sample_rate}",flush=True)
