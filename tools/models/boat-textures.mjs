// Original textures for the sailing boat (boat-models.mjs), 128x128 pixel art in a few flat colours so they stay calm:
//   wm_boatplanks  overlapping hull strakes: warm brown boards with a dark seam, a lighter lap edge and copper rivets
//   wm_sailcloth   cream sailcloth: horizontal panels with stitched seams and a faint weave
// Usage: node tools/models/boat-textures.mjs data/src/textures
import fs from 'fs';
import { PNG } from 'pngjs';

const out = process.argv[2];
const N = 128;

// a small fixed random so the textures come out the same every time
let seed = 2004;
const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
};

function save(name, px) {
    const png = new PNG({ width: N, height: N });
    for (let i = 0; i < N * N; i++) {
        const [r, g, b] = px[i];
        png.data[i * 4] = r;
        png.data[i * 4 + 1] = g;
        png.data[i * 4 + 2] = b;
        png.data[i * 4 + 3] = 255;
    }
    fs.writeFileSync(`${out}/${name}.png`, PNG.sync.write(png));
    console.log(name);
}

const shade = ([r, g, b], k) => [Math.round(Math.min(255, r * k)), Math.round(Math.min(255, g * k)), Math.round(Math.min(255, b * k))];

// planks: 8 strakes of 16 px, each its own shade; texture u runs along the boat, v down the side
{
    const BOARD = [
        [150, 100, 58],
        [140, 92, 54],
        [158, 106, 62],
        [146, 96, 56]
    ];
    const SEAM = [70, 44, 26];
    const LAP = [178, 128, 80];
    const RIVET = [196, 142, 84];
    const px = new Array(N * N);
    for (let s = 0; s < 8; s++) {
        const base = BOARD[(s * 3) % BOARD.length];
        // a few long grain streaks per board, never more than two shades
        const grain = [];
        for (let k = 0; k < 3; k++) grain.push({ y: 3 + Math.floor(rnd() * 10), x0: Math.floor(rnd() * N), len: 20 + Math.floor(rnd() * 50) });
        for (let y = 0; y < 16; y++) {
            for (let x = 0; x < N; x++) {
                let c = base;
                if (y === 0) c = LAP;
                else if (y === 15) c = SEAM;
                else if (grain.some(g => g.y === y && ((x - g.x0 + N) % N) < g.len)) c = shade(base, 0.9);
                px[(s * 16 + y) * N + x] = c;
            }
        }
        // rivets along the lap, every 16 px, staggered board to board
        for (let x = (s % 2) * 8 + 4; x < N; x += 16) px[(s * 16 + 2) * N + x] = RIVET;
    }
    save('wm_boatplanks', px);
}

// sailcloth: 4 panels of 32 px; v runs up the sail, so the seams lie across it like a real sail's cloths
{
    const CLOTH = [226, 214, 184];
    const CLOTH2 = [216, 203, 172];
    const SEAM = [176, 160, 128];
    const STITCH = [196, 182, 150];
    const px = new Array(N * N);
    for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
            const p = y % 32;
            let c = (x + y * 3) % 7 === 0 ? CLOTH2 : CLOTH; // a faint weave
            if (p === 0) c = SEAM;
            else if (p === 2 && x % 4 < 2) c = STITCH;
            px[y * N + x] = c;
        }
    }
    save('wm_sailcloth', px);
}
