/* eslint-disable @typescript-eslint/no-unused-vars */
// Usage: node tools/models/gear-models.mjs [views.json]
// Worn + inventory models for the ranged (hide) and magic (cloth) gear tiers. Each tier starts from a different
// 2004 worn model, gets its colours baked in (main colour plus a trim colour that gets richer each tier) and extra
// shapes (ears, horns, spikes, collars, hems) so the six tiers look different on the character and in the bag.
// Writes model_wmg_<item>_{m,f,i}.ob2 into data/src/models/obj and prints the obj config lines for each item.
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { readOb2, writeOb2, merge, addShape, spike, bounds } from './ob2.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../data/src/models');
const OUT = path.join(ROOT, 'obj');
const index = Object.fromEntries(
    execSync(`find ${ROOT} -name "*.ob2"`).toString().trim().split('\n').map(p => [path.basename(p, '.ob2'), p])
);
const load = n => {
    if (!index[n]) throw new Error('no model ' + n);
    return readOb2(index[n]);
};

// ---- colours (HSL16: hue 6 bits, saturation 3 bits, lightness 7 bits)
const hsl = (r, g, b) => {
    r /= 255;
    g /= 255;
    b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    let h = 0, s = 0;
    if (mx !== mn) {
        const d = mx - mn;
        s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
        h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h /= 6;
    }
    return (Math.min(63, Math.floor(h * 64)) << 10) | (Math.min(7, Math.floor(s * 8)) << 7) | Math.min(127, Math.floor(l * 128));
};
const L = c => c & 127;
const withL = (c, l) => (c & ~127) | Math.max(4, Math.min(122, Math.round(l)));
// colours the player recolours (skin, hair, boots): never bake over them
const KEEP = new Set([4550, 4574, 6798, 4626]);

/** Bake colours: the template's most used colour becomes `main`, others keep their lightness offset; `trim` source colours take the trim colour. */
function paint(m, main, trim, trimSources = [], keep = KEEP) {
    const count = new Map();
    m.F.forEach(f => !keep.has(f[3]) && count.set(f[3], (count.get(f[3]) ?? 0) + 1));
    const order = [...count.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
    const ref = L(order[0] ?? 64);
    const map = new Map();
    for (const c of order) {
        if (trimSources.includes(c)) map.set(c, withL(trim, L(trim) + (L(c) - ref) * 0.5));
        else map.set(c, withL(main, L(main) + (L(c) - ref) * 0.8));
    }
    for (const f of m.F) if (map.has(f[3])) f[3] = map.get(f[3]);
    return m;
}

// ---- shapes
const maxPri = m => (m.FP ? Math.max(...m.FP) : m.pri);
const sp = (m, at, dir, len, r, colour) => spike(m, at, dir, len, r, colour, { pri: maxPri(m) });
/** a ring of spikes around a vertical axis */
const ring = (m, cx, y, cz, rx, rz, n, dir, len, r, colour, from = 0, to = 1) => {
    for (let i = 0; i < n; i++) {
        const a = Math.PI * 2 * (from + ((to - from) * (i + 0.5)) / n);
        const x = cx + Math.sin(a) * rx, z = cz - Math.cos(a) * rz;
        const out = [Math.sin(a), 0, -Math.cos(a)];
        sp(m, [x, y, z], typeof dir === 'function' ? dir(out) : dir, len, r, colour);
    }
};
const scale = (m, fx, fy, fz, about = null) => {
    const b = bounds(m);
    const c = about ?? [(b.lo[0] + b.hi[0]) / 2, b.hi[1], (b.lo[2] + b.hi[2]) / 2];
    m.V = m.V.map(([x, y, z]) => [Math.round(c[0] + (x - c[0]) * fx), Math.round(c[1] + (y - c[1]) * fy), Math.round(c[2] + (z - c[2]) * fz)]);
    return m;
};
/** widen the bottom of a skirt/robe: vertices below yTop move out more the lower they are */
const flare = (m, yTop, k) => {
    const b = bounds(m);
    m.V = m.V.map(([x, y, z]) => {
        const t = Math.max(0, (y - yTop) / (b.hi[1] - yTop));
        return [Math.round(x * (1 + k * t)), y, Math.round(z * (1 + k * t))];
    });
    return m;
};
const lowest = m => bounds(m).hi[1];

// ---- tiers
const C = {
    // ranged
    bear: [hsl(96, 62, 36), hsl(52, 36, 22)],
    wolf: [hsl(122, 122, 128), hsl(226, 222, 206)],
    drake: [hsl(40, 112, 120), hsl(214, 200, 150)],
    dragon: [hsl(38, 104, 38), hsl(200, 160, 40)],
    ember: [hsl(44, 30, 28), hsl(240, 110, 24)],
    // magic
    wool: [hsl(196, 198, 200), hsl(70, 84, 120)],
    moss: [hsl(84, 124, 52), hsl(150, 110, 60)],
    frost: [hsl(150, 202, 232), hsl(236, 246, 255)],
    mana: [hsl(110, 56, 166), hsl(230, 196, 70)],
    emberweave: [hsl(112, 18, 22), hsl(244, 120, 28)]
};
const BONE = hsl(222, 212, 182), GOLD = hsl(232, 190, 64), FLAME = hsl(250, 150, 30), ICE = hsl(214, 238, 255), LEAF = hsl(70, 140, 40);

// Pieces: base models per gender (worn), the template's trim colours, and a function adding shapes.
// Worn coordinates: y is negative upwards (feet 0, head top about -220), front is -z.
const P = [];
const piece = (item, slot, man, woman, colours, trimSources, extra = () => {}, arms = null, keep = KEEP) => P.push({ item, slot, man, woman, colours, trimSources, extra, arms, keep });

// heads: coif 220/396 (hides the head), wizard hat 202/377, beret 198/373
const ears = (m, colour, { len, r, tilt, x = 9, y }) => {
    sp(m, [-x, y, 0], [-tilt, -1, 0.15], len, r, colour);
    sp(m, [x, y, 0], [tilt, -1, 0.15], len, r, colour);
};
piece('wm_bear_hood', 'hood', ['model_220_obj_wear'], ['model_396_obj_wear'], C.bear, [8596], (m, g, [main]) => ears(m, withL(main, 30), { len: 6, r: 5, tilt: 0.6, y: g ? -186 : -190 }));
piece('wm_wolf_hood', 'hood', ['model_220_obj_wear'], ['model_396_obj_wear'], C.wolf, [8596], (m, g, [main, trim]) => ears(m, withL(main, 50), { len: 14, r: 4, tilt: 0.25, y: g ? -186 : -190 }));
piece('wm_drake_hood', 'hood', ['model_220_obj_wear'], ['model_396_obj_wear'], C.drake, [8596], (m, g, [main, trim]) => {
    for (let i = 0; i < 4; i++) sp(m, [0, (g ? -189 : -193) + i * 3, -8 + i * 7], [0, -1, 0.5], 9 - i, 3, trim);
});
piece('wm_dragon_hood', 'hood', ['model_220_obj_wear'], ['model_396_obj_wear'], C.dragon, [8596], (m, g, [main, trim]) => {
    const y = g ? -186 : -190;
    sp(m, [-8, y, 2], [-0.5, -0.7, 0.8], 16, 3, BONE);
    sp(m, [8, y, 2], [0.5, -0.7, 0.8], 16, 3, BONE);
    for (let i = 0; i < 3; i++) sp(m, [0, y - 2 + i * 4, 0 + i * 6], [0, -1, 0.6], 6, 2, trim);
});
piece('wm_ember_hood', 'hood', ['model_220_obj_wear'], ['model_396_obj_wear'], C.ember, [8596], (m, g, [main, trim]) => {
    const y = g ? -186 : -190;
    sp(m, [-8, y, 0], [-0.6, -1, 0.3], 20, 3, withL(main, 12));
    sp(m, [8, y, 0], [0.6, -1, 0.3], 20, 3, withL(main, 12));
    sp(m, [-5, y - 2, -6], [-0.2, -1, -0.2], 10, 2, FLAME);
    sp(m, [5, y - 2, -6], [0.2, -1, -0.2], 10, 2, FLAME);
    for (let i = 0; i < 4; i++) sp(m, [0, y - 2 + i * 3, -6 + i * 6], [0, -1, 0.5], 9 - i, 2, FLAME);
});
piece('wm_wool_hood', 'hood', ['model_198_obj_wear'], ['model_373_obj_wear'], C.wool, [], (m, g, [main, trim]) => {
    const b = bounds(m);
    sp(m, [(b.lo[0] + b.hi[0]) / 2 - 2, b.lo[1] + 2, (b.lo[2] + b.hi[2]) / 2], [0, -1, 0], 4, 4, trim); // pompom
});
piece('wm_moss_hood', 'hood', ['model_202_obj_wear'], ['model_377_obj_wear'], C.moss, [], (m, g, [main, trim]) => {
    const b = bounds(m);
    ring(m, (b.lo[0] + b.hi[0]) / 2, b.hi[1] - 3, (b.lo[2] + b.hi[2]) / 2, 16, 16, 8, o => [o[0], 0.5, o[2]], 13, 4, LEAF);
    ring(m, (b.lo[0] + b.hi[0]) / 2, b.hi[1] - 14, (b.lo[2] + b.hi[2]) / 2, 6, 6, 4, o => [o[0], -0.3, o[2]], 10, 3, withL(LEAF, 50));
});
piece('wm_frost_hood', 'hood', ['model_202_obj_wear'], ['model_377_obj_wear'], C.frost, [], (m, g, [main, trim]) => {
    const b = bounds(m);
    ring(m, (b.lo[0] + b.hi[0]) / 2, b.hi[1] - 4, (b.lo[2] + b.hi[2]) / 2, 11, 11, 8, o => [o[0] * 0.3, -1, o[2] * 0.3], 14, 3, ICE);
});
piece('wm_mana_hood', 'hood', ['model_202_obj_wear'], ['model_377_obj_wear'], C.mana, [], (m, g, [main, trim]) => {
    const b0 = bounds(m);
    // taller hat
    m.V = m.V.map(([x, y, z]) => [x, y < b0.hi[1] - 8 ? Math.round(b0.hi[1] - 8 + (y - (b0.hi[1] - 8)) * 1.5) : y, z]);
    const b = bounds(m);
    ring(m, (b.lo[0] + b.hi[0]) / 2, b.hi[1] - 6, (b.lo[2] + b.hi[2]) / 2, 10, 10, 10, o => [o[0], 0, o[2]], 3, 2, GOLD);
    const tip = m.V.reduce((a, v) => (v[1] < a[1] ? v : a));
    sp(m, [tip[0], tip[1] + 2, tip[2]], [0, -1, 0], 6, 3, GOLD);
});
piece('wm_emberweave_hood', 'hood', ['model_202_obj_wear'], ['model_377_obj_wear'], C.emberweave, [], (m, g, [main, trim]) => {
    const b0 = bounds(m);
    m.V = m.V.map(([x, y, z]) => [x, y < b0.hi[1] - 8 ? Math.round(b0.hi[1] - 8 + (y - (b0.hi[1] - 8)) * 1.35) : y, z]);
    const b = bounds(m);
    const cx = (b.lo[0] + b.hi[0]) / 2, cz = (b.lo[2] + b.hi[2]) / 2;
    ring(m, cx, b.hi[1] - 6, cz, 11, 11, 9, o => [o[0] * 0.4, -1, o[2] * 0.4], 12, 3, FLAME);
    sp(m, [cx - 7, b.hi[1] - 10, cz], [-0.8, -1, 0], 14, 3, withL(main, 10));
    sp(m, [cx + 7, b.hi[1] - 10, cz], [0.8, -1, 0], 14, 3, withL(main, 10));
});

// bodies: leather 311/475, hardleather 296/296, studded 303/466, dragonhide 314/477; robe torso 292/456 + arms
const shoulders = (m, g, fn) => {
    const y = g ? -156 : -160;
    for (const s of [-1, 1]) fn([s * (g ? 15 : 17), y, 0], s);
};
piece('wm_bear_body', 'body', ['model_296_obj_wear'], ['model_296_obj_wear'], C.bear, [8596], (m, g, [main, trim]) => {
    // fur collar
    ring(m, 0, g ? -160 : -163, 0, 13, 10, 14, o => [o[0], -0.4, o[2]], 6, 4, withL(main, 30));
});
piece('wm_wolf_body', 'body', ['model_303_obj_wear'], ['model_466_obj_wear'], C.wolf, [82], (m, g, [main, trim]) => {
    ring(m, 0, g ? -160 : -163, 0, 14, 11, 16, o => [o[0], -0.6, o[2]], 8, 3, withL(main, 60));
    shoulders(m, g, (at, s) => sp(m, at, [s, -0.6, 0], 7, 5, trim));
});
piece('wm_drake_body', 'body', ['model_314_obj_wear'], ['model_477_obj_wear'], C.drake, [22424], (m, g, [main, trim]) => {
    shoulders(m, g, (at, s) => {
        sp(m, at, [s, -0.3, 0], 6, 6, trim);
        sp(m, [at[0], at[1] + 5, at[2]], [s, 0, 0], 5, 5, trim);
    });
    for (let i = 0; i < 4; i++) sp(m, [0, (g ? -150 : -154) + i * 9, 10], [0, -0.3, 1], 5, 3, trim);
});
piece('dragonhide_body', 'body', ['model_314_obj_wear', 'model_164_obj_wear'], ['model_477_obj_wear', 'model_344_obj_wear'], C.dragon, [22424], (m, g, [main, trim]) => {
    shoulders(m, g, (at, s) => {
        sp(m, at, [s, -0.5, 0], 7, 7, trim);
        sp(m, [at[0] + s * 3, at[1] - 1, at[2]], [s * 0.4, -1, 0], 8, 2, BONE);
    });
    for (let i = 0; i < 5; i++) sp(m, [0, (g ? -152 : -156) + i * 8, 10], [0, -0.3, 1], 7, 3, BONE);
});
piece('wm_ember_body', 'body', ['model_314_obj_wear', 'model_164_obj_wear'], ['model_477_obj_wear', 'model_344_obj_wear'], C.ember, [22424], (m, g, [main, trim]) => {
    shoulders(m, g, (at, s) => {
        sp(m, at, [s, -0.4, 0], 8, 8, withL(main, 20));
        sp(m, [at[0] + s * 3, at[1] - 2, at[2] - 3], [s * 0.6, -1, -0.2], 14, 3, withL(main, 10));
        sp(m, [at[0] + s * 3, at[1] - 2, at[2] + 3], [s * 0.6, -1, 0.2], 11, 3, FLAME);
    });
    for (let i = 0; i < 5; i++) sp(m, [0, (g ? -152 : -156) + i * 8, 10], [0, -0.3, 1], 9, 3, FLAME);
    ring(m, 0, g ? -112 : -116, 0, 15, 12, 10, o => [o[0], 0.2, o[2]], 3, 2, FLAME, 0.75, 1.25); // belt studs at the front
});
piece('wm_wool_top', 'body', ['model_292_idk', 'model_162_idk'], ['model_456_idk', 'model_343_idk'], C.wool, [8078], (m, g, [main, trim]) => {
    ring(m, 0, g ? -114 : -118, 0, 16, 12, 12, o => [o[0], 0, o[2]], 2, 3, trim); // belt
});
piece('wm_moss_top', 'body', ['model_292_idk', 'model_170_idk'], ['model_456_idk', 'model_348_idk'], C.moss, [], (m, g, [main, trim]) => {
    ring(m, 0, g ? -158 : -162, 0, 15, 11, 14, o => [o[0], 0.7, o[2]], 15, 5, LEAF); // leafy mantle
    ring(m, 0, g ? -150 : -154, 0, 17, 12, 14, o => [o[0], 0.9, o[2]], 13, 4, withL(LEAF, 30));
    shoulders(m, g, (at, s) => sp(m, at, [s, 0.4, 0], 14, 5, LEAF));
});
piece('wm_frost_top', 'body', ['model_292_idk', 'model_162_idk'], ['model_456_idk', 'model_343_idk'], C.frost, [8078], (m, g, [main, trim]) => {
    shoulders(m, g, (at, s) => {
        sp(m, at, [s * 0.5, -1, 0], 18, 3, ICE);
        sp(m, [at[0], at[1] + 2, at[2] - 4], [s * 0.6, -1, -0.3], 12, 3, ICE);
        sp(m, [at[0], at[1] + 2, at[2] + 4], [s * 0.6, -1, 0.3], 12, 3, ICE);
        sp(m, [at[0] + s * 4, at[1] + 4, at[2]], [s, -0.3, 0], 9, 3, ICE);
    });
    ring(m, 0, g ? -114 : -118, 0, 16, 12, 12, o => [o[0], 0, o[2]], 2, 3, trim);
});
piece('wm_mana_top', 'body', ['model_292_idk', 'model_170_idk'], ['model_456_idk', 'model_348_idk'], C.mana, [], (m, g, [main, trim]) => {
    ring(m, 0, g ? -160 : -164, 2, 13, 11, 9, o => [o[0] * 0.4, -1, o[2] * 0.4 + 0.3], 20, 4, withL(main, 40), 0.3, 0.7); // high collar
    shoulders(m, g, (at, s) => {
        sp(m, at, [s, -0.2, 0], 8, 8, GOLD);
        sp(m, [at[0] + s * 2, at[1] - 4, at[2]], [s * 0.3, -1, 0], 6, 2, GOLD);
    });
    ring(m, 0, g ? -114 : -118, 0, 16, 12, 12, o => [o[0], 0, o[2]], 2, 3, GOLD);
});
piece('wm_emberweave_top', 'body', ['model_292_idk', 'model_162_idk'], ['model_456_idk', 'model_343_idk'], C.emberweave, [8078], (m, g, [main, trim]) => {
    ring(m, 0, g ? -160 : -164, 2, 13, 11, 9, o => [o[0] * 0.4, -1, o[2] * 0.4 + 0.3], 22, 4, withL(main, 14), 0.3, 0.7);
    shoulders(m, g, (at, s) => {
        sp(m, at, [s, -0.3, 0], 7, 8, withL(main, 14));
        for (const dz of [-4, 0, 4]) sp(m, [at[0] + s * 2, at[1] - 3, at[2] + dz], [s * 0.3, -1, dz * 0.05], 10 + (dz === 0 ? 4 : 0), 2, FLAME);
    });
    ring(m, 0, g ? -114 : -118, 0, 16, 12, 12, o => [o[0], 0, o[2]], 2, 3, FLAME);
});

// legs: leather chaps 262/425, studded 277/441, dragonhide 258/423; robe skirt 265/428
const knees = (m, g, fn) => {
    for (const s of [-1, 1]) fn([s * 8, g ? -58 : -62, -8], s);
};
piece('wm_bear_chaps', 'legs', ['model_262_obj_wear'], ['model_425_obj_wear'], C.bear, [25238], (m, g, [main, trim]) => {
    for (const s of [-1, 1]) ring(m, s * 8, -24, 0, 7, 7, 8, o => [o[0], 0.3, o[2]], 5, 3, withL(main, 30)); // fur boot tops
});
piece('wm_wolf_chaps', 'legs', ['model_277_obj_wear'], ['model_441_obj_wear'], C.wolf, [82], (m, g, [main, trim]) => {
    knees(m, g, at => sp(m, at, [0, 0, -1], 4, 5, trim));
});
piece('wm_drake_chaps', 'legs', ['model_258_obj_wear'], ['model_423_obj_wear'], C.drake, [22424], (m, g, [main, trim]) => {
    knees(m, g, at => sp(m, at, [0, -0.2, -1], 5, 5, trim));
});
piece('dragonhide_chaps', 'legs', ['model_258_obj_wear'], ['model_423_obj_wear'], C.dragon, [22424], (m, g, [main, trim]) => {
    knees(m, g, at => {
        sp(m, at, [0, -0.2, -1], 5, 6, trim);
        sp(m, [at[0], at[1] + 2, at[2]], [0, -0.6, -1], 7, 2, BONE);
    });
});
piece('wm_ember_chaps', 'legs', ['model_258_obj_wear'], ['model_423_obj_wear'], C.ember, [22424], (m, g, [main, trim]) => {
    knees(m, g, at => {
        sp(m, at, [0, -0.2, -1], 5, 6, withL(main, 18));
        sp(m, [at[0], at[1] + 2, at[2]], [0, -0.6, -1], 10, 2, FLAME);
        sp(m, [at[0], at[1] + 30, at[2] + 1], [0, -0.3, -1], 6, 2, FLAME);
    });
});
const hem = (m, n, dir, len, r, colour, inset = 0.9) => {
    const b = bounds(m);
    const rx = (b.hi[0] - b.lo[0]) / 2, rz = (b.hi[2] - b.lo[2]) / 2;
    ring(m, (b.lo[0] + b.hi[0]) / 2, b.hi[1] - 3, (b.lo[2] + b.hi[2]) / 2, rx * inset, rz * inset, n, dir, len, r, colour);
};
piece('wm_wool_bottom', 'legs', ['model_265_obj_wear'], ['model_428_idk'], C.wool, [61, 908], (m, g, [main, trim]) => {});
piece('wm_moss_bottom', 'legs', ['model_265_obj_wear'], ['model_428_idk'], C.moss, [61, 908], (m, g, [main, trim]) => hem(m, 14, o => [o[0] * 0.5, 1, o[2] * 0.5], 12, 5, LEAF));
piece('wm_frost_bottom', 'legs', ['model_265_obj_wear'], ['model_428_idk'], C.frost, [61, 908], (m, g, [main, trim]) => hem(m, 16, [0, 1, 0], 12, 3, ICE));
piece('wm_mana_bottom', 'legs', ['model_265_obj_wear'], ['model_428_idk'], C.mana, [61, 908], (m, g, [main, trim]) => {
    flare(m, -70, 0.25);
    hem(m, 18, o => [o[0], 0, o[2]], 2, 3, GOLD);
});
piece('wm_emberweave_bottom', 'legs', ['model_265_obj_wear'], ['model_428_idk'], C.emberweave, [61, 908], (m, g, [main, trim]) => {
    flare(m, -70, 0.3);
    hem(m, 18, o => [o[0] * 0.3, -1, o[2] * 0.3], 16, 4, FLAME, 1.0);
});

// hands: vambraces 177/354, dragonhide vambraces 178/355, gloves 179/356
const wrists = (m, g, fn) => {
    const b = bounds(m);
    for (const s of [-1, 1]) fn([s * (b.hi[0] - 3), b.lo[1] + 4, 0], s);
};
piece('wm_bear_vambraces', 'hands', ['model_177_obj_wear'], ['model_354_obj_wear'], C.bear, [], (m, g, [main, trim]) => {
    wrists(m, g, (at, s) => ring(m, at[0], at[1], at[2], 4, 4, 6, o => [o[0], 0, o[2]], 3, 3, withL(main, 30)));
});
piece('wm_wolf_vambraces', 'hands', ['model_177_obj_wear'], ['model_354_obj_wear'], C.wolf, [], (m, g, [main, trim]) => {
    wrists(m, g, (at, s) => sp(m, [at[0] + s * 2, at[1] + 6, at[2]], [s, 0, 0], 3, 3, trim));
});
piece('wm_drake_vambraces', 'hands', ['model_178_obj_wear'], ['model_355_obj_wear'], C.drake, [22424], (m, g, [main, trim]) => {
    wrists(m, g, (at, s) => sp(m, [at[0] + s * 2, at[1] + 4, at[2]], [s, -0.5, 0], 4, 2, trim));
});
piece('dragon_vambraces', 'hands', ['model_178_obj_wear'], ['model_355_obj_wear'], C.dragon, [22424], (m, g, [main, trim]) => {
    wrists(m, g, (at, s) => {
        sp(m, [at[0] + s * 2, at[1] + 2, at[2]], [s, -0.6, 0], 6, 2, BONE);
        sp(m, [at[0] + s * 2, at[1] + 8, at[2]], [s, -0.6, 0], 5, 2, BONE);
    });
});
piece('wm_ember_vambraces', 'hands', ['model_178_obj_wear'], ['model_355_obj_wear'], C.ember, [22424], (m, g, [main, trim]) => {
    wrists(m, g, (at, s) => {
        for (const dy of [1, 6, 11]) sp(m, [at[0] + s * 2, at[1] + dy, at[2]], [s, -0.7, 0], 6, 2, FLAME);
    });
});
piece('wm_wool_gloves', 'hands', ['model_179_obj_wear'], ['model_356_obj_wear'], C.wool, []);
piece('wm_moss_gloves', 'hands', ['model_179_obj_wear'], ['model_356_obj_wear'], C.moss, [], (m, g, [main, trim]) => wrists(m, g, (at, s) => sp(m, at, [s, -0.5, 0], 5, 2, LEAF)));
piece('wm_frost_gloves', 'hands', ['model_179_obj_wear'], ['model_356_obj_wear'], C.frost, [], (m, g, [main, trim]) => wrists(m, g, (at, s) => sp(m, at, [s, -1, 0], 6, 2, ICE)));
piece('wm_mana_gloves', 'hands', ['model_179_obj_wear'], ['model_356_obj_wear'], C.mana, [], (m, g, [main, trim]) => wrists(m, g, (at, s) => ring(m, at[0], at[1], at[2], 4, 4, 6, o => [o[0], 0, o[2]], 2, 2, GOLD)));
piece('wm_emberweave_gloves', 'hands', ['model_179_obj_wear'], ['model_356_obj_wear'], C.emberweave, [], (m, g, [main, trim]) => wrists(m, g, (at, s) => sp(m, at, [s * 0.5, -1, 0], 8, 2, FLAME)));


// ---- melee: one look per metal. Helms: med 219/395, full 218/394. Bodies: chain 301/464, plate 306+164 / 468+344.
// Legs: platelegs 268/432. Shields: square 541, kite 486 (same model for both genders).
const rgb15c = c => hsl(((c >> 10) & 31) * 8, ((c >> 5) & 31) * 8, (c & 31) * 8);
const METAL = { bronze: 8354, iron: 8456, steel: 5135, mithril: 6346, adamant: 6438, rune: 6476 };
const MKEEP = new Set([...KEEP, 8741]); // the shirt under a platebody takes the player's colour
const STEEL = hsl(140, 142, 148); // steel's 2004 recolour (5135) reads purple as RGB15
const MT = {
    bronze: [rgb15c(METAL.bronze), withL(rgb15c(METAL.bronze), 20)],
    iron: [rgb15c(METAL.iron), withL(rgb15c(METAL.iron), 18)],
    steel: [STEEL, withL(STEEL, 30)],
    mithril: [rgb15c(METAL.mithril), hsl(190, 200, 220)],
    adamant: [rgb15c(METAL.adamant), hsl(150, 120, 40)],
    rune: [rgb15c(METAL.rune), GOLD]
};
const mp = (item, slot, man, woman, colours, trims, extra = () => {}, arms = null) => piece(item, slot, man, woman, colours, trims, extra, arms, MKEEP);
const HELM_TOP = g => (g ? -205 : -208);
// helms
mp('bronze_full_helm', 'hood', ['model_219_obj_wear'], ['model_395_obj_wear'], MT.bronze, [926]);
mp('iron_full_helm', 'hood', ['model_218_obj_wear'], ['model_394_obj_wear'], MT.iron, [926]);
mp('steel_full_helm', 'hood', ['model_218_obj_wear'], ['model_394_obj_wear'], MT.steel, [926], (m, g, [main, trim]) => {
    for (let i = 0; i < 5; i++) sp(m, [0, HELM_TOP(g) + 1 + i * 2, -12 + i * 6], [0, -1, 0.2], 4, 2, trim); // ridge
});
mp('mithril_full_helm', 'hood', ['model_218_obj_wear'], ['model_394_obj_wear'], MT.mithril, [926], (m, g, [main, trim]) => {
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) sp(m, [s * 10, HELM_TOP(g) + 14 + i * 3, 2 + i * 3], [s * 0.6, -1, 0.9], 12 - i * 2, 2, trim); // wings
});
mp('adamant_full_helm', 'hood', ['model_218_obj_wear'], ['model_394_obj_wear'], MT.adamant, [926], (m, g, [main, trim]) => {
    for (const s of [-1, 1]) sp(m, [s * 9, HELM_TOP(g) + 10, 0], [s, -0.7, 0.2], 16, 3, BONE);
    for (let i = 0; i < 4; i++) sp(m, [0, HELM_TOP(g) + 1 + i * 2, -10 + i * 6], [0, -1, 0.2], 5, 2, trim);
});
mp('rune_full_helm', 'hood', ['model_218_obj_wear'], ['model_394_obj_wear'], MT.rune, [926], (m, g, [main, trim]) => {
    for (const s of [-1, 1]) sp(m, [s * 9, HELM_TOP(g) + 10, 0], [s * 0.6, -1, 0.3], 18, 3, GOLD);
    for (let i = 0; i < 5; i++) sp(m, [0, HELM_TOP(g) + 1 + i * 2, -12 + i * 6], [0, -1, 0.1], 9 - Math.abs(i - 2), 2, GOLD);
});
// bodies
const plateShoulders = (m, g, fn) => {
    for (const s of [-1, 1]) fn([s * (g ? 20 : 22), g ? -158 : -161, 0], s);
};
mp('bronze_platebody', 'body', ['model_301_obj_wear'], ['model_464_obj_wear'], MT.bronze, []);
mp('iron_platebody', 'body', ['model_301_obj_wear', 'model_164_obj_wear'], ['model_464_obj_wear', 'model_344_obj_wear'], MT.iron, [], (m, g, [main, trim]) => {
    plateShoulders(m, g, (at, s) => sp(m, at, [s, -0.3, 0], 5, 7, main));
});
mp('steel_platebody', 'body', ['model_306_obj_wear', 'model_164_obj_wear'], ['model_468_obj_wear', 'model_344_obj_wear'], MT.steel, [24]);
mp('mithril_platebody', 'body', ['model_306_obj_wear', 'model_164_obj_wear'], ['model_468_obj_wear', 'model_344_obj_wear'], MT.mithril, [24], (m, g, [main, trim]) => {
    plateShoulders(m, g, (at, s) => sp(m, at, [s, -0.4, 0], 6, 9, main));
});
mp('adamant_platebody', 'body', ['model_306_obj_wear', 'model_164_obj_wear'], ['model_468_obj_wear', 'model_344_obj_wear'], MT.adamant, [24], (m, g, [main, trim]) => {
    plateShoulders(m, g, (at, s) => {
        sp(m, at, [s, -0.4, 0], 7, 10, main);
        sp(m, [at[0] + s * 3, at[1] - 3, at[2]], [s * 0.5, -1, 0], 12, 3, BONE);
    });
});
mp('rune_platebody', 'body', ['model_306_obj_wear', 'model_164_obj_wear'], ['model_468_obj_wear', 'model_344_obj_wear'], MT.rune, [24], (m, g, [main, trim]) => {
    plateShoulders(m, g, (at, s) => {
        sp(m, at, [s, -0.4, 0], 8, 11, main);
        sp(m, [at[0] + s * 2, at[1] + 5, at[2]], [s, 0.2, 0], 6, 10, GOLD);
        sp(m, [at[0] + s * 3, at[1] - 4, at[2]], [s * 0.5, -1, 0], 12, 3, GOLD);
    });
    sp(m, [0, g ? -142 : -146, g ? -18 : -17], [0, 0, -1], 3, 5, hsl(60, 120, 220)); // chest gem
});
// legs
const kneesM = (m, g, fn) => {
    for (const s of [-1, 1]) fn([s * 8, g ? -58 : -62, -9], s);
};
mp('bronze_platelegs', 'legs', ['model_268_obj_wear'], ['model_432_obj_wear'], MT.bronze, []);
mp('iron_platelegs', 'legs', ['model_268_obj_wear'], ['model_432_obj_wear'], MT.iron, [57]);
mp('steel_platelegs', 'legs', ['model_268_obj_wear'], ['model_432_obj_wear'], MT.steel, [57], (m, g, [main]) => kneesM(m, g, at => sp(m, at, [0, 0, -1], 3, 6, main)));
mp('mithril_platelegs', 'legs', ['model_268_obj_wear'], ['model_432_obj_wear'], MT.mithril, [57], (m, g, [main, trim]) => kneesM(m, g, at => sp(m, at, [0, 0, -1], 4, 6, trim)));
mp('adamant_platelegs', 'legs', ['model_268_obj_wear'], ['model_432_obj_wear'], MT.adamant, [57], (m, g, [main, trim]) => kneesM(m, g, at => {
    sp(m, at, [0, 0, -1], 4, 6, main);
    sp(m, [at[0], at[1] + 1, at[2]], [0, -0.5, -1], 8, 2, BONE);
}));
mp('rune_platelegs', 'legs', ['model_268_obj_wear'], ['model_432_obj_wear'], MT.rune, [57], (m, g, [main, trim]) => kneesM(m, g, at => {
    sp(m, at, [0, 0, -1], 4, 7, GOLD);
    sp(m, [at[0], at[1] + 1, at[2]], [0, -0.5, -1], 9, 2, GOLD);
}));
// shields (left hand, face points out along +x)
const shieldFace = m => {
    const b = bounds(m);
    return { x: b.hi[0], y: (b.lo[1] + b.hi[1]) / 2, z: (b.lo[2] + b.hi[2]) / 2, h: b.hi[1] - b.lo[1], b };
};
mp('bronze_kiteshield', 'shield', ['model_541_obj_wear'], ['model_541_obj_wear'], MT.bronze, [7054]);
mp('iron_kiteshield', 'shield', ['model_541_obj_wear'], ['model_541_obj_wear'], MT.iron, [7054], (m, g, [main]) => {
    const f = shieldFace(m);
    sp(m, [f.x - 1, f.y, f.z], [1, 0, 0], 6, 6, main); // boss
});
mp('steel_kiteshield', 'shield', ['model_486_obj_wear'], ['model_486_obj_wear'], MT.steel, [7054]);
mp('mithril_kiteshield', 'shield', ['model_486_obj_wear'], ['model_486_obj_wear'], MT.mithril, [7054], (m, g, [main, trim]) => {
    const f = shieldFace(m);
    sp(m, [f.x - 2, f.y - 8, f.z], [1, 0, 0], 4, 7, trim);
});
mp('adamant_kiteshield', 'shield', ['model_486_obj_wear'], ['model_486_obj_wear'], MT.adamant, [7054], (m, g, [main, trim]) => {
    const f = shieldFace(m);
    sp(m, [f.x - 2, f.y - 8, f.z], [1, 0, 0], 5, 7, main);
    for (const dz of [-1, 0, 1]) sp(m, [f.x - 3, f.b.lo[1] + 6, f.z + dz * 14], [0.3, -1, dz * 0.3], 12, 3, BONE);
});
mp('rune_kiteshield', 'shield', ['model_486_obj_wear'], ['model_486_obj_wear'], MT.rune, [7054], (m, g, [main, trim]) => {
    const f = shieldFace(m);
    sp(m, [f.x - 2, f.y - 8, f.z], [1, 0, 0], 6, 8, GOLD);
    for (const dz of [-1, 1]) sp(m, [f.x - 3, f.b.lo[1] + 8, f.z + dz * 16], [0.2, -1, dz * 0.4], 14, 3, GOLD);
});

// sleeves on the top two hide bodies: dark scale armour
P.find(p => p.item === 'dragonhide_body').arms = hsl(30, 64, 30);
P.find(p => p.item === 'wm_ember_body').arms = hsl(40, 28, 26);

// ---- inventory model: the man's worn model, moved to sit on y=0 and centred, viewed from the front
const VIEW = {
    hood: { xan: 120, yan: 1900, zoomPer: 22 },
    body: { xan: 60, yan: 0, zoomPer: 17 },
    legs: { xan: 40, yan: 0, zoomPer: 15 },
    hands: { xan: 160, yan: 1700, zoomPer: 20 },
    shield: { xan: 60, yan: 1536, zoomPer: 19 }
};
function inventory(worn, slot, KEEP) {
    const m = merge(worn);
    m.VL = null; m.FL = null;
    // no skin in the bag, and only the right hand of a pair of gloves
    const keep = m.F.map(f => !KEEP.has(f[3]) && (slot !== 'hands' || f.slice(0, 3).every(v => worn.V[v][0] > 0)));
    for (const k of ['F', 'FP', 'FI', 'FA']) if (m[k]) m[k] = m[k].filter((_, i) => keep[i]);
    const used = [...new Set(m.F.flatMap(f => f.slice(0, 3)))].sort((a, b) => a - b);
    const remap = new Map(used.map((v, i) => [v, i]));
    m.V = used.map(v => m.V[v]);
    m.F = m.F.map(f => [remap.get(f[0]), remap.get(f[1]), remap.get(f[2]), f[3]]);
    const b = bounds(m);
    const cx = Math.round((b.lo[0] + b.hi[0]) / 2), cz = Math.round((b.lo[2] + b.hi[2]) / 2);
    m.V = m.V.map(([x, y, z]) => [x - cx, y - b.hi[1], z - cz]);
    const size = Math.max(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1]);
    const v = VIEW[slot];
    return { m, view: { xan: v.xan, yan: v.yan, zoom: Math.round(size * v.zoomPer) } };
}

const out = {};
for (const p of P) {
    const res = {};
    for (const [g, list] of [[0, p.man], [1, p.woman]]) {
        const m = merge(...list.map((n, i) => (i > 0 && p.arms ? paint(load(n), p.arms, p.arms, [], p.keep) : paint(load(n), p.colours[0], p.colours[1], p.trimSources, p.keep))));
        p.extra(m, g, p.colours);
        writeOb2(path.join(OUT, `model_wmg_${p.item}_${g ? 'f' : 'm'}.ob2`), m);
        if (g === 0) res.inv = inventory(m, p.slot, p.keep);
    }
    writeOb2(path.join(OUT, `model_wmg_${p.item}_i.ob2`), res.inv.m);
    out[p.item] = { slot: p.slot, view: res.inv.view, arms: p.man.length > 1 };
}
// the obj configs (model/manwear/womanwear/2d view) were written from this; pass a path to dump it again
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1) + '\n');
console.log(Object.keys(out).length, 'pieces');
