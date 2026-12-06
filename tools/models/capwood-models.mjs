// The Capwood's mushroom folk, made from old models so they keep their animations: the goblin and the giant, with
// their skin turned the cream of a mushroom stem and a spotted cap grown over the head (the cap moves with the head,
// label 0). Cap colours are the old mushroom's own, so an npc config can recolour them like the mushroom locs.
// Usage: node tools/models/capwood-models.mjs data/src/models/npc
import { load, save, addShape } from './ob2.mjs';

const root = process.argv[2];
const hsl = (h, s, l) => (h << 10) | (s << 7) | l;
const STEM = hsl(7, 1, 100);
const STEM_DARK = hsl(7, 1, 78);
const CAP = 2857, CAP_RIM = 2739, SPOT = 7283, GILLS = 10378; // as in model_loc_1166_8

const recolour = (m, map) => {
    for (const f of m.F) if (map[f[3]] !== undefined) f[3] = map[f[3]];
    return m;
};

// a dome over the head: rings = [[y, r], ...] from the rim up, closed with a point; gills underneath
function cap(m, [cx, cz], rings, top, spots) {
    const N = 8;
    const V = [];
    const T = [];
    for (const [y, r] of rings) for (let i = 0; i < N; i++) V.push([cx + Math.cos((i / N) * Math.PI * 2) * r, y, cz + Math.sin((i / N) * Math.PI * 2) * r]);
    const apex = V.push([cx, top, cz]) - 1;
    const under = V.push([cx, rings[0][0] + 6, cz]) - 1;
    let n = 0;
    for (let k = 0; k < rings.length - 1; k++) {
        for (let i = 0; i < N; i++) {
            const a = k * N + i, b = k * N + ((i + 1) % N), c = a + N, d = b + N;
            const col = k === 0 ? CAP_RIM : CAP;
            T.push([a, b, c, spots.includes(n++) ? SPOT : col], [b, d, c, spots.includes(n++) ? SPOT : col]);
        }
    }
    const last = (rings.length - 1) * N;
    for (let i = 0; i < N; i++) {
        T.push([last + i, last + ((i + 1) % N), apex, CAP]);
        T.push([(i + 1) % N, i, under, GILLS]);
    }
    return addShape(m, V, T, CAP, { label: 0 });
}

// Capling: goblin sized
save(root, 'model_capling_head', cap(recolour(load(root, 'model_2951_npc'), { 14238: STEM }), [0, -39], [[-144, 52], [-168, 46], [-188, 28]], -198, [3, 12, 22, 27]));
save(root, 'model_capling_body', recolour(load(root, 'model_2953_npc'), { 41: STEM, 14734: STEM_DARK, 916: CAP_RIM, 8086: STEM_DARK, 13229: STEM_DARK, 11177: STEM_DARK }));
save(root, 'model_capling_arms', recolour(load(root, 'model_2955_npc'), { 14238: STEM, 916: CAP_RIM }));
save(root, 'model_capling_legs', recolour(load(root, 'model_2956_npc'), { 14238: STEM_DARK }));

// Capwood warden: giant sized, keeps the club
save(root, 'model_capwarden_head', cap(recolour(load(root, 'model_2865_npc'), { 24466: STEM_DARK }), [0, -20], [[-258, 70], [-284, 62], [-308, 38]], -320, [1, 8, 14, 21, 26, 31]));
save(root, 'model_capwarden_body', recolour(load(root, 'model_2870_npc'), { 4550: STEM, 39145: STEM_DARK, 11214: CAP_RIM }));
