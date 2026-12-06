// The test sailing boat: a small clinker dinghy with one mast, a boom and a triangular sail. Two models:
//   model_boat        sailing: the sail set. The client (webclient/src/client/Boat.ts) swings the boom and the sail
//                     round the mast and bellies the sail out with the wind, so their faces use colours nothing else
//                     on the boat uses (SAIL, SAIL2, BOOM): that is how it finds those vertices.
//   model_boat_moored the same hull with the sail furled along the boom (the wm_boat loc)
// Water level is y = 0, y is negative upwards, 128 units to a tile, the bow points +z. Built at half size, then
// scaled by SCALE: a dinghy about three tiles long that a character fits in. Usage:
//   node tools/models/boat-models.mjs data/src/models/loc
import fs from 'fs';
import { hsl, Mesh, encode } from './model-lib.mjs';

const out = process.argv[2];
export const SCALE = 2; // the client's constants in webclient/src/client/Boat.ts are the scaled ones

const HULL = [hsl(112, 74, 46), hsl(98, 64, 40)]; // outside planks, two shades so the strakes read
const INSIDE = hsl(150, 106, 66);
const FLOOR = hsl(136, 94, 58);
const RIM = hsl(84, 58, 36);
const MAST = hsl(126, 90, 56);
export const BOOM = hsl(122, 88, 54);
export const SAIL = hsl(226, 214, 184);
export const SAIL2 = hsl(208, 194, 162);
const ROPE = hsl(178, 150, 98);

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

// the hull: cross sections from the transom to the bow. Each is [z, half beam, gunwale y]; the bilge is at 70% of the
// beam a little under the water and the keel below the middle.
const STATIONS = [
    [-96, 30, -30],
    [-64, 36, -30],
    [-20, 39, -31],
    [26, 35, -33],
    [66, 22, -37],
    [100, 2, -44]
];
const BILGE = 4;
const KEEL = 12;

function hull(m) {
    // outer ring per station: port gunwale, port bilge, keel, starboard bilge, starboard gunwale
    const ring = ([z, w, top]) => [
        [-w, top, z],
        [-w * 0.72, BILGE, z],
        [0, KEEL, z],
        [w * 0.72, BILGE, z],
        [w, top, z]
    ];
    const outer = STATIONS.map(s => ring(s).map(p => m.v(p)));
    for (let i = 0; i < outer.length - 1; i++) {
        const zc = (STATIONS[i][0] + STATIONS[i + 1][0]) / 2;
        for (let k = 0; k < 4; k++) {
            const a = outer[i][k], b = outer[i][k + 1], c = outer[i + 1][k + 1], d = outer[i + 1][k];
            const mid = [0, 1, 2].map(j => (m.V[a][j] + m.V[b][j] + m.V[c][j] + m.V[d][j]) / 4);
            const o = [mid[0], mid[1] - (-10), 0]; // away from the boat's middle line, a bit above the keel
            const col = HULL[k === 0 || k === 3 ? 0 : 1];
            m.tri(a, b, c, col, 1, o);
            m.tri(a, c, d, col, 1, o);
            void zc;
        }
    }
    // the inside: the same sides seen from within, down to the floorboards
    const inner = STATIONS.map(([z, w, top]) => [m.v([-w + 3, top + 1, z]), m.v([-w * 0.8, -8, z]), m.v([w * 0.8, -8, z]), m.v([w - 3, top + 1, z])]);
    for (let i = 0; i < inner.length - 1; i++) {
        for (const [k0, k1, side] of [
            [0, 1, -1],
            [2, 3, 1]
        ]) {
            const a = inner[i][k0], b = inner[i][k1], c = inner[i + 1][k1], d = inner[i + 1][k0];
            const o = [-side, 0, 0]; // facing in
            m.tri(a, b, c, INSIDE, 1, o);
            m.tri(a, c, d, INSIDE, 1, o);
        }
        // floorboards
        const a = inner[i][1], b = inner[i][2], c = inner[i + 1][2], d = inner[i + 1][1];
        m.tri(a, b, c, FLOOR, 1, [0, -1, 0]);
        m.tri(a, c, d, FLOOR, 1, [0, -1, 0]);
    }
    // the gunwale: a dark rim joining the outside to the inside
    for (let i = 0; i < STATIONS.length - 1; i++) {
        for (const [ko, ki] of [
            [0, 0],
            [4, 3]
        ]) {
            const a = outer[i][ko], b = inner[i][ki], c = inner[i + 1][ki], d = outer[i + 1][ko];
            m.tri(a, b, c, RIM, 1, [0, -1, 0]);
            m.tri(a, c, d, RIM, 1, [0, -1, 0]);
        }
    }
    // the transom: a flat board across the stern
    const t = outer[0];
    const tc = m.v([0, -10, STATIONS[0][0]]);
    for (let k = 0; k < 4; k++) m.tri(tc, t[k], t[k + 1], HULL[0], 1, [0, 0, -1]);
    m.tri(tc, t[4], t[0], RIM, 1, [0, 0, -1]);
    // a seat across the middle, and the tiller over the stern
    box(m, [-37, -24, -18], [37, -19, 2], RIM, INSIDE);
    box(m, [-3, -36, -128], [3, -31, -84], MAST);
}

const MAST_Z = 36;
const BOOM_Y = -105; // high enough to clear a standing character once scaled
const BOOM_LEN = 124;
const HEAD_Y = -236;

function mast(m) {
    box(m, [-4, HEAD_Y - 8, MAST_Z - 4], [4, -8, MAST_Z + 4], MAST);
    // a forestay from the masthead to the bow
    box(m, [-1, HEAD_Y, MAST_Z], [1, HEAD_Y + 4, MAST_Z + 2], ROPE);
}

function boom(m, col = BOOM) {
    box(m, [-3, BOOM_Y - 3, MAST_Z - BOOM_LEN], [3, BOOM_Y + 3, MAST_Z - 2], col);
}

// the sail: a triangle from the masthead to the boom's end, as a small grid so it can belly out
function sail(m) {
    const N = 5;
    const id = [];
    for (let i = 0; i <= N; i++) {
        id.push([]);
        for (let j = 0; j <= N - i; j++) {
            // i up the mast, j aft along the foot
            const y = BOOM_Y - 4 + ((HEAD_Y - BOOM_Y + 4) * i) / N;
            const z = MAST_Z - 5 - ((BOOM_LEN - 8) * j) / N;
            id[i].push(m.v([0, y, z]));
        }
    }
    for (let i = 0; i < N; i++) {
        for (let j = 0; j < N - i; j++) {
            const col = i % 2 ? SAIL2 : SAIL;
            m.two(id[i][j], id[i][j + 1], id[i + 1][j], col);
            if (j < N - i - 1) m.two(id[i][j + 1], id[i + 1][j + 1], id[i + 1][j], col);
        }
    }
}

// the sail rolled up along the boom
function furled(m) {
    box(m, [-7, BOOM_Y - 12, MAST_Z - BOOM_LEN + 10], [7, BOOM_Y - 2, MAST_Z - 6], SAIL2, SAIL);
    for (let k = 0; k < 4; k++) {
        const z = MAST_Z - 30 - k * 26;
        box(m, [-8, BOOM_Y - 13, z], [8, BOOM_Y - 1, z + 3], ROPE);
    }
}

const models = {
    boat(m) {
        hull(m);
        mast(m);
        boom(m);
        sail(m);
    },
    boat_moored(m) {
        hull(m);
        mast(m);
        boom(m, MAST);
        furled(m);
    }
};

if (out) {
    for (const [name, make] of Object.entries(models)) {
        const m = new Mesh();
        make(m);
        m.V = m.V.map(p => p.map(c => Math.round(c * SCALE)));
        fs.writeFileSync(`${out}/model_${name}.ob2`, encode(m));
        console.log(`model_${name}: ${m.V.length} vertices, ${m.F.length} faces`);
    }
    console.log(`sail colours: SAIL ${SAIL} SAIL2 ${SAIL2} BOOM ${BOOM}`);
}
