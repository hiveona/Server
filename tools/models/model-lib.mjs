/* eslint-disable @typescript-eslint/no-unused-vars */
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
        const mid=mul(add(rings[i].c,rings[i+1].c),.5);const out=sub(mul(add(rings[i].ring[k],rings[i].ring[k2]),.5),rings[i].c);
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
    const pri=m.P?m.P:[];const body=[...vflags,...ftypes,...pri,...finfo,...fv,...fcol,...xs,...ys,...zs];
    const t=[vc>>8,vc&255,fc>>8,fc&255,0,1,m.P?255:0,0,0,0,xs.length>>8,xs.length&255,ys.length>>8,ys.length&255,zs.length>>8,zs.length&255,fv.length>>8,fv.length&255];
    return Buffer.from([...body,...t]);}
export {hsl,Mesh,sub,add,mul,cross,dot,norm,basis,log,leaf,crystal,encode};
