// Generates the wood log item models (model_logs_<wood>.ob2). Usage: node tools/models/log-models.mjs data/src/models/obj A
import fs from 'fs';
// ---------- colour ----------
function hsl(r,g,b){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b);const l=(mx+mn)/2;let h=0,s=0;
    if(mx!==mn){const d=mx-mn;s=l<.5?d/(mx+mn):d/(2-mx-mn);h=mx===r?(g-b)/d:mx===g?2+(b-r)/d:4+(r-g)/d;h/=6;if(h<0)h+=1;}
    return ((Math.floor(h*64)&63)<<10)|((Math.min(7,Math.floor(s*8)))<<7)|Math.min(127,Math.floor(l*128));}
// ---------- mesh ----------
class Mesh{constructor(){this.V=[];this.F=[];}
    v(p){this.V.push(p.map(Math.round));return this.V.length-1;}
    tri(a,b,c,col,flat,out){ // out: approximate outward direction (vector) to fix winding
        if(out){const A=this.V[a],B=this.V[b],C=this.V[c];const u=sub(B,A),w=sub(C,A);const n=cross(u,w);if(dot(n,out)<0){const t=b;b=c;c=t;}}
        this.F.push([a,b,c,col,flat?1:0]);}
    two(a,b,c,col){this.F.push([a,b,c,col,1]);this.F.push([a,c,b,col,1]);}}
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const norm=a=>{const l=Math.hypot(...a)||1;return mul(a,1/l);};
function basis(dir){const d=norm(dir);const up=Math.abs(d[1])<.9?[0,-1,0]:[1,0,0];const u=norm(cross(d,up));const w=cross(d,u);return [d,u,w];}
// a log segment chain: pts = list of centre points, radii per point; caps with rings at both ends
function log(m,pts,radii,sides,pal,rot=0,opts={}){
    const rings=[];
    for(let i=0;i<pts.length;i++){const dir=sub(pts[Math.min(i+1,pts.length-1)],pts[Math.max(i-1,0)]);const [,u,w]=basis(dir);
        const ring=[];for(let k=0;k<sides;k++){const a=rot+k/sides*Math.PI*2;const j=(opts.rough? (1+opts.rough*Math.sin(k*2.3+i*1.7)):1);ring.push(add(pts[i],add(mul(u,Math.cos(a)*radii[i]*j),mul(w,Math.sin(a)*radii[i]*j))));}
        rings.push({ring,u,w,c:pts[i]});}
    const idx=rings.map(r=>r.ring.map(p=>m.v(p)));
    for(let i=0;i<rings.length-1;i++)for(let k=0;k<sides;k++){const k2=(k+1)%sides;const a=idx[i][k],b=idx[i][k2],c=idx[i+1][k2],d=idx[i+1][k];
        const out=sub(mul(add(rings[i].ring[k],rings[i].ring[k2]),.5),rings[i].c);
        const col=(opts.stripe&&k%2)?pal.bark2:pal.bark; m.tri(a,b,c,col,opts.flatBark,out);m.tri(a,c,d,col,opts.flatBark,out);}
    cap(m,rings[0],radii[0],sides,pal,rot,sub(rings[0].c,rings[1].c));
    const L=rings.length-1;cap(m,rings[L],radii[L],sides,pal,rot,sub(rings[L].c,rings[L-1].c));
}
function cap(m,r,rad,sides,pal,rot,out){out=norm(out);const c=add(r.c,mul(out,0.01));
    const layers=[[1,pal.bark2],[.84,pal.sap],[.4,pal.heart]];
    const ringAt=f=>{const a=[];for(let k=0;k<sides;k++){const t=rot+k/sides*Math.PI*2;a.push(m.v(add(c,add(mul(r.u,Math.cos(t)*rad*f),mul(r.w,Math.sin(t)*rad*f)))));}return a;};
    const R=layers.map(([f])=>ringAt(f));
    for(let l=0;l<layers.length-1;l++)for(let k=0;k<sides;k++){const k2=(k+1)%sides;m.tri(R[l][k],R[l][k2],R[l+1][k2],layers[l][1],1,out);m.tri(R[l][k],R[l+1][k2],R[l+1][k],layers[l][1],1,out);}
    const ci=m.v(c);const inner=R[R.length-1];for(let k=0;k<sides;k++)m.tri(ci,inner[k],inner[(k+1)%sides],pal.core??pal.heart,1,out);}
// flat leaf shape: outline points in local 2D (x along, y across), placed at origin with basis
function leaf(m,origin,dirA,dirB,outline,col,col2){const ci=m.v(origin);const ids=outline.map(([x,y])=>m.v(add(origin,add(mul(dirA,x),mul(dirB,y)))));
    for(let i=0;i<ids.length;i++){const c=(i%2&&col2)?col2:col;m.two(ci,ids[i],ids[(i+1)%ids.length],c);}}
function crystal(m,base,tip,r,col,col2){const [d,u,w]=basis(sub(tip,base));const ring=[0,1,2,3].map(k=>m.v(add(add(base,mul(d,Math.hypot(...sub(tip,base))*.35)),add(mul(u,Math.cos(k*Math.PI/2+.4)*r),mul(w,Math.sin(k*Math.PI/2+.4)*r)))));
    const t=m.v(tip),b=m.v(base);const mid=add(base,mul(sub(tip,base),.35));for(let k=0;k<4;k++){const a=ring[k],c=ring[(k+1)%4];const o=sub(m.V[a],mid);m.tri(t,a,c,k%2?col:col2,1,o);m.tri(b,c,a,col2,1,o);}}
// ---------- encode ob2 ----------
function smart(arr,v){if(v>=-64&&v<64)arr.push(v+64);else{v+=49152;arr.push(v>>8&255,v&255);}}
function encode(m){const vc=m.V.length,fc=m.F.length;const vflags=[],xs=[],ys=[],zs=[];let px=0,py=0,pz=0;
    for(const [x,y,z] of m.V){let f=0;const dx=x-px,dy=y-py,dz=z-pz;if(dx)f|=1;if(dy)f|=2;if(dz)f|=4;vflags.push(f);if(dx)smart(xs,dx);if(dy)smart(ys,dy);if(dz)smart(zs,dz);px=x;py=y;pz=z;}
    const ftypes=[],finfo=[],fv=[],fcol=[];let last=0;
    for(const [a,b,c,col,info] of m.F){ftypes.push(1);finfo.push(info);smart(fv,a-last);smart(fv,b-a);smart(fv,c-b);last=c;fcol.push(col>>8&255,col&255);}
    const body=[...vflags,...ftypes,...finfo,...fv,...fcol,...xs,...ys,...zs];
    const t=[vc>>8,vc&255,fc>>8,fc&255,0,1,0,0,0,0,xs.length>>8,xs.length&255,ys.length>>8,ys.length&255,zs.length>>8,zs.length&255,fv.length>>8,fv.length&255];
    return Buffer.from([...body,...t]);}
// ---------- palettes ----------
const lift=c=>c.map(v=>Math.min(255,Math.round(v*1.3)));
const P=(bark,bark2,sap,heart,core)=>({bark:hsl(...lift(bark)),bark2:hsl(...bark2),sap:hsl(...sap),heart:hsl(...heart),core:core?hsl(...core):undefined});
const pal={
    normal:P([112,72,38],[78,50,26],[206,160,98],[160,108,58]),
    oak:   P([128,112,76],[88,76,52],[222,196,140],[150,108,58],[110,74,38]),
    willow:P([150,140,92],[108,100,64],[232,220,170],[200,180,128]),
    maple: P([132,58,40],[92,40,30],[232,186,150],[184,92,60]),
    yew:   P([74,42,44],[48,28,30],[214,150,92],[178,64,36],[120,30,20]),
    magic: P([46,64,104],[28,40,72],[110,228,226],[250,226,120],[255,255,210]),
    achey: P([160,100,48],[116,72,34],[226,178,108],[186,126,64]),
    // Wenmoor's own woods: deep red redwood, and white birch with dark flecks
    redwood:P([150,44,30],[104,30,22],[236,150,120],[196,72,52],[150,40,30]),
    birch: P([226,222,210],[60,56,52],[240,224,186],[214,190,140]),
};
const G=hsl(76,140,44),G2=hsl(52,110,34),RED=hsl(214,84,30),RED2=hsl(176,56,24),NEEDLE=hsl(40,82,46),GLOW=hsl(120,240,236),GLOW2=hsl(60,170,200);
const Z=(x,y,z0,z1,n=2)=>{const a=[];for(let i=0;i<n;i++){const t=i/(n-1);a.push([x,y,z0+(z1-z0)*t]);}return a;};
const R=(r,n=2)=>Array(n).fill(r);
// ---------- designs ----------
const A={
    normal(m){log(m,Z(-8,-7,-23,12),R(7),6,pal.normal,.3);log(m,Z(7,-7,-21,13),R(7),6,pal.normal,.1);log(m,Z(-1,-18,-24,10),R(7),6,pal.normal,.5);},
    oak(m){log(m,Z(-9,-10,-19,9),R(10),7,pal.oak,.2,{stripe:1});log(m,Z(10,-10,-17,11),R(10),7,pal.oak,.6,{stripe:1});log(m,[[-9,-17,-4],[-12,-25,-2]],[3,2.2],5,pal.oak,0);},
    willow(m){for(const [x,y,z] of [[-11,-5,-1],[0,-5,1],[11,-5,-2],[-5.5,-14,0],[5.5,-14,2]])log(m,Z(x,y,-27+z,15+z),R(5),6,pal.willow,.2);},
    maple(m){log(m,Z(-8,-7,-22,11),R(7),6,pal.maple,.3,{stripe:1});log(m,Z(7,-7,-24,9),R(7),6,pal.maple,.1,{stripe:1});log(m,Z(-1,-18,-20,13),R(7),6,pal.maple,.5,{stripe:1});},
    yew(m){log(m,[[-7,-8,-22],[-5,-8,-5],[-8,-9,12]],[8,7.5,8],7,pal.yew,.2,{rough:.12});log(m,[[9,-8,-20],[7,-9,-3],[10,-8,13]],[8,7.5,8],7,pal.yew,.5,{rough:.12});log(m,[[1,-20,-22],[2,-21,-6],[0,-20,9]],[7,6.5,7],7,pal.yew,.1,{rough:.12});},
    magic(m){log(m,Z(-8,-7,-23,12),R(7),6,pal.magic,.3);log(m,Z(7,-7,-21,13),R(7),6,pal.magic,.1);log(m,Z(-1,-18,-24,10),R(7),6,pal.magic,.5);crystal(m,[-1,-24,-6],[-3,-33,-4],2.5,GLOW,GLOW2);crystal(m,[11,-12,2],[17,-18,4],2,GLOW,GLOW2);},
    achey(m){log(m,Z(-6,-7,-32,20),R(7),6,pal.achey,.3);log(m,Z(7,-7,-28,22),R(6.5),6,pal.achey,.1);},
    redwood(m){log(m,Z(-8,-8,-24,12),R(8),7,pal.redwood,.3,{stripe:1,rough:.08});log(m,Z(8,-8,-22,14),R(8),7,pal.redwood,.1,{stripe:1,rough:.08});log(m,Z(0,-20,-26,10),R(8),7,pal.redwood,.5,{stripe:1,rough:.08});},
    birch(m){log(m,Z(-7,-6,-22,12),R(6),6,pal.birch,.3,{stripe:1});log(m,Z(6,-6,-20,13),R(6),6,pal.birch,.1,{stripe:1});log(m,Z(-1,-16,-23,10),R(6),6,pal.birch,.5,{stripe:1});},
};
const mapleLeaf=[[2,0],[3,-4],[6,-3],[6,-8],[10,-6],[12,-10],[13,-4],[18,-4],[14,0],[18,4],[13,4],[12,10],[10,6],[6,8],[6,3],[3,4]];
const oakLeaf=[[3,-2],[5,-4],[7,-3],[9,-5],[11,-3],[13,-4],[15,-2],[16,0],[15,2],[13,4],[11,3],[9,5],[7,3],[5,4],[3,2]];
const B={
    normal(m){log(m,Z(0,-10,-23,13),R(10),7,pal.normal,.2);log(m,[[2,-18,-6],[4,-26,-3]],[3,2],5,pal.normal,0);},
    oak(m){log(m,Z(0,-13,-15,9),R(13),8,pal.oak,.2,{stripe:1,rough:.06});log(m,[[-8,-21,-3],[-13,-29,-1]],[3.5,2.6],5,pal.oak,0);leaf(m,[-2,-26,-12],norm([0.5,-0.15,1]),[1,0,0],oakLeaf.map(([x,y])=>[x*1.5,y*1.6]),G,G2);},
    willow(m){log(m,Z(0,-7,-28,17),R(7),7,pal.willow,.2);log(m,[[2,-12,-14],[10,-20,8]],[1.6,1.2],4,pal.willow,0);for(const t of [.15,.45,.75,.95]){const b=[2+8*t,-12-8*t,-14+22*t];leaf(m,b,norm([1,0.25,0.2]),[0,-0.3,1],[[0,-2],[7,-2.6],[13,0],[7,2.6],[0,2]].map(([x,y])=>[x,y]),G,G2);}},
    maple(m){log(m,Z(0,-10,-23,13),R(10),7,pal.maple,.2,{stripe:1});leaf(m,[-3,-21,-12],norm([0.4,-0.25,1]),[1,0,0],mapleLeaf,RED,RED2);},
    yew(m){log(m,[[-3,-9,-24],[1,-10,-6],[-2,-9,13]],[9,8,9],8,pal.yew,.2,{rough:.15});log(m,[[0,-17,-4],[-4,-24,2]],[1.3,1],4,pal.yew,0);for(let i=0;i<9;i++){const b=[-1-i*0.4,-18-i*0.7,-3+i*0.6];const a=i*2.1;leaf(m,b,norm([Math.cos(a),-0.4,Math.sin(a)]),[0,1,0],[[0,-1],[9,0],[0,1]],NEEDLE,G2);} },
    magic(m){log(m,Z(0,-10,-23,13),R(10),7,pal.magic,.2);crystal(m,[0,-18,-10],[-3,-36,-8],4.5,GLOW,GLOW2);crystal(m,[6,-16,-2],[14,-30,0],3.5,GLOW,GLOW2);crystal(m,[-6,-16,4],[-14,-27,7],3,GLOW,GLOW2);},
    achey(m){log(m,Z(0,-8,-32,22),R(8),7,pal.achey,.2);log(m,[[2,-15,-12],[5,-22,-9]],[2.5,1.8],5,pal.achey,0);},
};
const outDir=process.argv[2];const set=process.argv[3]==='B'?B:A;
for(const [k,fn] of Object.entries(set)){const m=new Mesh();fn(m);fs.writeFileSync(`${outDir}/model_logs_${k}.ob2`,encode(m));console.log(k,m.V.length,m.F.length);}
