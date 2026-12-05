// Wenmoor's trees and their stumps. Same build as the 2004 trees (a solid trunk + leafy clumps covered in a
// see-through leaf texture), but each wood tier gets its own silhouette, bark and leaf texture so you can tell them
// apart at a glance. Leaf textures are ours: tools/models/leaf-textures.py -> data/src/textures/wm_leaf_*.png.
// Ground is y = 0, y is negative upwards, 128 units to a tile. Usage:
//   node tools/models/tree-models.mjs data/src/models/loc
import path from 'path';
import { hsl } from './model-lib.mjs';
import { writeOb2 } from './ob2.mjs';

const out = process.argv[2];

// texture ids (data/src/pack/texture.pack)
const TEX = { green: 53, oak: 54, willow: 55, maple: 56, yew: 57, magic: 58, pine: 59, red: 60, spore: 61 };

// ---------- a small mesh with textured faces ----------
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

// ---------- parts ----------

// a tapering tube along pts (bottom to top); bark colours alternate round the sides for a carved, low-poly look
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

// roots: low wedges flaring out from the foot of the trunk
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

// a leafy clump: a lumpy ball wrapped in a see-through leaf texture (projected from the side, the front and the
// top, whichever the face looks along), round a solid core so gaps in the leaves read as shade, not holes
function clump(m, c, [rx, ry, rz], tex, core, r, { rings = 3, sides = 7, lump = 0.16, flatBottom = 0.55, vMax = 1 } = {}) {
    // vMax < 1 uses only the top part of the texture (the willow's leafy band)
    const s = 1.04, v = 1 / vMax;
    const mx = m.mapping(add(c, [0, -ry * s, -rz * s]), add(c, [0, -ry * s, rz * s]), add(c, [0, -ry * s + 2 * ry * s * v, -rz * s]));
    const mz = m.mapping(add(c, [-rx * s, -ry * s, 0]), add(c, [rx * s, -ry * s, 0]), add(c, [-rx * s, -ry * s + 2 * ry * s * v, 0]));
    const my = m.mapping(add(c, [-rx * s, 0, -rz * s]), add(c, [rx * s, 0, -rz * s]), add(c, [-rx * s, 0, -rz * s + 2 * rz * s * v]));
    const rot = r() * Math.PI;
    const ball = (f, jitter, rings, sides) => {
        const top = m.v(add(c, [0, -ry * f, 0]));
        const bot = m.v(add(c, [0, ry * f * flatBottom, 0]));
        const R = [];
        for (let i = 1; i < rings; i++) {
            const t = (i / rings) * Math.PI;
            const y = -Math.cos(t) * ry * f * (t > Math.PI / 2 ? flatBottom : 1);
            const ring = [];
            for (let k = 0; k < sides; k++) {
                const a = rot + ((k + (i % 2) * 0.5) / sides) * Math.PI * 2;
                const j = 1 + (jitter ? lump * (r() * 2 - 1) : 0);
                ring.push(m.v(add(c, [Math.cos(a) * Math.sin(t) * rx * f * j, y, Math.sin(a) * Math.sin(t) * rz * f * j])));
            }
            R.push(ring);
        }
        return { top, bot, R };
    };
    const faces = ({ top, bot, R }, sides, put) => {
        for (let k = 0; k < sides; k++) put(top, R[0][k], R[0][(k + 1) % sides]);
        for (let i = 0; i < R.length - 1; i++)
            for (let k = 0; k < sides; k++) {
                const k2 = (k + 1) % sides;
                // rings are offset by half a step, so stitch with the matching neighbour
                if (i % 2 === 0) {
                    put(R[i][k], R[i][k2], R[i + 1][k]);
                    put(R[i][k2], R[i + 1][k2], R[i + 1][k]);
                } else {
                    put(R[i][k], R[i][k2], R[i + 1][k2]);
                    put(R[i][k], R[i + 1][k2], R[i + 1][k]);
                }
            }
        const L = R[R.length - 1];
        for (let k = 0; k < sides; k++) put(bot, L[(k + 1) % sides], L[k]);
    };
    const inner = ball(0.8, false, 2, 5);
    faces(inner, 5, (a, b, cc) => {
        const o = sub(lerp(lerp(m.V[a], m.V[b], 0.5), m.V[cc], 1 / 3), c);
        m.tri(a, b, cc, o[1] > ry * 0.2 ? core[0] : core[1], o, false);
    });
    const outer = ball(1, true, rings, sides);
    faces(outer, sides, (a, b, cc) => {
        const ctr = mul(add(add(m.V[a], m.V[b]), m.V[cc]), 1 / 3);
        const o = sub(ctr, c);
        const n = [Math.abs(o[0]) / rx, Math.abs(o[1]) / ry, Math.abs(o[2]) / rz];
        const map = n[1] > Math.max(n[0], n[2]) * 1.15 ? my : n[0] > n[2] ? mx : mz;
        m.ttri(a, b, cc, tex, map, o);
    });
}

// one tier of a conifer: a cone skirt of needles with a dark underside
function tier(m, c, rad, h, tex, under, r, sides = 9) {
    const s = 1.02;
    const mx = m.mapping(add(c, [0, -h, -rad * s]), add(c, [0, -h, rad * s]), add(c, [0, 0, -rad * s]));
    const mz = m.mapping(add(c, [-rad * s, -h, 0]), add(c, [rad * s, -h, 0]), add(c, [-rad * s, 0, 0]));
    const apex = m.v(add(c, [0, -h, 0]));
    const rot = r() * Math.PI;
    const rim = [];
    for (let k = 0; k < sides; k++) {
        const a = rot + (k / sides) * Math.PI * 2;
        const j = 1 + 0.12 * (r() * 2 - 1);
        rim.push(m.v(add(c, [Math.cos(a) * rad * j, 6 + r() * 10, Math.sin(a) * rad * j])));
    }
    const mid = m.v(add(c, [0, -h * 0.25, 0]));
    for (let k = 0; k < sides; k++) {
        const k2 = (k + 1) % sides;
        const o = sub(lerp(m.V[rim[k]], m.V[rim[k2]], 0.5), add(c, [0, -h * 0.6, 0]));
        m.ttri(apex, rim[k], rim[k2], tex, Math.abs(o[0]) > Math.abs(o[2]) ? mx : mz, o);
        m.tri(mid, rim[k2], rim[k], under, [0, 1, 0], false);
    }
}

// a willow's hanging strands: sheets round the edge of the crown, each bending outwards as it falls, of
// different lengths, drawn on both sides so you see the far side through the gaps
function strands(m, c, rad, yTop, yBot, n, tex, r) {
    const rot = r() * Math.PI;
    for (let k = 0; k < n; k++) {
        const a = rot + (k / n) * Math.PI * 2 + (r() - 0.5) * 0.3;
        const d = [Math.cos(a), 0, Math.sin(a)], s = [-Math.sin(a), 0, Math.cos(a)];
        const half = ((Math.PI * rad) / n) * 1.35;
        const R = rad * (0.9 + r() * 0.2);
        const bot = yBot + (r() - 0.3) * 70;
        const mid = yTop + (bot - yTop) * 0.4;
        const P = (out, y, side) => add(c, add(mul(d, out), [s[0] * side, y, s[2] * side]));
        const t0 = m.v(P(R, yTop, -half)), t1 = m.v(P(R, yTop, half));
        const m0 = m.v(P(R + 18, mid, -half * 1.05)), m1 = m.v(P(R + 18, mid, half * 1.05));
        const b0 = m.v(P(R + 30, bot, -half * 1.1)), b1 = m.v(P(R + 30, bot, half * 1.1));
        // strands start 40% down the texture
        const top = P(R, yTop, -half), low = P(R + 24, bot, -half);
        const p0 = lerp(top, low, -0.66);
        const map = m.mapping(p0, add(p0, sub(m.V[t1], m.V[t0])), low);
        for (const o of [d, mul(d, -1)]) {
            m.ttri(t0, t1, m1, tex, map, o);
            m.ttri(t0, m1, m0, tex, map, o);
            m.ttri(m0, m1, b1, tex, map, o);
            m.ttri(m0, b1, b0, tex, map, o);
        }
    }
}

// a little glowing mote (magic trees)
function mote(m, c, s, col) {
    const p = [[s, 0, 0], [-s, 0, 0], [0, s, 0], [0, -s, 0], [0, 0, s], [0, 0, -s]].map(d => m.v(add(c, d)));
    const fs = [[0, 2, 4], [0, 4, 3], [0, 3, 5], [0, 5, 2], [1, 4, 2], [1, 3, 4], [1, 5, 3], [1, 2, 5]];
    for (const [a, b, cc] of fs) m.tri(p[a], p[b], p[cc], col, sub(mul(add(add(m.V[p[a]], m.V[p[b]]), m.V[p[cc]]), 1 / 3), c));
}

// a sawn stump: bark sides, a cut top with rings, roots into the ground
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

// ---------- palettes ----------
const BARK = {
    normal: [hsl(104, 74, 44), hsl(88, 62, 38), hsl(118, 86, 52)],
    oak: [hsl(92, 74, 52), hsl(76, 60, 42), hsl(108, 88, 62)],
    willow: [hsl(110, 96, 62), hsl(94, 82, 52), hsl(126, 110, 72)],
    maple: [hsl(96, 64, 50), hsl(80, 52, 42), hsl(112, 78, 58)],
    yew: [hsl(110, 48, 34), hsl(92, 38, 28), hsl(128, 60, 40)],
    magic: [hsl(178, 190, 196), hsl(150, 164, 176), hsl(206, 214, 218)],
    pine: [hsl(84, 50, 36), hsl(70, 40, 30), hsl(98, 60, 42)],
    red: [hsl(104, 44, 36), hsl(86, 34, 30), hsl(120, 54, 42)]
};
const CORE = {
    green: [hsl(30, 54, 18), hsl(44, 72, 24)],
    oak: [hsl(34, 44, 16), hsl(52, 64, 22)],
    willow: [hsl(54, 76, 26), hsl(72, 98, 34)],
    maple: [hsl(90, 22, 12), hsl(140, 42, 18)],
    yew: [hsl(8, 20, 14), hsl(14, 32, 22)],
    magic: [hsl(12, 40, 56), hsl(20, 66, 86)],
    red: [hsl(60, 8, 12), hsl(96, 16, 18)],
    spore: [hsl(42, 14, 60), hsl(64, 24, 88)]
};
const UNDER = { pine: hsl(12, 30, 16), red: hsl(56, 10, 14) };
const CUT = [hsl(210, 168, 116), hsl(180, 136, 90), hsl(150, 108, 70)];
const CUT_DARK = [hsl(170, 110, 84), hsl(136, 82, 62), hsl(104, 60, 46)];
const CUT_PALE = [hsl(222, 226, 222), hsl(186, 206, 210), hsl(150, 190, 200)];

// ---------- the trees ----------
const trees = {
    // common tree (2x2): a short trunk that forks into a round, lumpy crown
    tree_normal(m, r) {
        const B = BARK.normal;
        limb(m, [[0, 4, 0], [4, -70, 2], [8, -140, -2]], [22, 17, 14], 7, B, r);
        roots(m, 4, 20, 26, 22, B, r);
        limb(m, [[6, -120, 0], [-34, -170, 20], [-50, -190, 30]], [11, 8, 6], 5, B, r);
        limb(m, [[8, -125, 0], [40, -170, -18], [56, -186, -26]], [11, 8, 6], 5, B, r);
        clump(m, [4, -220, 0], [92, 70, 88], TEX.green, CORE.green, r);
        clump(m, [-54, -188, 32], [62, 50, 60], TEX.green, CORE.green, r);
        clump(m, [56, -194, -26], [62, 50, 60], TEX.green, CORE.green, r);
        clump(m, [-6, -272, -8], [64, 48, 62], TEX.green, CORE.green, r);
        clump(m, [20, -180, 58], [54, 42, 50], TEX.green, CORE.green, r);
    },
    // a second common tree (2x2), taller and leaning, with two crowns
    tree_normal2(m, r) {
        const B = BARK.normal;
        limb(m, [[0, 4, 0], [-8, -80, 4], [-20, -160, 8], [-24, -200, 10]], [24, 18, 14, 11], 7, B, r);
        roots(m, 5, 22, 28, 22, B, r);
        limb(m, [[-16, -150, 6], [30, -210, -10], [48, -240, -14]], [11, 8, 6], 5, B, r);
        clump(m, [-26, -270, 12], [84, 66, 80], TEX.green, CORE.green, r);
        clump(m, [52, -250, -16], [66, 54, 64], TEX.green, CORE.green, r);
        clump(m, [-60, -220, -24], [58, 46, 56], TEX.green, CORE.green, r);
        clump(m, [-10, -330, 0], [56, 44, 54], TEX.green, CORE.green, r);
    },
    // oak (3x3): a thick, short trunk on big roots, heavy limbs and a wide, flat-topped crown in olive and gold
    tree_oak(m, r) {
        const B = BARK.oak;
        limb(m, [[0, 6, 0], [0, -70, 0], [4, -150, 2]], [40, 32, 28], 8, B, r);
        roots(m, 6, 36, 46, 34, B, r);
        const arms = [[0.3, 120], [2.4, 115], [4.3, 125]];
        for (const [a, d] of arms) {
            const tip = [Math.cos(a) * d, -250, Math.sin(a) * d];
            limb(m, [[0, -140, 0], lerp([0, -140, 0], tip, 0.5).map((v, i) => (i === 1 ? v - 20 : v)), tip], [18, 13, 8], 6, B, r);
        }
        for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + 0.3;
            const d = 112 + r() * 20;
            clump(m, [Math.cos(a) * d, -262 + r() * 20, Math.sin(a) * d], [78, 56, 76], TEX.oak, CORE.oak, r);
        }
        clump(m, [0, -320, 0], [104, 62, 100], TEX.oak, CORE.oak, r);
        clump(m, [-30, -372, 26], [64, 44, 62], TEX.oak, CORE.oak, r);
        clump(m, [44, -360, -30], [60, 42, 58], TEX.oak, CORE.oak, r);
    },
    // willow (2x2): a forked trunk under a dome, with a curtain of pale strands hanging almost to the ground
    tree_willow(m, r) {
        const B = BARK.willow;
        limb(m, [[0, 4, 0], [6, -80, 0], [0, -170, 4]], [24, 18, 15], 7, B, r);
        roots(m, 4, 22, 30, 24, B, r);
        limb(m, [[0, -150, 0], [-40, -220, 20], [-60, -250, 26]], [12, 9, 6], 5, B, r);
        limb(m, [[2, -150, 0], [44, -225, -16], [62, -248, -22]], [12, 9, 6], 5, B, r);
        clump(m, [0, -262, 0], [112, 66, 110], TEX.willow, CORE.willow, r, { flatBottom: 0.3, vMax: 0.4 });
        clump(m, [-10, -318, 10], [70, 44, 68], TEX.willow, CORE.willow, r, { vMax: 0.4 });
        strands(m, [0, 0, 0], 104, -262, -60, 13, TEX.willow, r);
        strands(m, [0, 0, 0], 66, -250, -90, 8, TEX.willow, r);
    },
    // maple (2x2): a tall straight trunk and an upright oval crown in autumn orange and red
    tree_maple(m, r) {
        const B = BARK.maple;
        limb(m, [[0, 4, 0], [2, -110, 0], [0, -230, 2]], [21, 16, 11], 7, B, r);
        roots(m, 4, 20, 26, 22, B, r);
        limb(m, [[0, -150, 0], [-40, -210, 26]], [9, 6], 5, B, r);
        limb(m, [[0, -170, 0], [44, -230, -22]], [9, 6], 5, B, r);
        clump(m, [0, -238, 0], [86, 70, 84], TEX.maple, CORE.maple, r);
        clump(m, [-50, -212, 30], [58, 50, 56], TEX.maple, CORE.maple, r);
        clump(m, [52, -232, -24], [56, 50, 54], TEX.maple, CORE.maple, r);
        clump(m, [6, -318, -4], [72, 60, 70], TEX.maple, CORE.maple, r);
        clump(m, [-4, -390, 6], [48, 44, 46], TEX.maple, CORE.maple, r);
    },
    // yew (3x3): several twisted red-brown stems and a dark, dense crown in flat layers
    tree_yew(m, r) {
        const B = BARK.yew;
        for (const [a, lean] of [[0.2, 30], [2.3, 34], [4.2, 28]]) {
            const d = [Math.cos(a), 0, Math.sin(a)];
            limb(m, [add(mul(d, 26), [0, 6, 0]), add(mul(d, 18), [0, -80, 0]), add(mul(d, lean), [0, -170, 0]), add(mul(d, lean * 2.2), [0, -230, 0])], [26, 20, 15, 9], 6, B, r, { twist: 0.3 });
        }
        roots(m, 7, 44, 44, 30, B, r);
        for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            clump(m, [Math.cos(a) * 112, -170 + r() * 16, Math.sin(a) * 112], [78, 40, 76], TEX.yew, CORE.yew, r);
        }
        for (let k = 0; k < 4; k++) {
            const a = (k / 4) * Math.PI * 2 + 0.6;
            clump(m, [Math.cos(a) * 74, -262 + r() * 12, Math.sin(a) * 74], [74, 40, 72], TEX.yew, CORE.yew, r);
        }
        clump(m, [0, -220, 0], [110, 56, 108], TEX.yew, CORE.yew, r);
        clump(m, [0, -340, 0], [74, 50, 72], TEX.yew, CORE.yew, r);
    },
    // magic (2x2): a pale, twisting silver trunk under floating puffs of blue-green leaves, with glowing motes
    tree_magic(m, r) {
        const B = BARK.magic;
        const path = [];
        for (let i = 0; i <= 5; i++) path.push([Math.sin(i * 1.1) * 16, 4 - i * 52, Math.cos(i * 1.1) * 12]);
        limb(m, path, [22, 18, 15, 12, 10, 8], 6, B, r, { twist: 0.25 });
        roots(m, 5, 20, 34, 24, B, r);
        limb(m, [[8, -170, 0], [-36, -230, 22], [-62, -280, 28]], [9, 7, 5], 5, B, r);
        limb(m, [[8, -190, 0], [46, -250, -14], [64, -290, -18]], [9, 7, 5], 5, B, r);
        clump(m, [0, -270, 0], [84, 62, 82], TEX.magic, CORE.magic, r);
        clump(m, [-64, -300, 28], [54, 42, 52], TEX.magic, CORE.magic, r);
        clump(m, [64, -310, -18], [54, 42, 52], TEX.magic, CORE.magic, r);
        clump(m, [0, -356, 0], [56, 42, 54], TEX.magic, CORE.magic, r);
        const GLOW = hsl(210, 250, 255);
        for (const p of [[-90, -200, 40], [80, -220, -60], [30, -160, 90], [-60, -380, -30], [96, -330, 40], [-20, -120, -80]]) mote(m, p, 5, GLOW);
    },
    // evergreen (2x2): a narrow trunk with four needle tiers
    tree_pine(m, r) {
        limb(m, [[0, 4, 0], [0, -200, 0], [0, -380, 0]], [18, 12, 6], 6, BARK.pine, r);
        roots(m, 4, 18, 22, 18, BARK.pine, r);
        tier(m, [0, -50, 0], 112, 150, TEX.pine, UNDER.pine, r);
        tier(m, [0, -140, 0], 92, 136, TEX.pine, UNDER.pine, r);
        tier(m, [0, -220, 0], 70, 124, TEX.pine, UNDER.pine, r);
        tier(m, [0, -292, 0], 46, 112, TEX.pine, UNDER.pine, r);
    },
    // large evergreen (3x3): five tiers, much taller
    tree_pine_large(m, r) {
        limb(m, [[0, 4, 0], [0, -260, 0], [0, -540, 0]], [28, 18, 8], 7, BARK.pine, r);
        roots(m, 6, 26, 34, 26, BARK.pine, r);
        tier(m, [0, -70, 0], 168, 190, TEX.pine, UNDER.pine, r, 11);
        tier(m, [0, -170, 0], 140, 176, TEX.pine, UNDER.pine, r, 10);
        tier(m, [0, -270, 0], 112, 160, TEX.pine, UNDER.pine, r, 10);
        tier(m, [0, -360, 0], 82, 146, TEX.pine, UNDER.pine, r, 9);
        tier(m, [0, -440, 0], 54, 130, TEX.pine, UNDER.pine, r, 8);
    },
    // ---- stumps, one per tree, sized to its trunk
    stump_normal(m, r) {
        stump(m, 22, 30, BARK.normal, CUT, r);
    },
    stump_oak(m, r) {
        stump(m, 40, 38, BARK.oak, CUT, r, 6, 50);
    },
    stump_willow(m, r) {
        stump(m, 24, 34, BARK.willow, CUT, r);
    },
    stump_maple(m, r) {
        stump(m, 21, 32, BARK.maple, [hsl(226, 176, 120), hsl(204, 140, 92), hsl(176, 108, 70)], r);
    },
    stump_yew(m, r) {
        stump(m, 44, 40, BARK.yew, CUT_DARK, r, 7, 46);
    },
    stump_magic(m, r) {
        stump(m, 22, 34, BARK.magic, CUT_PALE, r, 5);
        mote(m, [0, -50, 0], 5, hsl(210, 250, 255));
    },
    stump_pine(m, r) {
        stump(m, 20, 30, BARK.pine, CUT, r, 4, 28);
    },
    stump_pine_large(m, r) {
        stump(m, 30, 36, BARK.pine, CUT, r, 6, 40);
    }
};

let seed = 2004;
for (const [name, fn] of Object.entries(trees)) {
    const m = new TreeMesh();
    fn(m, rng(seed++));
    m.save(name);
}
