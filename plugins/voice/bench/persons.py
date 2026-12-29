# python bench/persons.py <folder of folders of WAV files>, SPK=<speaker embedding model of sherpa-onnx>: how alike the voices are (cosine of speaker embeddings), within one voice and between them
import sys,glob,os,json,numpy as np,soundfile as sf,sherpa_onnx as so
D=sys.argv[1]; only=sys.argv[2].split(',') if len(sys.argv)>2 else None
e=so.SpeakerEmbeddingExtractor(so.SpeakerEmbeddingExtractorConfig(model=os.environ['SPK'],num_threads=8))
def emb(f):
    x,sr=sf.read(f,dtype='float32'); s=e.create_stream(); s.accept_waveform(sr,x); s.input_finished(); v=np.array(e.compute(s)); return v/np.linalg.norm(v)
V={}
for d in sorted(os.listdir(D)):
    fs=sorted(glob.glob(f'{D}/{d}/*.wav'))
    if fs and (not only or d in only): V[d]=np.stack([emb(f) for f in fs])
C={k:(lambda c:c/np.linalg.norm(c))(v.mean(0)) for k,v in V.items()}
for k,v in V.items():
    s=v@C[k]; p=v@v.T; iu=np.triu_indices(len(v),1); print(f'{k:22s} same voice: mean {p[iu].mean():.2f} p5 {np.percentile(p[iu],5):.2f} | to its centre mean {s.mean():.2f} min {s.min():.2f}')
K=list(V); print('between (mean of all pairs):'); print(' '*14+' '.join(f'{k[-9:]:>9s}' for k in K))
for a in K: print(f'{a[-13:]:14s}'+' '.join(f'{(V[a]@V[b].T).mean():9.2f}' if a!=b else '        .' for b in K))
r=[ (max(K,key=lambda c:x@C[c])==k) for k,v in V.items() for x in v]; print(f'nearest centre is the right voice: {100*np.mean(r):.1f}% of {len(r)}')
