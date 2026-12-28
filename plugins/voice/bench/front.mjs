import {Front} from './front-b.mjs'; import fs from 'fs'; import {createRequire} from 'module'; const a=createRequire(import.meta.url)('./npm/x/sherpa-onnx-linux-x64-2.0.4/package/sherpa-onnx.node'); const M='models/';
const f=new Front(fs.readFileSync(M+'matcha-icefall-zh-en/lexicon.txt','utf8'),fs.readFileSync(M+'kokoro-multi-lang-v1_1/lexicon-us-en.txt','utf8'));
const S=JSON.parse(fs.readFileSync('sents.json','utf8'));
const tts=a.createOfflineTts({model:{matcha:{acousticModel:M+'matcha-icefall-zh-en/model-steps-3.onnx',vocoder:M+'vocos-16khz-univ.onnx',lexicon:'',tokens:M+'matcha-icefall-zh-en/tokens.txt'},numThreads:4,provider:'cpu',debug:0},maxNumSentences:1});
fs.mkdirSync('front-out',{recursive:true});
for(const [i,[l,t]] of S.entries()){const {tokens,unknown}=f.tokens(t); if(process.argv[2]) console.log(t,'→',tokens.join(' '),unknown.join('')); const r=a.offlineTtsGenerateWithConfig(tts,{text:'',enableExternalBuffer:false,generationConfig:{sid:0,speed:1,tokens:[tokens],extra:{min_words_in_sentence:9999}}}); const w=Buffer.alloc(r.samples.length*4); r.samples.forEach((v,j)=>w.writeFloatLE(v,j*4)); fs.writeFileSync(`front-out/${i}.f32`,w);}
