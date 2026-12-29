"""score.py name... : errors by set. Words: a character, an English word or a number each."""
import json,re,sys,zhconv
FILL=re.compile('[呃嗯啊哎唉]|(?<![a-z])(?:um|uh|er|hmm)(?![a-z])')
ZH='零一二三四五六七八九'
def cn(s):
    if not re.search('[十百千万亿]',s): return ''.join(str('零一二三四五六七八九'.index(c.replace('两','二').replace('〇','零').replace('幺','一'))) for c in s)
    tot=sec=num=0
    for c in s.replace('两','二').replace('〇','零'):
        if c in ZH: num=ZH.index(c)
        elif c in '十百千': sec+=(num or 1)*{'十':10,'百':100,'千':1000}[c]; num=0
        else: tot=(tot+sec+num)*{'万':10**4,'亿':10**8}[c]; sec=num=0
    return str(tot+sec+num)
def norm(t):
    t=zhconv.convert(t,'zh-cn').lower(); t=FILL.sub('',t)
    t=re.sub('百分之([零一二三四五六七八九十百两〇点]+|\\d+)',lambda m:m[1]+'%',t)
    t=re.sub('[零一二三四五六七八九十百千万亿两〇幺]+(?:点[零一二三四五六七八九〇幺]+)*',lambda m:'.'.join(cn(p) for p in m[0].split('点')),t)
    t=re.sub(r'(\d)万',lambda m:m[1]+'0000',t); t=re.sub(r'(?<=\d),(?=\d{3})','',t); t=re.sub(r'(\d)\s*(?:点|point|dot)\s*(?=\d)',r'\1.',t)
    t=re.sub("['’]",'',t); return t
def toks(t): return re.findall(r'[\u4e00-\u9fff]|[a-z]+|\d+(?:\.\d+)*',norm(t))
def fit(h,r):
    "words written together or apart are the same word"
    R=set(r); J={a+b:(a,b) for a,b in zip(r,r[1:]) if a.isascii() and b.isascii()}; out=[]; i=0
    while i<len(h):
        if i+1<len(h) and h[i].isascii() and h[i+1].isascii() and h[i]+h[i+1] in R and h[i] not in R: out.append(h[i]+h[i+1]); i+=2; continue
        out+=J.get(h[i],(h[i],)) if h[i] not in R else (h[i],); i+=1
    k=[]; i=0
    while i<len(out):
        for n in (4,3):
            j=''.join(out[i:i+n])
            if len(out[i:i+n])==n and j in R and all(x.isascii() for x in out[i:i+n]): k.append(j); i+=n; break
        else: k.append(out[i]); i+=1
    return k
def ed(a,b):
    p=list(range(len(b)+1))
    for i,x in enumerate(a,1):
        q=[i]
        for j,y in enumerate(b,1): q.append(min(p[j]+1,q[-1]+1,p[j-1]+(x!=y)))
        p=q
    return p[-1]
L=lambda s:re.sub('[^a-z0-9]','',s.lower())
def has_term(t,h): return L(t) in L(h)
def has_num(n,h,strict):
    if strict: return re.search(r'(?<![\d.])'+re.escape(n)+r'(?!\d|\.\d)',re.sub(r'(?<=\d),(?=\d{3})','',re.sub(r'(\d)\s*万',r'\g<1>0000',h))) is not None
    return re.search(r'(?<![\d.])'+re.escape(n)+r'(?!\d|\.\d)',norm(h)) is not None
def clips():
    import os
    man=json.load(open('manifest.json'))
    return man+[dict(id='H-'+os.path.basename(c['wav'])[:-4],set='human-'+c['set'],ref=c['ref'],terms=[],nums=[]) for c in json.load(open('../voice-data/clips/manifest.json'))]
from sents import KNOWN
def score(out,sel):
    e=n=te=tn=ke=kn=ne=nn=se=sn=0
    for c in clips():
        if not sel(c) or c['id'] not in out: continue
        h=out[c['id']]['text']; r=toks(c['ref']); e+=ed(r,fit(toks(h),r)); n+=len(r)
        for t in c['terms']:
            w=has_term(t,h); 
            if t in KNOWN: kn+=1; ke+=not w
            else: tn+=1; te+=not w
        for x in c["nums"]:
            nn+=1; ne+=not has_num(x,h,False)
            if len(x)>1: sn+=1; se+=not has_num(x,h,True)
    p=lambda a,b:f'{100*a/b:5.1f}' if b else '    -'
    return p(e,n),p(ke+te,kn+tn),p(ke,kn),p(te,tn),p(ne,nn),p(se,sn)
if __name__=='__main__':
    S=[('clean',lambda c:c['set']=='test' and not c['hard']),('hard',lambda c:c['set']=='test' and c['hard']),('mixed-h',lambda c:c['set']=='human-mixed'),('zh-h',lambda c:c['set']=='human-zh'),('en-h',lambda c:c['set']=='human-en')]
    print(f'{"":22s}| words% term% (known other) num% digits% : clean | hard | people mixed, zh, en | ms p50 p90 load s gpu MB ram MB')
    for f in sys.argv[1:]:
        d=json.load(open(f'res/{f}.json')); a=[score(d['out'],s) for _,s in S]; ms=sorted(v['ms'] for v in d['out'].values())
        print(f'{f:22s}|',' '.join(a[0]),'|',' '.join(a[1]),'|',a[2][0],a[3][0],a[4][0],'|',ms[len(ms)//2],ms[len(ms)*9//10],d.get('load'),d.get('gpuMb'),d.get('rssMb'))
