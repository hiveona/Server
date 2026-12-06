// The Hollow King's own animations, written as keyframed poses on the 2004 giant's skeleton (base_217) and sampled
// into dense frames (25 a second for attacks), so he moves smoothly and with weight instead of the giant's 7-frame
// swings. Writes anim_wmking_<n>.frame files and prints the seq configs + pack lines.
//   node tools/models/boss-anims.mjs data/src/models            (writes frames, hollowking.seq, updates the packs)
//   node tools/models/boss-anims.mjs data/src/models --dump A   (posed vertices of animation A as JSON, for previews)
// Angles are in 1/256 turns. x: + leans/bends forward (an arm hanging down swings BACK; use - to raise it forward),
// y: turn about the vertical, z: roll sideways. Translations are model units, y negative up.
import fs from 'fs';
import path from 'path';
import { readOb2 } from './ob2.mjs';

const ROOT = process.argv[2] ?? 'data/src/models';
const BASE = 217;
// base_217's groups: [type, labels]. 0 = set pivot, 1 = move, 2 = turn
const G = { legR: 1, legL: 3, kneeR: 5, kneeL: 7, armR: 9, armL: 11, elbR: 13, elbL: 15, move: 16, headPivot: 17, head: 18, torso: 20, lift: 27 };
const GROUPS = 28;
const JOINTS = ['legR', 'legL', 'kneeR', 'kneeL', 'armR', 'armL', 'elbR', 'elbL', 'move', 'head', 'torso', 'lift'];

// the head turns about the neck: the pivot is the centre of the head's vertices, so shift it to the neck
const model = readOb2(path.join(ROOT, 'npc/model_wm_hollowking1.ob2'));
const headVerts = model.V.filter((_, i) => model.VL[i] === 0 || model.VL[i] === 1);
const headC = [0, 1, 2].map(k => Math.trunc(headVerts.reduce((s, v) => s + v[k], 0) / headVerts.length));
const NECK = [0, -234, -18];
const headOff = NECK.map((v, k) => v - headC[k]);

const pose = p => {
    const out = {};
    for (const j of JOINTS) out[j] = [...(p[j] ?? [0, 0, 0])];
    return out;
};
const mix = (a, b, t) => {
    const out = {};
    for (const j of JOINTS) out[j] = a[j].map((v, k) => v + (b[j][k] - v) * t);
    return out;
};
const add = (a, b) => {
    const out = {};
    for (const j of JOINTS) out[j] = a[j].map((v, k) => v + (b[j]?.[k] ?? 0));
    return out;
};
const EASE = {
    lin: t => t,
    io: t => t * t * (3 - 2 * t), // ease in and out
    in: t => t * t, // slow start (wind-ups)
    out: t => 1 - (1 - t) * (1 - t), // slow end (settling)
    snap: t => t * t * t, // slow then very fast (a strike)
    over: t => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2 // overshoot then settle
};

// keys: [[frame, pose, ease into this key], ...] -> one pose per frame
function sample(keys, frames) {
    const out = [];
    for (let f = 0; f < frames; f++) {
        let i = 0;
        while (i < keys.length - 2 && f >= keys[i + 1][0]) i++;
        const [f0, p0] = keys[i], [f1, p1, ease = 'io'] = keys[i + 1];
        const t = Math.max(0, Math.min(1, (f - f0) / (f1 - f0)));
        out.push(mix(p0, p1, EASE[ease](t)));
    }
    return out;
}

// ---- the stance everything starts from: hunched, knees bent, arms out from the body, the maul's head low
const STAND = pose({
    legR: [-5, 0, -7], legL: [-5, 0, 7], kneeR: [9, 0, 0], kneeL: [9, 0, 0],
    armR: [-4, 0, -11], armL: [-8, 0, 10], elbR: [-12, 0, 0], elbL: [4, 0, 0],
    torso: [8, 0, 0], head: [7, 0, 0], move: [0, 3, 0]
});
const P = p => add(STAND, p);
const breathe = (f, n, amp = 1) => {
    const a = (f / n) * Math.PI * 2;
    return { lift: [0, -3.2 * amp * (0.5 - 0.5 * Math.cos(a)), 0], torso: [-2.2 * amp * (0.5 - 0.5 * Math.cos(a)), 0, 0], armR: [0, 0, -3 * amp * (0.5 - 0.5 * Math.cos(a))], armL: [0, 0, 3 * amp * (0.5 - 0.5 * Math.cos(a))], elbR: [-2 * amp * Math.sin(a), 0, 0] };
};

// Everything in the fight is counted in game ticks (0.6 s = 15 frames at 25 a second): T(3) is the frame 3 ticks in.
const T = ticks => ticks * 15;
const ANIMS = {};

// idle: slow heavy breathing, the weight shifting from foot to foot, the head tracking a little
{
    const n = 72;
    const frames = [];
    for (let f = 0; f < n; f++) {
        const a = (f / n) * Math.PI * 2;
        frames.push(add(add(STAND, breathe(f, n / 2)), { move: [Math.sin(a) * 4, Math.abs(Math.sin(a)) * 1.5, 0], torso: [0, Math.sin(a) * 3, Math.sin(a) * 2], head: [Math.sin(a * 2) * 2, Math.sin(a + 0.6) * 7, 0], legR: [0, 0, -Math.sin(a) * 2], legL: [0, 0, -Math.sin(a) * 2], elbL: [Math.sin(a + 1) * 3, 0, 0] }));
    }
    ANIMS.ready = { frames, delay: 3 };
}

// walk: long heavy strides, the body dropping on to each foot, shoulders rolling against the legs
{
    const n = 40;
    const frames = [];
    for (let f = 0; f < n; f++) {
        const a = (f / n) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
        frames.push(add(STAND, {
            legR: [-s * 22, 0, 0], legL: [s * 22, 0, 0],
            kneeR: [Math.max(0, c) * 26, 0, 0], kneeL: [Math.max(0, -c) * 26, 0, 0],
            armR: [s * 12, 0, 0], armL: [-s * 9, 0, 0], elbR: [-6 + s * 5, 0, 0],
            torso: [2, -s * 5, c * 3], head: [0, s * 3, -c * 2],
            move: [c * 3, Math.abs(c) * 7 - 3, 0]
        }));
    }
    ANIMS.walk = { frames, delay: 2 };
}

// slam (phase 1): sink and coil, heave the maul up over the shoulder, hang there a beat, then bring the whole
// body down behind it; the maul stays buried a moment before he drags himself upright
{
    const coil = P({ move: [0, 12, 4], kneeR: [14, 0, 0], kneeL: [14, 0, 0], legR: [-8, 0, 0], legL: [-8, 0, 0], torso: [10, -8, 0], armL: [18, 0, 6], elbL: [10, 0, 0], armR: [8, 0, -6], head: [-4, 6, 0] });
    const high = P({ move: [0, -6, 6], kneeR: [-6, 0, 0], kneeL: [-6, 0, 0], legR: [4, 0, 0], legL: [4, 0, 0], torso: [-20, 10, 0], armL: [-74, 0, 8], elbL: [-18, 0, 0], armR: [-30, 0, -22], elbR: [-10, 0, 0], head: [-14, -8, 0], lift: [0, -6, 0] });
    const hang = add(high, { torso: [-3, 2, 0], armL: [-6, 0, 0], move: [0, -2, 0] });
    const hit = P({ move: [0, 22, -14], kneeR: [30, 0, 0], kneeL: [30, 0, 0], legR: [-20, 0, 0], legL: [-20, 0, 0], torso: [34, -6, 0], armL: [-26, 0, 4], elbL: [2, 0, 0], armR: [14, 0, -16], elbR: [-14, 0, 0], head: [-12, 0, 0], lift: [0, 4, 0] });
    const sunk = add(hit, { move: [0, 4, -2], torso: [4, 0, 0], head: [6, 0, 0] });
    const rise = P({ move: [0, 8, -4], torso: [16, 0, 0], armL: [-6, 0, 6], kneeR: [10, 0, 0], kneeL: [10, 0, 0], legR: [-6, 0, 0], legL: [-6, 0, 0] });
    const keys = [[0, STAND], [12, coil, 'io'], [30, high, 'io'], [40, hang, 'out'], [T(3), hit, 'snap'], [49, sunk, 'out'], [60, sunk, 'lin'], [74, rise, 'io'], [T(6), STAND, 'io']];
    ANIMS.slam = { frames: sample(keys, T(6)), delay: 2, hit: T(3), priority: 6 };
}

// throw (phase 2): the right arm drags back, the body twists away, then whips round and through
{
    const back = P({ torso: [-6, 22, 0], armR: [44, 0, -26], elbR: [-40, 0, 0], armL: [-14, 0, 14], move: [0, 6, 6], head: [0, -14, 0], legR: [4, 0, 0], kneeR: [6, 0, 0] });
    const hold = add(back, { torso: [-2, 3, 0], armR: [5, 0, 0] });
    const thru = P({ torso: [22, -24, 0], armR: [-92, 0, -6], elbR: [20, 0, 0], armL: [16, 0, 10], move: [0, 12, -10], head: [-10, 16, 0], legL: [-12, 0, 0], kneeL: [16, 0, 0], kneeR: [10, 0, 0] });
    const follow = add(thru, { torso: [5, -5, 0], armR: [34, 0, 0], move: [0, 3, -2] });
    const keys = [[0, STAND], [9, back, 'io'], [12, hold, 'out'], [T(1), thru, 'snap'], [22, follow, 'out'], [34, follow, 'lin'], [T(4), STAND, 'io']];
    ANIMS.throw = { frames: sample(keys, T(4)), delay: 2, hit: T(1), priority: 6 };
}

// cast (phase 3): both arms drag up and wide as if lifting something huge, he shakes with it, then hurls it forward
{
    const gather = P({ torso: [14, 0, 0], armR: [10, 0, -10], armL: [10, 0, 10], elbR: [-30, 0, 0], elbL: [-30, 0, 0], move: [0, 12, 0], kneeR: [12, 0, 0], kneeL: [12, 0, 0], head: [10, 0, 0] });
    const up = P({ torso: [-18, 0, 0], armR: [-96, 0, -34], armL: [-96, 0, 34], elbR: [-16, 0, 0], elbL: [-16, 0, 0], move: [0, -8, 4], head: [-22, 0, 0], lift: [0, -7, 0], kneeR: [-6, 0, 0], kneeL: [-6, 0, 0] });
    const hurl = P({ torso: [28, 0, 0], armR: [-58, 0, -8], armL: [-58, 0, 8], elbR: [10, 0, 0], elbL: [10, 0, 0], move: [0, 14, -12], head: [-14, 0, 0], kneeR: [22, 0, 0], kneeL: [22, 0, 0], legR: [-14, 0, 0], legL: [-14, 0, 0] });
    const spent = add(hurl, { torso: [6, 0, 0], armR: [30, 0, 0], armL: [30, 0, 0], head: [16, 0, 0] });
    const frames = sample([[0, STAND], [10, gather, 'io'], [26, up, 'io'], [40, up, 'lin'], [T(3), hurl, 'snap'], [52, spent, 'out'], [62, spent, 'lin'], [T(6), STAND, 'io']], T(6));
    // he trembles while he holds it up
    for (let f = 26; f < 40; f++) frames[f] = add(frames[f], { torso: [Math.sin(f * 2.1) * 1.5, Math.sin(f * 1.7) * 2, 0], armR: [Math.sin(f * 2.6) * 3, 0, 0], armL: [Math.cos(f * 2.3) * 3, 0, 0], lift: [0, Math.sin(f * 0.35) * -3, 0] });
    ANIMS.cast = { frames, delay: 2, hit: T(3), priority: 6 };
}

// roar (phase change): arms thrown wide, chest out, head back
{
    const crouch = P({ torso: [20, 0, 0], move: [0, 14, 0], kneeR: [16, 0, 0], kneeL: [16, 0, 0], armR: [6, 0, 8], armL: [6, 0, -8], head: [14, 0, 0] });
    const wide = P({ torso: [-22, 0, 0], move: [0, -4, 4], armR: [-18, 0, -52], armL: [-18, 0, 52], elbR: [-26, 0, 0], elbL: [-26, 0, 0], head: [-26, 0, 0], lift: [0, -8, 0] });
    const frames = sample([[0, STAND], [10, crouch, 'io'], [18, wide, 'over'], [50, wide, 'lin'], [70, STAND, 'io']], 70);
    for (let f = 18; f < 50; f++) frames[f] = add(frames[f], { torso: [Math.sin(f * 2.4) * 1.5, Math.sin(f * 1.9) * 2.5, 0], head: [Math.sin(f * 2.9) * 2, Math.sin(f * 2.2) * 4, 0], armR: [0, 0, Math.sin(f * 2.5) * 3], armL: [0, 0, Math.cos(f * 2.5) * 3] });
    ANIMS.roar = { frames, delay: 2, priority: 8 };
}

// flinch: rocked back by a hit
{
    const back = P({ torso: [-12, 6, 0], head: [-10, -6, 0], move: [0, 2, 6], armR: [-10, 0, -8], armL: [-8, 0, 8] });
    ANIMS.flinch = { frames: sample([[0, STAND], [4, back, 'out'], [16, STAND, 'io']], 16), delay: 2 };
}

// death: staggers, drops to his knees, the fire goes out of him and he pitches forward
{
    const stagger = P({ torso: [-16, 10, 4], head: [-18, -10, 0], move: [6, 2, 8], armR: [-20, 0, -30], armL: [-16, 0, 26], legR: [6, 0, 0] });
    const sway = P({ torso: [12, -8, -4], head: [10, 8, 0], move: [-5, 6, 0], armR: [6, 0, -10], armL: [8, 0, 10] });
    const knees = P({ move: [0, 58, -6], legR: [-34, 0, -4], legL: [-34, 0, 4], kneeR: [72, 0, 0], kneeL: [72, 0, 0], torso: [8, 0, 0], head: [16, 0, 0], armR: [4, 0, -6], armL: [10, 0, 6], elbL: [20, 0, 0] });
    const slump = add(knees, { torso: [14, 0, 0], head: [14, 0, 0], armR: [10, 0, 0], elbR: [14, 0, 0] });
    const down = P({ move: [0, 96, -40], legR: [-30, 0, -6], legL: [-30, 0, 6], kneeR: [86, 0, 0], kneeL: [86, 0, 0], torso: [58, 0, 3], head: [10, 0, 0], armR: [-34, 0, -22], armL: [-28, 0, 22], elbR: [-10, 0, 0], elbL: [6, 0, 0] });
    const keys = [[0, STAND], [10, stagger, 'out'], [24, sway, 'io'], [36, knees, 'in'], [40, add(knees, { move: [0, 4, 0], torso: [6, 0, 0] }), 'out'], [58, slump, 'io'], [70, down, 'in'], [74, add(down, { move: [0, 3, 0] }), 'out'], [90, down, 'lin']];
    ANIMS.death = { frames: sample(keys, 90), delay: 2, priority: 10, lastDelay: 20000 };
}

// ---- encode
const smart = (arr, v) => {
    if (v >= -64 && v < 64) arr.push(v + 64);
    else { const u = v + 49152; arr.push((u >> 8) & 255, u & 255); }
};
function groupsOf(p) {
    const g = new Array(GROUPS).fill(null);
    for (const j of JOINTS) g[G[j]] = p[j].map(Math.round);
    // poses are written with a right limb's z negative = out from the body (left limb: positive); the engine turns
    // the other way round
    for (const j of ['legR', 'legL', 'armR', 'armL']) g[G[j]][2] = -g[G[j]][2];
    return g;
}
function encodeFrame(id, p, delay) {
    const g = groupsOf(p);
    const turnsHead = g[G.head].some(v => v !== 0);
    if (turnsHead) g[G.headPivot] = headOff;
    const flags = [], vals = [];
    for (let i = 0; i < GROUPS; i++) {
        let f = 0;
        const v = g[i];
        if (v) for (let k = 0; k < 3; k++) if (v[k] !== 0) { f |= 1 << k; smart(vals, v[k]); }
        flags.push(f);
    }
    const head = [id >> 8, id & 255, BASE >> 8, BASE & 255, GROUPS];
    const foot = [head.length, flags.length, vals.length, 1].flatMap(n => [n >> 8, n & 255]);
    return Buffer.from([...head, ...flags, ...vals, delay, ...foot]);
}

// posed vertices, the way the client's Model.applyTransform does it (for previews)
function applyPose(m, p) {
    const base = fs.readFileSync(path.join(ROOT, `_unpack/base/base_${BASE}.base`));
    const n = base.length, tl = (base[n - 4] << 8) | base[n - 3];
    const types = [...base.subarray(0, tl)], labels = [];
    let o = tl;
    for (let i = 0; i < tl; i++) { const c = base[o++]; labels.push([...base.subarray(o, o + c)]); o += c; }
    const V = m.V.map(v => [...v]);
    const g = groupsOf(p);
    if (g[G.head].some(v => v !== 0)) g[G.headPivot] = headOff;
    let pivot = [0, 0, 0], last = -1;
    const run = (i, x, y, z) => {
        const idx = V.map((_, k) => k).filter(k => labels[i].includes(m.VL[k]));
        if (types[i] === 0) {
            pivot = idx.length ? [0, 1, 2].map(k => Math.trunc(idx.reduce((s, q) => s + V[q][k], 0) / idx.length) + [x, y, z][k]) : [x, y, z];
        } else if (types[i] === 1) {
            for (const q of idx) { V[q][0] += x; V[q][1] += y; V[q][2] += z; }
        } else if (types[i] === 2) {
            const A = v => ((v & 255) / 256) * Math.PI * 2;
            for (const q of idx) {
                let [vx, vy, vz] = V[q].map((v, k) => v - pivot[k]);
                let s = Math.sin(A(z)), c = Math.cos(A(z)), t = vy * s + vx * c;
                vy = vy * c - vx * s; vx = t;
                s = Math.sin(A(x)); c = Math.cos(A(x)); t = vy * c - vz * s;
                vz = vy * s + vz * c; vy = t;
                s = Math.sin(A(y)); c = Math.cos(A(y)); t = vz * s + vx * c;
                vz = vz * c - vx * s; vx = t;
                V[q] = [vx + pivot[0], vy + pivot[1], vz + pivot[2]];
            }
        }
    };
    for (let i = 0; i < GROUPS; i++) {
        if (!g[i] || g[i].every(v => v === 0)) continue;
        if (types[i] !== 0) for (let k = i - 1; k > last; k--) if (types[k] === 0) { if (!g[k] || g[k].every(v => v === 0)) run(k, 0, 0, 0); break; }
        run(i, ...g[i]);
        last = i;
    }
    return V;
}

if (process.argv[3] === '--dump') {
    const a = ANIMS[process.argv[4]];
    const step = Number(process.argv[5] ?? 1);
    const m = readOb2(path.join(ROOT, `npc/model_wm_hollowking${process.argv[6] ?? 1}.ob2`));
    console.log(JSON.stringify({ F: m.F, frames: a.frames.filter((_, i) => i % step === 0).map(p => applyPose(m, p)) }));
} else {
    const SRC = path.resolve(ROOT, '..');
    const dir = path.join(ROOT, 'npc/hollowking');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    let id = 9000;
    let seq = "// The Hollow King's animations. Generated by tools/models/boss-anims.mjs: don't edit by hand.\n";
    const packLines = [], names = Object.keys(ANIMS);
    for (const name of names) {
        const a = ANIMS[name];
        seq += `\n[wm_king_${name}]\n`;
        if (a.priority) seq += `priority=${a.priority}\n`;
        a.frames.forEach((p, i) => {
            fs.writeFileSync(path.join(dir, `anim_wmking_${id}.frame`), encodeFrame(id, p, a.delay));
            packLines.push(`${id}=anim_wmking_${id}`);
            seq += `frame${i + 1}=anim_wmking_${id}\n`;
            id++;
        });
        if (a.lastDelay) seq += `delay${a.frames.length}=${a.lastDelay}\n`;
        console.log(`wm_king_${name}: ${a.frames.length} frames, ${((a.frames.length * a.delay) / 50).toFixed(1)}s${a.hit ? `, lands on frame ${a.hit}` : ''}`);
    }
    fs.writeFileSync(path.join(SRC, 'scripts/worldgen/configs/hollowking.seq'), seq);
    // packs: replace our own lines, keep everything else
    const edit = (file, keep, lines) => fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').filter(l => l && keep(l)).concat(lines).join('\n') + '\n');
    edit(path.join(SRC, 'pack/anim.pack'), l => !l.includes('anim_wmking_'), packLines);
    edit(path.join(SRC, 'pack/anim.order'), l => Number(l) < 9000, packLines.map(l => l.split('=')[0]));
    edit(path.join(SRC, 'pack/seq.pack'), l => !l.includes('=wm_king_'), names.map((n, i) => `${1027 + i}=wm_king_${n}`));
}
