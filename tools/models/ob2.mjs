// Full .ob2 model reader/writer that keeps everything a worn model needs to animate (vertex labels, face labels,
// priorities, alpha, textured faces). model-lib.mjs `encode` writes static models only.
import fs from 'fs';
import path from 'path';

/** @returns {{V:number[][], VL:number[]|null, F:number[][], FP:number[]|null, FL:number[]|null, FI:number[]|null, FA:number[]|null, pri:number, tex:Buffer}} */
export function readOb2(file) {
    const b = fs.readFileSync(file);
    const t = b.length - 18;
    const u16 = o => (b[o] << 8) | b[o + 1];
    const vc = u16(t), fc = u16(t + 2), tc = b[t + 4], info = b[t + 5], pri = b[t + 6], alpha = b[t + 7], fl = b[t + 8], vl = b[t + 9];
    const xl = u16(t + 10), yl = u16(t + 12), zl = u16(t + 14), fvl = u16(t + 16);
    let o = 0;
    const take = n => { const s = o; o += n; return s; };
    const vflags = take(vc), ftypes = take(fc);
    const prio = pri === 255 ? take(fc) : -1;
    const flab = fl === 1 ? take(fc) : -1;
    const finfo = info === 1 ? take(fc) : -1;
    const vlab = vl === 1 ? take(vc) : -1;
    const falpha = alpha === 1 ? take(fc) : -1;
    const fverts = take(fvl), fcol = take(fc * 2), texo = take(tc * 6), px = take(xl), py = take(yl), pz = take(zl);
    const rd = s => { let p = s; return () => { const v = b[p]; if (v < 128) { p++; return v - 64; } const r = u16(p) - 49152; p += 2; return r; }; };
    const X = rd(px), Y = rd(py), Z = rd(pz);
    const V = [];
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < vc; i++) { const f = b[vflags + i]; if (f & 1) x += X(); if (f & 2) y += Y(); if (f & 4) z += Z(); V.push([x, y, z]); }
    const g = rd(fverts);
    const F = [];
    let a = 0, bb = 0, c = 0, l = 0;
    for (let i = 0; i < fc; i++) {
        const ty = b[ftypes + i];
        if (ty === 1) { a = g() + l; l = a; bb = g() + l; l = bb; c = g() + l; l = c; }
        else if (ty === 2) { bb = c; c = g() + l; l = c; }
        else if (ty === 3) { a = c; c = g() + l; l = c; }
        else { const tm = a; a = bb; bb = tm; c = g() + l; l = c; }
        F.push([a, bb, c, u16(fcol + i * 2)]);
    }
    const arr = (s, n) => (s < 0 ? null : [...b.subarray(s, s + n)]);
    return { V, VL: arr(vlab, vc), F, FP: arr(prio, fc), FL: arr(flab, fc), FI: arr(finfo, fc), FA: arr(falpha, fc), pri, tex: Buffer.from(b.subarray(texo, texo + tc * 6)) };
}

export function writeOb2(file, m) {
    const vc = m.V.length, fc = m.F.length;
    const smart = (arr, v) => { if (v >= -64 && v < 64) arr.push(v + 64); else { const u = v + 49152; arr.push(u >> 8, u & 255); } };
    const vflags = [], xs = [], ys = [], zs = [];
    let px = 0, py = 0, pz = 0;
    for (const [x, y, z] of m.V) {
        let f = 0;
        if (x !== px) { f |= 1; smart(xs, x - px); px = x; }
        if (y !== py) { f |= 2; smart(ys, y - py); py = y; }
        if (z !== pz) { f |= 4; smart(zs, z - pz); pz = z; }
        vflags.push(f);
    }
    const ftypes = [], fv = [], fcol = [];
    let l = 0;
    for (const f of m.F) {
        ftypes.push(1);
        for (const v of f.slice(0, 3)) { smart(fv, v - l); l = v; }
        fcol.push(f[3] >> 8, f[3] & 255);
    }
    const tc = m.tex.length / 6;
    const parts = [vflags, ftypes, m.FP ?? [], m.FL ?? [], m.FI ?? [], m.VL ?? [], m.FA ?? [], fv, fcol, [...m.tex], xs, ys, zs];
    const foot = [vc >> 8, vc & 255, fc >> 8, fc & 255, tc, m.FI ? 1 : 0, m.FP ? 255 : m.pri, m.FA ? 1 : 0, m.FL ? 1 : 0, m.VL ? 1 : 0];
    for (const n of [xs.length, ys.length, zs.length, fv.length]) foot.push(n >> 8, n & 255);
    fs.writeFileSync(file, Buffer.from([...parts.flat(), ...foot]));
}

export const load = (root, name) => readOb2(path.join(root, name + '.ob2'));
export const save = (root, name, m) => writeOb2(path.join(root, name + '.ob2'), m);

/** Merge several models into one (vertex/face lists appended; optional per-face arrays filled with defaults). */
export function merge(...models) {
    const out = { V: [], VL: null, F: [], FP: null, FL: null, FI: null, FA: null, pri: models[0].pri, tex: Buffer.alloc(0) };
    const any = k => models.some(m => m[k]);
    if (any('VL')) out.VL = [];
    if (any('FP') || models.some(m => m.pri !== models[0].pri)) out.FP = [];
    if (any('FL')) out.FL = [];
    if (any('FI')) out.FI = [];
    if (any('FA')) out.FA = [];
    const texParts = [];
    let texBase = 0;
    for (const m of models) {
        const base = out.V.length;
        out.V.push(...m.V.map(v => [...v]));
        if (out.VL) out.VL.push(...(m.VL ?? m.V.map(() => 0)));
        for (let i = 0; i < m.F.length; i++) {
            const f = m.F[i];
            out.F.push([f[0] + base, f[1] + base, f[2] + base, f[3]]);
            if (out.FP) out.FP.push(m.FP ? m.FP[i] : m.pri);
            if (out.FL) out.FL.push(m.FL ? m.FL[i] : 0);
            if (out.FI) {
                let fi = m.FI ? m.FI[i] : 0;
                if (fi & 2) fi = ((((fi >> 2) + texBase) << 2) | (fi & 3)) & 255;
                out.FI.push(fi);
            }
            if (out.FA) out.FA.push(m.FA ? m.FA[i] : 0);
        }
        texParts.push(m.tex);
        texBase += m.tex.length / 6;
    }
    out.tex = Buffer.concat(texParts);
    return out;
}

/** Add a closed shape (vertices + triangles) to a model. Each new vertex takes the label of the nearest existing one. */
export function addShape(m, verts, tris, colour, { pri = null, label = null } = {}) {
    const base = m.V.length;
    for (const v of verts) {
        if (m.VL) {
            let best = 0, bd = Infinity;
            if (label === null) {
                for (let i = 0; i < base; i++) {
                    const d = (m.V[i][0] - v[0]) ** 2 + (m.V[i][1] - v[1]) ** 2 + (m.V[i][2] - v[2]) ** 2;
                    if (d < bd) {
                        bd = d;
                        best = m.VL[i];
                    }
                }
            } else best = label;
            m.VL.push(best);
        }
        m.V.push(v.map(Math.round));
    }
    for (const t of tris) {
        m.F.push([t[0] + base, t[1] + base, t[2] + base, t[3] ?? colour]);
        if (m.FP) m.FP.push(pri ?? m.FP[0] ?? 0);
        if (m.FL) m.FL.push(0);
        if (m.FI) m.FI.push(0);
        if (m.FA) m.FA.push(0);
    }
    return m;
}

/** A pyramid spike from a base centre along a direction (4-sided). */
export function spike(m, at, dir, len, r, colour, opts) {
    const n = Math.hypot(...dir), d = dir.map(x => x / n);
    // two axes perpendicular to d
    const up = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const u = cr(d, up), un = Math.hypot(...u), U = u.map(x => x / un), W = cr(d, U);
    const p = (s, t) => at.map((x, i) => x + U[i] * s + W[i] * t);
    const verts = [p(r, 0), p(0, r), p(-r, 0), p(0, -r), at.map((x, i) => x + d[i] * len)];
    const tris = [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [0, 3, 2], [0, 2, 1]];
    return addShape(m, verts, tris, colour, opts);
}

export const bounds = m => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const v of m.V) {
        for (let i = 0; i < 3; i++) {
            lo[i] = Math.min(lo[i], v[i]);
            hi[i] = Math.max(hi[i], v[i]);
        }
    }
    return { lo, hi };
};
export const colours = m => {
    const c = new Map();
    for (const f of m.F) c.set(f[3], (c.get(f[3]) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
};
