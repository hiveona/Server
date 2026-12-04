// Item models for the wild island's biome goods: red resin (redwoods), birch bark and marsh spores.
// Usage: node tools/models/biome-models.mjs data/src/models/obj
import fs from 'fs';
import { hsl, Mesh, norm, crystal, leaf, encode } from './model-lib.mjs';

const out = process.argv[2];
const models = {
    // a lump of glassy red resin: a few crystals clumped together
    red_resin(m) {
        const A = hsl(200, 40, 30), B = hsl(150, 24, 20), C = hsl(236, 96, 60);
        crystal(m, [0, 0, 0], [0, -20, 2], 9, A, B);
        crystal(m, [5, 0, 3], [12, -13, 6], 6, C, A);
        crystal(m, [-6, 0, -2], [-13, -11, -6], 6, A, B);
        crystal(m, [1, 0, -6], [3, -9, -14], 5, C, B);
    },
    // a curl of white birch bark with dark flecks
    birch_bark(m) {
        const W = hsl(232, 228, 216), D = hsl(70, 64, 58);
        const sheet = [];
        for (let i = 0; i <= 8; i++) sheet.push([i * 4, -10 + Math.sin(i * 0.9) * 2]);
        for (let i = 8; i >= 0; i--) sheet.push([i * 4, 10 + Math.sin(i * 0.9) * 2]);
        leaf(m, [-16, -4, 0], norm([1, -0.15, 0.1]), norm([0, 0.3, 1]), sheet, W, D);
        leaf(m, [-14, -8, 4], norm([1, -0.1, -0.2]), norm([0, 0.9, 0.4]), sheet.map(([x, y]) => [x * 0.8, y * 0.7]), W, W);
    },
    // a little heap of glowing violet spores
    spores(m) {
        const V = hsl(180, 70, 220), V2 = hsl(110, 30, 140), G = hsl(200, 255, 236);
        for (const [x, z, h, r] of [[0, 0, 12, 6], [7, 4, 9, 5], [-6, 5, 8, 5], [3, -7, 9, 5], [-5, -5, 7, 4]]) crystal(m, [x, 0, z], [x, -h, z], r, V, V2);
        crystal(m, [0, -8, 0], [0, -16, 0], 3, G, V);
    }
};
for (const [name, fn] of Object.entries(models)) {
    const m = new Mesh();
    fn(m);
    fs.writeFileSync(`${out}/model_${name}.ob2`, encode(m));
    console.log(name, m.V.length, m.F.length);
}
