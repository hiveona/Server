// The hearth camp's work stations, made to look like they belong at a camp in the wild: a squat clay bloomery
// instead of the town furnace, an anvil on a stump, a beehive clay kiln, a potter's wheel on a stump, and log seats
// round the fire. Ground is y = 0, y is negative upwards, 128 units to a tile, +x east, +z north. The furnace and the
// kiln open to the east (their locs approach from the east). Usage:
//   node tools/models/camp-models.mjs data/src/models/loc
import fs from 'fs';
import { hsl, Mesh, log, encode } from './model-lib.mjs';

const out = process.argv[2];

// a box from [x0, y0, z0] to [x1, y1, z1], faces wound outwards
function box(m, [x0, y0, z0], [x1, y1, z1], col, top = col) {
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    const v = [];
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) v.push(m.v([x, y, z]));
    const quad = (a, b, cc, d, colour) => {
        const o = [0, 1, 2].map(k => (m.V[a][k] + m.V[b][k] + m.V[cc][k] + m.V[d][k]) / 4 - c[k]);
        m.tri(a, b, cc, colour, 1, o);
        m.tri(a, cc, d, colour, 1, o);
    };
    quad(v[0], v[1], v[5], v[4], top);
    quad(v[2], v[3], v[7], v[6], col);
    quad(v[0], v[1], v[3], v[2], col);
    quad(v[4], v[5], v[7], v[6], col);
    quad(v[0], v[2], v[6], v[4], col);
    quad(v[1], v[3], v[7], v[5], col);
}

// a stack of rings round the y axis at [cx, cz]: rings = [[y, r], ...] bottom to top. cols picks a colour per band
// and side; the top is capped with capCol (or left open). jitter roughens the outline so it looks hand-built.
function lathe(m, cx, cz, rings, sides, cols, capCol = null, jitter = 0, rot = 0.2) {
    const R = rings.map(([y, r], i) => {
        const ring = [];
        for (let k = 0; k < sides; k++) {
            const a = rot + (k / sides) * Math.PI * 2;
            const j = jitter && i > 0 && i < rings.length - 1 ? 1 + jitter * Math.sin(k * 2.7 + i * 1.9) : 1;
            ring.push(m.v([cx + Math.cos(a) * r * j, y, cz + Math.sin(a) * r * j]));
        }
        return ring;
    });
    for (let i = 0; i < R.length - 1; i++)
        for (let k = 0; k < sides; k++) {
            const k2 = (k + 1) % sides;
            const a = rot + ((k + 0.5) / sides) * Math.PI * 2;
            const o = [Math.cos(a), 0, Math.sin(a)];
            const col = typeof cols === 'function' ? cols(i, k) : cols;
            m.tri(R[i][k], R[i][k2], R[i + 1][k2], col, 1, o);
            m.tri(R[i][k], R[i + 1][k2], R[i + 1][k], col, 1, o);
        }
    if (capCol !== null) {
        const top = R[R.length - 1];
        const y = rings[rings.length - 1][0];
        const ci = m.v([cx, y, cz]);
        for (let k = 0; k < sides; k++) m.tri(ci, top[k], top[(k + 1) % sides], capCol, 1, [0, -1, 0]);
    }
    return R;
}

// a flat shape facing +x at x, outline in (z, y) pairs: a fan from its centre
function plateX(m, x, outline, col) {
    const cz = outline.reduce((s, p) => s + p[0], 0) / outline.length;
    const cy = outline.reduce((s, p) => s + p[1], 0) / outline.length;
    const ci = m.v([x, cy, cz]);
    const ids = outline.map(([z, y]) => m.v([x, y, z]));
    for (let i = 0; i < ids.length; i++) m.tri(ci, ids[i], ids[(i + 1) % ids.length], col, 1, [1, 0, 0]);
}
// an arch outline (z, y): half-width w, straight side h, round top
const arch = (z0, y0, w, h, n = 6) => {
    const pts = [[z0 - w, y0], [z0 + w, y0], [z0 + w, y0 - h]];
    for (let i = 1; i < n; i++) {
        const a = (i / n) * Math.PI;
        pts.push([z0 + Math.cos(a) * w, y0 - h - Math.sin(a) * w]);
    }
    pts.push([z0 - w, y0 - h]);
    return pts;
};

const CLAY = [hsl(132, 84, 56), hsl(120, 76, 48), hsl(142, 92, 62)];
const CLAYDARK = hsl(96, 56, 40);
const STONE = [hsl(118, 112, 104), hsl(98, 96, 90), hsl(132, 122, 112)];
const SOOT = hsl(44, 38, 34);
const GLOW = hsl(255, 150, 40);
const EMBER = hsl(255, 200, 60);
const HOT = hsl(255, 230, 120);
const IRON = hsl(70, 74, 84);
const IRONTOP = hsl(116, 120, 132);
const WOOD = { bark: hsl(96, 66, 42), bark2: hsl(80, 54, 34), sap: hsl(214, 176, 122), heart: hsl(186, 138, 88) };
const PLANK = hsl(150, 104, 62);
const LEATHER = hsl(120, 74, 44);

const models = {
    // a squat clay bloomery (2x2): a stone footing, a tapering clay shaft with a sooty open top, a glowing arched
    // mouth to the east, and a pair of leather bellows on the north side
    camp_furnace(m) {
        lathe(m, 0, 0, [[0, 92], [-18, 94], [-26, 86]], 9, (_i, k) => STONE[k % 3], STONE[1]);
        lathe(m, 0, 0, [[-26, 80], [-70, 72], [-120, 58], [-160, 44], [-172, 40]], 10, (i, k) => (i === 3 ? SOOT : CLAY[(k + i) % 3]), null, 0.05);
        // the inside of the open top: dark, with a glow deep down
        lathe(m, 0, 0, [[-172, 40], [-168, 32], [-150, 28]], 10, SOOT, GLOW);
        // the mouth: a stone arch with a fire inside
        box(m, [64, -24, -40], [92, -12, 40], STONE[2], STONE[0]);
        plateX(m, 86, arch(0, -26, 38, 34), STONE[1]);
        plateX(m, 88, arch(0, -28, 30, 28), GLOW);
        plateX(m, 89, arch(0, -28, 20, 16), EMBER);
        plateX(m, 90, arch(0, -28, 10, 8), HOT);
        // bellows: two leather wedges between boards, with a nozzle into the side
        for (const s of [-1, 1]) {
            const z = 88 + s * 0;
            box(m, [-30 + s * 26, -10, z], [-10 + s * 26, -6, z + 56], PLANK);
            box(m, [-28 + s * 26, -30, z + 4], [-12 + s * 26, -10, z + 46], LEATHER);
            box(m, [-30 + s * 26, -34, z], [-10 + s * 26, -30, z + 56], PLANK);
        }
        box(m, [-6, -22, 66], [6, -14, 92], IRON);
        // a few lumps of ore and charcoal by the mouth
        lathe(m, 104, -50, [[0, 14], [-10, 10], [-14, 2]], 5, SOOT, SOOT);
        lathe(m, 100, 52, [[0, 12], [-9, 8], [-12, 2]], 5, hsl(20, 60, 74), hsl(20, 60, 74));
    },
    // an iron anvil on a sawn stump, a hammer resting by it
    camp_anvil(m) {
        log(m, [[0, 0, 0], [0, -58, 0]], [36, 32], 9, WOOD, 0.3, { rough: 0.08, flatBark: true });
        box(m, [-16, -70, -10], [16, -58, 10], IRON); // waist
        box(m, [-26, -84, -16], [30, -70, 16], IRON, IRONTOP); // face
        // the horn: a tapering wedge out to the west
        const a = m.v([-26, -84, -12]), b = m.v([-26, -84, 12]), c = m.v([-26, -72, 0]), t = m.v([-54, -80, 0]);
        m.tri(a, b, t, IRONTOP, 1, [0, -1, 0]);
        m.tri(a, c, t, IRON, 1, [0, 0, -1]);
        m.tri(b, t, c, IRON, 1, [0, 0, 1]);
        // the hammer lying on the stump top
        box(m, [6, -64, 18], [12, -59, 34], PLANK);
        box(m, [2, -68, 30], [16, -59, 38], IRON, IRONTOP);
    },
    // a beehive kiln of clay: a dome with a dark mouth to the east, a smoke hole, firewood by the door
    camp_kiln(m) {
        lathe(m, 0, 0, [[0, 58], [-26, 56], [-50, 48], [-70, 34], [-82, 18], [-86, 8]], 10, (i, k) => (i === 4 ? SOOT : CLAY[(k + i) % 3]), SOOT, 0.04);
        box(m, [44, -6, -22], [62, 0, 22], CLAYDARK);
        plateX(m, 56, arch(0, -2, 20, 16), CLAYDARK);
        plateX(m, 57, arch(0, -4, 14, 12), SOOT);
        plateX(m, 58, arch(0, -4, 8, 4), GLOW);
        for (const [z, y] of [[-34, -6], [-34, -14], [-26, -6]]) log(m, [[60, y, z - 0], [38, y, z - 24]], [5, 5], 5, WOOD, 0, { flatBark: true });
    },
    // a potter's wheel: a heavy wooden disc on a stump, with a lump of wet clay on it
    camp_wheel(m) {
        log(m, [[0, 0, 0], [0, -40, 0]], [28, 24], 8, WOOD, 0.4, { rough: 0.06, flatBark: true });
        box(m, [-4, -48, -4], [4, -40, 4], IRON);
        lathe(m, 0, 0, [[-48, 34], [-54, 34]], 12, PLANK, hsl(160, 114, 70));
        lathe(m, 0, 0, [[-54, 12], [-64, 11], [-70, 7]], 7, CLAY[2], CLAY[0]);
    },
    // a log to sit on by the fire
    camp_seat(m) {
        log(m, [[-50, -16, -6], [-10, -18, 2], [44, -16, 8]], [17, 18, 16], 8, WOOD, 0.2, { rough: 0.1, flatBark: true });
    }
};

for (const [name, fn] of Object.entries(models)) {
    const m = new Mesh();
    fn(m);
    fs.writeFileSync(`${out}/model_${name}.ob2`, encode(m));
    console.log(name, m.V.length, m.F.length);
}
