// Bridge scenery: the footbridge island project's decking (src/engine/Island.ts), the river bridges' railings and
// newel posts, and the wooden piles the footbridge stands on. Rails run along z on the +x side; rotate the loc to
// turn them. Usage:
//   node tools/models/footbridge-models.mjs data/src/models/loc
import fs from 'fs';
import { hsl, Mesh, encode } from './model-lib.mjs';

const out = process.argv[2];

// a box from [x0, y0, z0] to [x1, y1, z1] (y is negative upwards), faces wound outwards
function box(m, [x0, y0, z0], [x1, y1, z1], col, top = col) {
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    const v = [];
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) v.push(m.v([x, y, z]));
    // v index: x*4 + y*2 + z
    const quad = (a, b, cc, d, colour) => {
        const out = [0, 1, 2].map(k => (m.V[a][k] + m.V[b][k] + m.V[cc][k] + m.V[d][k]) / 4 - c[k]);
        m.tri(a, b, cc, colour, 1, out);
        m.tri(a, cc, d, colour, 1, out);
    };
    quad(v[0], v[1], v[5], v[4], top); // y0 (upper face, y is negative up)
    quad(v[2], v[3], v[7], v[6], col); // y1
    quad(v[0], v[1], v[3], v[2], col); // x0
    quad(v[4], v[5], v[7], v[6], col); // x1
    quad(v[0], v[2], v[6], v[4], col); // z0
    quad(v[1], v[3], v[7], v[5], col); // z1
}

const PLANK = [hsl(150, 104, 62), hsl(136, 94, 56), hsl(160, 114, 70), hsl(142, 98, 58)];
const EDGE = hsl(98, 68, 40);
const POST = hsl(84, 58, 36);

function deck(m) {
    for (let i = 0; i < 4; i++) {
        const x0 = -64 + i * 32 + 2;
        box(m, [x0, -10, -64], [x0 + 28, -2, 64], EDGE, PLANK[i]);
    }
    // cross bearers underneath, sitting on the water
    for (const z of [-40, 24]) box(m, [-64, -2, z], [64, 4, z + 12], POST);
}

// a railing along the +x edge of one tile: a post in the middle, a top rail and a mid rail
function railing(m, y = 0) {
    box(m, [48, y - 84, -7], [62, y, 7], POST, EDGE);
    box(m, [50, y - 84, -64], [60, y - 74, 64], EDGE, PLANK[2]);
    box(m, [52, y - 46, -64], [58, y - 38, 64], EDGE);
}

const models = {
    // a river bridge's railing (the deck is the map's own plank floor)
    bridge_rail(m) {
        railing(m);
    },
    // a tall post where a bridge meets the bank, with a little cap
    bridge_post(m) {
        box(m, [-12, -110, -12], [12, 0, 12], POST, EDGE);
        box(m, [-16, -118, -16], [16, -108, 16], EDGE, PLANK[0]);
    },
    // a wooden pile standing in the water, where the footbridge will go
    bridge_pile(m) {
        box(m, [-14, -60, -14], [14, 40, 14], POST, EDGE);
        box(m, [-16, -6, -16], [16, 2, 16], hsl(60, 70, 52)); // a band of weed at the waterline
    },
    // one tile of decking with a railing on the +x side (the footbridge's outer edge)
    footbridge(m) {
        deck(m);
        railing(m, -8);
    }
};

// a river bridge's railing with a pile under it, reaching down from the deck into the water: one per height
for (const [i, h] of [32, 48, 64, 80, 96].entries()) {
    models[`bridge_railpile_${i + 1}`] = m => {
        railing(m);
        box(m, [44, -2, -12], [64, h + 24, 12], POST, EDGE);
    };
}

for (const [name, fn] of Object.entries(models)) {
    const m = new Mesh();
    fn(m);
    fs.writeFileSync(`${out}/model_${name}.ob2`, encode(m));
    console.log(name, m.V.length, m.F.length);
}
