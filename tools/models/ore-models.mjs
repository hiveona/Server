// Ore rocks that show their ore: one model per ore. Early ores are low rounded boulders with nuggets, middle ores are
// bigger split boulders with veins, top ores grow crystal clusters with bright tips. Mined-out rocks are a low pile of
// plain grey rubble. Ground is y = 0, y is negative upwards, 128 units to a tile. Usage:
//   node tools/models/ore-models.mjs data/src/models/loc
import fs from 'fs';
import { hsl, Mesh, crystal, encode } from './model-lib.mjs';

const out = process.argv[2];

// rough lump: rings [[y, r], ...] bottom to top round [cx, cz], squashed by sx/sz, jittered, capped with a point
function lump(m, cx, cz, rings, sides, colour, { jitter = 0.18, seed = 0, sx = 1, sz = 1, rot = 0.3 } = {}) {
    const R = rings.map(([y, r], i) => {
        const ring = [];
        for (let k = 0; k < sides; k++) {
            const a = rot + (k / sides) * Math.PI * 2;
            const j = i > 0 ? 1 + jitter * Math.sin(k * 2.7 + i * 1.9 + seed * 3.1) : 1;
            ring.push(m.v([cx + Math.cos(a) * r * j * sx, y + (i > 0 ? jitter * 10 * Math.sin(k * 1.3 + seed) : 0), cz + Math.sin(a) * r * j * sz]));
        }
        return ring;
    });
    for (let i = 0; i < R.length - 1; i++)
        for (let k = 0; k < sides; k++) {
            const k2 = (k + 1) % sides;
            const a = rot + ((k + 0.5) / sides) * Math.PI * 2;
            const o = [Math.cos(a), -0.3 * i, Math.sin(a)];
            m.tri(R[i][k], R[i][k2], R[i + 1][k2], colour(i, k, 0), 1, o);
            m.tri(R[i][k], R[i + 1][k2], R[i + 1][k], colour(i, k, 1), 1, o);
        }
    const top = R[R.length - 1];
    const [ty, tr] = rings[rings.length - 1];
    const ci = m.v([cx, ty - Math.max(6, tr * 0.35), cz]);
    for (let k = 0; k < sides; k++) m.tri(ci, top[k], top[(k + 1) % sides], colour(rings.length - 1, k, 2), 1, [0, -1, 0]);
}

// a small ore nugget stuck in the rock surface at angle a, height y, distance r from the centre
function nugget(m, a, y, r, size, col, col2) {
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    crystal(m, [x * 0.8, y + size * 0.4, z * 0.8], [x * 1.12, y - size * 0.4, z * 1.12], size, col, col2);
}

const ROCK = [hsl(96, 92, 84), hsl(78, 76, 70), hsl(112, 106, 98)];
const DARKROCK = [hsl(62, 60, 62), hsl(48, 48, 52), hsl(76, 74, 74)];
const PALEROCK = [hsl(140, 128, 108), hsl(118, 108, 92), hsl(156, 144, 124)];

// ore colours: [main, dark edge, bright tip]. Keep lightness under ~200: the client's lighting overflows very light
// colours into the saturation bits and they turn blue.
const ORE = {
    copper: [hsl(220, 110, 40), hsl(160, 70, 28), hsl(240, 150, 80)],
    tin: [hsl(196, 200, 200), hsl(150, 156, 156), hsl(210, 214, 214)],
    clay: [hsl(200, 150, 92), hsl(166, 118, 70), hsl(214, 172, 116)],
    iron: [hsl(150, 54, 30), hsl(100, 36, 22), hsl(186, 84, 50)],
    coal: [hsl(24, 24, 26), hsl(12, 12, 14), hsl(54, 54, 60)],
    silver: [hsl(190, 196, 210), hsl(150, 156, 172), hsl(204, 208, 220)],
    gold: [hsl(232, 182, 30), hsl(176, 128, 16), hsl(246, 210, 80)],
    mithril: [hsl(70, 90, 190), hsl(40, 52, 130), hsl(130, 150, 220)],
    adamant: [hsl(46, 140, 64), hsl(28, 92, 42), hsl(110, 200, 120)],
    rune: [hsl(60, 190, 210), hsl(36, 126, 160), hsl(150, 220, 230)]
};

// tier 1: a low rounded boulder with ore nuggets and a vein band
function boulder(m, o, base = ROCK) {
    const vein = (i, k, h) => ((k + i) % 4 === 0 || (k + i * 3) % 7 === 0 ? (h === 1 ? o[1] : o[0]) : base[(k + i) % 3]);
    lump(m, 0, 0, [[0, 52], [-22, 58], [-42, 48], [-54, 26]], 8, vein, { seed: 1 });
    for (const [a, y, s] of [[0.4, -30, 16], [2.1, -22, 14], [3.6, -36, 15], [5.0, -18, 13], [1.2, -46, 12], [2.9, -48, 12], [4.4, -40, 13]]) nugget(m, a, y, 52, s, o[0], o[2]);
}

// tier 2: a bigger split boulder, two lobes, veins running across both
function split(m, o, base = ROCK) {
    const vein = (i, k, h) => ((k + i) % 3 === 0 || ((k + 2 * i) % 5 === 0 && h === 1) ? (h ? o[0] : o[1]) : base[(k * 2 + i) % 3]);
    lump(m, -14, -8, [[0, 50], [-30, 54], [-62, 40], [-80, 18]], 7, vein, { seed: 2, sx: 1.1 });
    lump(m, 30, 22, [[0, 40], [-24, 42], [-44, 26]], 6, vein, { seed: 5 });
    for (const [a, y, s] of [[0.2, -40, 17], [1.9, -58, 15], [3.3, -26, 16], [4.4, -50, 14], [5.6, -30, 16], [1.0, -20, 14], [2.7, -66, 12]]) nugget(m, a, y, 54, s, o[0], o[2]);
}

// tier 3: a dark rock with a cluster of ore crystals on top, bright tips
function cluster(m, o, base = DARKROCK) {
    lump(m, 0, 0, [[0, 56], [-20, 60], [-38, 46], [-48, 26]], 8, (i, k) => base[(k + i) % 3], { seed: 3 });
    for (const [a, r, h, w] of [[0, 0, 96, 16], [0.9, 26, 70, 12], [2.3, 30, 80, 13], [3.7, 28, 62, 11], [5.0, 24, 74, 12], [1.6, 46, 40, 9], [4.3, 46, 44, 9]]) {
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const tx = x * 1.5, tz = z * 1.5;
        crystal(m, [x, -30, z], [tx, -30 - h, tz], w, o[0], o[1]);
        crystal(m, [tx + (tx - x) * 0.02, -30 - h * 0.78, tz], [tx + (tx - x) * 0.1, -32 - h * 1.08, tz + (tz - z) * 0.1], w * 0.5, o[2], o[2]);
    }
}

// mined out: a low pile of plain grey rubble
function depleted(m) {
    const c = (i, k) => ROCK[(k + i) % 3];
    lump(m, -12, -6, [[0, 40], [-14, 40], [-24, 22]], 7, c, { seed: 4 });
    lump(m, 28, 20, [[0, 22], [-10, 20], [-16, 10]], 6, c, { seed: 6 });
    lump(m, -30, 34, [[0, 18], [-8, 16], [-12, 8]], 5, c, { seed: 7 });
}

const models = {
    ore_copper: m => boulder(m, ORE.copper),
    ore_tin: m => boulder(m, ORE.tin, DARKROCK),
    ore_clay: m => boulder(m, ORE.clay, PALEROCK),
    ore_iron: m => split(m, ORE.iron),
    ore_coal: m => split(m, ORE.coal),
    ore_silver: m => split(m, ORE.silver),
    ore_gold: m => split(m, ORE.gold),
    ore_mithril: m => cluster(m, ORE.mithril),
    ore_adamant: m => cluster(m, ORE.adamant),
    ore_rune: m => cluster(m, ORE.rune),
    ore_depleted: depleted
};

for (const [name, fn] of Object.entries(models)) {
    const m = new Mesh();
    fn(m);
    fs.writeFileSync(`${out}/model_${name}.ob2`, encode(m));
    console.log(name, m.V.length, m.F.length);
}
