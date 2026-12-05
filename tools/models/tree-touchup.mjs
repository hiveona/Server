// A light touch on the 2004 trees: the same models, leaves and textures, made a little fuller. Each tree keeps
// its shape; we add a second, smaller layer of its own leaves inside the crown (turned a little, so it fills the
// gaps you could see sky through) and a few roots flaring from the foot of the trunk. Also builds a sawn stump
// per tree, in that tree's own bark colour, with rings on the cut. Usage:
//   node tools/models/tree-touchup.mjs data/src/models/loc
import path from 'path';
import { load, save, merge, writeOb2 } from './ob2.mjs';

const out = process.argv[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => mul(a, 1 / (Math.hypot(...a) || 1));
const lerp = (a, b, t) => add(a, mul(sub(b, a), t));


function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

class TreeMesh {
    constructor() {
        this.V = [];
        this.F = [];
        this.FI = [];
        this.T = [];
    }
    v(p) {
        this.V.push(p.map(Math.round));
        return this.V.length - 1;
    }
    // wind a, b, c so the face looks along `out`
    wind(a, b, c, out) {
        const A = this.V[a], B = this.V[b], C = this.V[c];
        return dot(cross(sub(B, A), sub(C, A)), out) < 0 ? [a, c, b] : [a, b, c];
    }
    tri(a, b, c, col, out, flat = true) {
        this.F.push([...this.wind(a, b, c, out), col]);
        this.FI.push(flat ? 1 : 0);
    }
    // a textured face; `map` is a texture mapping from mapping()
    ttri(a, b, c, tex, map, out) {
        this.F.push([...(out ? this.wind(a, b, c, out) : [a, b, c]), tex]);
        this.FI.push(2 | (map << 2));
    }
    // a texture mapping: P is the texture's top-left corner, P->M runs along u, P->N along v
    mapping(P, M, N) {
        if (this.T.length >= 64) throw new Error('more than 64 texture mappings in one model');
        this.T.push([this.v(P), this.v(M), this.v(N)]);
        return this.T.length - 1;
    }
    save(name) {
        const tex = [];
        for (const t of this.T) for (const i of t) tex.push(i >> 8, i & 255);
        const m = { V: this.V, F: this.F, FI: this.FI, FP: null, FL: null, VL: null, FA: null, pri: 0, tex: Buffer.from(tex) };
        writeOb2(path.join(out, `model_${name}.ob2`), m);
        console.log(name, 'verts', this.V.length, 'faces', this.F.length, 'maps', this.T.length);
    }
}

function limb(m, pts, radii, sides, bark, r, { twist = 0, rough = 0.12, cap = null } = {}) {
    const rings = pts.map((c, i) => {
        const dir = norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]));
        const up = Math.abs(dir[1]) < 0.9 ? [0, -1, 0] : [1, 0, 0];
        const u = norm(cross(dir, up)), w = cross(dir, u);
        const ring = [];
        for (let k = 0; k < sides; k++) {
            const a = (k / sides) * Math.PI * 2 + twist * i;
            const j = 1 + rough * (r() * 2 - 1);
            ring.push(m.v(add(c, add(mul(u, Math.cos(a) * radii[i] * j), mul(w, Math.sin(a) * radii[i] * j)))));
        }
        return { ring, c };
    });
    for (let i = 0; i < rings.length - 1; i++)
        for (let k = 0; k < sides; k++) {
            const k2 = (k + 1) % sides;
            const A = rings[i].ring[k], B = rings[i].ring[k2], C = rings[i + 1].ring[k2], D = rings[i + 1].ring[k];
            const o = sub(lerp(m.V[A], m.V[C], 0.5), lerp(rings[i].c, rings[i + 1].c, 0.5));
            const col = bark[(k + i) % bark.length];
            m.tri(A, B, C, col, o);
            m.tri(A, C, D, col, o);
        }
    const top = rings[rings.length - 1];
    const tc = m.v(top.c);
    const capCol = cap ?? bark[0];
    for (let k = 0; k < sides; k++) m.tri(tc, top.ring[k], top.ring[(k + 1) % sides], capCol, sub(top.c, rings[rings.length - 2].c));
    return rings;
}

function roots(m, n, r0, len, h, bark, r, rot = 0) {
    for (let k = 0; k < n; k++) {
        const a = rot + (k / n) * Math.PI * 2 + (r() - 0.5) * 0.5;
        const d = [Math.cos(a), 0, Math.sin(a)], s = [-Math.sin(a), 0, Math.cos(a)];
        const L = len * (0.75 + r() * 0.5);
        const base1 = m.v(add(mul(d, r0 * 0.6), mul(s, -r0 * 0.35)));
        const base2 = m.v(add(mul(d, r0 * 0.6), mul(s, r0 * 0.35)));
        const top = m.v(add(mul(d, r0 * 0.7), [0, -h * (0.8 + r() * 0.4), 0]));
        const tip = m.v(add(mul(d, r0 + L), [0, 4, 0]));
        const col = bark[k % bark.length];
        m.tri(base1, top, tip, col, sub(mul(s, -1), [0, 0.2, 0]));
        m.tri(base2, tip, top, col, add(s, [0, -0.2, 0]));
    }
}

function mote(m, c, s, col) {
    const p = [[s, 0, 0], [-s, 0, 0], [0, s, 0], [0, -s, 0], [0, 0, s], [0, 0, -s]].map(d => m.v(add(c, d)));
    const fs = [[0, 2, 4], [0, 4, 3], [0, 3, 5], [0, 5, 2], [1, 4, 2], [1, 3, 4], [1, 5, 3], [1, 2, 5]];
    for (const [a, b, cc] of fs) m.tri(p[a], p[b], p[cc], col, sub(mul(add(add(m.V[p[a]], m.V[p[b]]), m.V[p[cc]]), 1 / 3), c));
}

function stump(m, rad, h, bark, ring, r, nRoots = 4, rootLen = 40) {
    limb(m, [[0, 6, 0], [0, -h * 0.6, 0], [0, -h, 0]], [rad * 1.15, rad, rad * 0.95], 8, bark, r, { rough: 0.1, cap: ring[0] });
    // rings on the cut: two smaller discs just above the top
    for (const [f, col, dy] of [[0.72, ring[1], 1], [0.38, ring[2], 2]]) {
        const c = m.v([0, -h - dy, 0]);
        const pts = [];
        for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            pts.push(m.v([Math.cos(a) * rad * 0.95 * f, -h - dy, Math.sin(a) * rad * 0.95 * f]));
        }
        for (let k = 0; k < 8; k++) m.tri(c, pts[k], pts[(k + 1) % 8], col, [0, -1, 0]);
    }
    roots(m, nRoots, rad, rootLen, h * 0.4, bark, r);
}

// ---------- touch up a 2004 tree ----------
const isLeaf = (m, i) => m.FI && m.FI[i] & 2;

function fuller(m, { scale = 0.84, turn = 0.6, lift = 0 } = {}) {
    const leafVerts = new Set();
    m.F.forEach((f, i) => isLeaf(m, i) && f.slice(0, 3).forEach(v => leafVerts.add(v)));
    const c = [0, 0, 0];
    for (const v of leafVerts) for (let k = 0; k < 3; k++) c[k] += m.V[v][k] / leafVerts.size;
    const cs = Math.cos(turn), sn = Math.sin(turn);
    const tf = p => {
        const d = sub(p, c);
        return [c[0] + (d[0] * cs - d[2] * sn) * scale, c[1] + d[1] * scale + lift, c[2] + (d[0] * sn + d[2] * cs) * scale].map(Math.round);
    };
    const maps = m.tex.length / 6;
    const tex = [...m.tex];
    const mapCopy = new Map();
    const vertCopy = new Map();
    const vcopy = v => {
        if (!vertCopy.has(v)) {
            m.V.push(tf(m.V[v]));
            vertCopy.set(v, m.V.length - 1);
        }
        return vertCopy.get(v);
    };
    const faces = m.F.length;
    let added = 0;
    for (let i = 0; i < faces; i++) {
        if (!isLeaf(m, i)) continue;
        const map = m.FI[i] >> 2;
        if (!mapCopy.has(map)) {
            if (maps + mapCopy.size >= 64) continue; // a model holds at most 64 texture mappings
            const pmn = [0, 1, 2].map(k => (m.tex[map * 6 + k * 2] << 8) | m.tex[map * 6 + k * 2 + 1]);
            for (const v of pmn) {
                const nv = vcopy(v);
                tex.push(nv >> 8, nv & 255);
            }
            mapCopy.set(map, maps + mapCopy.size);
        }
        const [a, b, cc, col] = m.F[i];
        m.F.push([vcopy(a), vcopy(b), vcopy(cc), col]);
        m.FI.push((mapCopy.get(map) << 2) | (m.FI[i] & 3));
        if (m.FP) m.FP.push(m.FP[i]);
        if (m.FL) m.FL.push(0);
        if (m.FA) m.FA.push(m.FA[i]);
        added++;
    }
    m.tex = Buffer.from(tex);
    return added;
}

// make a tree taller: scale it all by `a`, then lift everything above the foot of the trunk by `lift`, so the
// trunk grows longer under the crown. `tall` is the new height as a multiple of the old one
function grow(m, a, tall, cut = -50, thick = 1.15) {
    const h = -Math.min(...m.V.map(v => v[1]));
    const lift = Math.max(0, h * (tall - a));
    // trunk vertices (not used by any leaf face) also get thicker, so the taller trunk doesn't look spindly
    const leaf = new Set();
    m.F.forEach((f, i) => isLeaf(m, i) && f.slice(0, 3).forEach(v => leaf.add(v)));
    m.V = m.V.map(([x, y, z], i) => {
        const t = leaf.has(i) ? 1 : thick;
        const v = [x * a * t, y * a, z * a * t];
        if (v[1] < cut) v[1] -= lift;
        return v.map(Math.round);
    });
}

// the trunk's colour, centre and radius at the ground
function foot(m) {
    const cols = new Map();
    m.F.forEach((f, i) => !isLeaf(m, i) && cols.set(f[3], (cols.get(f[3]) ?? 0) + 1));
    const bark = [...cols.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const low = new Set();
    m.F.forEach((f, i) => !isLeaf(m, i) && f[3] === bark && f.slice(0, 3).forEach(v => m.V[v][1] > -24 && low.add(v)));
    const c = [0, 0, 0];
    for (const v of low) for (const k of [0, 2]) c[k] += m.V[v][k] / low.size;
    let r = 0;
    for (const v of low) r += Math.hypot(m.V[v][0] - c[0], m.V[v][2] - c[2]) / low.size;
    let pri = 0;
    m.F.forEach((f, i) => f[3] === bark && m.FP && (pri = m.FP[i]));
    return { bark, c, r, pri };
}

function withRoots(m, n, len, seed) {
    const { bark, c, r, pri } = foot(m);
    const rm = new TreeMesh();
    roots(rm, n, r, len, r * 0.9, [bark], rng(seed));
    for (const v of rm.V) { v[0] += c[0]; v[2] += c[2]; }
    const part = { V: rm.V, F: rm.F, FI: rm.FI, FP: m.FP ? rm.F.map(() => pri) : null, FL: null, VL: null, FA: null, pri: m.pri, tex: Buffer.alloc(0) };
    return merge(m, part);
}

// HSL16 helpers: the 2004 trunk colours are dark; lighten for the cut wood
const H = c => ({ h: c >> 10, s: (c >> 7) & 7, l: c & 127 });
const hsl16 = (h, s, l) => (h << 10) | (s << 7) | Math.max(0, Math.min(127, l));

const SRC = 'data/src/models/loc';
const TREES = [
    // [old model, new name, roots, root length, scale, new height as a multiple of the old]
    ['model_loc_1276_8', 'treefix_normal', 4, 27, 1.15, 1.5],
    ['model_loc_1278_8', 'treefix_normal2', 4, 27, 1.15, 1.5],
    ['model_loc_1281_8', 'treefix_oak', 6, 47, 1.15, 1.5],
    ['model_loc_1307_8', 'treefix_maple', 4, 30, 1.15, 1.5],
    ['model_loc_1308_8', 'treefix_willow', 5, 32, 1.15, 1.5],
    ['model_loc_1309_8', 'treefix_yew', 6, 47, 1.15, 1.5],
    ['model_loc_1306_8', 'treefix_magic', 5, 32, 1.15, 1.5],
    ['model_loc_1315_8', 'treefix_pine', 4, 25, 1.15, 1.5],
    ['model_loc_1316_8', 'treefix_pine_large', 5, 37, 1.15, 1.5]
];
let seed = 2004;
const barks = {};
for (const [src, name, n, len, a, tall] of TREES) {
    let m = load(SRC, src);
    grow(m, a, tall);
    const before = m.F.length;
    const added = fuller(m);
    barks[name] = foot(m).bark;
    m = withRoots(m, n, len, seed++);
    save(out, 'model_' + name, m);
    console.log(name, before, '->', m.F.length, 'faces (+' + added + ' leaves)');
}

// one stump per tree, in its own bark colour
const STUMPS = [
    ['normal', 'treefix_normal', 22, 30, 4, 30],
    ['oak', 'treefix_oak', 38, 36, 6, 46],
    ['willow', 'treefix_willow', 24, 32, 5, 32],
    ['maple', 'treefix_maple', 21, 32, 4, 28],
    ['yew', 'treefix_yew', 40, 38, 5, 40],
    ['magic', 'treefix_magic', 22, 34, 5, 30],
    ['pine', 'treefix_pine', 20, 30, 4, 26],
    ['pine_large', 'treefix_pine_large', 30, 36, 5, 36]
];
for (const [name, tree, rad, h, n, len] of STUMPS) {
    const b = H(barks[tree]);
    const bark = [barks[tree], hsl16(b.h, b.s, b.l - 4), hsl16(b.h, b.s, b.l + 6)];
    const ring = [hsl16(6, 4, 74), hsl16(5, 4, 60), hsl16(5, 4, 48)];
    const m = new TreeMesh();
    const r = rng(seed++);
    stump(m, rad * 1.15, h * 1.1, bark, ring, r, n, len * 1.15);
    if (name === 'magic') mote(m, [0, -50, 0], 5, hsl16(32, 4, 120));
    m.save('stump_' + name);
}
