// Ore rocks that show a hint of their ore while keeping the old rock: the original plainrock1/plainrock2 shapes (still
// tinted per ore by the loc's recol), with a few small flecks of ore on the faces, or little crystals on the top
// tiers. Copper and tin keep the plain old rocks. Usage:
//   node tools/models/ore-models.mjs data/src/models/loc
import fs from 'fs';
import { hsl, Mesh, crystal, encode, sub, add, mul, cross, norm, dot } from './model-lib.mjs';
import { readOb2 } from './ob2.mjs';

const out = process.argv[2];

// flecks: [main, edge]; crystals: true for the top tiers. Lightness stays under ~200 or the client turns it blue.
const ORES = {
    clay: { col: [hsl(214, 196, 150), hsl(186, 164, 120)] },
    iron: { col: [hsl(196, 96, 52), hsl(150, 66, 36)] },
    coal: { col: [hsl(96, 98, 108), hsl(60, 60, 68)] },
    silver: { col: [hsl(200, 204, 216), hsl(160, 166, 182)] },
    gold: { col: [hsl(246, 206, 60), hsl(200, 150, 30)] },
    mithril: { col: [hsl(120, 140, 230), hsl(70, 84, 170)], crystals: true },
    adamant: { col: [hsl(100, 210, 120), hsl(50, 140, 70)], crystals: true },
    rune: { col: [hsl(150, 226, 236), hsl(80, 170, 190)], crystals: true }
};

function build(base, ore) {
    const src = readOb2(`${out}/${base}_8.ob2`);
    const m = new Mesh();
    m.V = src.V.map(v => [...v]);
    for (const [a, b, c, col] of src.F) m.F.push([a, b, c, col, 0]); // keep the old smooth shading and colour
    const centre = mul(src.V.reduce((s, v) => add(s, v), [0, 0, 0]), 1 / src.V.length);
    // the faces that look out and not down, biggest first, every other one so they spread round the rock
    const faces = src.F.map(([a, b, c]) => {
        const A = src.V[a], B = src.V[b], C = src.V[c];
        const mid = mul(add(add(A, B), C), 1 / 3);
        let n = cross(sub(B, A), sub(C, A));
        const area = Math.hypot(...n) / 2;
        n = norm(n);
        if (dot(n, sub(mid, centre)) < 0) n = mul(n, -1);
        return { mid, n, area };
    }).filter(f => f.n[1] < 0.3 && f.mid[1] < -6 && f.area > 300).sort((p, q) => q.area - p.area);
    const picks = faces.filter((_f, i) => i % 2 === 0 || faces.length < 14).slice(0, ore.crystals ? 6 : 8);
    picks.forEach(({ mid, n }, i) => {
        if (ore.crystals) {
            const len = 36 + (i % 3) * 10;
            const dir = norm(add(n, [0, -1.2, 0]));
            crystal(m, sub(mid, mul(n, 3)), add(mid, mul(dir, len)), 8 + (i % 2) * 2, ore.col[0], ore.col[1]);
        } else {
            const s = 11 + (i % 3) * 3;
            crystal(m, sub(mid, mul(n, 3)), add(mid, mul(n, s * 0.7)), s * 0.8, ore.col[0], ore.col[1]);
        }
    });
    return m;
}

for (const [name, ore] of Object.entries(ORES)) {
    for (const k of [1, 2]) {
        const m = build(`plainrock${k}`, ore);
        fs.writeFileSync(`${out}/model_ore_${name}${k}.ob2`, encode(m));
        console.log(name + k, m.V.length, m.F.length);
    }
}
