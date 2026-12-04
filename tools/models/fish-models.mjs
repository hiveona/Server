/* eslint-disable @typescript-eslint/no-unused-vars */
// Usage: node tools/models/fish-models.mjs data/src/models/obj
// New fish models reshaped from the original fish model (model_2354_obj), keeping its colours so obj recolours still apply.
import fs from 'fs';import path from 'path';import {Mesh,encode} from './model-lib.mjs';
const ROOT=process.argv[2];
export function read(root,name){const b=fs.readFileSync(path.join(root,name+'.ob2'));const t=b.length-18;const u16=o=>(b[o]<<8)|b[o+1];
    const vc=u16(t),fc=u16(t+2),info=b[t+5],pri=b[t+6],xl=u16(t+10),yl=u16(t+12),zl=u16(t+14),fvl=u16(t+16);
    let o=0;const vflags=o;o+=vc;const ftypes=o;o+=fc;const prio=o;if(pri===255)o+=fc;const finfo=o;if(info===1)o+=fc;const fverts=o;o+=fvl;const fcol=o;o+=fc*2;const px=o;o+=xl;const py=o;o+=yl;const pz=o;
    const rd=s=>{let p=s;return()=>{const v=b[p];if(v<128){p++;return v-64;}const r=u16(p)-49152;p+=2;return r;};};
    const X=rd(px),Y=rd(py),Z=rd(pz);const V=[];let x=0,y=0,z=0;for(let i=0;i<vc;i++){const f=b[vflags+i];if(f&1)x+=X();if(f&2)y+=Y();if(f&4)z+=Z();V.push([x,y,z]);}
    const g=rd(fverts);const F=[];let a=0,bb=0,c=0,l=0;for(let i=0;i<fc;i++){const ty=b[ftypes+i];
        if(ty===1){a=g()+l;l=a;bb=g()+l;l=bb;c=g()+l;l=c;}else if(ty===2){bb=c;c=g()+l;l=c;}else if(ty===3){a=c;c=g()+l;l=c;}else{const tm=a;a=bb;bb=tm;c=g()+l;l=c;}
        F.push([a,bb,c,u16(fcol+i*2),info===1?b[finfo+i]:0]);}
    const P=pri===255?[...b.slice(prio,prio+fc)]:null;return {V,F,P};}
if(ROOT&&process.argv[1].endsWith('fish-models.mjs')){
    const src=read(ROOT,'model_2354_obj');
    const make=(copies)=>{const m=new Mesh();m.P=[];for(const tf of copies){const base=m.V.length;for(const v of src.V)m.V.push(tf(v).map(Math.round));for(const f of src.F)m.F.push([f[0]+base,f[1]+base,f[2]+base,f[3],f[4]]);if(src.P)m.P.push(...src.P);}return m;};
    // x: head at -50, tail fin at +49; z: depth; y: thickness (negative up)
    const isTailFin=([x])=>x>=39;
    const dz=(z,k)=>Math.abs(z)<=10?z*k:Math.sign(z)*(10*k+(Math.abs(z)-10)*0.6);
    const shapes={
        pike:[([x,y,z])=>{let nx=x*1.25;if(x<-30)nx-=( -30-x)*0.9;return [nx,y,isTailFin([x])?z*0.8:dz(z,0.6)];}],
        cod:[([x,y,z])=>[x*0.95,y*1.2,isTailFin([x])?z*1.1:dz(z,1.4)]],
        carp:[([x,y,z])=>[x*0.85,y*1.5,isTailFin([x])?z*1.3:dz(z,1.7)]],
        anchovies:[[-7,7],[7,-7]].map(([ox,oz],i)=>([x,y,z])=>[x*0.62+ox,y*0.7-i,z*0.5+oz]),
    };
    for(const [k,c] of Object.entries(shapes)){fs.writeFileSync(path.join(ROOT,`model_fish_${k}.ob2`),encode(make(c)));}
    console.log('ok');
}
