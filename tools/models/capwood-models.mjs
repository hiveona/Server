// The Capwood's mushroom folk, made from old models so they keep their animations: the goblin and the giant, with
// their skin turned the cream of a mushroom stem and a spotted cap grown over the head (the cap moves with the head,
// label 0). Cap colours are the old mushroom's own, so an npc config can recolour them like the mushroom locs.
// Usage: node tools/models/capwood-models.mjs data/src/models/npc
import { load, save, addShape } from './ob2.mjs';

const root = process.argv[2];
const hsl = (h, s, l) => (h << 10) | (s << 7) | l;
const STEM = hsl(7, 1, 100);
const STEM_DARK = hsl(7, 1, 78);
const SPOT = 7283, GILLS = 10378; // as in model_loc_1166_8

const recolour = (m, map) => {
    for (const f of m.F) if (map[f[3]] !== undefined) f[3] = map[f[3]];
    return m;
};

// a dome over the head: rings = [[y, r], ...] from the rim up, closed with a point; gills underneath
function cap(m, [cx, cz], rings, top, spots, label = 0, CAP = 2857, CAP_RIM = 2739) {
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
    return addShape(m, V, T, CAP, { label });
}

// Capling: goblin sized
save(root, 'model_capling_head', cap(recolour(load(root, 'model_2951_npc'), { 14238: STEM }), [0, -39], [[-144, 52], [-168, 46], [-188, 28]], -198, [3, 12, 22, 27]));
save(root, 'model_capling_body', recolour(load(root, 'model_2953_npc'), { 41: STEM, 14734: STEM_DARK, 916: 2739, 8086: STEM_DARK, 13229: STEM_DARK, 11177: STEM_DARK }));
save(root, 'model_capling_arms', recolour(load(root, 'model_2955_npc'), { 14238: STEM, 916: 2739 }));
save(root, 'model_capling_legs', recolour(load(root, 'model_2956_npc'), { 14238: STEM_DARK }));

// Capwood warden: giant sized, keeps the club
save(root, 'model_capwarden_head', cap(recolour(load(root, 'model_2865_npc'), { 24466: STEM_DARK }), [0, -20], [[-258, 70], [-284, 62], [-308, 38]], -320, [1, 8, 14, 21, 26, 31]));
save(root, 'model_capwarden_body', recolour(load(root, 'model_2870_npc'), { 4550: STEM, 39145: STEM_DARK, 11214: 2739 }));

// The Sporewyrm, the Capwood's boss: the old dragon, pale as a mushroom stem, with violet gill-wings and caps growing
// down its spine (a great red one on its back, smaller ones along the tail, a crown on its head). Each cap takes the
// label of the bone under it, so it rides the animation.
{
    const body = load(root, 'model_2853_npc');
    const VIOLET = hsl(49, 6, 44), VIOLET_RIM = hsl(49, 5, 58), TEAL = hsl(30, 6, 42), TEAL_RIM = hsl(30, 5, 56), AMBER = hsl(8, 7, 52), AMBER_RIM = hsl(8, 6, 66);
    for (const f of body.F) {
        const wing = f.slice(0, 3).every(i => Math.abs(body.V[i][0]) > 55 && body.V[i][1] < -125);
        f[3] = wing ? hsl(49, 4, 50) : f[3] === 61 ? STEM : f[3] === 127 ? hsl(7, 2, 114) : hsl(8, 2, 30);
    }
    cap(body, [0, 4], [[-146, 104], [-186, 94], [-218, 58]], -236, [2, 9, 15, 20, 27, 30], 29);
    cap(body, [0, 70], [[-126, 50], [-146, 44], [-162, 26]], -170, [4, 13, 22], 30, VIOLET, VIOLET_RIM);
    cap(body, [0, 120], [[-80, 32], [-94, 28], [-106, 16]], -112, [1, 10, 25], 31, TEAL, TEAL_RIM);
    cap(body, [0, 165], [[-54, 20], [-63, 17], [-70, 10]], -74, [6, 19], 32, AMBER, AMBER_RIM);
    cap(body, [0, -62], [[-150, 40], [-166, 35], [-178, 20]], -184, [3, 12, 21], 36, VIOLET, VIOLET_RIM);
    save(root, 'model_sporewyrm_body', body);
    const head = recolour(load(root, 'model_2854_npc'), { 61: STEM, 115: hsl(7, 2, 114) });
    cap(head, [0, -196], [[-212, 34], [-226, 30], [-238, 18]], -244, [2, 11, 20, 29], 67);
    save(root, 'model_sporewyrm_head', head);
}
