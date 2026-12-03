// Random world generator for the single-player build.
//
// Writes a seeded island as ordinary map squares (data/src/maps/m*_*.jm2) plus a constants file
// with the spawn point, so the normal pack step turns it into game data like any other map.
//
//   npx tsx tools/worldgen/Generate.ts [--seed 1234]
//
// The island sits in map squares that the original world does not use, so nothing is overwritten.
// What it makes: sea with smooth shores, rivers (with bridges) and lakes; beaches, meadows,
// forests, swamps, hills and mountains with patchy, rolling ground; grass tufts, flowers, ferns,
// bushes, mushrooms, boulders and lily pads; trees, ores and monsters that suit their surroundings
// and get better the further you go from the town in the middle; fishing spots on the coast, rivers
// and lakes; and Brackenford, a hand-laid starter town in the middle with real buildings (walls,
// doors, windows, floors and roofs): a bank, an inn, shops, a smithy, a chapel and cottages.
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

// ---------------------------------------------------------------- settings
export const ORIGIN_MX = 20; // first map square (x)
export const ORIGIN_MZ = 30; // first map square (z)
export const SQUARES = 6; // the island is SQUARES x SQUARES map squares
const N = SQUARES * 64;
const C = N / 2;
const MAPS_DIR = 'data/src/maps';
const CONST_FILE = 'data/src/scripts/worldgen/configs/worldgen.constant';
const WEB_DIR = 'web/worldmap'; // the world map image and area names for the phone HUD

const argSeed = process.argv.indexOf('--seed');
const SEED = argSeed > -1 ? Number(process.argv[argSeed + 1]) : Math.floor(Math.random() * 1e9);

// floors (map files store floor id + 1)
const FLOOR = { water: 6, road: 10, pebbles: 12, bridge: 35, wood: 5, marble: 20, brick: 28, oldbrick: 27 };
const UNDER = { grass: 48, muddygrass: 49, vmuddygrass: 50, lightgrass: 51, sandygrass: 52, swamp: 53, swamp2: 54, lightrock: 55, darkrock: 56, sand: 68, mud: 63, mud2: 64, seabed: 65 };

// locs
const LOC = {
    tree: 1276,
    tree2: 1278,
    oak: 1281,
    willow: 1308,
    maple: 1307,
    yew: 1309,
    magic: 1306,
    dead: 1282,
    copper: 2090,
    tin: 2094,
    clay: 2108,
    iron: 2092,
    silver: 2100,
    coal: 2096,
    gold: 2098,
    mithril: 2102,
    adamant: 2104,
    rune: 2106,
    bankbooth: 2213,
    anvil: 2783,
    furnace: 2781,
    range: 2728,
    well: 884
};
const TREES = [LOC.tree, LOC.tree2, LOC.oak, LOC.willow, LOC.maple, LOC.yew, LOC.magic, LOC.dead];
const ORES = [LOC.copper, LOC.tin, LOC.clay, LOC.iron, LOC.silver, LOC.coal, LOC.gold, LOC.mithril, LOC.adamant, LOC.rune];
// decoration: ground cover (shape 22, can share a tile) and small scenery
const DECOR = {
    grass: [1257, 1258, 1259, 1260, 1253, 1254, 1255],
    swampGrass: [1272, 1273],
    stones: [1244, 1245],
    flowers: [1189, 1187, 1188, 1193, 1196, 1198],
    ferns: [1298, 1299, 1300, 1173],
    bushes: [1124, 1125],
    mushrooms: [1166, 1164, 1165, 1171],
    stump: 1341,
    boulders: [450, 452],
    lilies: [1175, 1176, 1177]
};
const SIZE: Record<number, number> = { [LOC.tree]: 2, [LOC.tree2]: 2, [LOC.oak]: 3, [LOC.willow]: 2, [LOC.maple]: 2, [LOC.yew]: 3, [LOC.magic]: 2, [LOC.dead]: 1, [LOC.furnace]: 3, [LOC.well]: 2 };

// npcs
const NPC = {
    man: 1,
    woman: 4,
    chicken: 41,
    sheep: 43,
    cow: 81,
    goblin: 100,
    giantrat: 86,
    spider: 59,
    wolf: 95,
    bear: 105,
    scorpion: 107,
    skeleton: 91,
    zombie: 73,
    hobgoblin: 123,
    skeletonArmed: 92,
    hillgiant: 117,
    blackKnight: 178,
    mossgiant: 112,
    icegiant: 111,
    lesserDemon: 82,
    greaterDemon: 83,
    babydragon: 51,
    greenDragon: 941,
    banker: 494,
    // Brackenford shopkeepers (data/src/scripts/worldgen/configs/brackenford.npc)
    shopkeeper: 1017,
    corwin: 1018,
    dorran: 1019,
    greta: 1020,
    tam: 1021,
    elwyn: 1022,
    isolde: 1023,
    mervyn: 1024,
    marta: 1025,
    rosalind: 1026,
    saltfish: 316,
    freshfish: 309,
    rarefish: 312
};
const FISH = [NPC.saltfish, NPC.freshfish, NPC.rarefish];

// ---------------------------------------------------------------- noise
function rng(seed: number) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const rand = rng(SEED);
const pick = <T>(list: T[]) => list[Math.floor(rand() * list.length)];

function valueNoise(seed: number) {
    const hash = (x: number, z: number) => {
        let h = (x * 374761393 + z * 668265263 + seed * 1442695041) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };
    const smooth = (t: number) => t * t * (3 - 2 * t);
    return (x: number, z: number) => {
        const xi = Math.floor(x);
        const zi = Math.floor(z);
        const tx = smooth(x - xi);
        const tz = smooth(z - zi);
        const a = hash(xi, zi);
        const b = hash(xi + 1, zi);
        const c = hash(xi, zi + 1);
        const d = hash(xi + 1, zi + 1);
        return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
    };
}
function fbm(seed: number, octaves: number, scale: number) {
    const layers = Array.from({ length: octaves }, (_, i) => valueNoise(seed + i * 1013));
    return (x: number, z: number) => {
        let sum = 0;
        let amp = 1;
        let norm = 0;
        let f = 1 / scale;
        for (const layer of layers) {
            sum += layer(x * f, z * f) * amp;
            norm += amp;
            amp *= 0.5;
            f *= 2;
        }
        return sum / norm; // 0..1
    };
}
const smoothstep = (a: number, b: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

const elevNoise = fbm(SEED, 5, 90);
const coastNoise = fbm(SEED + 7, 3, 40);
const moistNoise = fbm(SEED + 13, 4, 70);
const forestNoise = fbm(SEED + 29, 4, 32);
const speciesNoise = fbm(SEED + 37, 2, 22);
const rockNoise = fbm(SEED + 31, 3, 25);
const patchNoise = fbm(SEED + 41, 3, 14);
const bumpNoise = fbm(SEED + 43, 2, 6);
const flowerNoise = fbm(SEED + 47, 2, 9);

// ---------------------------------------------------------------- terrain
const TOWN_R = 32;
const elev: number[][] = [];
const moist: number[][] = [];
const dist = (x: number, z: number) => Math.hypot(x - C, z - C) / (C - 8); // 0 centre .. 1 edge
const townDist = (x: number, z: number) => Math.hypot(x - C, z - C);

for (let x = 0; x < N; x++) {
    elev[x] = [];
    moist[x] = [];
    for (let z = 0; z < N; z++) {
        const d = dist(x, z) + (coastNoise(x, z) - 0.5) * 0.35;
        let e = elevNoise(x, z) * 1.25 - 0.1 - Math.max(0, d) ** 2.2 * 1.15;
        // keep the town flat and dry
        const td = townDist(x, z);
        if (td < TOWN_R + 10) {
            const k = Math.max(0, Math.min(1, (TOWN_R + 10 - td) / 10));
            e = e * (1 - k) + 0.22 * k;
        }
        // a sea border all round
        const edge = Math.min(x, z, N - 1 - x, N - 1 - z);
        if (edge < 6) e = Math.min(e, -0.2);
        elev[x][z] = e;
        moist[x][z] = moistNoise(x, z);
    }
}

// fresh water: rivers run downhill from the high ground to the sea, lakes fill hollows
const fresh: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
const bridges: { x: number; z: number }[] = [];
const inBounds = (x: number, z: number) => x >= 0 && z >= 0 && x < N && z < N;
const sea = (x: number, z: number) => !inBounds(x, z) || (elev[x][z] < 0 && !fresh[x][z]);

const carve = (cx: number, cz: number, r: number) => {
    for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
        for (let dz = -Math.ceil(r); dz <= Math.ceil(r); dz++) {
            const x = cx + dx;
            const z = cz + dz;
            if (!inBounds(x, z) || Math.hypot(dx, dz) > r + 0.3 || townDist(x, z) < TOWN_R + 4) continue;
            if (elev[x][z] >= 0) fresh[x][z] = true;
            elev[x][z] = Math.min(elev[x][z], -0.03);
        }
    }
};

const lake = (cx: number, cz: number, size: number) => {
    const shape = fbm(SEED + cx * 7 + cz, 2, 6);
    for (let dx = -size - 3; dx <= size + 3; dx++) {
        for (let dz = -size - 3; dz <= size + 3; dz++) {
            const r = Math.hypot(dx, dz) / size + (shape(cx + dx, cz + dz) - 0.5) * 0.6;
            if (r < 1) carve(cx + dx, cz + dz, 0);
        }
    }
};

const river = (sx: number, sz: number) => {
    // follows a smooth heading: turns towards the downhill slope, with a gentle meander
    const meander = fbm(SEED + sx * 13 + sz, 2, 16);
    const slope = (x: number, z: number) => {
        const r = 4;
        const at = (ax: number, az: number) => (inBounds(Math.round(ax), Math.round(az)) ? elev[Math.round(ax)][Math.round(az)] : -1);
        let gx = at(x + r, z) - at(x - r, z);
        let gz = at(x, z + r) - at(x, z - r);
        // the town pushes rivers away
        const td = townDist(x, z);
        if (td < TOWN_R + 30) {
            gx -= ((x - C) / td) * 0.2;
            gz -= ((z - C) / td) * 0.2;
        }
        return Math.atan2(-gz, -gx);
    };
    let x = sx;
    let z = sz;
    let heading = slope(x, z);
    let lastBridge = 0;
    let lowest = elev[sx][sz];
    let stuck = 0;
    for (let step = 0; step < 900; step++) {
        const width = Math.min(2.6, 0.9 + step / 80);
        const tx = Math.round(x);
        const tz = Math.round(z);
        carve(tx, tz, width);
        if (step - lastBridge > 45 && step > 20 && townDist(tx, tz) > TOWN_R + 6) {
            bridges.push({ x: tx, z: tz });
            lastBridge = step;
        }
        let diff = slope(x, z) - heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        heading += diff * 0.07 + (meander(x, z) - 0.5) * 0.55;
        x += Math.cos(heading) * 0.7;
        z += Math.sin(heading) * 0.7;
        const nx = Math.round(x);
        const nz = Math.round(z);
        if (sea(nx, nz)) return; // reached the sea
        // not getting any lower for a long way: a hollow, so it becomes a lake
        if (elev[nx][nz] < lowest - 0.005) {
            lowest = elev[nx][nz];
            stuck = 0;
        } else if (++stuck > 120) {
            lake(nx, nz, 4 + Math.floor(rand() * 4));
            return;
        }
    }
};

const highPoints: [number, number][] = [];
for (let i = 0; i < 4000 && highPoints.length < 5; i++) {
    const x = 20 + Math.floor(rand() * (N - 40));
    const z = 20 + Math.floor(rand() * (N - 40));
    // inland high ground, so rivers have a long way to run
    if (elev[x][z] > 0.45 && dist(x, z) < 0.55 && townDist(x, z) > 45 && highPoints.every(([px, pz]) => Math.hypot(px - x, pz - z) > 60)) highPoints.push([x, z]);
}
highPoints.forEach(([x, z]) => river(x, z));
// a couple of standalone lakes in the lowlands
for (let i = 0, made = 0; i < 2000 && made < 3; i++) {
    const x = 30 + Math.floor(rand() * (N - 60));
    const z = 30 + Math.floor(rand() * (N - 60));
    if (elev[x][z] > 0.08 && elev[x][z] < 0.3 && townDist(x, z) > 50) {
        lake(x, z, 5 + Math.floor(rand() * 6));
        made++;
    }
}

const isWater = (x: number, z: number) => !inBounds(x, z) || elev[x][z] < 0;
const isBridge: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
// bridges: a plank path straight across the river where it was marked
for (const b of bridges) {
    // find the river's direction here: the axis with more water is along the river
    const along = (dx: number, dz: number) => [-3, -2, -1, 1, 2, 3].filter(k => isWater(b.x + dx * k, b.z + dz * k)).length;
    const [cx, cz] = along(1, 0) >= along(0, 1) ? [0, 1] : [1, 0]; // cross perpendicular to it
    for (let w = -1; w <= 1; w++) {
        for (let k = -6; k <= 6; k++) {
            const x = b.x + cx * k + cz * w;
            const z = b.z + cz * k + cx * w;
            if (inBounds(x, z) && fresh[x][z]) isBridge[x][z] = true;
        }
    }
}

const nearWater = (x: number, z: number, r: number, freshOnly = false) => {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (isWater(x + dx, z + dz) && (!freshOnly || (inBounds(x + dx, z + dz) && fresh[x + dx][z + dz]))) return true;
    return false;
};
type Biome = 'sea' | 'beach' | 'grass' | 'forest' | 'swamp' | 'hills' | 'mountain' | 'town';
const forestDensity = (x: number, z: number) => smoothstep(0.47, 0.64, forestNoise(x, z));
const biome = (x: number, z: number): Biome => {
    const e = elev[x][z];
    if (e < 0) return 'sea';
    if (townDist(x, z) < TOWN_R) return 'town';
    if (e < 0.035 && !nearWater(x, z, 1, true)) return 'beach';
    if (e > 0.62) return 'mountain';
    if (e > 0.47) return 'hills';
    if (moist[x][z] > 0.66 && e < 0.2) return 'swamp';
    if (forestDensity(x, z) > 0.35) return 'forest';
    return 'grass';
};

// ---------------------------------------------------------------- placement
type Loc = { x: number; z: number; id: number; shape: number; angle: number; level?: number };
const locs: Loc[] = [];
const npcs: { x: number; z: number; id: number }[] = [];
const objs: { x: number; z: number; id: number; count: number }[] = [];
const used: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
const ground: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false)); // ground decoration taken
const overlay: (string | null)[][] = Array.from({ length: N }, () => Array(N).fill(null));

const free = (x: number, z: number, size = 1) => {
    for (let dx = 0; dx < size; dx++) {
        for (let dz = 0; dz < size; dz++) {
            const tx = x + dx;
            const tz = z + dz;
            if (tx < 1 || tz < 1 || tx >= N - 1 || tz >= N - 1 || used[tx][tz] || isWater(tx, tz) || overlay[tx][tz]) return false;
        }
    }
    return true;
};
const take = (x: number, z: number, size = 1, gap = 0) => {
    for (let dx = -gap; dx < size + gap; dx++) for (let dz = -gap; dz < size + gap; dz++) if (inBounds(x + dx, z + dz)) used[x + dx][z + dz] = true;
};
const putLoc = (x: number, z: number, id: number, angle = 0, gap = 0) => {
    const size = SIZE[id] ?? 1;
    if (!free(x, z, size)) return false;
    take(x, z, size, gap);
    locs.push({ x, z, id, shape: 10, angle });
    return true;
};
const putGround = (x: number, z: number, id: number) => {
    if (!inBounds(x, z) || ground[x][z] || isWater(x, z) || overlay[x][z] || used[x][z]) return;
    ground[x][z] = true;
    locs.push({ x, z, id, shape: 22, angle: Math.floor(rand() * 4) });
};
const putNpc = (x: number, z: number, id: number) => {
    if (!inBounds(x, z) || (isWater(x, z) && !FISH.includes(id)) || used[x][z]) return false;
    npcs.push({ x, z, id });
    return true;
};

// ---- Brackenford: the starter town in the middle of the island
//
// Real buildings (walls, doors, windows, floors and roofs) on a cobbled square, laid out by hand
// rather than generated, so the town looks designed. Buildings are stamped from the 2004 cache's
// generic building kit: plain walls, roof slopes and roof edges in a few materials.
const BLD = {
    door: 1530,
    torch: 724,
    table: 602,
    chair: 1088,
    barrel: 362,
    crate: 366,
    bed: 417,
    counter: 612,
    altar: 409,
    fence: 980,
    candles: 202
};
type Style = { wall: number; roof: number; edge: number; chimney: number; window: number; floor: number };
const STYLE: Record<string, Style> = {
    // grey stone with slate
    stone: { wall: 1902, roof: 1925, edge: 1791, chimney: 1928, window: 1821, floor: FLOOR.wood },
    // whitewashed brick with red tiles
    plaster: { wall: 1904, roof: 1924, edge: 1790, chimney: 1927, window: 1822, floor: FLOOR.wood },
    // timber frame with thatch
    timber: { wall: 1602, roof: 1926, edge: 1792, chimney: 1929, window: 1838, floor: FLOOR.wood },
    // stone workshop with a plank roof
    workshop: { wall: 1902, roof: 1933, edge: 1793, chimney: 1928, window: 1821, floor: FLOOR.oldbrick }
};
type Side = 'n' | 'e' | 's' | 'w';
const WALL_ANGLE: Record<Side, number> = { w: 0, n: 1, e: 2, s: 3 };
const OUTSIDE: Record<Side, [number, number]> = { w: [-1, 0], n: [0, 1], e: [1, 0], s: [0, -1] };
const roofed: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false)); // level 0 tiles under a roof
const roofSpace: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false)); // level 1 tiles holding roof
const doorways: { x: number; z: number; side: Side }[] = [];

// a building on tiles x0..x1, z0..z1 (relative to the town centre). Doors are [side, offset along the side]
function building(dx0: number, dz0: number, dx1: number, dz1: number, style: Style, doors: [Side, number][], opts: { floor?: number; ridge?: 'x' | 'z'; chimney?: boolean } = {}) {
    const x0 = C + dx0;
    const z0 = C + dz0;
    const x1 = C + dx1;
    const z1 = C + dz1;
    const floor = opts.floor ?? style.floor;
    for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
            overlay[x][z] = `o${floor}`;
            roofed[x][z] = true;
            used[x][z] = true;
        }
    }
    const doorAt = new Set(doors.map(([side, o]) => `${side}${o}`));
    // walls: L-pieces on the corners, straight pieces along the sides
    const side = (x: number, z: number): Side | null => (x === x0 ? 'w' : x === x1 ? 'e' : z === z0 ? 's' : z === z1 ? 'n' : null);
    for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
            const s = side(x, z);
            if (!s) continue;
            const cornerAngle = x === x0 && z === z1 ? 0 : x === x1 && z === z1 ? 1 : x === x1 && z === z0 ? 2 : x === x0 && z === z0 ? 3 : -1;
            if (cornerAngle >= 0) {
                locs.push({ x, z, id: style.wall, shape: 2, angle: cornerAngle });
                continue;
            }
            const offset = s === 'n' || s === 's' ? x - x0 : z - z0;
            if (doorAt.has(`${s}${offset}`)) {
                locs.push({ x, z, id: BLD.door, shape: 0, angle: WALL_ANGLE[s] });
                doorways.push({ x, z, side: s });
                continue;
            }
            locs.push({ x, z, id: style.wall, shape: 0, angle: WALL_ANGLE[s] });
            // windows every few tiles, never next to a door
            const len = s === 'n' || s === 's' ? x1 - x0 : z1 - z0;
            const nearDoor = doorAt.has(`${s}${offset - 1}`) || doorAt.has(`${s}${offset + 1}`);
            if (offset % 3 === 2 && offset < len - 1 && !nearDoor) {
                const [ox, oz] = OUTSIDE[s];
                locs.push({ x, z, id: style.window, shape: 5, angle: WALL_ANGLE[s] });
                locs.push({ x: x + ox, z: z + oz, id: style.window, shape: 4, angle: (WALL_ANGLE[s] + 2) % 4 });
            }
        }
    }
    // the roof sits on level 1: edge, slope, flat top, slope, edge, across the shorter side
    const ridge = opts.ridge ?? (x1 - x0 >= z1 - z0 ? 'x' : 'z');
    const roofLoc = (x: number, z: number, id: number, shape: number, angle: number) => {
        locs.push({ x, z, id, shape, angle, level: 1 });
        roofSpace[x][z] = true;
    };
    if (ridge === 'x') {
        for (let x = x0; x <= x1; x++) {
            roofLoc(x, z0 - 1, style.edge, 18, 1);
            roofLoc(x, z1 + 1, style.edge, 18, 3);
            for (let z = z0; z <= z1; z++) {
                if (z === z0) roofLoc(x, z, style.roof, 12, 1);
                else if (z === z1) roofLoc(x, z, opts.chimney !== false && x === x1 - 1 ? style.chimney : style.roof, 12, 3);
                else roofLoc(x, z, style.roof, 17, 3);
            }
        }
    } else {
        for (let z = z0; z <= z1; z++) {
            roofLoc(x0 - 1, z, style.edge, 18, 2);
            roofLoc(x1 + 1, z, style.edge, 18, 0);
            for (let x = x0; x <= x1; x++) {
                if (x === x0) roofLoc(x, z, style.roof, 12, 2);
                else if (x === x1) roofLoc(x, z, opts.chimney !== false && z === z1 - 1 ? style.chimney : style.roof, 12, 0);
                else roofLoc(x, z, style.roof, 17, 0);
            }
        }
    }
}
// furniture and props (relative to the town centre); they may stand on floors and paving
const prop = (dx: number, dz: number, id: number, angle = 0, w = 1, l = 1) => {
    const x = C + dx;
    const z = C + dz;
    locs.push({ x, z, id, shape: 10, angle });
    for (let i = 0; i < w; i++) for (let j = 0; j < l; j++) used[x + i][z + j] = true;
};
// points of interest for the HUD's map icons (tile coordinates on the island; kinds match MAP_ICONS in web/hud.js)
const pois: { kind: string; x: number; z: number; name: string }[] = [];
const poi = (kind: string, dx: number, dz: number, name: string) => pois.push({ kind, x: C + dx, z: C + dz, name });
const townNpc = (dx: number, dz: number, id: number) => {
    npcs.push({ x: C + dx, z: C + dz, id });
    used[C + dx][C + dz] = true;
};

// streets and the square
const SQUARE = 7;
for (let x = 0; x < N; x++) {
    for (let z = 0; z < N; z++) {
        const dx = x - C;
        const dz = z - C;
        if (Math.abs(dx) <= SQUARE && Math.abs(dz) <= SQUARE)
            overlay[x][z] = `o${FLOOR.pebbles}`; // the square
        else if (Math.hypot(dx, dz) < TOWN_R + 8 && (Math.abs(dx) <= 1 || Math.abs(dz) <= 1) && !isWater(x, z)) overlay[x][z] = `o${FLOOR.road}`; // main streets
    }
}

// north side of the square: the bank and the inn
building(
    -16,
    11,
    -3,
    18,
    STYLE.stone,
    [
        ['s', 6],
        ['s', 7]
    ],
    { floor: FLOOR.marble }
);
for (let dx = -15; dx <= -4; dx++) {
    prop(dx, 15, LOC.bankbooth, 2); // angle 2: the counter faces south, bankers stand behind it to the north
    if (dx % 2 === 0) townNpc(dx, 16, NPC.banker);
}
poi('bank', -10, 14, 'Bank');
prop(-11, 10, BLD.torch);
prop(-8, 10, BLD.torch);

building(3, 11, 16, 18, STYLE.plaster, [['s', 6]]);
prop(15, 17, LOC.range, 3);
prop(5, 13, BLD.table);
prop(5, 14, BLD.chair, 1);
prop(5, 12, BLD.chair, 3);
prop(12, 13, BLD.table);
prop(12, 14, BLD.chair, 1);
prop(12, 12, BLD.chair, 3);
prop(4, 17, BLD.barrel);
prop(5, 17, BLD.barrel);
prop(9, 16, BLD.counter, 0, 2, 1);
townNpc(10, 17, NPC.marta);
poi('inn', 8, 14, 'Inn');
poi('range', 14, 16, 'Cooking range');
prop(8, 10, BLD.torch);

// south side: the general store and the smithy
building(-14, -17, -4, -11, STYLE.timber, [['n', 5]]);
prop(-11, -14, BLD.counter, 0, 2, 1);
townNpc(-10, -15, NPC.shopkeeper);
poi('store', -9, -14, 'General store');
prop(-13, -16, BLD.crate);
prop(-13, -15, BLD.crate);
prop(-5, -16, BLD.barrel);
prop(-6, -16, BLD.barrel);

building(3, -18, 14, -11, STYLE.workshop, [['n', 5]]);
prop(10, -17, LOC.furnace, 0, 3, 3);
prop(5, -16, LOC.anvil);
prop(7, -16, LOC.anvil);
prop(4, -12, BLD.barrel);
townNpc(5, -13, NPC.dorran);
townNpc(12, -13, NPC.corwin);
townNpc(8, -14, NPC.greta);
poi('smithy', 8, -12, 'Smithy');
poi('furnace', 11, -16, 'Furnace');
poi('anvil', 5, -16, 'Anvils');

// west side: the outfitter and the bowyer
building(-19, 3, -12, 8, STYLE.plaster, [['e', 2]]);
townNpc(-16, 6, NPC.rosalind);
poi('clothes', -15, 5, 'Outfitter');
prop(-18, 4, BLD.crate);
building(-19, -8, -12, -3, STYLE.timber, [['e', 3]]);
townNpc(-16, -6, NPC.elwyn);
poi('bows', -15, -5, 'Bowyer');
prop(-18, -7, BLD.barrel);

// east side: the rune shop (runes and staves) and the tackle shop
building(12, 3, 19, 8, STYLE.stone, [['w', 2]]);
townNpc(16, 7, NPC.mervyn);
townNpc(16, 4, NPC.isolde);
poi('runes', 15, 5, 'Rune shop');
building(12, -8, 19, -3, STYLE.workshop, [['w', 3]], { floor: FLOOR.wood });
townNpc(16, -5, NPC.tam);
poi('tackle', 15, -5, 'Tackle shop');
prop(18, -7, BLD.barrel);

// the chapel up the north road, with an altar to pray at
building(-11, 22, -4, 32, STYLE.stone, [['e', 4]], { ridge: 'z', chimney: false });
prop(-8, 30, BLD.altar, 0, 2, 1);
poi('altar', -7, 28, 'Chapel altar');
prop(-10, 30, BLD.candles);
prop(-5, 30, BLD.candles);
for (const dz of [24, 26, 28]) {
    prop(-9, dz, BLD.chair, 1);
    prop(-6, dz, BLD.chair, 1);
}

// cottages along the streets
const cottage = (dx0: number, dz0: number, style: Style, door: [Side, number]) => {
    building(dx0, dz0, dx0 + 5, dz0 + 4, style, [door]);
    prop(dx0 + 1, dz0 + 2, BLD.bed);
    prop(dx0 + 4, dz0 + 3, BLD.table);
    prop(dx0 + 3, dz0 + 3, BLD.chair, 2);
};
cottage(4, 22, STYLE.timber, ['w', 2]);
cottage(4, 29, STYLE.plaster, ['w', 2]);
cottage(-28, 3, STYLE.plaster, ['s', 2]);
cottage(-28, -8, STYLE.timber, ['n', 3]);
cottage(22, 3, STYLE.timber, ['s', 3]);
cottage(22, -8, STYLE.plaster, ['n', 2]);
cottage(-9, -29, STYLE.timber, ['e', 2]);
cottage(4, -29, STYLE.plaster, ['w', 2]);

// paths from every door out to the nearest street or the square
for (const d of doorways) {
    const [ox, oz] = OUTSIDE[d.side];
    for (let i = 1; i < 16; i++) {
        const x = d.x + ox * i;
        const z = d.z + oz * i;
        if (!inBounds(x, z) || isWater(x, z) || overlay[x][z]) break;
        overlay[x][z] = `o${FLOOR.pebbles}`;
    }
}

// the well in the middle of the square, torches and flower beds on its corners
for (let x = C - 3; x <= C + 2; x++) for (let z = C - 3; z <= C + 2; z++) overlay[x][z] = null;
putLoc(C - 1, C - 1, LOC.well);
for (let x = C - 3; x <= C + 2; x++) {
    for (let z = C - 3; z <= C + 2; z++) {
        const edge = x === C - 3 || x === C + 2 || z === C - 3 || z === C + 2;
        if (edge && (x + z) % 2 === 0) putLoc(x, z, pick(DECOR.flowers), Math.floor(rand() * 4));
    }
}
// market corner: crates and barrels by the general store path
prop(-6, -6, BLD.crate);
prop(-5, -6, BLD.barrel);
prop(-6, -5, BLD.crate, 1);
prop(5, 6, BLD.barrel);
prop(6, 6, BLD.crate);
for (const [sx, sz] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1]
]) {
    prop(sx * SQUARE, sz * SQUARE, BLD.torch);
    for (const [ax, az] of [
        [1, 1],
        [2, 1],
        [1, 2]
    ]) {
        const x = C + sx * (SQUARE + ax);
        const z = C + sz * (SQUARE + az);
        if (!overlay[x][z] && !used[x][z]) putLoc(x, z, pick(DECOR.flowers), Math.floor(rand() * 4));
    }
}
// townsfolk wander the square
for (let i = 0; i < 6; i++) putNpc(C - 7 + Math.floor(rand() * 14), C - 7 + Math.floor(rand() * 14), i % 2 ? NPC.man : NPC.woman);
// some greenery between the buildings: a few trees, bushes and grass
for (let x = C - TOWN_R; x <= C + TOWN_R; x++) {
    for (let z = C - TOWN_R; z <= C + TOWN_R; z++) {
        if (townDist(x, z) >= TOWN_R - 1 || overlay[x][z] || used[x][z] || isWater(x, z)) continue;
        // keep clear of walls, doors and roof eaves
        let crowded = false;
        for (let ox = -2; ox <= 2 && !crowded; ox++) for (let oz = -2; oz <= 2 && !crowded; oz++) if (roofSpace[x + ox]?.[z + oz] || overlay[x + ox]?.[z + oz]?.startsWith(`o${FLOOR.road}`)) crowded = true;
        const r = rand();
        if (!crowded && r < 0.012) putLoc(x, z, pick([LOC.tree, LOC.tree2, LOC.oak]), Math.floor(rand() * 4), 1);
        else if (!crowded && r < 0.02) putLoc(x, z, pick(DECOR.bushes), Math.floor(rand() * 4));
        else if (r < 0.03) putLoc(x, z, pick(DECOR.flowers), Math.floor(rand() * 4));
        else if (r < 0.12) putGround(x, z, pick(DECOR.grass));
    }
}

// ---- trees: clumped forests of a few species, better trees further out
const tierTree = (d: number, s: number) => {
    if (d > 0.82) return s > 0.6 ? LOC.magic : LOC.yew;
    if (d > 0.68) return s > 0.5 ? LOC.yew : LOC.maple;
    if (d > 0.5) return s > 0.55 ? LOC.maple : LOC.oak;
    if (d > 0.3) return s > 0.5 ? LOC.oak : LOC.tree;
    return s > 0.5 ? LOC.tree : LOC.tree2;
};
const treeFor = (x: number, z: number) => {
    const b = biome(x, z);
    if (b === 'swamp') return rand() < 0.6 ? LOC.dead : LOC.willow;
    if (nearWater(x, z, 2, true) || (nearWater(x, z, 3) && dist(x, z) > 0.25 && rand() < 0.5)) return LOC.willow;
    // mostly the local species, sometimes the tier below
    const d = dist(x, z);
    return tierTree(rand() < 0.18 ? Math.max(0, d - 0.2) : d, speciesNoise(x, z));
};
for (let x = 2; x < N - 3; x++) {
    for (let z = 2; z < N - 3; z++) {
        const b = biome(x, z);
        if (b === 'sea' || b === 'beach' || b === 'town' || b === 'mountain') continue;
        const f = forestDensity(x, z);
        let chance = 0.002 + f * f * 0.2;
        if (b === 'swamp') chance = 0.05;
        if (b === 'hills') chance *= 0.4;
        if (nearWater(x, z, 2, true)) chance += 0.03; // trees line the rivers
        if (rand() < chance) putLoc(x, z, treeFor(x, z), Math.floor(rand() * 4), 1);
    }
}

// ---- ore rocks: clusters on hills and mountains, richer further out
const oreFor = (d: number) => {
    const r = rand();
    if (d < 0.35) return r < 0.45 ? LOC.copper : r < 0.9 ? LOC.tin : LOC.clay;
    if (d < 0.55) return r < 0.5 ? LOC.iron : r < 0.7 ? LOC.coal : r < 0.85 ? LOC.silver : LOC.copper;
    if (d < 0.72) return r < 0.45 ? LOC.coal : r < 0.75 ? LOC.mithril : r < 0.9 ? LOC.iron : LOC.gold;
    if (d < 0.86) return r < 0.4 ? LOC.coal : r < 0.75 ? LOC.adamant : LOC.mithril;
    return r < 0.35 ? LOC.rune : r < 0.7 ? LOC.adamant : LOC.coal;
};
for (let x = 2; x < N - 2; x++) {
    for (let z = 2; z < N - 2; z++) {
        const b = biome(x, z);
        const d = dist(x, z);
        const rocky = b === 'mountain' || b === 'hills';
        const starter = d > 0.12 && d < 0.2 && rockNoise(x, z) > 0.68 && b !== 'forest';
        if (!rocky && !starter) continue;
        const chance = starter ? 0.25 : rockNoise(x, z) > 0.66 ? 0.12 : b === 'mountain' ? 0.004 : 0;
        if (rand() < chance) putLoc(x, z, oreFor(starter ? 0.2 : d), Math.floor(rand() * 4));
    }
}

// ---- scenery: what you would find on the ground in each kind of place
for (let x = 1; x < N - 1; x++) {
    for (let z = 1; z < N - 1; z++) {
        const b = biome(x, z);
        const r = rand();
        if (b === 'sea') {
            if (fresh[x][z] && !isBridge[x][z] && r < 0.03 && !sea(x + 1, z) && !sea(x - 1, z)) {
                // lily pads on still fresh water away from the banks
                if (isWater(x + 1, z) && isWater(x - 1, z) && isWater(x, z + 1) && isWater(x, z - 1)) locs.push({ x, z, id: pick(DECOR.lilies), shape: 10, angle: Math.floor(rand() * 4) });
            }
            continue;
        }
        if (b === 'town') continue;
        const f = forestDensity(x, z);
        if (b === 'forest' || f > 0.3) {
            if (r < 0.03) putLoc(x, z, pick(DECOR.ferns), Math.floor(rand() * 4));
            else if (r < 0.045) putLoc(x, z, pick(DECOR.bushes), Math.floor(rand() * 4));
            else if (r < 0.055) putLoc(x, z, pick(DECOR.mushrooms), Math.floor(rand() * 4));
            else if (r < 0.06) putLoc(x, z, DECOR.stump, Math.floor(rand() * 4));
            else if (r < 0.12) putGround(x, z, pick(DECOR.grass));
        } else if (b === 'grass') {
            if (flowerNoise(x, z) > 0.68 && r < 0.12) putLoc(x, z, pick(DECOR.flowers), Math.floor(rand() * 4));
            else if (r < 0.006) putLoc(x, z, pick(DECOR.bushes), Math.floor(rand() * 4));
            else if (r < 0.14) putGround(x, z, pick(DECOR.grass));
        } else if (b === 'swamp') {
            if (r < 0.02) putLoc(x, z, pick(DECOR.mushrooms), Math.floor(rand() * 4));
            else if (r < 0.2) putGround(x, z, pick(DECOR.swampGrass));
        } else if (b === 'hills') {
            if (r < 0.008) putLoc(x, z, pick(DECOR.boulders), Math.floor(rand() * 4));
            else if (r < 0.05) putGround(x, z, pick(DECOR.stones));
            else if (r < 0.12) putGround(x, z, pick(DECOR.grass));
        } else if (b === 'mountain') {
            if (r < 0.015) putLoc(x, z, pick(DECOR.boulders), Math.floor(rand() * 4));
            else if (r < 0.08) putGround(x, z, pick(DECOR.stones));
        } else if (b === 'beach') {
            if (r < 0.02) putGround(x, z, pick(DECOR.stones));
        }
    }
}

// ---- fishing spots: sea fish on the coast, river fish in rivers and lakes
for (let x = 1; x < N - 1; x++) {
    for (let z = 1; z < N - 1; z++) {
        if (!isWater(x, z) || isBridge[x][z] || !(elev[x][z] > -0.06)) continue;
        const shore = !isWater(x + 1, z) || !isWater(x - 1, z) || !isWater(x, z + 1) || !isWater(x, z - 1);
        if (!shore) continue;
        const d = dist(x, z);
        if (fresh[x][z]) {
            if (rand() < 0.015) npcs.push({ x, z, id: NPC.freshfish });
        } else if (rand() < 0.01) {
            npcs.push({ x, z, id: d < 0.5 ? NPC.saltfish : rand() < 0.5 ? NPC.rarefish : NPC.saltfish });
        }
    }
}

// ---- creatures: suited to where they live, tougher further from town
const creatureFor = (x: number, z: number) => {
    const d = dist(x, z);
    const b = biome(x, z);
    if (d < 0.3) {
        if (b === 'forest') return pick([NPC.goblin, NPC.spider, NPC.giantrat]);
        return pick([NPC.chicken, NPC.cow, NPC.sheep, NPC.goblin, NPC.man]);
    }
    if (d < 0.5) {
        if (b === 'forest') return pick([NPC.wolf, NPC.bear, NPC.spider]);
        if (b === 'swamp') return pick([NPC.zombie, NPC.giantrat]);
        if (b === 'hills' || b === 'mountain') return pick([NPC.scorpion, NPC.goblin, NPC.skeleton]);
        return pick([NPC.goblin, NPC.skeleton, NPC.bear]);
    }
    if (d < 0.68) {
        if (b === 'forest') return pick([NPC.wolf, NPC.bear, NPC.hobgoblin]);
        if (b === 'swamp') return pick([NPC.zombie, NPC.skeletonArmed]);
        if (b === 'hills' || b === 'mountain') return pick([NPC.hillgiant, NPC.scorpion, NPC.hobgoblin]);
        return pick([NPC.hobgoblin, NPC.blackKnight, NPC.skeletonArmed]);
    }
    if (d < 0.84) {
        if (b === 'mountain' || b === 'hills') return pick([NPC.icegiant, NPC.hillgiant, NPC.lesserDemon]);
        if (b === 'forest' || b === 'swamp') return pick([NPC.mossgiant, NPC.mossgiant, NPC.lesserDemon]);
        return pick([NPC.mossgiant, NPC.lesserDemon, NPC.blackKnight]);
    }
    if (b === 'mountain' || b === 'hills') return pick([NPC.greenDragon, NPC.babydragon, NPC.greaterDemon]);
    return pick([NPC.greaterDemon, NPC.lesserDemon, NPC.babydragon]);
};
for (let i = 0; i < 950; i++) {
    const x = 4 + Math.floor(rand() * (N - 8));
    const z = 4 + Math.floor(rand() * (N - 8));
    const b = biome(x, z);
    if (b === 'sea' || b === 'town' || dist(x, z) < 0.16) continue;
    const id = creatureFor(x, z);
    // farm animals come in small groups
    const group = id === NPC.chicken || id === NPC.cow || id === NPC.sheep ? 3 : 1;
    for (let g = 0; g < group; g++) putNpc(x + g, z + ((g * 2) % 3), id);
}

// a few starter items on the ground near the well
objs.push({ x: C + 4, z: C - 2, id: 1351, count: 1 }); // bronze axe
objs.push({ x: C - 4, z: C + 3, id: 1265, count: 1 }); // bronze pickaxe

// ---------------------------------------------------------------- tiles
const TOWN_H = Math.round(8 + 0.22 * 70);
const landHeight = (x: number, z: number) => {
    if (biome(x, z) === 'town') return TOWN_H; // dead flat, so buildings sit level
    const bumps = (bumpNoise(x, z) - 0.5) * 7;
    return Math.max(4, Math.round(8 + elev[x][z] * 70 + bumps));
};
// fresh water sits a little below its own banks (not at sea level), so rivers don't cut canyons
const freshLevel: number[][] = Array.from({ length: N }, () => Array(N).fill(1));
for (let x = 0; x < N; x++) {
    for (let z = 0; z < N; z++) {
        if (!fresh[x][z]) continue;
        let low = Infinity;
        for (let r = 2; r <= 8 && low === Infinity; r += 2) {
            for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (inBounds(x + dx, z + dz) && !isWater(x + dx, z + dz)) low = Math.min(low, landHeight(x + dx, z + dz));
        }
        freshLevel[x][z] = low === Infinity ? 1 : Math.max(1, low - 4);
    }
}
const height = (x: number, z: number) => {
    if (isBridge[x][z]) return freshLevel[x][z] + 4; // level with the banks
    if (fresh[x][z]) return freshLevel[x][z];
    if (elev[x][z] < 0) return 1;
    return landHeight(x, z);
};
const under = (x: number, z: number) => {
    const b = biome(x, z);
    const p = patchNoise(x, z);
    const m = moist[x][z];
    switch (b) {
        case 'sea':
            return fresh[x][z] ? UNDER.mud : UNDER.seabed;
        case 'beach':
            return p > 0.62 ? UNDER.sandygrass : UNDER.sand;
        case 'swamp':
            return p > 0.55 ? UNDER.swamp2 : p < 0.35 ? UNDER.mud2 : UNDER.swamp;
        case 'mountain':
            return elev[x][z] > 0.75 || p > 0.6 ? UNDER.darkrock : UNDER.lightrock;
        case 'hills':
            return p > 0.66 ? UNDER.lightrock : m > 0.55 ? UNDER.muddygrass : UNDER.sandygrass;
        case 'forest':
            return p > 0.72 ? UNDER.mud : p < 0.36 ? UNDER.grass : UNDER.vmuddygrass;
        case 'town':
            return UNDER.lightgrass;
        default:
            // meadows: soft patches of different grasses, sandier near the coast
            if (elev[x][z] < 0.07 && !nearWater(x, z, 2, true)) return p > 0.5 ? UNDER.sandygrass : UNDER.lightgrass;
            if (p > 0.66) return UNDER.muddygrass;
            if (p < 0.33) return UNDER.lightgrass;
            return m > 0.55 ? UNDER.vmuddygrass : UNDER.grass;
    }
};

// smooth shores: a land tile with water on two neighbouring sides (and the corner between them)
// becomes a diagonal half-water tile, like the hand-made shores in the original map
const DIAGONAL: Record<string, number> = { SW: 0, NW: 1, NE: 2, ES: 3 };
const shoreShape = (x: number, z: number): string | null => {
    if (isWater(x, z) || overlay[x][z] || used[x][z] || ground[x][z] || townDist(x, z) < TOWN_R + 2) return null;
    const n = isWater(x, z + 1);
    const e = isWater(x + 1, z);
    const s = isWater(x, z - 1);
    const w = isWater(x - 1, z);
    const count = [n, e, s, w].filter(Boolean).length;
    if (count !== 2) return null;
    if (n && e && isWater(x + 1, z + 1) && !s && !w) return 'NE';
    if (e && s && isWater(x + 1, z - 1) && !n && !w) return 'ES';
    if (s && w && isWater(x - 1, z - 1) && !n && !e) return 'SW';
    if (n && w && isWater(x - 1, z + 1) && !s && !e) return 'NW';
    return null;
};

// remove any old generated squares first
for (const f of fs.readdirSync(MAPS_DIR)) {
    const m = /^m(\d+)_(\d+)\.jm2$/.exec(f);
    if (m && +m[1] >= ORIGIN_MX && +m[1] < ORIGIN_MX + SQUARES && +m[2] >= ORIGIN_MZ && +m[2] < ORIGIN_MZ + SQUARES) fs.unlinkSync(path.join(MAPS_DIR, f));
}

for (let sx = 0; sx < SQUARES; sx++) {
    for (let sz = 0; sz < SQUARES; sz++) {
        const lines: string[] = ['==== MAP ===='];
        for (let lx = 0; lx < 64; lx++) {
            for (let lz = 0; lz < 64; lz++) {
                const x = sx * 64 + lx;
                const z = sz * 64 + lz;
                const parts = [`h${height(x, z)}`];
                const corner = shoreShape(x, z);
                if (isBridge[x][z]) parts.push(`o${FLOOR.bridge}`);
                else if (isWater(x, z)) parts.push(`o${FLOOR.water}`, 'f1');
                else if (corner) {
                    const rot = DIAGONAL[corner];
                    parts[0] = `h${Math.min(height(x, z), 5)}`;
                    parts.push(rot ? `o${FLOOR.water};1;${rot}` : `o${FLOOR.water};1`, 'f1');
                } else if (overlay[x][z]) parts.push(overlay[x][z]!);
                if (roofed[x][z]) parts.push('f4'); // indoors: the roof hides while you stand here
                parts.push(`u${isWater(x, z) ? under(x, z) : corner ? UNDER.sand : under(x, z)}`);
                lines.push(`0 ${lx} ${lz}: ${parts.join(' ')}`);
            }
        }
        for (let lx = 0; lx < 64; lx++) for (let lz = 0; lz < 64; lz++) if (roofSpace[sx * 64 + lx][sz * 64 + lz]) lines.push(`1 ${lx} ${lz}: f16`);
        const inSquare = (p: { x: number; z: number }) => p.x >= sx * 64 && p.x < sx * 64 + 64 && p.z >= sz * 64 && p.z < sz * 64 + 64;
        lines.push('==== LOC ====');
        for (const l of locs.filter(inSquare)) lines.push(`${l.level ?? 0} ${l.x - sx * 64} ${l.z - sz * 64}: ${l.id} ${l.shape} ${l.angle}`);
        lines.push('==== NPC ====');
        for (const n of npcs.filter(inSquare)) lines.push(`0 ${n.x - sx * 64} ${n.z - sz * 64}: ${n.id}`);
        lines.push('==== OBJ ====');
        for (const o of objs.filter(inSquare)) lines.push(`0 ${o.x - sx * 64} ${o.z - sz * 64}: ${o.id} ${o.count}`);
        fs.writeFileSync(path.join(MAPS_DIR, `m${ORIGIN_MX + sx}_${ORIGIN_MZ + sz}.jm2`), lines.join('\n') + '\n');
    }
}

// ---------------------------------------------------------------- constants for the scripts
const coord = (x: number, z: number) => `0_${ORIGIN_MX + Math.floor(x / 64)}_${ORIGIN_MZ + Math.floor(z / 64)}_${x % 64}_${z % 64}`;
fs.mkdirSync(path.dirname(CONST_FILE), { recursive: true });
fs.writeFileSync(
    CONST_FILE,
    [
        `// written by tools/worldgen/Generate.ts (seed ${SEED})`,
        `^worldgen_seed = ${SEED}`,
        `^worldgen_spawn = ${coord(C + 3, C - 3)}`,
        `^worldgen_min = ${coord(0, 0)}`,
        `^worldgen_max = 3_${ORIGIN_MX + SQUARES - 1}_${ORIGIN_MZ + SQUARES - 1}_63_63`,
        ''
    ].join('\n')
);

// ---------------------------------------------------------------- world map for the HUD
// a top-down picture of the island (north up) and a coarse grid of area types, so the HUD can
// show a world map and name the area you are in
function writePng(file: string, w: number, h: number, rgb: Uint8Array) {
    const crcTable = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const crc = (buf: Buffer) => {
        let c = 0xffffffff;
        for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, data: Buffer) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const td = Buffer.concat([Buffer.from(type), data]);
        const c = Buffer.alloc(4);
        c.writeUInt32BE(crc(td));
        return Buffer.concat([len, td, c]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2; // rgb
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) {
        raw[y * (w * 3 + 1)] = 0;
        Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
    }
    fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}

const treeTiles = new Set<number>();
const oreTiles = new Set<number>();
for (const l of locs) {
    if (TREES.includes(l.id)) {
        const size = SIZE[l.id] ?? 1;
        for (let dx = 0; dx < size; dx++) for (let dz = 0; dz < size; dz++) treeTiles.add((l.x + dx) * N + l.z + dz);
    } else if (ORES.includes(l.id)) oreTiles.add(l.x * N + l.z);
}
const BIOME_COLOUR: Record<Biome, [number, number, number]> = {
    sea: [30, 62, 112],
    beach: [222, 204, 150],
    grass: [104, 156, 74],
    forest: [70, 122, 54],
    swamp: [86, 102, 64],
    hills: [146, 152, 92],
    mountain: [138, 136, 128],
    town: [196, 182, 142]
};
// buildings show as roofs with a dark outline, so the town reads when the map is zoomed in
const roofEdge = (x: number, z: number) => !roofed[x - 1]?.[z] || !roofed[x + 1]?.[z] || !roofed[x]?.[z - 1] || !roofed[x]?.[z + 1];
const pixels = new Uint8Array(N * N * 3);
for (let x = 0; x < N; x++) {
    for (let z = 0; z < N; z++) {
        const b = biome(x, z);
        let [r, g, bl] = BIOME_COLOUR[b];
        if (isBridge[x][z]) [r, g, bl] = [132, 92, 52];
        else if (fresh[x][z]) [r, g, bl] = [58, 118, 178];
        else if (b === 'sea' && elev[x][z] > -0.06) [r, g, bl] = [44, 92, 150];
        else if (roofed[x][z]) [r, g, bl] = roofEdge(x, z) ? [70, 44, 34] : [142, 74, 52];
        else if (overlay[x][z]) [r, g, bl] = [150, 132, 104];
        else if (treeTiles.has(x * N + z)) [r, g, bl] = [38, 84, 34];
        else if (oreTiles.has(x * N + z)) [r, g, bl] = [226, 146, 48];
        if (b === 'mountain' && elev[x][z] > 0.75 && !oreTiles.has(x * N + z)) [r, g, bl] = [112, 110, 104];
        // light from the north-west
        if (b !== 'sea' && x > 0 && z < N - 1) {
            const shade = 1 + (elev[x - 1][z + 1] - elev[x][z]) * -6 + (patchNoise(x, z) - 0.5) * 0.08;
            r *= shade;
            g *= shade;
            bl *= shade;
        }
        const i = ((N - 1 - z) * N + x) * 3;
        pixels[i] = Math.max(0, Math.min(255, r));
        pixels[i + 1] = Math.max(0, Math.min(255, g));
        pixels[i + 2] = Math.max(0, Math.min(255, bl));
    }
}
fs.mkdirSync(WEB_DIR, { recursive: true });
writePng(path.join(WEB_DIR, 'island.png'), N, N, pixels);
const CELL = 8;
const CODE: Record<Biome, string> = { sea: 's', beach: 'b', grass: 'g', forest: 'f', swamp: 'w', hills: 'h', mountain: 'm', town: 't' };
let cells = '';
for (let cz = 0; cz < N / CELL; cz++) {
    for (let cx = 0; cx < N / CELL; cx++) {
        const counts: Record<string, number> = {};
        for (let dx = 0; dx < CELL; dx++)
            for (let dz = 0; dz < CELL; dz++) {
                const c = CODE[biome(cx * CELL + dx, cz * CELL + dz)];
                counts[c] = (counts[c] ?? 0) + 1;
            }
        const land = Object.entries(counts).filter(([c]) => c !== 's');
        cells += land.length && land.reduce((n, [, v]) => n + v, 0) > 12 ? land.sort((a, b) => b[1] - a[1])[0][0] : 's';
    }
}

// fishing spots and ore rocks: one icon per cluster, at the member nearest its middle
function clusters<T extends { x: number; z: number }>(items: T[], radius: number) {
    const groups: T[][] = [];
    for (const it of items) {
        const g = groups.find(g => g.some(o => Math.hypot(o.x - it.x, o.z - it.z) <= radius));
        if (g) g.push(it);
        else groups.push([it]);
    }
    return groups.map(g => {
        const mx = g.reduce((n, o) => n + o.x, 0) / g.length;
        const mz = g.reduce((n, o) => n + o.z, 0) / g.length;
        const mid = g.reduce((a, b) => (Math.hypot(a.x - mx, a.z - mz) <= Math.hypot(b.x - mx, b.z - mz) ? a : b));
        return { x: mid.x, z: mid.z, members: g };
    });
}
for (const c of clusters(
    npcs.filter(n => FISH.includes(n.id)),
    6
)) {
    const sea = c.members.some(n => n.id !== NPC.freshfish);
    pois.push({ kind: 'fishing', x: c.x, z: c.z, name: sea ? 'Sea fishing' : 'River fishing' });
}
const ORE_NAME: Record<number, string> = {
    [LOC.copper]: 'copper',
    [LOC.tin]: 'tin',
    [LOC.clay]: 'clay',
    [LOC.iron]: 'iron',
    [LOC.silver]: 'silver',
    [LOC.coal]: 'coal',
    [LOC.gold]: 'gold',
    [LOC.mithril]: 'mithril',
    [LOC.adamant]: 'adamant',
    [LOC.rune]: 'rune'
};
for (const c of clusters(
    locs.filter(l => ORES.includes(l.id)),
    5
)) {
    if (c.members.length < 3) continue; // a lone rock or two is not a mine
    const ores = ORES.filter(id => c.members.some(l => l.id === id)).map(id => ORE_NAME[id]);
    pois.push({ kind: 'mine', x: c.x, z: c.z, name: 'Rocks: ' + ores.join(', ') });
}
const labels = [{ x: ORIGIN_MX * 64 + C, z: ORIGIN_MZ * 64 + C + TOWN_R + 6, name: 'Brackenford' }];
fs.writeFileSync(
    path.join(WEB_DIR, 'island.json'),
    JSON.stringify({
        seed: SEED,
        originX: ORIGIN_MX * 64,
        originZ: ORIGIN_MZ * 64,
        size: N,
        cell: CELL,
        town: [ORIGIN_MX * 64 + C, ORIGIN_MZ * 64 + C],
        townRadius: TOWN_R,
        areas: cells,
        labels,
        pois: pois.map(p => ({ kind: p.kind, x: ORIGIN_MX * 64 + p.x, z: ORIGIN_MZ * 64 + p.z, name: p.name }))
    }) + '\n'
);

const count = (ids: number[]) => locs.filter(l => ids.includes(l.id)).length;
const freshTiles = fresh.flat().filter(Boolean).length;
console.log(
    `world seed ${SEED}: ${N}x${N} tiles, ${highPoints.length} rivers, ${bridges.length} bridges, ${freshTiles} fresh water tiles, ${count(TREES)} trees, ${count(ORES)} rocks, ${locs.length - count(TREES) - count(ORES)} other objects, ${npcs.length} npcs`
);
