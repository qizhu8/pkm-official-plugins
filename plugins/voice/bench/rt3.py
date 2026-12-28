import subprocess,json
src=open('rt.py').read(); exec(src.split("def mk(")[0])
S+=[('en','I booked room 402 for 3:30 on January 5th. It costs $1,250.'),('en','PKM restarted the VS Code plugin and the API works again.'),('zh','2026年12月28日下午3:30开会，预算是1,250元，完成了35%。'),('mixed','PKM 5.1 的 ChatRoom 里有 12 条新消息，GitHub 上有 3 个 pull request。')]
json.dump(S,open('sents.json','w'),ensure_ascii=False)
r=subprocess.run(['node','front.mjs','v'],capture_output=True,text=True); print(r.stdout[-6000:]); print(r.stderr[-1500:])
d=R+'sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/'; q=so.OfflineRecognizer.from_qwen3_asr(conv_frontend=d+'conv_frontend.onnx',encoder=d+'encoder.int8.onnx',decoder=d+'decoder.int8.onnx',tokenizer=d+'tokenizer',num_threads=4)
def asr(r,x): s=r.create_stream(); s.accept_waveform(16000,x); r.decode_stream(s); return s.result.text
e={}
for i,(l,x) in enumerate(S):
    h=asr(q,np.fromfile(f'front-out/{i}.f32',dtype='float32')); A,B=norm(x,l),norm(h,l)
    if i<24: c=e.setdefault(l,[0,0]); c[0]+=ed(A,B); c[1]+=len(A)
    if ed(A,B): print(x,'|',h)
print({k:f'{100*v[0]/v[1]:.1f}%' for k,v in e.items()})
