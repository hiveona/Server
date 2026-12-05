// Ore rocks: the original plainrock1/plainrock2 shapes, still tinted per ore by the loc's recol, a little changed per
// ore so they can be told apart without leaving the old style: proportions (squat early ores, taller sharper top
// ores) and a second, ore-coloured shade on the faces that look up, like ore catching the light. Copper and tin keep
// the plain old rocks. Usage:
//   node tools/models/ore-models.mjs data/src/models/loc
import fs from 'fs';
import { hsl, Mesh, encode, sub, add, mul, cross, norm, dot } from './model-lib.mjs';
import { readOb2 } from './ob2.mjs';

const out = process.argv[2];

// sx/sy: width/height scale; hi: the shade on the up-facing faces (lightness under ~200 or the client turns it blue)
const ORES = {
    clay: { sx: 1.1, sy: 0.8, hi: hsl(206, 180, 130) },
    iron: { sx: 1.05, sy: 0.95, hi: hsl(170, 80, 46) },
    coal: { sx: 1.1, sy: 0.85, hi: hsl(70, 70, 76) },
    silver: { sx: 1, sy: 1.05, hi: hsl(196, 200, 210) },
    gold: { sx: 1, sy: 1, hi: hsl(240, 196, 70) },
    mithril: { sx: 0.95, sy: 1.2, hi: hsl(110, 126, 220) },
    adamant: { sx: 0.95, sy: 1.25, hi: hsl(96, 190, 110) },
    rune: { sx: 0.9, sy: 1.35, hi: hsl(140, 214, 226) }
};

function build(base, ore) {
    const src = readOb2(`${out}/${base}_8.ob2`);
    const m = new Mesh();
    m.V = src.V.map(([x, y, z]) => [Math.round(x * ore.sx), Math.round(y * ore.sy), Math.round(z * ore.sx)]);
    const centre = mul(m.V.reduce((s, v) => add(s, v), [0, 0, 0]), 1 / m.V.length);
    // the third of the faces that look most upwards take the ore shade (y is up when negative)
    const up = src.F.map(([a, b, c]) => {
        const A = m.V[a], B = m.V[b], C = m.V[c];
        let n = norm(cross(sub(B, A), sub(C, A)));
        if (dot(n, sub(mul(add(add(A, B), C), 1 / 3), centre)) < 0) n = mul(n, -1);
        return n[1];
    });
    const cut = [...up].sort((p, q) => p - q)[Math.floor(up.length / 3)];
    src.F.forEach(([a, b, c, col], i) => m.F.push([a, b, c, up[i] < cut ? ore.hi : col, 0]));
    return m;
}

for (const [name, ore] of Object.entries(ORES)) {
    for (const k of [1, 2]) {
        const m = build(`plainrock${k}`, ore);
        fs.writeFileSync(`${out}/model_ore_${name}${k}.ob2`, encode(m));
        console.log(name + k, m.F.filter(f => f[3] === ore.hi).length, '/', m.F.length, 'faces shaded');
    }
}
