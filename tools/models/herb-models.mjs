 
// Herb item models reshaped from the original herb model (model_herb_<name>.ob2).
// Keeps the original leaf colours, so each herb's recolours still apply.
// Usage: node tools/models/herb-models.mjs data/src/models/obj
import fs from 'fs';
import path from 'path';
import { Mesh, encode } from './model-lib.mjs';
import { read } from './fish-models.mjs';

const ROOT = process.argv[2];
const src = read(ROOT, 'model_2364_obj');
// the model is six leaves of 8 vertices / 6 faces each
const leaves = [0, 1, 2, 3, 4, 5].map(i => ({ v: src.V.slice(i * 8, i * 8 + 8), f: src.F.slice(i * 6, i * 6 + 6).map(([a, b, c, col, inf]) => [a - i * 8, b - i * 8, c - i * 8, col, inf]), p: src.P ? src.P.slice(i * 6, i * 6 + 6) : null }));
const rotY = ([x, y, z], a) => [x * Math.cos(a) - z * Math.sin(a), y, x * Math.sin(a) + z * Math.cos(a)];

// a: length scale, b: width scale, d: push out from centre, r: twist each leaf, keep: which leaves, copies: extra rotated copies (radians), s: overall scale
function herb({ a = 1, b = 1, d = 1, r = 0, keep = [0, 1, 2, 3, 4, 5], copies = [0], s = 1, y = 1 }) {
    const m = new Mesh();
    m.P = [];
    for (const rot of copies) {
        for (const li of keep) {
            const L = leaves[li];
            const cx = L.v.reduce((t, v) => t + v[0], 0) / 8, cz = L.v.reduce((t, v) => t + v[2], 0) / 8;
            const len = Math.hypot(cx, cz) || 1;
            const ux = cx / len, uz = cz / len; // along the leaf, away from the centre
            const tw = r * (li % 2 ? 1 : -1);
            const base = m.V.length;
            for (const [x, vy, z] of L.v) {
                const lx = x - cx, lz = z - cz;
                let along = lx * ux + lz * uz, across = -lx * uz + lz * ux;
                along *= a; across *= b;
                const ca = Math.cos(tw), sa = Math.sin(tw);
                const al2 = along * ca - across * sa, ac2 = along * sa + across * ca;
                const nx = cx * d + al2 * ux - ac2 * uz, nz = cz * d + al2 * uz + ac2 * ux;
                m.V.push(rotY([nx * s, vy * y, nz * s], rot).map(Math.round));
            }
            for (const f of L.f) m.F.push([f[0] + base, f[1] + base, f[2] + base, f[3], f[4]]);
            if (L.p) m.P.push(...L.p);
        }
    }
    if (!m.P.length) m.P = null;
    return m;
}

const R = Math.PI / 180;
export const HERBS = {
    marrentill: { a: 1.4, b: 0.45, d: 1.1 },
    tarromin: { a: 0.85, b: 1.45, keep: [0, 2, 3, 5] },
    harralander: { a: 1.15, b: 0.75, r: 0.45 },
    ranarr: { a: 1.55, b: 0.38, d: 1.2, r: 0.2 },
    irit: { a: 1.25, b: 1.25, d: 1.15, keep: [0, 1, 3, 4] },
    avantoe: { a: 0.6, b: 0.7, d: 0.75, copies: [0, 35 * R] },
    kwuarm: { a: 1.15, b: 0.32, copies: [0, 28 * R] },
    cadantine: { a: 1.25, b: 1.35, d: 1.1, keep: [1, 3, 5] },
    dwarf_weed: { a: 0.7, b: 0.55, d: 0.8, copies: [0, 40 * R] },
    torstol: { a: 1.0, b: 0.5, d: 1.3, r: 0.6 },
    ardrigal: { a: 1.7, b: 0.28, d: 1.05 },
    sito_foil: { a: 0.75, b: 1.25, d: 1.15 },
    volencia_moss: { a: 0.6, b: 0.9, d: 0.55, copies: [0, 60 * R, 120 * R], y: 0.6 },
    rogues_purse: { a: 0.8, b: 1.15, keep: [0, 2, 4], copies: [0, 60 * R] },
    lantadyme: { a: 1.1, b: 0.7, r: -0.4, d: 1.1 },
    doogle: { a: 1.35, b: 1.55, d: 1.05, keep: [1, 4] }
};

if (ROOT && process.argv[1].endsWith('herb-models.mjs')) {
    for (const [k, h] of Object.entries(HERBS)) fs.writeFileSync(path.join(ROOT, `model_herb_${k}.ob2`), encode(herb(h)));
    console.log(Object.keys(HERBS).length, 'herb models');
}
