"""clean.py <model.gguf> <name> <res...> : the clean-up by a small local model, with the guards"""
import json,sys,time,subprocess,urllib.request,os,re
from sents import KNOWN
from score import clips
m,name=sys.argv[1:3]; PORT=48790; L=os.path.abspath('llama/llama-b13793')+'/'; m=os.path.abspath(m)
cpu=os.environ.get('CPU'); ngl='0' if cpu else '99'
U='../free-voices/rt/root/usr/lib/x86_64-linux-gnu'
p=subprocess.Popen([U+'/ld-linux-x86-64.so.2','--library-path',L+':'+U+':/lib/x86_64-linux-gnu',L+'llama-server','-m',m,'--port',str(PORT),'-ngl',ngl,'-c','4096','-np','1','--jinja','--reasoning-budget','0','-t','8',*(['--device','none'] if cpu else [])],stdout=open('tmp/llama.log','w'),stderr=subprocess.STDOUT,cwd=L,env={**os.environ,'GGML_VK_VISIBLE_DEVICES':'1'})
def post(u,d): return json.load(urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{PORT}{u}',json.dumps(d).encode(),{'Content-Type':'application/json'}),timeout=60))
for _ in range(240):
    try: urllib.request.urlopen(f'http://127.0.0.1:{PORT}/health'); break
    except Exception: time.sleep(.5); assert p.poll() is None,open('tmp/llama.log').read()[-800:]
SYS=open(os.environ.get('PROMPT','prompt.txt')).read().replace('{TERMS}','、'.join(KNOWN))
def ask(t):
    t0=time.time(); r=post('/v1/chat/completions',{'messages':[{'role':'system','content':SYS},*SHOT,{'role':'user','content':f'<said>{t}</said>'}],'temperature':0,'max_tokens':min(400,40+3*len(t)),'cache_prompt':True,'chat_template_kwargs':{'enable_thinking':False}})
    return re.sub('</?said>','',r['choices'][0]['message'].get('content') or '').strip(),(time.time()-t0)*1000
SHOT=[x for a,b in json.load(open('shots.json')) for x in ({'role':'user','content':f'<said>{a}</said>'},{'role':'assistant','content':b})]
ask('好。')
gpu=subprocess.check_output(['nvidia-smi','-i','1','--query-gpu=memory.used','--format=csv,noheader,nounits'],text=True).strip()
for f in sys.argv[3:]:
    d=json.load(open(f'res/{f}.json')); keep={c['id'] for c in clips() if c['set'] in ('test','dev','human-mixed') or c['set']=='human-zh'}; d['out']={k:v for k,v in d['out'].items() if k in keep}; T=[]
    for v in d['out'].values():
        if not v['text']: continue
        try: o,ms=ask(v['text'])
        except Exception as e: o,ms='',0; print(e)
        v['raw']=v['text']; v['text']=o; v['ms']=round(ms); T.append(ms)
    T.sort(); print(name,f,'gpu',gpu,'ms',round(T[len(T)//2]),round(T[len(T)*9//10]),flush=True); d['gpuMb']=int(gpu); json.dump(d,open(f'res/{f}~{name}.json','w'),ensure_ascii=False,indent=0)
p.terminate()
