// The hearth camp's work stations, made to look like they belong at a camp in the wild: a squat clay bloomery
// instead of the town furnace, an anvil on a stump, a beehive clay kiln, a potter's wheel on a stump, and log seats
// round the fire. Ground is y = 0, y is negative upwards, 128 units to a tile, +x east, +z north. The furnace and the
// kiln open to the east (their locs approach from the east). Usage:
//   node tools/models/camp-models.mjs data/src/models/loc
import fs from 'fs';
import { hsl, Mesh, log, crystal, encode } from './model-lib.mjs';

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
const ROCK = [hsl(112, 110, 100), hsl(96, 96, 88), hsl(128, 126, 114)];
const STONE_LOG = { bark: ROCK[0], bark2: ROCK[1], sap: ROCK[2], heart: ROCK[1] };
const MOSS = hsl(72, 96, 44);
const PALE = [hsl(196, 204, 210), hsl(176, 186, 196), hsl(214, 220, 226)];
const RUNEGLOW = hsl(150, 210, 240);
const ICE = [hsl(200, 232, 246), hsl(150, 200, 232)];
const FROST = hsl(222, 236, 244);
const WATER = hsl(60, 130, 170);

const CLOTH = [hsl(176, 70, 58), hsl(192, 172, 130)];
const SACK = hsl(170, 144, 100);
const ROPE = hsl(178, 150, 98);
const BEDROLL = { bark: hsl(140, 60, 48), bark2: hsl(120, 50, 40), sap: hsl(170, 140, 100), heart: hsl(150, 70, 56) };
const FISH = [hsl(176, 184, 186), hsl(150, 160, 168), hsl(214, 150, 120)];
const FALL = [hsl(200, 226, 240), hsl(150, 196, 226), hsl(232, 242, 248), hsl(120, 176, 214)];
const FOAM = [hsl(240, 246, 250), hsl(214, 230, 240)];
const GUANO = hsl(226, 226, 214);
const HIDE = [hsl(132, 96, 64), hsl(116, 84, 56), hsl(52, 40, 30)];
const SEAM = hsl(90, 66, 44);

// four stakes at +-r with a rope round them, and a little heap of building stones and planks in the middle
function plot(m, r) {
    for (const [x, z] of [[-r, -r], [r, -r], [r, r], [-r, r]]) box(m, [x - 6, -44, z - 6], [x + 6, 0, z + 6], WOOD.sap, WOOD.heart);
    for (const [a, b] of [[[-r, -r], [r, -r]], [[r, -r], [r, r]], [[r, r], [-r, r]], [[-r, r], [-r, -r]]]) {
        const [x0, z0] = a, [x1, z1] = b;
        box(m, [Math.min(x0, x1) - 2, -36, Math.min(z0, z1) - 2], [Math.max(x0, x1) + 2, -32, Math.max(z0, z1) + 2], ROPE);
    }
    const s = r / 52;
    for (const [x, z, r, h] of [[-16, -8, 20, 20], [10, -16, 17, 16], [-2, 6, 15, 26], [18, 4, 13, 12]])
        lathe(m, x * s, z * s, [[0, r], [-h * 0.6, r * 0.8], [-h, r * 0.3]], 5, (i, k) => ROCK[(k + i + x) & 1 ? 0 : 2], ROCK[1], 0.2, x);
    for (let i = 0; i < 3; i++) box(m, [-30 * s - 6 + i * 3, -8 - i * 8, 22 * s + i * 6], [-30 * s + 40 + i * 3, -i * 8, 22 * s + 14 + i * 6], i % 2 ? WOOD.sap : PLANK);
}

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
    },
    // a building plot: four stakes with a rope between them and a few stones and planks waiting in the middle.
    // Marks where a camp upgrade will stand until it is built (1x1, and a 2x2 one for the smelter)
    camp_plot(m) {
        plot(m, 52);
    },
    camp_plot2(m) {
        plot(m, 110);
    },
    // a trader's stall (2 wide, 1 deep): a plank counter under a slanted cloth awning on four poles, with a crate,
    // a sack and a few wares on top. The counter faces south (-z)
    camp_stall(m) {
        for (const [x, z, h] of [[-112, -44, 150], [112, -44, 150], [-112, 48, 186], [112, 48, 186]]) box(m, [x - 5, -h, z - 5], [x + 5, 0, z + 5], WOOD.bark);
        box(m, [-108, -58, -50], [108, -50, 8], PLANK, hsl(170, 124, 76)); // counter top
        box(m, [-104, -50, -46], [104, -4, -38], WOOD.bark2); // front boards
        box(m, [-104, -50, 0], [104, -44, 4], WOOD.bark2);
        // the awning: cloth from the back poles down over the front, in broad stripes
        const n = 6;
        for (let i = 0; i < n; i++) {
            const x0 = -124 + (248 * i) / n, x1 = -124 + (248 * (i + 1)) / n;
            const col = i % 2 ? CLOTH[1] : CLOTH[0];
            const a = m.v([x0, -190, 56]), b = m.v([x1, -190, 56]), c = m.v([x1, -146, -62]), d = m.v([x0, -146, -62]);
            m.tri(a, b, c, col, 1, [0, -1, -0.4]);
            m.tri(a, c, d, col, 1, [0, -1, -0.4]);
            // a short flap hanging at the front
            const e = m.v([x1, -128, -64]), f = m.v([x0, -128, -64]);
            m.tri(d, c, e, col, 1, [0, 0, -1]);
            m.tri(d, e, f, col, 1, [0, 0, -1]);
        }
        // wares: a crate, a sack, an axe head and a coil of rope
        box(m, [-90, -88, -30], [-50, -58, 4], PLANK, WOOD.sap);
        lathe(m, -20, -16, [[-58, 16], [-74, 18], [-88, 12], [-94, 4]], 7, SACK, SACK);
        box(m, [24, -64, -28], [44, -58, -12], IRON, IRONTOP);
        box(m, [42, -62, -22], [74, -58, -18], PLANK);
        lathe(m, 82, -18, [[-58, 18], [-66, 18]], 8, ROPE, hsl(80, 60, 40));
    },
    // ---- things lying about the camp that tell you someone lives here (Driftwood Cove)
    // a hide tent (1 wide, 2 deep): an A-frame of crossed poles with stitched hides over a ridge pole, the back
    // (north) end laced shut and the front (south) end tied open over a bedroll, facing the fire
    camp_leanto(m) {
        const ridge = -118, half = 74, z0 = -112, z1 = 112;
        for (const z of [z0, z1]) {
            log(m, [[-half - 8, 0, z], [10, ridge - 30, z]], [5, 4], 5, WOOD, 0, { flatBark: true });
            log(m, [[half + 8, 0, z], [-10, ridge - 30, z]], [5, 4], 5, WOOD, 0, { flatBark: true });
        }
        log(m, [[0, ridge, z0 - 18], [0, ridge, z1 + 18]], [5, 5], 6, WOOD, 0.3, { flatBark: true });
        const n = 4;
        for (const side of [-1, 1])
            for (let i = 0; i < n; i++) {
                const za = z0 + ((z1 - z0) * i) / n, zb = z0 + ((z1 - z0) * (i + 1)) / n;
                const col = HIDE[(i + (side > 0 ? 1 : 0)) % 2];
                const a = m.v([0, ridge + 2, za]), b = m.v([0, ridge + 2, zb]), c = m.v([side * (half + 4), -2, zb + 2]), d = m.v([side * (half + 4), -2, za - 2]);
                m.tri(a, b, c, col, 1, [side, -0.6, 0]);
                m.tri(a, c, d, col, 1, [side, -0.6, 0]);
                m.tri(a, c, b, HIDE[2], 1, [-side, 0.6, 0]);
                m.tri(a, d, c, HIDE[2], 1, [-side, 0.6, 0]);
                box(m, [-2, ridge + 4, zb - 2], [2, ridge + 8, zb + 2], SEAM);
            }
        { const a = m.v([0, ridge + 2, z1]), b = m.v([half, -2, z1]), c = m.v([-half, -2, z1]); m.two(a, b, c, HIDE[1]); }
        // the open front: two flaps tied back, the dark inside, a bedroll and a bundle
        for (const side of [-1, 1]) { const a = m.v([0, ridge + 4, z0]), b = m.v([side * half, -2, z0]), c = m.v([side * (half - 16), -30, z0 - 26]); m.two(a, b, c, HIDE[0]); }
        { const a = m.v([0, ridge + 6, z1 - 4]), b = m.v([half - 8, -2, z1 - 4]), c = m.v([-half + 8, -2, z1 - 4]); m.two(a, b, c, HIDE[2]); }
        log(m, [[4, -12, -84], [4, -12, 60]], [12, 12], 6, BEDROLL, 0, { flatBark: true });
        lathe(m, 52, -140, [[0, 16], [-16, 18], [-28, 12], [-34, 4]], 6, SACK, SACK);
    },
    // a drying rack (2 wide): a pole on two crossed legs with fish split and hung to dry, and a stretched hide
    camp_rack(m) {
        for (const x of [-96, 96]) {
            log(m, [[x - 30, 0, -10], [x + 10, -128, 0]], [5, 4], 5, WOOD, 0, { flatBark: true });
            log(m, [[x + 30, 0, 10], [x - 10, -128, 0]], [5, 4], 5, WOOD, 0, { flatBark: true });
        }
        log(m, [[-124, -116, 0], [124, -116, 0]], [5, 5], 6, WOOD, 0.2, { flatBark: true });
        // fish: a flat split body hanging by the tail from the pole
        for (const [i, x] of [-70, -40, -12, 16].entries()) {
            const len = 44 + (i % 2) * 8;
            box(m, [x - 1, -116, -1], [x + 1, -106, 1], ROPE);
            const t = m.v([x, -106, 0]);
            const l = m.v([x - 12, -106 + len * 0.45, 0]), r = m.v([x + 12, -106 + len * 0.45, 0]);
            const h = m.v([x, -106 + len, 0]);
            const col = i % 2 ? FISH[0] : FISH[1];
            m.two(t, l, h, col);
            m.two(t, h, r, i % 2 ? FISH[1] : FISH[2]);
        }
        // a hide stretched on a little frame, leant against the east end
        const a = m.v([44, -110, -2]), b = m.v([92, -108, -2]), c = m.v([94, -40, -8]), d = m.v([46, -44, -8]);
        m.two(a, b, c, HIDE[0]);
        m.two(a, c, d, HIDE[1]);
    },
    // a chopping block: a sawn stump with an axe left in it, and split firewood lying round
    camp_block(m) {
        log(m, [[0, 2, 0], [0, -34, 0]], [30, 28], 8, WOOD, 0.3, { rough: 0.08, flatBark: true });
        // the axe: head sunk in the top, handle leaning up and away
        box(m, [-4, -44, -14], [4, -28, 10], IRON, IRONTOP);
        log(m, [[0, -40, 4], [0, -70, 40], [0, -88, 66]], [4, 4, 3], 5, { bark: PLANK, bark2: PLANK, sap: PLANK, heart: PLANK }, 0, { flatBark: true });
        // split logs: halves lying in a loose heap
        for (const [x, z, a] of [[52, -20, 0.3], [60, 12, 1.2], [-48, 30, 2.4], [-40, -44, 0.9], [44, -2, 0.6]]) {
            const dx = Math.cos(a) * 26, dz = Math.sin(a) * 26;
            log(m, [[x - dx, -6, z - dz], [x + dx, -6, z + dz]], [8, 8], 4, WOOD, 0.8, { flatBark: true });
        }
    },
    // ---- Driftwood Cove's scenery
    // a waterfall down the crag's south face (the loc stands on the plunge pool's top row; the sheet follows the
    // face's profile up to the north, as worldgen lays it out: COVE_FALL in tools/worldgen/Generate.ts), with
    // foam where it lands
    waterfall(m) {
        const profile = [[-44, 0], [-16, -40], [16, -130], [52, -270], [96, -380], [150, -470], [196, -536], [260, -590], [304, -622]];
        const bands = 5;
        for (let i = 0; i < profile.length - 1; i++) {
            const [z0, y0] = profile[i], [z1, y1] = profile[i + 1];
            const w0 = 70 - i * 3, w1 = 70 - (i + 1) * 3;
            for (let b = 0; b < bands; b++) {
                const u0 = -1 + (2 * b) / bands, u1 = -1 + (2 * (b + 1)) / bands;
                const wob = k => Math.sin(k * 3.1 + b * 1.7) * 6;
                const a = m.v([u0 * w0 + wob(i), y0, z0]), c = m.v([u1 * w0 + wob(i), y0, z0]);
                const d = m.v([u1 * w1 + wob(i + 1), y1, z1]), e = m.v([u0 * w1 + wob(i + 1), y1, z1]);
                const col = FALL[(b + i) % FALL.length];
                m.two(a, c, d, col);
                m.two(a, d, e, col);
            }
        }
        // the lip at the top: a little white where the water spills over
        lathe(m, 0, 304, [[-618, 40], [-630, 30]], 7, FOAM[1], FOAM[0], 0.2);
        // foam and spray on the pool
        for (const [x, z, r, h] of [[0, -40, 60, 18], [-46, -70, 30, 10], [44, -64, 34, 12], [8, -100, 26, 8]])
            lathe(m, x, z, [[4, r], [-h * 0.6, r * 0.75], [-h, r * 0.3]], 7, (i, k) => FOAM[(k + i) % 2], FOAM[0], 0.25, x);
    },
    // a sea stack (2x2): a tall, ragged pillar of rock standing in the waves, banded, grassy on top, streaked white
    sea_stack(m) {
        lathe(m, 0, 0, [[40, 118], [0, 112], [-60, 100], [-140, 86], [-230, 80], [-300, 70], [-340, 56], [-352, 30]], 7, (i, k) => (i === 6 ? MOSS : i === 5 && k % 3 === 0 ? GUANO : ROCK[(k + i) % 3]), MOSS, 0.16, 0.4);
        lathe(m, 70, -60, [[40, 52], [-50, 46], [-110, 30], [-130, 10]], 6, (i, k) => ROCK[(k + i + 1) % 3], ROCK[2], 0.2, 1.1);
        lathe(m, -90, 70, [[40, 40], [-20, 36], [-60, 20], [-70, 6]], 5, (i, k) => ROCK[(k + i) % 3], ROCK[1], 0.2, 2.3);
    },
    // a low rock just breaking the surface
    sea_rock(m) {
        lathe(m, 0, 0, [[30, 52], [-6, 46], [-26, 30], [-34, 10]], 6, (i, k) => ROCK[(k + i) % 3], ROCK[1], 0.25, 0.7);
    },
    // ---- landmarks around the island (they replaced old town pieces: marble pillars, the rune altars, the
    // rune essence rock, a town fountain and the spiky tree stump)
    // a tall, rough standing stone with moss round its foot
    standing_stone(m) {
        lathe(m, 0, 0, [[0, 30], [-12, 30], [-70, 27], [-140, 22], [-190, 15], [-206, 6]], 5, (i, k) => (i === 0 ? MOSS : ROCK[(k + i) % 3]), ROCK[2], 0.18, 0.5);
    },
    // a standing stone broken off short, with the top lying beside it
    fallen_stone(m) {
        lathe(m, -20, 0, [[0, 30], [-12, 30], [-60, 26], [-74, 18]], 5, (i, k) => (i === 0 ? MOSS : ROCK[(k + i) % 3]), ROCK[0], 0.2, 0.5);
        log(m, [[0, -14, 30], [40, -16, 10], [86, -14, -16]], [20, 22, 15], 5, STONE_LOG, 0.4, { rough: 0.2, flatBark: true });
    },
    // an old shrine (3x3): a worn round platform in two steps, a slab altar and a carved stone with a faint glow
    old_shrine(m) {
        lathe(m, 0, 0, [[0, 176], [-14, 172], [-18, 164]], 12, (i, k) => (i === 0 ? MOSS : ROCK[k % 3]), ROCK[1], 0.04);
        lathe(m, 0, 0, [[-18, 118], [-32, 114], [-36, 108]], 10, (_i, k) => ROCK[(k + 1) % 3], ROCK[2], 0.04);
        box(m, [-46, -60, -30], [46, -36, 30], ROCK[0], ROCK[2]);
        lathe(m, 0, -70, [[-36, 26], [-90, 22], [-150, 16], [-168, 6]], 5, (i, k) => ROCK[(k + i) % 3], ROCK[1], 0.12, 0.6);
        box(m, [-8, -130, -46], [8, -96, -47], RUNEGLOW);
        for (const [x, z] of [[-120, 90], [110, 100], [130, -90], [-100, -120]]) lathe(m, x, z, [[-14, 14], [-24, 10], [-28, 2]], 5, ROCK[0], ROCK[1], 0.2);
    },
    // the runestone quarry (5x5): a heap of pale, faintly blue stone, some faces cut flat
    quarry_rock(m) {
        const blocks = [[0, 0, 120, 150], [-150, -70, 70, 90], [140, 60, 80, 110], [-60, 140, 70, 80], [90, -150, 60, 70], [-170, 110, 40, 50], [190, -60, 46, 60], [40, 200, 40, 44]];
        for (const [i, [x, z, r, h]] of blocks.entries())
            lathe(m, x, z, [[0, r], [-h * 0.45, r * 0.92], [-h * 0.85, r * 0.6], [-h, r * 0.3]], 6, (j, k) => PALE[(k + j + i) % 3], PALE[2], 0.16, i);
        for (const [x, z, h] of [[-30, 20, 50], [60, -30, 40], [-110, -40, 30]]) crystal(m, [x, -150 + (x === -30 ? 0 : 60), z], [x + 6, -150 - h + (x === -30 ? 0 : 60), z + 4], 9, RUNEGLOW, PALE[1]);
    },
    // the Frost spring (2x2): a pool of icy water in a ring of frosted stones, with ice crystals growing at the rim
    frost_spring(m) {
        lathe(m, 0, 0, [[2, 84], [-4, 82], [-6, 60]], 12, (_i, k) => ROCK[k % 3], ICE[0], 0.08);
        lathe(m, 0, 0, [[-6, 60], [-7, 52]], 12, ICE[1], WATER);
        for (let k = 0; k < 9; k++) {
            const a = (k / 9) * Math.PI * 2;
            const r = 86 + (k % 3) * 6;
            lathe(m, Math.cos(a) * r, Math.sin(a) * r, [[0, 20], [-16 - (k % 4) * 4, 16], [-26 - (k % 4) * 4, 6]], 5, (_i, j) => (j % 2 ? FROST : ROCK[k % 3]), FROST, 0.15, k);
        }
        for (const [a, h] of [[0.4, 60], [2.2, 46], [3.9, 54], [5.2, 38]]) {
            const x = Math.cos(a) * 70, z = Math.sin(a) * 70;
            crystal(m, [x, -4, z], [x * 0.8, -4 - h, z * 0.8], 10, ICE[0], ICE[1]);
        }
    },
    // a sawn tree stump with roots spreading into the ground
    stump(m) {
        log(m, [[0, 4, 0], [0, -30, 0]], [30, 26], 8, WOOD, 0.2, { rough: 0.1, flatBark: true });
        for (let k = 0; k < 4; k++) {
            const a = k * 1.6 + 0.3;
            log(m, [[Math.cos(a) * 20, -10, Math.sin(a) * 20], [Math.cos(a) * 52, 4, Math.sin(a) * 52]], [10, 5], 5, WOOD, 0, { flatBark: true });
        }
    }
};

for (const [name, fn] of Object.entries(models)) {
    const m = new Mesh();
    fn(m);
    fs.writeFileSync(`${out}/model_${name}.ob2`, encode(m));
    console.log(name, m.V.length, m.F.length);
}
