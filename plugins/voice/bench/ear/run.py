"""run.py <name> : reads all clips with one recogniser -> res/<name>.json {id: {text, ms}}, memory and load time"""
import json,sys,time,os,subprocess,re,threading,numpy as np,soundfile as sf
from sents import KNOWN
name=sys.argv[1]; M='models/'
man=json.load(open('manifest.json'))
hum=[dict(id='H-'+os.path.basename(c['wav'])[:-4],set='human-'+c['set'],wav='../voice-data/'+c['wav'],ref=c['ref'],terms=[],nums=[],dur=c['dur']) for c in json.load(open('../voice-data/clips/manifest.json'))]
ALL=man+hum
if os.environ.get('SETS'): ALL=[c for c in ALL if re.match(os.environ['SETS'],c['set'])]
def snd(c): x,r=sf.read(c['wav'],dtype='int16'); assert r==16000; return x
gpu=[0]; stop=False
def used(): return int(subprocess.check_output(['nvidia-smi','-i','1','--query-gpu=memory.used','--format=csv,noheader,nounits']))
base=used()
def watch():
    while not stop: gpu[0]=max(gpu[0],used()-base); time.sleep(.15)
threading.Thread(target=watch,daemon=True).start()
CTX=' '.join(KNOWN); LIST=', '.join(KNOWN)
load=0
if name.startswith('sherpa-'):
    import sherpa_onnx as S; k=name[7:]; t=time.time(); D='../voice-data/dl/'
    if k=='sensevoice': r=S.OfflineRecognizer.from_sense_voice(M+'sensevoice/model.int8.onnx',M+'sensevoice/tokens.txt',num_threads=4,use_itn=True,language='auto')
    if k=='xasr': d=D+'x-asr/'; r=S.OfflineRecognizer.from_transducer(d+'encoder-epoch-99-avg-1.int8.onnx',d+'decoder-epoch-99-avg-1.onnx',d+'joiner-epoch-99-avg-1.int8.onnx',d+'tokens.txt',num_threads=4)
    if k.startswith('xasr-hot'):
        import sentencepiece as sp; d=D+'x-asr/'; p=sp.SentencePieceProcessor(d+'bpe.model'); open('tmp/bpe.vocab','w').write(''.join(f'{p.id_to_piece(i)}\t{p.get_score(i)}\n' for i in range(p.get_piece_size())))
        up=lambda w: w; open('tmp/hot.txt','w').write('\n'.join(dict.fromkeys(x for w in KNOWN for x in (w,)))+'\n')
        r=S.OfflineRecognizer.from_transducer(d+'encoder-epoch-99-avg-1.int8.onnx',d+'decoder-epoch-99-avg-1.onnx',d+'joiner-epoch-99-avg-1.int8.onnx',d+'tokens.txt',num_threads=4,decoding_method='modified_beam_search',max_active_paths=4,hotwords_file='tmp/hot.txt',hotwords_score=float(k[8:]),modeling_unit='cjkchar+bpe',bpe_vocab='tmp/bpe.vocab')
    if k=='firered2': d=M+'firered2/'; r=S.OfflineRecognizer.from_fire_red_asr(d+'encoder.int8.onnx',d+'decoder.int8.onnx',d+'tokens.txt',num_threads=4)
    load=time.time()-t
    def read(x):
        t=time.time(); s=r.create_stream(); s.accept_waveform(16000,x.astype('f4')/32768); r.decode_stream(s); return s.result.text,(time.time()-t)*1000
elif name.startswith('whisper'):
    import torch,transformers as T
    P=T.WhisperProcessor.from_pretrained(M+'whisper-turbo'); m=T.WhisperForConditionalGeneration.from_pretrained(M+'whisper-turbo',dtype=torch.float16).to('cuda:0'); pr=P.get_prompt_ids('以下是普通话和英文混合的句子，关于 '+LIST+'。',return_tensors='pt').to('cuda:0') if 'ctx' in name else None
    def read(x):
        t=time.time(); f=P(x.astype('f4')/32768,sampling_rate=16000,return_tensors='pt').input_features.to('cuda:0',torch.float16); o=m.generate(f,language='zh',task='transcribe',max_new_tokens=200,**({'prompt_ids':pr} if pr is not None else {}))
        s=P.decode(o[0],skip_special_tokens=True); s=s.split('。',1)[1] if pr is not None and s.strip().startswith('以下是') else s; return s,(time.time()-t)*1000
else:
    from nat import Nat
    F={'qwen17':('qwen3_asr','qwen17-q8.gguf'),'qwen17f16':('qwen3_asr','qwen17-f16.gguf'),'qwen06':('qwen3_asr','qwen06-q8.gguf'),'funnano':('fun_asr_nano','funnano-q8.gguf'),'cohere2':('cohere_asr2','cohere2-q8.gguf'),'vibe15':('vibevoice_asr_streaming','vibe15-q8.gguf')}
    k=name.split('-')[0]; fam,f=F[k]; n=Nat(os.environ.get('NAT','../voice-ear/plugins/voice/native/out-bench/pkm-natural'),fam,M+f,'asr'); load=n.load
    ctx=CTX if 'ctx' in name else ''; o={}
    if 'v1' in name: ctx='Vocabulary: '+LIST+'.'
    if 'v2' in name: ctx='一位程序员在用中文说话，夹杂英文术语。可能出现的词：'+'、'.join(KNOWN)+'。'
    if 'v3' in name: ctx='可能出现的词：'+'、'.join(KNOWN[:40])+'。'; o={}
    if fam=='fun_asr_nano' and ctx: o={'prompt':'请结合上下文信息，更加准确地完成语音转写任务。如果没有相关信息，我们会留空。\n\n\n**上下文信息：**\n\n\n热词列表：['+LIST+']\n语音转写：'}; ctx=''
    if fam=='cohere_asr2': o={'language':'zh'}
    if 'zh' in name.split('-')[1:]: o['language']='zh'
    if fam=='vibevoice_asr_streaming' and ctx: ctx=LIST
    def read(x): return n.hear(x,ctx,o)
out={}; warm=snd(ALL[0]); [read(warm) for _ in range(2)]
for c in ALL:
    try: t,ms=read(snd(c))
    except Exception as e: t,ms='ERR '+str(e)[:200],0; print(c['id'],t,flush=True)
    out[c['id']]={'text':t,'ms':round(ms)}
stop=True; os.makedirs('res',exist_ok=True)
rss=int(re.search(r'VmHWM:\s+(\d+)',open('/proc/self/status').read())[1])//1024
json.dump({'name':name,'load':round(load,1),'gpuMb':gpu[0],'rssMb':rss,'out':out},open(f'res/{name}.json','w'),ensure_ascii=False,indent=0)
print(name,'load',round(load,1),'gpu',gpu[0],'rss',rss,'ms p50',sorted(v['ms'] for v in out.values())[len(out)//2])
