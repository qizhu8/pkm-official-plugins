import sys,os,json,re,time,numpy as np,sherpa_onnx as so
sys.argv=['x','none']; src=open('asr.py').read().split("t0=time.time()")[0]; exec(src.replace("name=sys.argv[1]","name='rt'"))
from scipy.signal import resample_poly
R='models/'
S=[('zh','今天下午三点你有一个会，在七楼的会议室。'),('zh','我找到了两篇相关的笔记，第一篇讲的是检索的方法。'),('zh','这件事需要你在屏幕上点一下，我不能替你决定。'),('zh','昨天的实验已经跑完了，准确率提高了两个百分点。'),('zh','王教授的论文我读过了，重点是长文本的检索。'),('zh','明天上海有雨，气温大约十五度，记得带伞。'),('zh','重庆分行的银行账户还没有更新。'),('zh','我建议先休息一会儿，然后再继续讨论这个问题。'),
('en','You have a meeting at three this afternoon in the room on the seventh floor.'),('en','I found two notes about this and the first one explains the method.'),('en','This needs your click on the screen because I cannot decide it for you.'),('en','The experiment finished yesterday and accuracy went up by two points.'),('en','Kubernetes restarted the container twice because it ran out of memory.'),('en','Priya and Giovanni will review the quarterly budget on Wednesday.'),('en','I suggest we take a short break and then continue the discussion.'),('en','The Bayesian optimizer converged after about forty iterations.'),
('mixed','这个 plugin 的 test 已经跑完了。'),('mixed','我建议先把 readme 更新一下，然后再发 pull request。'),('mixed','你的 work item 还在 review，owner 是 David。'),('mixed','用 Python 写一个 script，把 data 上传到 server。'),('mixed','这个 bug 是因为 cache 没有清理，我已经 fix 了。'),('mixed','下周的 meeting 改到 Friday，记得更新 calendar。'),('mixed','我们用 transformer 做 embedding，然后存到 database。'),('mixed','Kubernetes 的 deployment 失败了，请看一下 log。')]
def mk(m): return so.OfflineTts(so.OfflineTtsConfig(model=m,max_num_sentences=1))
def K(sid): 
    d=R+'kokoro-multi-lang-v1_1/'; t=mk(so.OfflineTtsModelConfig(kokoro=so.OfflineTtsKokoroModelConfig(model=d+'model.onnx',voices=d+'voices.bin',tokens=d+'tokens.txt',data_dir=d+'espeak-ng-data',lexicon=d+'lexicon-us-en.txt,'+d+'lexicon-zh.txt'),num_threads=4)); return lambda x:t.generate(x,sid=sid)
def Me():
    d=R+'vits-melo-tts-zh_en/'; t=mk(so.OfflineTtsModelConfig(vits=so.OfflineTtsVitsModelConfig(model=d+'model.onnx',lexicon=d+'lexicon.txt',tokens=d+'tokens.txt'),num_threads=4)); return lambda x:t.generate(x)
def Ma():
    d=R+'matcha-icefall-zh-en/'; t=mk(so.OfflineTtsModelConfig(matcha=so.OfflineTtsMatchaModelConfig(acoustic_model=d+'model-steps-3.onnx',vocoder=R+'vocos-16khz-univ.onnx',lexicon=d+'lexicon.txt',tokens=d+'tokens.txt',data_dir=d+'espeak-ng-data'),num_threads=4)); return lambda x:t.generate(x)
d=R+'sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/'; q=so.OfflineRecognizer.from_qwen3_asr(conv_frontend=d+'conv_frontend.onnx',encoder=d+'encoder.int8.onnx',decoder=d+'decoder.int8.onnx',tokenizer=d+'tokenizer',num_threads=4)
d=R+'sherpa-onnx-x-asr-zipformer-transducer-zh-en-punct-int8-2026-06-03/'; xr=so.OfflineRecognizer.from_transducer(d+'encoder-epoch-99-avg-1.int8.onnx',d+'decoder-epoch-99-avg-1.onnx',d+'joiner-epoch-99-avg-1.int8.onnx',d+'tokens.txt',num_threads=4)
def asr(r,x): s=r.create_stream(); s.accept_waveform(16000,x); r.decode_stream(s); return s.result.text
for n,f in (('matcha',Ma()),('melo',Me()),('kokoro sid3',K(3)),('kokoro sid58',K(58))):
    e={};show=[]
    for l,x in S:
        a=f(x); w=np.array(a.samples,dtype='float32'); w=resample_poly(w,16000,a.sample_rate).astype('float32') if a.sample_rate!=16000 else w
        for rn,r in (('qwen3',q),('xasr',xr)):
            h=asr(r,w); A,B=norm(x,l),norm(h,l); k=(rn,l); c=e.setdefault(k,[0,0]); c[0]+=ed(A,B); c[1]+=len(A)
            if ed(A,B)>1 and rn=='qwen3': show.append((x,h))
    print(n,{f'{k[0]}/{k[1]}':f'{100*v[0]/v[1]:.1f}%' for k,v in e.items()}); [print('    ',*s,sep=' | ') for s in show]
