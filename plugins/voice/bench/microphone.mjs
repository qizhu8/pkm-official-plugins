// How loud must the user's voice be for the default recognizer, and does a gain help? FLEURS clips turned down, with the hiss of a microphone.
//   node bench/microphone.mjs <folder with runtime/, vad/, x-asr/> <manifest.json of the clips> <folder of the clips>
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';const P=fileURLToPath(new URL('../dist/',import.meta.url));const {Engine,fromWav}=await import('../dist/index.js');
const [D,LIST,CLIPS]=[0,1,2].map(i=>path.resolve(process.argv[i+2])+(i===1?'':'/'));const e=new Engine(P+'engine.js',()=>({runtime:D+'runtime',vad:D+'vad',asr:{kind:'x-asr',dir:D+'x-asr'}}),console.error,4);
const m=JSON.parse(fs.readFileSync(LIST)).filter(c=>c.set==='zh'||c.set==='en').filter((c,i,a)=>a.filter((x,j)=>x.set===c.set&&j<i).length<25);
const dB=x=>20*Math.log10(x),blocks=s=>{const o=[];for(let i=0;i+512<=s.length;i+=512){let q=0;for(let j=i;j<i+512;j++)q+=s[j]*s[j];o.push(Math.sqrt(q/512))}return o.sort((a,b)=>a-b)};
const norm=(t,l)=>{t=t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,'');return l==='zh'?[...t.replace(/\s/g,'')]:t.split(/\s+/).filter(Boolean)};
const dist=(a,b)=>{let p=b.map((_,i)=>i);p.push(b.length);for(let i=0;i<a.length;i++){const n=[i+1];for(let j=0;j<b.length;j++)n.push(Math.min(n[j]+1,p[j+1]+1,p[j]+(a[i]===b[j]?0:1)));p=n}return p[b.length]};
let seed=1;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff*2-1};
async function run(level,hiss,gain,clip=0){const r={zh:[0,0],en:[0,0]};let seen=0;for(const c of m){const w=fromWav(fs.readFileSync(CLIPS+c.wav)),n=w.pcm.length>>1,s=new Float32Array(n);for(let i=0;i<n;i++)s[i]=w.pcm.readInt16LE(i*2)/32768;
 const b=blocks(s),g=10**((level-dB(b[Math.floor(b.length*.9)]))/20),h=10**(hiss/20)*Math.sqrt(3);let top=0;const out=new Float32Array(n);for(let i=0;i<n;i++){out[i]=Math.max(-1,Math.min(1,Math.round((s[i]*g+rnd()*h)*32767)/32767))}
 let k=1;if(gain){const q=blocks(out);k=Math.min(10**(30/20),10**((-20-dB(q[Math.floor(q.length*.9)]))/20))}
 const pcm=Buffer.alloc(n*2);for(let i=0;i<n;i++)pcm.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(out[i]*k*32767))),i*2);
 const t=(await e.read(pcm)).text,A=norm(c.ref,c.set),B=norm(t,c.set);r[c.set][0]+=dist(A,B);r[c.set][1]+=A.length;
 // Hands-free: does the voice detection notice it?
 let st=0;const ear=e.listen(x=>{if(x.ev==='start')st=1},'free');for(let i=0;i<Math.min(pcm.length,160000);i+=1024)ear.push(pcm.subarray(i,i+1024));await e.memory();ear.close();seen+=st}
 console.log(`speech ${level} dBFS, hiss ${hiss}, gain ${gain?'yes':'no '}: zh ${(100*r.zh[0]/r.zh[1]).toFixed(1)} %  en ${(100*r.en[0]/r.en[1]).toFixed(1)} %  noticed ${seen}/${m.length}`)}
for(const l of [-3,-10,-20,-30,-40,-50,-60])for(const g of [0,1])await run(l,-75,g);
for(const l of [-40,-50])for(const g of [0,1])await run(l,-60,g);
await e.stop();
