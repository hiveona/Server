// The Hollow King, Wenmoor's final boss: a stone-and-root giant woken under the Hollow Keep. Three phase looks
// (1 maul, 2 thorns, 3 burning core) on the 2004 giant's skeleton (labels below); his own animations are written by
// tools/models/boss-anims.mjs.
// Built at the giant's scale (about 2 tiles tall); the npc config scales it up. y is negative upwards, -z is forward.
// Usage: node tools/models/boss-models.mjs data/src/models
import fs from 'fs';
import path from 'path';
import { hsl, Mesh, sub, add, mul, norm, cross, encode } from './model-lib.mjs';
import { writeOb2 } from './ob2.mjs';

const ROOT = process.argv[2] ?? 'data/src/models';
// Animation labels (the giant's skeleton, base_217). Each body part gets one label; the joints the animations turn
// about (hips, knees, shoulders, elbows, waist, neck) are loose marker vertices with labels nothing else uses, so
// every phase model pivots at exactly the same points whatever is growing on it.
const KNEE = -66, ELBOW = -172;
const LABEL = {
    head: () => 0,
    chest: () => 3,
    belly: () => 17,
    hips: () => 19,
    rShoulder: () => 5,
    lShoulder: () => 6,
    rArm: p => (p[1] < ELBOW ? 5 : 9),
    lArm: p => (p[1] < ELBOW ? 6 : 12),
    rHand: () => 11,
    lHand: () => 2,
    rLeg: p => (p[1] < KNEE ? 24 : 23),
    lLeg: p => (p[1] < KNEE ? 30 : 27),
    rFoot: () => 25,
    lFoot: () => 31
};
const JOINTS = { 20: [22, -128, 0], 21: [-22, -128, 0], 26: [17, KNEE, -2], 22: [17, KNEE, -2], 29: [-17, KNEE, -2], 28: [-17, KNEE, -2], 10: [50, -214, 0], 13: [-50, -214, 0], 7: [54, ELBOW, 2], 14: [-54, ELBOW, 2], 4: [0, -152, 0], 1: [0, -234, -18], 16: [0, -152, 0] };

const rgb = (r, g, b) => hsl(r, g, b);
const C = {
    stone: rgb(54, 50, 62),
    stone2: rgb(74, 68, 82),
    stone3: rgb(96, 90, 100),
    moss: rgb(66, 92, 40),
    moss2: rgb(84, 110, 50),
    root: rgb(112, 74, 42),
    root2: rgb(80, 52, 30),
    thorn: rgb(120, 104, 60),
    iron: rgb(52, 52, 60),
    haft: rgb(128, 88, 50),
    ember: rgb(214, 84, 24),
    core: rgb(255, 140, 30),
    core2: rgb(255, 196, 70),
    eye: rgb(255, 170, 40),
    eyeV: rgb(196, 120, 255),
    crystal: rgb(126, 70, 176),
    crystal2: rgb(170, 110, 220)
};

let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

class Boss {
    constructor() {
        this.m = new Mesh();
        this.L = [];
    }
    // add a vertex that follows one body part
    v(p, part) {
        this.L.push(LABEL[part](p));
        return this.m.v(p);
    }
    // a lumpy rock: r = [rx, ry, rz]; col(normal) picks each face's colour
    rock(c, r, part, col, { sides = 7, rings = 4, jit = 0.18, rot = rnd() * 6 } = {}) {
        const ids = [];
        for (let j = 0; j <= rings; j++) {
            const th = (j / rings) * Math.PI;
            const row = [];
            for (let k = 0; k < (j === 0 || j === rings ? 1 : sides); k++) {
                const ph = rot + (k / sides) * Math.PI * 2 + (j % 2) * (Math.PI / sides);
                const s = 1 + (j === 0 || j === rings ? 0 : jit * (rnd() * 2 - 1));
                row.push(this.v([c[0] + r[0] * Math.sin(th) * Math.cos(ph) * s, c[1] - r[1] * Math.cos(th) * s, c[2] + r[2] * Math.sin(th) * Math.sin(ph) * s], part));
            }
            ids.push(row);
        }
        const face = (a, b, d) => {
            const A = this.m.V[a], B = this.m.V[b], D = this.m.V[d];
            const mid = [0, 1, 2].map(k => (A[k] + B[k] + D[k]) / 3);
            const out = sub(mid, c);
            this.m.tri(a, b, d, col(norm(out), mid), 1, out);
        };
        for (let j = 0; j < rings; j++) {
            const a = ids[j], b = ids[j + 1];
            for (let k = 0; k < sides; k++) {
                const k2 = (k + 1) % sides;
                if (a.length === 1) face(a[0], b[k], b[k2]);
                else if (b.length === 1) face(a[k], a[k2], b[0]);
                else { face(a[k], a[k2], b[k2]); face(a[k], b[k2], b[k]); }
            }
        }
    }
    // a tapering tube through pts (radii per point; a radius of 0 makes a point)
    tube(pts, radii, part, col, sides = 5, col2 = col) {
        const rings = pts.map((p, i) => {
            const dir = sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]);
            const d = norm(dir), up = Math.abs(d[1]) < 0.9 ? [0, -1, 0] : [1, 0, 0];
            const u = norm(cross(d, up)), w = cross(d, u);
            const parts = Array.isArray(part) ? part[i] : part;
            if (radii[i] === 0) return [this.v(p, parts)];
            const out = [];
            for (let k = 0; k < sides; k++) {
                const a = (k / sides) * Math.PI * 2 + i * 0.5;
                out.push(this.v(add(p, add(mul(u, Math.cos(a) * radii[i]), mul(w, Math.sin(a) * radii[i]))), parts));
            }
            return out;
        });
        for (let i = 0; i < rings.length - 1; i++) {
            const a = rings[i], b = rings[i + 1];
            const mid = mul(add(pts[i], pts[i + 1]), 0.5);
            for (let k = 0; k < sides; k++) {
                const k2 = (k + 1) % sides, c = k % 2 ? col2 : col;
                const o = (x, y, z) => sub([0, 1, 2].map(q => (this.m.V[x][q] + this.m.V[y][q] + this.m.V[z][q]) / 3), mid);
                if (a.length === 1) this.m.tri(a[0], b[k2], b[k], c, 1, o(a[0], b[k2], b[k]));
                else if (b.length === 1) this.m.tri(a[k], a[k2], b[0], c, 1, o(a[k], a[k2], b[0]));
                else { this.m.tri(a[k], a[k2], b[k2], c, 1, o(a[k], a[k2], b[k2])); this.m.tri(a[k], b[k2], b[k], c, 1, o(a[k], b[k2], b[k])); }
            }
        }
        // flat caps on open ends
        for (const [r, p, q] of [[rings[0], pts[0], pts[1]], [rings[rings.length - 1], pts[pts.length - 1], pts[pts.length - 2]]]) {
            if (r.length < 3) continue;
            const out = sub(p, q);
            for (let k = 1; k < r.length - 1; k++) this.m.tri(r[0], r[k], r[k + 1], col2, 1, out);
        }
    }
    spike(at, dir, len, r, part, col, col2 = col) {
        const d = norm(dir);
        this.tube([at, add(at, mul(d, len * 0.45)), add(at, mul(d, len))], [r, r * 0.6, 0], part, col, 4, col2);
    }
    // a flat-ish box rotated round y by a
    slab(c, [sx, sy, sz], part, col, top = col) {
        this.rock(c, [sx, sy, sz], part, n => (n[1] < -0.6 ? top : col), { sides: 4, rings: 2, jit: 0.05, rot: Math.PI / 4 });
    }
    // an axis-aligned box from c +- h (faces wound outwards), top colour on the upper face
    box(c, h, part, col, top = col) {
        const v = [];
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) v.push(this.v([c[0] + sx * h[0], c[1] + sy * h[1], c[2] + sz * h[2]], part));
        const q = (a, b, cc, d, colour) => {
            const o = [0, 1, 2].map(k => (this.m.V[a][k] + this.m.V[b][k] + this.m.V[cc][k] + this.m.V[d][k]) / 4 - c[k]);
            this.m.tri(a, b, cc, colour, 1, o);
            this.m.tri(a, cc, d, colour, 1, o);
        };
        q(v[0], v[1], v[5], v[4], top); // y-
        q(v[2], v[3], v[7], v[6], col);
        q(v[0], v[1], v[3], v[2], col);
        q(v[4], v[5], v[7], v[6], col);
        q(v[0], v[2], v[6], v[4], col);
        q(v[1], v[3], v[7], v[5], col);
    }
    build() {
        const F = this.m.F;
        for (const [label, at] of Object.entries(JOINTS)) {
            this.L.push(Number(label));
            this.m.v(at);
        }
        return { V: this.m.V, VL: this.L, F: F.map(f => [f[0], f[1], f[2], f[3]]), FP: null, FL: null, FI: F.map(f => f[4]), FA: null, pri: 0, tex: Buffer.alloc(0) };
    }
}

// rock faces: mossy on top, lighter on the sides that face up a little, dark underneath
const mossy = (amount = 0.55) => n => (n[1] < -amount ? (rnd() < 0.5 ? C.moss : C.moss2) : n[1] < -0.1 ? C.stone3 : n[1] > 0.5 ? C.stone : C.stone2);
const bare = n => (n[1] < -0.3 ? C.stone3 : n[1] > 0.4 ? C.stone : C.stone2);

function king(phase) {
    seed = 7;
    const b = new Boss();

    // ---- legs: stone pillars on root-bound knees, slab feet with root toes
    for (const s of [1, -1]) {
        const leg = s > 0 ? 'rLeg' : 'lLeg', foot = s > 0 ? 'rFoot' : 'lFoot';
        b.rock([s * 22, -100, 0], [24, 30, 22], leg, bare, { sides: 6 }); // thigh
        b.rock([s * 17, -66, -4], [16, 14, 16], leg, mossy(0.5)); // knee boulder
        b.rock([s * 17, -36, 0], [18, 26, 17], leg, bare, { sides: 6 }); // shin
        b.slab([s * 18, -7, -10], [24, 8, 30], foot, C.stone, C.stone3); // foot
        for (const t of [-1, 0, 1]) b.spike([s * 18 + t * 10, -6, -34], [t * 0.3, 0.25, -1], 18, 4, foot, C.root, C.root2); // root toes
        // roots twisting down the leg
        b.tube([[s * 30, -130, 6], [s * 36, -96, -6], [s * 26, -66, -16], [s * 30, -34, -10], [s * 26, -4, 6]], [5, 5, 4, 4, 3], leg, C.root, 4, C.root2);
    }

    // ---- hips and belly: a ring of root around rough stone
    b.rock([0, -132, 2], [40, 18, 28], 'hips', bare);
    b.tube([[-42, -140, -20], [0, -150, -30], [42, -140, -20]], [6, 7, 6], 'belly', C.root, 5, C.root2);
    b.rock([0, -160, 0], [34, 20, 26], 'belly', bare);

    // ---- chest: a hunched mass of stone plates round a hollow, with the core inside
    const chestCol = mossy(0.45);
    b.rock([0, -204, 10], [60, 44, 38], 'chest', chestCol, { sides: 8, rings: 5, jit: 0.1 }); // back mass (hunched)
    if (phase < 3) {
        b.slab([-20, -196, -22], [18, 26, 8], 'chest', C.stone2, C.stone3); // breast plates either side of the core
        b.slab([20, -196, -22], [18, 26, 8], 'chest', C.stone2, C.stone3);
    } else {
        // broken plates: the core blazes out through a cracked chest
        b.slab([-28, -184, -20], [12, 18, 7], 'chest', C.stone2, C.stone3);
        b.slab([30, -206, -18], [10, 14, 7], 'chest', C.stone2, C.stone3);
    }
    const coreR = phase === 3 ? 17 : phase === 2 ? 13 : 11;
    b.rock([0, -196, -36], [coreR, coreR * 1.15, coreR * 0.8], 'chest', n => (n[1] < 0 ? (phase === 1 ? C.ember : C.core2) : (phase === 1 ? C.ember : C.core)), { sides: 6, rings: 3, jit: 0.25 });
    // glowing cracks running out from the core over the chest (more of them, and brighter, as he weakens)
    const seamCol = phase === 1 ? C.ember : C.core;
    const seams = [[[-14, -214, -36], [-34, -232, -30], [-46, -238, -22]], [[14, -180, -36], [30, -170, -32], [44, -160, -22]], [[10, -214, -38], [26, -236, -32]], [[-12, -180, -36], [-26, -166, -32]]];
    for (const [i, sm] of seams.entries()) if (phase > 1 || i < 2) b.tube([[0, -196, -30], ...sm], [3, 2.5, 2, 1].slice(0, sm.length + 1), 'chest', seamCol, 3);
    // roots binding the chest, crossing over the heart
    b.tube([[-60, -236, -6], [-30, -224, -36], [0, -222, -42], [30, -224, -36], [60, -236, -6]], [6, 6, 5, 6, 6], 'chest', C.root, 5, C.root2); // collar
    b.tube([[-50, -150, -10], [-26, -170, -34], [-24, -196, -40], [-32, -222, -36]], [6, 5, 5, 4], 'chest', C.root, 5, C.root2); // ribs of root
    b.tube([[50, -150, -10], [26, -170, -34], [24, -196, -40], [32, -222, -36]], [6, 5, 5, 4], 'chest', C.root, 5, C.root2);
    // a ridge of stones down the back
    for (let i = 0; i < 4; i++) b.rock([0, -238 + i * 22, 38 - i * 2], [12 - i, 10, 10], 'chest', mossy(0.3), { sides: 5, rings: 3 });

    // ---- shoulders: big mossy boulders
    for (const s of [1, -1]) {
        const sh = s > 0 ? 'rShoulder' : 'lShoulder';
        b.rock([s * 68, -226, 6], [32, 28, 30], sh, mossy(0.35), { sides: 6, rings: 4, jit: 0.1 });
        if (phase === 3) {
            for (let i = 0; i < 4; i++) b.spike([s * (54 + i * 6), -240, -8 + i * 8], [s * (0.3 + i * 0.2), -1, 0.2 * i], 34 + i * 6, 7, sh, C.crystal, C.crystal2);
        } else if (phase === 2) {
            for (let i = 0; i < 3; i++) b.spike([s * (50 + i * 8), -238, i * 9], [s * 0.4, -1, 0.5], 30, 5, sh, C.thorn, C.root2);
        } else {
            b.rock([s * 64, -246, 10], [10, 8, 10], sh, mossy(0.2), { sides: 5, rings: 3 });
        }
    }
    if (phase === 2) {
        // thorns burst from the back
        for (let i = 0; i < 6; i++) {
            const x = (i % 3 - 1) * 24, y = -244 + Math.floor(i / 3) * 34;
            b.spike([x, y, 30], [x * 0.02, -0.4, 1], 40, 6, 'chest', C.thorn, C.root2);
        }
    }

    // ---- arms: bundles of root with stone fists
    for (const s of [1, -1]) {
        const arm = s > 0 ? 'rArm' : 'lArm', hand = s > 0 ? 'rHand' : 'lHand';
        const sh = [s * 50, -210, 0], el = [s * 52, -172, 2], wr = [s * 54, -138, 2];
        for (const o of [[0, 0], [7, 5], [-6, 6], [3, -7]]) {
            b.tube([add(sh, [o[0], 0, o[1]]), add(el, [o[0] * 0.8, 0, o[1] * 0.8]), add(wr, [o[0] * 0.5, 0, o[1] * 0.5])], [7, 6, 5], arm, C.root, 4, C.root2);
        }
        b.rock([s * 56, -152, 2], [18, 18, 18], arm, bare, { sides: 6, rings: 3 }); // stone bracer
        b.rock([s * 56, -120, 0], [21, 17, 21], hand, n => (n[1] < -0.3 ? C.stone2 : C.stone), { sides: 6, rings: 3 }); // fist
        for (const t of [-1, 0, 1]) b.spike([s * 55 + t * 6, -112, -6], [t * 0.2, 1, -0.4], 14, 4, hand, C.root, C.root2); // root fingers
        if (phase === 2) for (let i = 0; i < 3; i++) b.spike([s * 60, -170 + i * 16, 6], [s, -0.2, 0.3], 18, 4, arm, C.thorn, C.root2);
    }

    // ---- head: a small craggy head sunk between the shoulders, a crown of branching roots, burning eyes
    b.rock([0, -246, -26], [18, 16, 17], 'head', n => (n[1] < -0.4 ? C.moss : n[2] < -0.5 ? C.stone2 : C.stone), { sides: 6, rings: 4, jit: 0.12 });
    b.slab([0, -240, -40], [16, 4, 5], 'head', C.stone3, C.stone3); // brow ridge
    const eye = phase === 3 ? C.eyeV : C.eye;
    for (const s of [1, -1]) b.rock([s * 7, -234, -42], [4, 3, 2], 'head', () => eye, { sides: 4, rings: 2, jit: 0 });
    b.slab([0, -226, -38], [12, 5, 6], 'head', C.stone, C.stone2); // jaw
    // crown: antler-like roots
    for (const s of [1, -1]) {
        b.tube([[s * 8, -258, -24], [s * 18, -284, -26], [s * 30, -300, -20], [s * 34, -320, -12]], [5, 4, 3, 0], 'head', C.root, 4, C.root2);
        b.tube([[s * 20, -287, -26], [s * 14, -306, -34], [s * 16, -318, -36]], [3, 2, 0], 'head', C.root, 4, C.root2);
        b.tube([[s * 28, -298, -20], [s * 42, -304, -26], [s * 50, -300, -30]], [3, 2, 0], 'head', C.root, 4, C.root2);
        if (phase === 3) b.spike([s * 34, -318, -12], [0, -1, 0], 16, 4, 'head', C.crystal2, C.crystal);
    }
    b.spike([0, -262, -26], [0, -1, -0.3], 22, 5, 'head', phase === 3 ? C.crystal2 : C.root, C.root2);

    // ---- the maul (phase 1): a root-bound haft and a great block of banded stone, in the left fist
    if (phase === 1) {
        const hx = -56;
        b.tube([[hx, -122, 40], [hx, -122, -10], [hx, -124, -70], [hx, -126, -112]], [8, 8, 8, 8], 'lHand', C.haft, 6, C.root);
        b.tube([[hx - 7, -122, 10], [hx + 6, -124, -30], [hx - 6, -126, -70]], [2, 2, 2], 'lHand', C.root2, 3);
        b.box([hx, -124, -140], [24, 24, 36], 'lHand', C.stone2, C.stone3);
        b.box([hx, -124, -140], [20, 20, 40], 'lHand', C.stone, C.stone2); // worn ends
        b.box([hx, -124, -120], [26, 26, 4], 'lHand', C.iron, C.iron); // iron bands
        b.box([hx, -124, -160], [26, 26, 4], 'lHand', C.iron, C.iron);
        for (const s of [1, -1]) b.spike([hx + s * 26, -124, -136], [s, 0, 0], 16, 6, 'lHand', C.iron); // studs
        b.rock([hx, -148, -140], [18, 8, 24], 'lHand', mossy(0.2), { sides: 5, rings: 2, jit: 0.05 });
    }
    return b.build();
}

for (const phase of [1, 2, 3]) {
    const m = king(phase);
    writeOb2(path.join(ROOT, 'npc', `model_wm_hollowking${phase}.ob2`), m);
    console.log(`model_wm_hollowking${phase}: ${m.V.length} vertices, ${m.F.length} faces`);
}

// ---------------------------------------------------------------- the arena under the Hollow Keep (static loc models)
// Written with model-lib's plain encoder (no animation labels). Origin = centre of the loc's footprint, ground y = 0.
const LOC = path.join(ROOT, 'loc');
class Static extends Boss {
    v(p) {
        return this.m.v(p);
    }
}
const enc = m => encode(m.m);

// The Heartroot: where the king slept. A cracked stone dais under a great arch of roots that meet overhead,
// violet crystals in the roots and a burning seam down the hollow behind. About 6 tiles wide, 5 tall.
function heartroot() {
    seed = 11;
    const b = new Static();
    // dais: two stepped slabs
    b.box([0, -8, 40], [300, 8, 150], null, C.stone, C.stone2);
    b.box([0, -22, 80], [220, 8, 100], null, C.stone2, C.stone3);
    // the hollow: a dark cave-like back wall of stone
    b.rock([0, -260, 200], [260, 260, 70], null, n => (n[2] < -0.5 ? C.stone : mossy(0.5)(n)), { sides: 8, rings: 5, jit: 0.15 });
    b.rock([0, -170, 150], [120, 170, 20], null, () => rgb(22, 18, 28), { sides: 6, rings: 4, jit: 0.1 }); // the dark mouth
    // the burning seam inside the hollow
    b.tube([[0, -30, 136], [-14, -110, 134], [10, -190, 132], [-6, -270, 134], [0, -320, 138]], [10, 9, 8, 6, 0], null, C.core, 4, C.core2);
    // arching roots: from the ground on each side, up and over, meeting above the hollow
    for (const [s, z0, r0] of [[1, 120, 34], [-1, 120, 34], [1, 40, 22], [-1, 40, 22], [1, 200, 26], [-1, 200, 26]]) {
        const pts = [[s * 330, 0, z0 - 40], [s * 300, -120, z0], [s * 250, -320, z0 + 10], [s * 160, -470, z0 + 20], [s * 50, -540, z0 + 10], [-s * 30, -540, z0]];
        b.tube(pts, [r0, r0 * 0.95, r0 * 0.85, r0 * 0.7, r0 * 0.55, r0 * 0.3], null, C.root, 6, C.root2);
        // a few side roots clawing into the dais
        b.tube([[s * 300, -120, z0], [s * 360, -60, z0 - 60], [s * 400, 0, z0 - 110]], [r0 * 0.6, r0 * 0.4, 0], null, C.root, 5, C.root2);
    }
    // moss on the arch top, crystals
    b.rock([0, -545, 120], [90, 30, 70], null, mossy(0.2), { sides: 7, rings: 3 });
    for (const [x, y, z, dx, dy, len] of [[-220, -300, 100, -0.6, -1, 90], [-240, -260, 150, -1, -0.5, 70], [230, -340, 110, 0.7, -1, 100], [200, -420, 140, 0.4, -1, 70], [-120, -500, 110, -0.2, -1, 80], [60, -560, 120, 0.3, -1, 60]]) {
        b.spike([x, y, z], [dx, dy, -0.3], len, 16, null, C.crystal, C.crystal2);
    }
    return b;
}

// a broken stone column strangled by two roots, rubble at its foot (1 tile, about 2.5 tall)
function rootPillar(variant) {
    seed = 21 + variant;
    const b = new Static();
    const h = variant ? 260 : 340;
    b.box([0, -10, 0], [58, 10, 58], null, C.stone, C.stone2); // plinth
    // octagonal shaft, broken top
    const sides = 8, R = 40;
    const ring = (y, r, jag) => [...Array(sides)].map((_, k) => b.v([Math.cos((k / sides) * Math.PI * 2) * r, y - (jag ? (k % 3) * 22 + rnd() * 20 : 0), Math.sin((k / sides) * Math.PI * 2) * r]));
    const r0 = ring(-20, R), r1 = ring(-h * 0.55, R * 0.94), r2 = ring(-h, R * 0.9, true);
    for (const [a, c] of [[r0, r1], [r1, r2]]) {
        for (let k = 0; k < sides; k++) {
            const k2 = (k + 1) % sides, col = k % 2 ? C.stone2 : C.stone3;
            const o = [Math.cos(((k + 0.5) / sides) * Math.PI * 2), 0, Math.sin(((k + 0.5) / sides) * Math.PI * 2)];
            b.m.tri(a[k], a[k2], c[k2], col, 1, o);
            b.m.tri(a[k], c[k2], c[k], col, 1, o);
        }
    }
    for (let k = 1; k < sides - 1; k++) b.m.tri(r2[0], r2[k], r2[k + 1], C.stone, 1, [0, -1, 0]);
    // spiral roots
    for (const ph of [0, Math.PI]) {
        const pts = [];
        for (let i = 0; i <= 8; i++) {
            const a = ph + i * 0.9, y = -i * (h / 8) * 0.95;
            pts.push([Math.cos(a) * (R + 10 + (i === 0 ? 30 : 0)), y, Math.sin(a) * (R + 10 + (i === 0 ? 30 : 0))]);
        }
        b.tube(pts, pts.map((_, i) => Math.max(0, 12 - i * 1.3)), null, C.root, 5, C.root2);
    }
    b.rock([0, -h - 6, 0], [30, 10, 30], null, mossy(0.2), { sides: 6, rings: 2 });
    b.rock([70, -14, 30], [26, 16, 22], null, bare, { sides: 5, rings: 3 });
    b.rock([-50, -10, -70], [18, 10, 16], null, bare, { sides: 5, rings: 2 });
    return b;
}

// a squat stone brazier, a bowl of coals and tongues of flame
function brazier() {
    seed = 31;
    const b = new Static();
    b.box([0, -8, 0], [44, 8, 44], null, C.stone, C.stone2);
    b.rock([0, -60, 0], [22, 52, 22], null, bare, { sides: 6, rings: 3, jit: 0.04 });
    b.rock([0, -118, 0], [52, 22, 52], null, n => (n[1] < -0.5 ? rgb(60, 24, 12) : C.stone2), { sides: 8, rings: 2, jit: 0.04 }); // bowl
    for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        b.spike([Math.cos(a) * 26, -132, Math.sin(a) * 26], [Math.cos(a) * 0.25, -1, Math.sin(a) * 0.25], 70 + (i % 3) * 25, 14, null, C.core, C.core2);
    }
    b.spike([0, -134, 0], [0, -1, 0], 120, 18, null, C.core2, C.core);
    return b;
}

// a root creeping over the floor (ground decoration)
function floorRoot(variant) {
    seed = 41 + variant;
    const b = new Static();
    const pts = [];
    for (let i = 0; i <= 6; i++) pts.push([-180 + i * 60, -6 - Math.sin(i * 1.3) * 8, Math.sin(i * 0.9 + variant) * 40]);
    b.tube(pts, pts.map((_, i) => Math.max(0, 14 - i * 2)), null, C.root, 5, C.root2);
    b.tube([pts[2], [pts[2][0] + 30, -4, pts[2][2] + 70], [pts[2][0] + 50, -2, pts[2][2] + 130]], [8, 5, 0], null, C.root, 4, C.root2);
    return b;
}

// the arena floor: a great carved ring of dark stone with a faint violet inlay and cracks running to the middle
function arenaRing() {
    seed = 51;
    const b = new Static();
    const flat = (pts, col) => {
        const ids = pts.map(p => b.v([p[0], -3, p[1]]));
        for (let k = 1; k < ids.length - 1; k++) b.m.tri(ids[0], ids[k], ids[k + 1], col, 1, [0, -1, 0]);
    };
    const band = (r0, r1, n, col, col2 = col, gap = 0) => {
        for (let k = 0; k < n; k++) {
            if (gap && k % gap === gap - 1) continue;
            const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
            flat([[Math.cos(a0) * r0, Math.sin(a0) * r0], [Math.cos(a0) * r1, Math.sin(a0) * r1], [Math.cos(a1) * r1, Math.sin(a1) * r1], [Math.cos(a1) * r0, Math.sin(a1) * r0]], k % 2 ? col : col2);
        }
    };
    band(800, 880, 40, rgb(44, 40, 50), rgb(52, 48, 58)); // outer kerb
    band(740, 760, 40, rgb(110, 60, 160)); // violet inlay
    band(300, 316, 24, rgb(110, 60, 160)); // inner inlay
    // marks round the ring: little diamonds between the inlays
    for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2, r = 560;
        const c = [Math.cos(a) * r, Math.sin(a) * r], t = [-Math.sin(a), Math.cos(a)], o = [Math.cos(a), Math.sin(a)];
        flat([[c[0] + o[0] * 60, c[1] + o[1] * 60], [c[0] + t[0] * 24, c[1] + t[1] * 24], [c[0] - o[0] * 60, c[1] - o[1] * 60], [c[0] - t[0] * 24, c[1] - t[1] * 24]], rgb(96, 52, 140));
    }
    // cracks from the middle outwards
    for (let k = 0; k < 7; k++) {
        let a = (k / 7) * Math.PI * 2 + rnd() * 0.4, r = 40, p = [Math.cos(a) * r, Math.sin(a) * r];
        for (let i = 0; i < 6; i++) {
            a += (rnd() - 0.5) * 0.5;
            const r2 = r + 90 + rnd() * 40, q = [Math.cos(a) * r2, Math.sin(a) * r2], w = 9 - i;
            const t = [-Math.sin(a) * w, Math.cos(a) * w];
            flat([[p[0] - t[0], p[1] - t[1]], [p[0] + t[0], p[1] + t[1]], [q[0] + t[0] * 0.7, q[1] + t[1] * 0.7], [q[0] - t[0] * 0.7, q[1] - t[1] * 0.7]], rgb(24, 20, 28));
            p = q;
            r = r2;
        }
    }
    return b;
}

const arena = { model_wm_heartroot: heartroot(), model_wm_rootpillar: rootPillar(0), model_wm_rootpillar2: rootPillar(1), model_wm_brazier: brazier(), model_wm_floorroot: floorRoot(0), model_wm_floorroot2: floorRoot(1), model_wm_arenaring: arenaRing() };
for (const [name, b] of Object.entries(arena)) {
    fs.writeFileSync(path.join(LOC, name + '.ob2'), enc(b));
    console.log(`${name}: ${b.m.V.length} vertices, ${b.m.F.length} faces`);
}
