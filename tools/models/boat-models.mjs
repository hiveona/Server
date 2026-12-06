// The test sailing boat: a small clinker dinghy with one mast, a boom and a triangular sail. Two models:
//   model_boat        sailing: the sail set. The client (webclient/src/client/Boat.ts) swings the boom and the sail
//                     round the mast, bellies the sail out with the wind and swings the tiller, so those faces use
//                     colours (or the sailcloth texture) nothing else on the boat uses: that is how it finds them.
// The hull is planked and the sail is sailcloth: our own textures from boat-textures.mjs.
//   model_boat_moored the same hull with the sail furled along the boom (the wm_boat loc)
// Water level is y = 0, y is negative upwards, 128 units to a tile, the bow points +z. Built at half size, then
// scaled by SCALE: a dinghy about three tiles long that a character fits in. Usage:
//   node tools/models/boat-models.mjs data/src/models/loc
import { hsl, Mesh } from './model-lib.mjs';
import { writeOb2 } from './ob2.mjs';

const out = process.argv[2];
export const SCALE = 2; // the client's constants in webclient/src/client/Boat.ts are the scaled ones

const INSIDE = hsl(150, 106, 66);
const RIM = hsl(84, 58, 36);
const MAST = hsl(126, 90, 56);
export const BOOM = hsl(122, 88, 54);
const SAIL = hsl(226, 214, 184);
const SAIL2 = hsl(208, 194, 162);
const ROPE = hsl(178, 150, 98);
export const TILLER = hsl(132, 98, 60); // the client swings the tiller as the boat turns, so its colour is its own too
// our own textures (boat-textures.mjs, texture.pack)
export const PLANKS = 53;
export const SAILCLOTH = 54;

// model-lib's Mesh plus textured faces: a texture mapping is three extra vertices, P the texture's top-left corner,
// P->M along u and P->N along v; a texture repeats every 64 units here (128 once scaled)
class BoatMesh extends Mesh {
    constructor() {
        super();
        this.T = [];
    }
    mapping(P, du, dv) {
        this.T.push([this.v(P), this.v(P.map((c, k) => c + du[k])), this.v(P.map((c, k) => c + dv[k]))]);
        return this.T.length - 1;
    }
    // a textured, flat-shaded face
    ttri(a, b, c, tex, map, out) {
        this.tri(a, b, c, tex, 1, out);
        this.F[this.F.length - 1][4] = 3 | (map << 2);
    }
    two(a, b, c, col, map = -1) {
        const info = map < 0 ? 1 : 3 | (map << 2);
        this.F.push([a, b, c, col, info]);
        this.F.push([a, c, b, col, info]);
    }
    save(file) {
        const tex = [];
        for (const t of this.T) for (const i of t) tex.push(i >> 8, i & 255);
        writeOb2(file, { V: this.V, F: this.F.map(f => f.slice(0, 4)), FI: this.F.map(f => f[4]), FP: null, FL: null, VL: null, FA: null, pri: 0, tex: Buffer.from(tex) });
    }
}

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
    const side = [m.mapping([-40, -46, -96], [0, 0, 64], [0, 64, 0]), m.mapping([40, -46, -96], [0, 0, 64], [0, 64, 0])];
    const floor = m.mapping([-40, -8, -96], [0, 0, 64], [64, 0, 0]);
    const stern = m.mapping([-32, -32, -96], [64, 0, 0], [0, 64, 0]);
    for (let i = 0; i < outer.length - 1; i++) {
        const zc = (STATIONS[i][0] + STATIONS[i + 1][0]) / 2;
        for (let k = 0; k < 4; k++) {
            const a = outer[i][k], b = outer[i][k + 1], c = outer[i + 1][k + 1], d = outer[i + 1][k];
            const mid = [0, 1, 2].map(j => (m.V[a][j] + m.V[b][j] + m.V[c][j] + m.V[d][j]) / 4);
            const o = [mid[0], mid[1] - (-10), 0]; // away from the boat's middle line, a bit above the keel
            m.ttri(a, b, c, PLANKS, side[k < 2 ? 0 : 1], o);
            m.ttri(a, c, d, PLANKS, side[k < 2 ? 0 : 1], o);
            void zc;
        }
    }
    // the inside: the same sides seen from within, down to the floorboards
    const inner = STATIONS.map(([z, w, top]) => [m.v([-w + 3, top + 1, z]), m.v([-w * 0.8, -8, z]), m.v([w * 0.8, -8, z]), m.v([w - 3, top + 1, z])]);
    for (let i = 0; i < inner.length - 1; i++) {
        for (const [k0, k1, sd] of [
            [0, 1, -1],
            [2, 3, 1]
        ]) {
            const a = inner[i][k0], b = inner[i][k1], c = inner[i + 1][k1], d = inner[i + 1][k0];
            const o = [-sd, 0, 0]; // facing in
            m.ttri(a, b, c, PLANKS, side[sd < 0 ? 0 : 1], o);
            m.ttri(a, c, d, PLANKS, side[sd < 0 ? 0 : 1], o);
        }
        // floorboards
        const a = inner[i][1], b = inner[i][2], c = inner[i + 1][2], d = inner[i + 1][1];
        m.ttri(a, b, c, PLANKS, floor, [0, -1, 0]);
        m.ttri(a, c, d, PLANKS, floor, [0, -1, 0]);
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
    for (let k = 0; k < 4; k++) m.ttri(tc, t[k], t[k + 1], PLANKS, stern, [0, 0, -1]);
    m.tri(tc, t[4], t[0], RIM, 1, [0, 0, -1]);
    // its inside face, seen from in the boat, from the floorboards up to the gunwale, and a rim along its top
    const ti = inner[0];
    m.ttri(ti[0], ti[1], ti[2], PLANKS, stern, [0, 0, 1]);
    m.ttri(ti[0], ti[2], ti[3], PLANKS, stern, [0, 0, 1]);
    m.tri(t[0], ti[0], ti[3], RIM, 1, [0, -1, 0]);
    m.tri(t[0], ti[3], t[4], RIM, 1, [0, -1, 0]);
    // a seat across the middle, and the tiller and rudder at the stern
    box(m, [-37, -24, -18], [37, -19, 2], RIM, INSIDE);
    box(m, [-3, -36, -100], [3, -31, -50], TILLER);
    box(m, [-2, -36, -106], [2, 18, -97], TILLER); // the rudder, hung on the transom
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
    const map = m.mapping([0, BOOM_Y, MAST_Z], [0, 0, -64], [0, -64, 0]);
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
            m.two(id[i][j], id[i][j + 1], id[i + 1][j], SAILCLOTH, map);
            if (j < N - i - 1) m.two(id[i][j + 1], id[i + 1][j + 1], id[i + 1][j], SAILCLOTH, map);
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
        const m = new BoatMesh();
        make(m);
        m.V = m.V.map(p => p.map(c => Math.round(c * SCALE)));
        m.save(`${out}/model_${name}.ob2`);
        console.log(`model_${name}: ${m.V.length} vertices, ${m.F.length} faces`);
    }
    console.log(`swinging parts: sail texture ${SAILCLOTH}, BOOM ${BOOM}, TILLER ${TILLER}`);
}
