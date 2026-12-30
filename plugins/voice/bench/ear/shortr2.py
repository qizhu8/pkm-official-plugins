import os,json,time,numpy as np,soundfile as sf
os.environ['VKDEV']='0'
from nat import Nat
man=json.load(open('shorts.json')); out=json.load(open('res/shorts.json'))
q=Nat('nat2/pkm-natural','qwen3_asr','parts/qwen3asr-1.7b-q8-2026-12-24/model.gguf','asr')
W='发送、发吧、都发、可以发、是、是的、对、没错、好、好的、行、可以、确认、要、开始、不、不要、不用、不发、别发、先别发、取消、算了、停、停下、等一下、等等、不对、yes、no、send it、okay、stop、cancel、don\'t、wait'
for k,ctx in {'c':f'用户很短的回答，同意或者不同意。可能出现的词：{W}。','d':f'可能出现的词：{W}。'}.items():
    t=time.time()
    for c in man: out[c['id']][k]=q.hear((sf.read(c['id'],dtype='int16')[0]),ctx,{'language':'zh'})[0]
    print(k,round((time.time()-t)*1000/len(man)),'ms')
q.close(); json.dump(out,open('res/shorts.json','w'),ensure_ascii=False)
