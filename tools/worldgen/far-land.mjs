// Far land: a coarse copy of the whole island for the GPU renderer to draw past the loaded area, so hills, coast and
// forests show far into the distance (webclient/src/graphics/GpuWorld.ts, "far land"). Built from the generated maps
// (data/src/maps/m*.jm2) by web/build.ts into dist/web/worldmap/far.bin:
//   int32 origin tile x, z; int16 points per side (P); int16 tiles per step; then P*P points, rows of x along z,
//   each int16 height (scene units, y down) and r, g, b bytes. Trees raise the ground a little and darken it,
//   so woods read as woods from afar.
import fs from 'fs';
import path from 'path';

const STEP = 2;
const read = f => fs.readFileSync(f, 'utf8');
const packIds = file => {
    const m = new Map();
    for (const l of read(file).split('\n')) {
        const i = l.indexOf('=');
        if (i > 0) m.set(l.slice(i + 1).trim(), Number(l.slice(0, i)));
    }
    return m;
};
const floIds = packIds('data/src/pack/flo.pack');
const floColour = new Map(); // flo id -> [r, g, b] or 'water'
for (const f of ['data/src/scripts/floors/underlay.flo', 'data/src/scripts/floors/overlay.flo']) {
    let name = null;
    for (const l of read(f).split('\n')) {
        const h = l.match(/^\[(.+)\]/);
        if (h) name = h[1];
        else if (name && floIds.has(name)) {
            const id = floIds.get(name);
            const c = l.match(/^colour=0x([0-9a-fA-F]{6})/);
            if (c) {
                const v = parseInt(c[1], 16);
                if (v !== 0xff00ff) floColour.set(id, [v >> 16, (v >> 8) & 255, v & 255]);
            } else if (/^texture=.*water/.test(l)) floColour.set(id, 'water');
            else if (/^texture=/.test(l) && !floColour.has(id)) floColour.set(id, [110, 104, 96]);
        }
    }
}
const locNames = new Map([...packIds('data/src/pack/loc.pack')].map(([n, i]) => [i, n]));
const isTree = id => {
    const n = locNames.get(id) ?? '';
    return /tree|oak|willow|maple|yew|pine|redwood|birch|capwood|magic_tree/.test(n) && !/stump|dead|charred|sapling|fallen/.test(n);
};

const maps = fs.readdirSync('data/src/maps').filter(f => /^m\d+_\d+\.jm2$/.test(f));
const sq = maps.map(f => f.match(/m(\d+)_(\d+)/).slice(1).map(Number));
const mx0 = Math.min(...sq.map(s => s[0])), mz0 = Math.min(...sq.map(s => s[1]));
const mx1 = Math.max(...sq.map(s => s[0])), mz1 = Math.max(...sq.map(s => s[1]));
const W = (mx1 - mx0 + 1) * 64, H = (mz1 - mz0 + 1) * 64;
const height = new Float32Array(W * H);
const col = new Float32Array(W * H * 3);
const water = new Uint8Array(W * H);
const tree = new Uint8Array(W * H);
for (const f of maps) {
    const [mx, mz] = f.match(/m(\d+)_(\d+)/).slice(1).map(Number);
    let part = '';
    for (const l of read(path.join('data/src/maps', f)).split('\n')) {
        if (l.startsWith('====')) {
            part = l;
            continue;
        }
        const m = l.match(/^(\d+) (\d+) (\d+): (.*)$/);
        if (!m || m[1] !== '0') continue;
        const x = (mx - mx0) * 64 + Number(m[2]);
        const z = (mz - mz0) * 64 + Number(m[3]);
        const i = x * H + z;
        if (part.includes('MAP')) {
            const h = m[4].match(/\bh(\d+)/);
            height[i] = h ? -Number(h[1]) * 8 : 0;
            const u = m[4].match(/\bu(\d+)/);
            const o = m[4].match(/\bo(\d+)/);
            let c = floColour.get(u ? Number(u[1]) - 1 : -1) ?? [60, 110, 40];
            if (o) {
                const oc = floColour.get(Number(o[1]) - 1);
                if (oc === 'water') water[i] = 1;
                else if (oc) c = oc;
            }
            col.set(c, i * 3);
        } else if (part.includes('LOC')) {
            const id = Number(m[4].split(' ')[0]);
            if (isTree(id)) tree[i] = 1;
        }
    }
}

const P = Math.floor(W / STEP) + 1;
const out = Buffer.alloc(12 + P * P * 5);
out.writeInt32LE(mx0 * 64, 0);
out.writeInt32LE(mz0 * 64, 4);
out.writeInt16LE(P, 8);
out.writeInt16LE(STEP, 10);
const at = (x, z) => Math.max(0, Math.min(W - 1, x)) * H + Math.max(0, Math.min(H - 1, z));
const hAt = (x, z) => height[at(x, z)];
for (let gx = 0; gx < P; gx++) {
    for (let gz = 0; gz < P; gz++) {
        const x = gx * STEP, z = gz * STEP;
        // average the tiles that meet at this corner, and how wooded and wet the ground round it is
        let h = 0, r = 0, g = 0, b = 0, n = 0, wet = 0, wood = 0, k = 0;
        for (let a = -STEP; a < STEP; a++) {
            for (let c = -STEP; c < STEP; c++) {
                const i = at(x + a, z + c);
                k++;
                wood += tree[i];
                if (water[i]) {
                    wet++;
                    continue;
                }
                h += height[i];
                r += col[i * 3];
                g += col[i * 3 + 1];
                b += col[i * 3 + 2];
                n++;
            }
        }
        const wetK = wet / k;
        h = n ? h / n : hAt(x, z);
        if (wetK > 0.5) h = Math.max(h, hAt(x, z)); // water lies flat
        let rgb = n ? [r / n, g / n, b / n] : [0, 0, 0];
        // the old renderer draws the floor colours warmer and darker than their configs say (its own HSL palette):
        // match that, more the more coloured the floor is, so snow and rock stay as they are
        const mx = Math.max(...rgb), mn = Math.min(...rgb);
        const sat = mx > 0 ? (mx - mn) / mx : 0;
        rgb = rgb.map((v, j) => v * (1 - sat * (1 - [0.95, 0.66, 0.3][j])));
        // light from the north-west, as the old renderer lights the ground
        const sx = hAt(x + STEP, z) - hAt(x - STEP, z);
        const sz = hAt(x, z + STEP) - hAt(x, z - STEP);
        const shade = Math.max(0.55, Math.min(1.3, 1 + (sx * 0.6 - sz * 0.6) / (STEP * 2 * 128)));
        rgb = rgb.map(v => v * shade);
        const woodK = wood / k;
        if (woodK > 0) {
            // tree tops: darker, a little bluer, and standing above the ground
            rgb = rgb.map((v, j) => v * (1 - 0.45 * woodK) + [6, 18, 8][j] * woodK);
            h -= 260 * Math.min(1, woodK * 2.5);
        }
        if (wetK > 0) rgb = rgb.map((v, j) => v * (1 - wetK) + [52, 92, 128][j] * wetK);
        const o = 12 + (gx * P + gz) * 5;
        out.writeInt16LE(Math.round(Math.max(-32000, Math.min(32000, h))), o);
        for (let j = 0; j < 3; j++) out[o + 2 + j] = Math.max(0, Math.min(255, Math.round(rgb[j])));
    }
}
const dest = process.argv[2] ?? 'web/worldmap/far.bin';
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, out);
console.log(`far land: ${P}x${P} points every ${STEP} tiles -> ${dest} (${(out.length / 1024) | 0} KB)`);
