/* eslint-disable @typescript-eslint/no-unused-vars */
// Herb item models (model_herb_<name>.ob2), style A sprigs. Usage: node tools/models/herb-models.mjs <outdir> A  (writes fish too: only copy model_herb_* files)
import fs from 'fs';
import {hsl,Mesh,add,mul,norm,encode} from './model-lib.mjs';
const C=(r,g,b,k=1.12)=>hsl(...[r,g,b].map(v=>Math.min(255,Math.round(v*k))));
// flat double-sided polygon in the xz plane (y = height, negative is up); two-tone split along local x axis
function poly(m,cx,cz,y,pts,ang,col,col2){const ca=Math.cos(ang),sa=Math.sin(ang);const P=([x,z])=>[cx+x*ca-z*sa,y,cz+x*sa+z*ca];
    const c=m.v(P([pts.reduce((a,p)=>a+p[0],0)/pts.length,0]));const ids=pts.map(p=>m.v(P(p)));
    for(let i=0;i<ids.length;i++){const a=pts[i],b=pts[(i+1)%pts.length];const col_=(col2!==undefined&&(a[1]+b[1])<0)?col2:col;m.two(c,ids[i],ids[(i+1)%ids.length],col_);}}
const ellipse=(rx,rz,n=10,ox=0)=>Array.from({length:n},(_,i)=>{const a=i/n*Math.PI*2;return [ox+Math.cos(a)*rx,Math.sin(a)*rz];});
// ---------------- FISH ----------------
// body lofted along x: prof = [[t, depth, thick]], lies on its side: depth along z, thickness along y
function fishBody(m,f,pal,bend){
    const N=14,S=10,L=f.len;const secs=[];
    const prof=t=>{const p=f.prof;for(let i=0;i<p.length-1;i++)if(t<=p[i+1][0]){const k=(t-p[i][0])/(p[i+1][0]-p[i][0]);return [p[i][1]+(p[i+1][1]-p[i][1])*k,p[i][2]+(p[i+1][2]-p[i][2])*k];}return p[p.length-1].slice(1);};
    const centre=t=>{const x=-L/2+t*L;return [x,bend*Math.sin((t-.5)*Math.PI)*L*.18];};
    for(let i=0;i<=N;i++){const t=i/N;const [d,th]=prof(t);const [x,zc]=centre(t);const ring=[];
        for(let k=0;k<S;k++){const a=k/S*Math.PI*2;ring.push(m.v([x,-th-th*Math.sin(a),zc+d*Math.cos(a)]));}secs.push({ring,t,d,zc,x});}
    for(let i=0;i<N;i++)for(let k=0;k<S;k++){const k2=(k+1)%S;const a=secs[i].ring[k],b=secs[i].ring[k2],c=secs[i+1].ring[k2],d=secs[i+1].ring[k];
        const ang=(k+.5)/S*Math.PI*2;const zrel=Math.cos(ang);const t=(secs[i].t+secs[i+1].t)/2;
        let col=zrel>.45?pal.back:zrel<-.45?pal.belly:pal.side;if(f.stripe&&Math.abs(zrel)<.3&&Math.sin(ang)>0)col=pal.stripe;if(t>.86&&pal.head)col=zrel<-.45?pal.belly:pal.head;
        const out=[0,-Math.sin(ang),Math.cos(ang)];m.tri(a,b,c,col,0,out);m.tri(a,c,d,col,0,out);}
    // nose and tail caps
    const capEnd=(s,dir)=>{const c=m.v([s.x+dir*0.5,-prof(s.t)[1],s.zc]);for(let k=0;k<S;k++){m.tri(c,s.ring[k],s.ring[(k+1)%S],pal.head??pal.side,0,[dir,0,0]);}};
    capEnd(secs[0],-1);capEnd(secs[N],1);
    return {top:t=>{const [d,th]=prof(t);const [x,zc]=centre(t);return {x,zc,d,y:-2*th-0.6};},L};
}
function fish(m,f,pal,bend=0,ox=0,oz=0,ang=0){
    const b=fishBody(m,f,pal,bend);const T=b.top;const L=f.len;
    // tail fin
    const t0=T(0);poly(m,t0.x,t0.zc,-T(0).y*0-1.5,f.tail.map(([x,z])=>[-x,z]),0,pal.fin,pal.fin2);
    // dorsal fins (along back edge, z positive)
    for(const [ts,te,h] of f.dorsal){const a=T(ts),c=T(te);poly(m,0,0,-1.6,[[a.x,a.zc+a.d*0.8],[(a.x+c.x)/2,(a.zc+c.zc)/2+(a.d+c.d)/2+h],[c.x,c.zc+c.d*0.8]],0,pal.fin,pal.fin);}
    // belly fins
    for(const [ts,te,h] of f.belly){const a=T(ts),c=T(te);poly(m,0,0,-1.6,[[a.x,a.zc-a.d*0.8],[c.x,c.zc-c.d*0.8],[(a.x+c.x)/2-1,(a.zc+c.zc)/2-(a.d+c.d)/2-h]],0,pal.fin,pal.fin);}
    // spots (decals on top)
    let s=f.seed||7;const rnd=()=>(s=s*16807%2147483647)/2147483647;
    for(const [n,col,r] of f.spots||[]){for(let i=0;i<n;i++){const t=.12+rnd()*.7;const p=T(t);const z=p.zc+(rnd()*1.5-.6)*p.d*.7;poly(m,p.x,z,p.y,ellipse(r,r,5),rnd()*3,col);}}
    // grill marks (cooked)
    if(pal.grill)for(const t of [.3,.5,.7]){const p=T(t);poly(m,p.x,p.zc,p.y-.1,[[-.9,-p.d*.8],[.9,-p.d*.8],[.9,p.d*.8],[-.9,p.d*.8]],.35,pal.grill);}
    // gill line and eye
    const g=T(.8);poly(m,g.x,g.zc,g.y,[[-.6,-g.d*.75],[.6,-g.d*.75],[.6,g.d*.6],[-.6,g.d*.6]],0,pal.gill);
    const e=T(.9);poly(m,e.x,e.zc+e.d*.25,e.y-.2,ellipse(f.eye,f.eye,6),0,pal.eyeW);poly(m,e.x+.3,e.zc+e.d*.25,e.y-.4,ellipse(f.eye*.55,f.eye*.55,5),0,pal.eyeB);
    if(f.extra)f.extra(m,T,pal);
    return b;
}
const FISH={
    trout:{len:40,prof:[[0,2.5,2],[.12,4,2.4],[.5,7,3.6],[.8,6.4,3.4],[1,2.6,2]],tail:[[0,0],[7,-6],[5,0],[7,6]],dorsal:[[.42,.58,3.2],[.18,.24,1.6]],belly:[[.3,.42,2],[.62,.72,2]],stripe:1,eye:2,spots:[[16,C(40,40,30),.8],[5,C(200,50,40),.8]],
        raw:{back:C(96,110,60),side:C(170,165,110),belly:C(225,215,180),stripe:C(215,120,120),fin:C(140,130,80),fin2:C(110,100,60)}},
    salmon:{len:46,prof:[[0,2.4,2],[.12,3.6,2.4],[.5,7,3.8],[.82,6,3.4],[1,2.4,2]],tail:[[0,0],[8,-7],[5.5,0],[8,7]],dorsal:[[.45,.6,3.4],[.15,.2,1.4]],belly:[[.3,.4,2],[.62,.72,2]],eye:1.9,spots:[[8,C(40,40,50),.6]],
        extra:(m,T,p)=>{const a=T(1);poly(m,a.x,a.zc-a.d*.2,a.y+.5,[[-2,0],[3,-1],[2,-3.5],[-1,-2]],0,p.head);},
        raw:{back:C(70,90,120),side:C(200,205,215),belly:C(235,235,240),head:C(150,160,175),stripe:C(235,140,120),fin:C(110,120,140),fin2:C(80,90,110)}},
    pike:{len:54,prof:[[0,2,1.6],[.12,3.2,2],[.45,4.6,2.8],[.75,4.4,2.6],[.92,2.6,1.8],[1,1.4,1.2]],tail:[[0,0],[6,-5],[4,0],[6,5]],dorsal:[[.14,.26,3]],belly:[[.15,.24,2.4],[.5,.58,1.6]],eye:1.7,spots:[[22,C(220,215,150),.7]],
        raw:{back:C(40,80,40),side:C(90,130,60),belly:C(220,220,170),fin:C(150,110,50),fin2:C(120,80,40)}},
    cod:{len:44,prof:[[0,2.4,1.8],[.15,3.8,2.4],[.5,8.4,4],[.8,7.4,3.8],[1,3,2.2]],tail:[[0,0],[6,-6],[6,6]],dorsal:[[.2,.34,2.6],[.4,.55,3],[.62,.76,3]],belly:[[.22,.38,2.4],[.48,.62,2.4]],eye:2.1,spots:[[26,C(90,70,40),.8]],
        extra:(m,T,p)=>{const a=T(.96);poly(m,a.x,a.zc-a.d*.9,a.y,[[0,0],[.6,-3],[-.6,-3]],0,p.fin);},
        raw:{back:C(110,105,70),side:C(170,160,120),belly:C(235,230,210),fin:C(130,120,90),fin2:C(100,95,70)}},
    carp:{len:42,prof:[[0,2.4,2],[.15,4.4,2.8],[.5,10,4.6],[.82,8,4.2],[1,3.2,2.4]],tail:[[0,0],[7,-7],[4.5,0],[7,7]],dorsal:[[.3,.7,3.4]],belly:[[.3,.4,2.4],[.6,.7,2.4]],eye:2.1,spots:[[18,C(240,200,90),1.4]],
        extra:(m,T,p)=>{const a=T(1);poly(m,a.x,a.zc-a.d*.5,a.y+.4,[[0,0],[2.5,-1.5],[2.2,-.6]],0,p.fin);},
        raw:{back:C(120,90,30),side:C(200,150,50),belly:C(235,210,140),fin:C(170,90,40),fin2:C(140,70,30)}},
};
const cookedPal=p=>({back:C(120,70,30),side:C(190,125,60),belly:C(220,170,100),head:p.head?C(160,100,50):undefined,stripe:C(200,120,70),fin:C(110,60,25),fin2:C(90,50,20),grill:C(70,35,15)});
const burntPal={back:C(28,24,22),side:C(48,40,34),belly:C(60,50,40),stripe:C(50,40,34),fin:C(20,18,16),fin2:C(20,18,16)};
const common={gill:C(60,40,40),eyeW:C(240,240,230),eyeB:C(10,10,10)};
const cg=p=>Object.assign({},common,p);
// shrimp: curled body of segments in the xz plane
function shrimp(m,cx,cz,ang,pal,scale=1){const segs=8;let prev=null;
    for(let i=0;i<segs;i++){const a=ang+i/segs*Math.PI*1.25;const R=7*scale;const x=cx+Math.cos(a)*R,z=cz+Math.sin(a)*R;const r=(3.4-i*0.28)*scale;
        poly(m,x,z,-r*1.4,ellipse(r*1.05,r,8),a,i%2?pal.side:pal.back);poly(m,x,z,-r*0.6,ellipse(r*1.2,r*1.1,8),a,pal.belly);}
    const ta=ang+Math.PI*1.3;const tx=cx+Math.cos(ta)*7*scale,tz=cz+Math.sin(ta)*7*scale;poly(m,tx,tz,-1.5,[[0,0],[4*scale,-3*scale],[5*scale,0],[4*scale,3*scale]],ta+Math.PI/2,pal.fin);
    const ha=ang-0.2;const hx=cx+Math.cos(ha)*7*scale,hz=cz+Math.sin(ha)*7*scale;
    for(const s of [-1,1])poly(m,hx,hz,-3,[[0,-.25],[10*scale,s*4*scale],[10*scale,s*4*scale+.5],[0,.25]],ha-Math.PI/2+s*.2,pal.fin);
    poly(m,hx,hz,-4.6*scale,ellipse(.8,.8,5),0,common.eyeB);}
const shrimpRaw={back:C(220,150,150),side:C(235,180,175),belly:C(245,215,205),fin:C(200,110,110)};
const shrimpCooked={back:C(240,90,50),side:C(250,130,80),belly:C(255,200,170),fin:C(220,80,50)};
const anch={len:24,prof:[[0,1.2,1],[.15,2,1.3],[.5,3,1.8],[.85,2.6,1.6],[1,1.2,1]],tail:[[0,0],[4,-3],[2.5,0],[4,3]],dorsal:[[.42,.55,1.4]],belly:[],eye:1,stripe:1};
const anchRaw={back:C(50,80,110),side:C(190,200,210),belly:C(235,235,240),stripe:C(120,150,170),fin:C(120,130,140),fin2:C(100,110,120)};
const anchCooked={back:C(110,70,40),side:C(190,140,80),belly:C(220,180,120),stripe:C(160,110,60),fin:C(100,60,30),fin2:C(90,50,25)};
function group(m,fn){fn(m);}
const fishModels=style=>{const bend=style==='B'?0.55:0;const out={};
    for(const [k,f] of Object.entries(FISH)){out[`fish_${k}_raw`]=m=>fish(m,f,cg(f.raw),bend);out[`fish_${k}_cooked`]=m=>fish(m,f,cg(cookedPal(f.raw)),bend);}
    out.fish_burnt=m=>fish(m,FISH.trout,cg(burntPal),bend);
    const shr=(pal)=>m=>{if(style==='B'){shrimp(m,0,0,0,pal,1.15);}else{shrimp(m,-5,-3,0.3,pal);shrimp(m,6,5,2.4,pal);}};
    out.fish_shrimp_raw=shr(shrimpRaw);out.fish_shrimp_cooked=shr(shrimpCooked);out.fish_shrimp_burnt=shr({back:C(30,25,22),side:C(45,38,32),belly:C(55,45,38),fin:C(20,18,16)});
    const an=pal=>m=>{const fs=style==='B'?[[0,0,0]]:[[0,-6,-.25],[0,0,0],[0,6,.25]];for(const [x,z,a] of fs){const s=m.V.length;fish(m,anch,cg(pal),style==='B'?.6:0);const c=Math.cos(a),sn=Math.sin(a);for(let i=s;i<m.V.length;i++){const [vx,vy,vz]=m.V[i];m.V[i]=[Math.round(vx*c-vz*sn+x),vy,Math.round(vx*sn+vz*c+z)];}}};
    out.fish_anchovies_raw=an(anchRaw);out.fish_anchovies_cooked=an(anchCooked);
    return out;};
// ---------------- HERBS ----------------
const SH={
    oval:(l,w)=>Array.from({length:10},(_,i)=>{const a=i/10*Math.PI*2;return [l/2+Math.cos(a)*l/2,Math.sin(a)*w/2];}),
    blade:(l,w)=>[[0,-w/2],[l*.5,-w/2],[l,0],[l*.5,w/2],[0,w/2]],
    serrated:(l,w)=>{const p=[];const n=12;for(let i=0;i<n;i++){const a=i/n*Math.PI*2;const r=i%2?1:.72;p.push([l/2+Math.cos(a)*l/2*(i%2?1:.9),Math.sin(a)*w/2*r]);}return p;},
    heart:(l,w)=>[[0,0],[l*.25,-w*.55],[l*.6,-w*.5],[l,0],[l*.6,w*.5],[l*.25,w*.55]],
    round:(l,w)=>Array.from({length:8},(_,i)=>{const a=i/8*Math.PI*2;return [l/2+Math.cos(a)*l/2,Math.sin(a)*w/2];}),
    star:(l)=>Array.from({length:10},(_,i)=>{const a=i/10*Math.PI*2;const r=i%2?l*.22:l*.5;return [l/2+Math.cos(a)*r,Math.sin(a)*r];}),
    wavy:(l,w)=>{const p=[];for(let i=0;i<14;i++){const a=i/14*Math.PI*2;const r=1+.18*Math.sin(i*3);p.push([l/2+Math.cos(a)*l/2,Math.sin(a)*w/2*r]);}return p;},
};
// spec: leaves [[shape,len,wid,count,spread]], stem colour, colours, flower
function herb(m,h,style){const lc=C(...h.c.map(v=>v*1.12)),lc2=C(...h.c.map(v=>v*.85));const stem=C(...(h.stem||h.c.map(v=>v*.6)));
    const sprigs=style==='B'?[[-.45,0],[0,1],[.45,2]]:[[0,0]];
    for(const [rot,si] of sprigs){const ca=Math.cos(rot),sa=Math.sin(rot);const R=([x,z])=>[x*ca-z*sa,x*sa+z*ca];
        const L=h.stemLen||30;const x0=-L/2;
        // stem
        {const a=R([x0,0]),b=R([x0+L,0]);const n=[-(b[1]-a[1]),b[0]-a[0]];const nl=Math.hypot(...n);const o=[n[0]/nl*.7,n[1]/nl*.7];
            const ids=[[a[0]-o[0],a[1]-o[1]],[b[0]-o[0],b[1]-o[1]],[b[0]+o[0],b[1]+o[1]],[a[0]+o[0],a[1]+o[1]]].map(([x,z])=>m.v([x,-1.2,z]));m.two(ids[0],ids[1],ids[2],stem);m.two(ids[0],ids[2],ids[3],stem);}
        let k=0;for(const [shape,l,w,count,spread,alt] of h.leaves){for(let i=0;i<count;i++){const t=count===1?1:i/(count-1);const along=x0+L*(.25+.75*(alt?t:Math.min(1,.55+t*.45)));
            const side=alt?(i%2?1:-1):(count===1?0:(t-.5)*2);const a=side*spread;const [px,pz]=R([along,0]);poly(m,px,pz,-1.6-(k++%3)*.25,SH[shape](l,w),rot+a,lc,lc2);}}
        if(h.flower){const [fc,fr,fn,fshape]=h.flower;const fcol=C(...fc),fcol2=C(...fc.map(v=>v*.75));for(let i=0;i<fn;i++){const [px,pz]=R([x0+L+1-i*2.2,(i%2?1:-1)*i*.8]);poly(m,px,pz,-2.6-i*.1,fshape==='star'?SH.star(fr*2).map(([x,y])=>[x-fr,y]):ellipse(fr,fr,7),i,fcol,fcol2);}}
    }
    if(style==='B'){const ids=[[-9,-1],[-6,-1],[-6,1],[-9,1]].map(([x,z])=>[x,z*7]);poly(m,-7.5,0,-3,[[-1.6,-6],[1.6,-6],[1.6,6],[-1.6,6]],0,C(200,170,110),C(160,130,80));}
}
const HERBS={
    guam:{c:[70,160,45],leaves:[['oval',13,7,3,.7]]},
    marrentill:{c:[160,185,70],leaves:[['blade',20,2.6,5,.55]],stemLen:16},
    tarromin:{c:[40,140,105],leaves:[['heart',7,7,3,1.2],['heart',7,7,3,1.2,1]],stemLen:22},
    harralander:{c:[140,170,30],leaves:[['serrated',14,5,4,.6,1]],flower:[[240,220,60],1.6,3]},
    ranarr:{c:[35,105,45],leaves:[['blade',14,3,6,.7,1]],flower:[[160,70,190],2,5]},
    irit:{c:[120,185,55],leaves:[['wavy',18,9,2,.5,1]],stemLen:24},
    avantoe:{c:[50,125,120],leaves:[['round',5,5,8,.9,1]],flower:[[70,110,230],1.4,3]},
    kwuarm:{c:[105,125,40],leaves:[['blade',8,2.2,12,1.1,1]],stemLen:34},
    cadantine:{c:[30,95,45],leaves:[['heart',14,11,2,.8,1]],flower:[[240,130,180],2,2]},
    lantadyme:{c:[80,140,50],leaves:[['oval',8,4,4,.9,1]],flower:[[245,140,30],2.4,4]},
    dwarf_weed:{c:[115,115,50],leaves:[['serrated',7,3,8,1.2,1]],stemLen:20,flower:[[245,245,235],1.2,4,'star']},
    torstol:{c:[175,195,180],leaves:[['star',12,12,3,.8,1]],flower:[[255,255,255],2.2,1,'star'],stemLen:26},
    ardrigal:{c:[70,100,50],leaves:[['blade',24,2,3,.25]],flower:[[140,90,40],1.6,4],stemLen:20},
    sito_foil:{c:[185,195,160],leaves:[['round',8,8,4,1,1]],stemLen:24},
    volencia_moss:{c:[95,150,60],leaves:[['round',9,8,6,2.6,1],['round',6,6,4,2,1]],stemLen:10},
    rogues_purse:{c:[150,150,70],leaves:[['heart',9,9,4,1.1,1]],stem:[100,90,40]},
    doogle:{c:[60,165,60],leaves:[['wavy',16,12,2,.9,1]],stemLen:20},
    unid:{c:[90,100,45],leaves:[['oval',11,5,3,.9,1],['blade',14,3,3,.6]],stem:[90,70,40]},
};
const herbModels=style=>Object.fromEntries(Object.entries(HERBS).map(([k,h])=>[`herb_${k}`,m=>{herb(m,h,k==='unid'?'A':style);if(k==='unid'){for(const [x,z,r] of [[-6,2,2.4],[3,-3,2],[9,3,1.6],[-1,4,1.4]])poly(m,x,z,-2.8,ellipse(r,r*.8,7),x,C(90,65,40),C(70,50,30));}}]));
const centre=fn=>m=>{fn(m);const xs=m.V.map(v=>v[0]),zs=m.V.map(v=>v[2]);const cx=Math.round((Math.max(...xs)+Math.min(...xs))/2),cz=Math.round((Math.max(...zs)+Math.min(...zs))/2);m.V=m.V.map(([x,y,z])=>[x-cx,y,z-cz]);};
export const models=style=>Object.fromEntries(Object.entries(Object.assign(fishModels(style),herbModels(style))).map(([k,f])=>[k,centre(f)]));
if(process.argv[2]){const style=process.argv[3]||'A';for(const [k,fn] of Object.entries(models(style))){const m=new Mesh();fn(m);if(m.V.length>3000||m.F.length>4000)console.log('big',k);fs.writeFileSync(`${process.argv[2]}/model_${k}.ob2`,encode(m));}console.log(Object.keys(models(style)).length,'models');}
