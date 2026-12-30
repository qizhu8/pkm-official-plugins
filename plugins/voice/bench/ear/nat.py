"""Talks to pkm-natural: Nat(program, family, model, task).say(text, ...) -> (rate, int16) ; .hear(int16 at 16 kHz, context, options) -> (text, ms)"""
import json,os,struct,subprocess,time,numpy as np
class Nat:
    def __init__(s,program,family,model,task='tts',device=None,session={}):
        env=dict(os.environ); env['GGML_VK_VISIBLE_DEVICES']=os.environ.get('VKDEV','1')
        s.p=subprocess.Popen([program],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=open(os.environ.get('NATLOG','/dev/null'),'w'),env=env); s.n=0
        s.send({'op':'devices'}); s.devices=s.get()[0]['list']
        t=time.time(); s.send({'op':'load','family':family,'model':model,'task':task,'device':device or 0,'threads':4,'session':session,'compiled':os.path.abspath(f'compiled-{family}.bin')}); r=s.get()[0]
        assert r['ev']=='ready',r
        s.load=time.time()-t
    def send(s,m,b=b''):
        j=json.dumps(m,ensure_ascii=False).encode(); s.p.stdin.write(struct.pack('<II',4+len(j)+len(b),len(j))+j+b); s.p.stdin.flush()
    def get(s):
        h=s.p.stdout.read(8); assert len(h)==8,'the program ended'
        n,k=struct.unpack('<II',h); d=s.p.stdout.read(n-4); return json.loads(d[:k]),d[k:]
    def say(s,text,language='zh',options={},voice=None):
        s.n+=1; m={'op':'say','n':str(s.n),'text':text,'language':language,'options':options,'mostMs':40000}
        if voice: m['voice']=voice
        s.send(m); out=[]; rate=24000
        while True:
            r,b=s.get()
            if r['ev']=='sound': out.append(np.frombuffer(b,'<i2')); rate=r['rate']
            elif r['ev']=='said': return rate,np.concatenate(out) if out else np.zeros(0,'i2')
            else: raise RuntimeError(r)
    def hear(s,pcm,context='',options={}):
        s.n+=1; t=time.time(); s.send({'op':'hear','n':str(s.n),'context':context,'options':options},np.asarray(pcm,'<i2').tobytes()); r,_=s.get()
        if r['ev']!='heard': raise RuntimeError(r)
        return r['text'],(time.time()-t)*1000
    def close(s): s.p.stdin.close(); s.p.wait(10)
