// Random world generator for the single-player build.
//
// Writes a seeded island as ordinary map squares (data/src/maps/m*_*.jm2) plus a constants file
// with the spawn point, so the normal pack step turns it into game data like any other map.
//
//   npx tsx tools/worldgen/Generate.ts [--seed 1234]
//
// The island sits in map squares that the original world does not use, so nothing is overwritten.
// What it makes: sea and beaches, grassland, swamps, forests and rocky mountains; trees, ore rocks
// and monsters that get better the further you go from the town in the middle; fishing spots
// along the coast; and a town with a bank, shops, a furnace, anvils and a range.
import fs from 'fs';
import path from 'path';

// ---------------------------------------------------------------- settings
export const ORIGIN_MX = 20; // first map square (x)
export const ORIGIN_MZ = 30; // first map square (z)
export const SQUARES = 6; // the island is SQUARES x SQUARES map squares
const N = SQUARES * 64;
const C = N / 2;
const MAPS_DIR = 'data/src/maps';
const CONST_FILE = 'data/src/scripts/worldgen/configs/worldgen.constant';

const argSeed = process.argv.indexOf('--seed');
const SEED = argSeed > -1 ? Number(process.argv[argSeed + 1]) : Math.floor(Math.random() * 1e9);

// floors (map files store floor id + 1)
const FLOOR = { water: 6, road: 10, pebbles: 12, mud: 14 };
const UNDER = { grass: 48, muddygrass: 49, vmuddygrass: 50, lightgrass: 51, sandygrass: 52, swamp: 53, lightrock: 55, darkrock: 56, sand: 68, seabed: 65 };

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
    generalStore: 520,
    bob: 519,
    nurmof: 594,
    gerrant: 558,
    brian: 559,
    lowe: 550,
    zaff: 546,
    aubury: 553,
    wydin: 557,
    thessalia: 548,
    saltfish: 316,
    freshfish: 309,
    rarefish: 312
};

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

const elevNoise = fbm(SEED, 5, 90);
const coastNoise = fbm(SEED + 7, 3, 40);
const moistNoise = fbm(SEED + 13, 4, 70);
const forestNoise = fbm(SEED + 29, 4, 35);
const rockNoise = fbm(SEED + 31, 3, 25);

// ---------------------------------------------------------------- terrain
const TOWN_R = 18;
const elev: number[][] = [];
const moist: number[][] = [];
const dist = (x: number, z: number) => Math.hypot(x - C, z - C) / (C - 8); // 0 centre .. 1 edge

for (let x = 0; x < N; x++) {
    elev[x] = [];
    moist[x] = [];
    for (let z = 0; z < N; z++) {
        const d = dist(x, z) + (coastNoise(x, z) - 0.5) * 0.35;
        let e = elevNoise(x, z) * 1.25 - 0.1 - Math.max(0, d) ** 2.2 * 1.15;
        // keep the town flat and dry
        const td = Math.hypot(x - C, z - C);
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

const isWater = (x: number, z: number) => x < 0 || z < 0 || x >= N || z >= N || elev[x][z] < 0;
const nearWater = (x: number, z: number, r: number) => {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (isWater(x + dx, z + dz)) return true;
    return false;
};
type Biome = 'sea' | 'beach' | 'grass' | 'swamp' | 'hills' | 'mountain' | 'town';
const biome = (x: number, z: number): Biome => {
    const e = elev[x][z];
    if (e < 0) return 'sea';
    if (Math.hypot(x - C, z - C) < TOWN_R) return 'town';
    if (e < 0.035) return 'beach';
    if (e > 0.62) return 'mountain';
    if (e > 0.47) return 'hills';
    if (moist[x][z] > 0.66 && e < 0.2) return 'swamp';
    return 'grass';
};

// ---------------------------------------------------------------- placement
type Loc = { x: number; z: number; id: number; shape: number; angle: number };
const locs: Loc[] = [];
const npcs: { x: number; z: number; id: number }[] = [];
const objs: { x: number; z: number; id: number; count: number }[] = [];
const used: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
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
    for (let dx = -gap; dx < size + gap; dx++) for (let dz = -gap; dz < size + gap; dz++) if (x + dx >= 0 && z + dz >= 0 && x + dx < N && z + dz < N) used[x + dx][z + dz] = true;
};
const putLoc = (x: number, z: number, id: number, angle = 0, gap = 0) => {
    const size = SIZE[id] ?? 1;
    if (!free(x, z, size)) return false;
    take(x, z, size, gap);
    locs.push({ x, z, id, shape: 10, angle });
    return true;
};
const putNpc = (x: number, z: number, id: number) => {
    if (isWater(x, z) && id !== NPC.saltfish && id !== NPC.freshfish && id !== NPC.rarefish) return false;
    npcs.push({ x, z, id });
    return true;
};

// ---- town: a cross of roads, a plaza, the bank, shops and workshops
for (let x = 0; x < N; x++) {
    for (let z = 0; z < N; z++) {
        const dx = x - C;
        const dz = z - C;
        const r = Math.hypot(dx, dz);
        if (r < 7) overlay[x][z] = `o${FLOOR.pebbles}`; // plaza
        else if (r < TOWN_R + 6 && (Math.abs(dx) <= 1 || Math.abs(dz) <= 1)) overlay[x][z] = `o${FLOOR.road}`; // main roads
    }
}
// the well in the middle of the plaza
overlay[C - 1][C - 1] = overlay[C][C - 1] = overlay[C - 1][C] = overlay[C][C] = null;
putLoc(C - 1, C - 1, LOC.well);

// bank: a row of booths north of the plaza with bankers behind them
for (let i = -3; i <= 3; i += 2) {
    const bx = C + i;
    const bz = C + 10;
    overlay[bx][bz] = null;
    putLoc(bx, bz, LOC.bankbooth, 1);
    npcs.push({ x: bx, z: bz + 1, id: NPC.banker });
    take(bx, bz + 1);
}
// workshops east: furnace, anvils, range
putLoc(C + 10, C + 4, LOC.furnace, 0, 1);
putLoc(C + 10, C - 3, LOC.anvil, 0);
putLoc(C + 12, C - 3, LOC.anvil, 0);
putLoc(C + 10, C - 7, LOC.range, 0);
// shopkeepers around the plaza (west and south)
const shops = [NPC.generalStore, NPC.bob, NPC.nurmof, NPC.gerrant, NPC.brian, NPC.lowe, NPC.zaff, NPC.aubury, NPC.wydin, NPC.thessalia];
shops.forEach((id, i) => {
    const angle = (Math.PI * (0.55 + i * 0.1)) * 1.0; // a fan from west round to south
    const x = Math.round(C + Math.cos(angle) * 11);
    const z = Math.round(C - Math.sin(angle) * 11);
    npcs.push({ x, z, id });
    take(x, z);
});
// townsfolk
for (let i = 0; i < 6; i++) putNpc(C - 6 + Math.floor(rand() * 12), C - 6 + Math.floor(rand() * 12), i % 2 ? NPC.man : NPC.woman);

// ---- trees, by forest density and distance from town
const treeFor = (x: number, z: number, d: number) => {
    if (biome(x, z) === 'swamp') return rand() < 0.5 ? LOC.dead : LOC.willow;
    if (nearWater(x, z, 3) && d > 0.25) return LOC.willow;
    if (d > 0.82 && rand() < 0.25) return LOC.magic;
    if (d > 0.7) return rand() < 0.6 ? LOC.yew : LOC.maple;
    if (d > 0.5) return rand() < 0.6 ? LOC.maple : LOC.oak;
    if (d > 0.3) return rand() < 0.65 ? LOC.oak : LOC.tree;
    return rand() < 0.5 ? LOC.tree : LOC.tree2;
};
for (let x = 2; x < N - 3; x++) {
    for (let z = 2; z < N - 3; z++) {
        const b = biome(x, z);
        if (b === 'sea' || b === 'beach' || b === 'town' || b === 'mountain') continue;
        const f = forestNoise(x, z);
        const chance = b === 'swamp' ? 0.06 : f > 0.58 ? 0.16 : f > 0.5 ? 0.05 : 0.004;
        if (rand() < chance) putLoc(x, z, treeFor(x, z, dist(x, z)), Math.floor(rand() * 4), 1);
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
        // a small starter mine just outside town
        const starter = d > 0.12 && d < 0.2 && rockNoise(x, z) > 0.68;
        if (!rocky && !starter) continue;
        const chance = starter ? 0.25 : rockNoise(x, z) > 0.66 ? 0.12 : b === 'mountain' ? 0.004 : 0;
        if (rand() < chance) putLoc(x, z, oreFor(starter ? 0.2 : d), Math.floor(rand() * 4));
    }
}

// ---- fishing spots on water next to land
for (let x = 1; x < N - 1; x++) {
    for (let z = 1; z < N - 1; z++) {
        if (!isWater(x, z) || !(elev[x][z] > -0.05)) continue;
        const shore = !isWater(x + 1, z) || !isWater(x - 1, z) || !isWater(x, z + 1) || !isWater(x, z - 1);
        if (!shore || rand() > 0.012) continue;
        const d = dist(x, z);
        const id = d < 0.5 ? (rand() < 0.7 ? NPC.saltfish : NPC.freshfish) : rand() < 0.5 ? NPC.rarefish : NPC.saltfish;
        npcs.push({ x, z, id });
    }
}

// ---- creatures: tougher further from town
const creatureFor = (d: number, b: Biome) => {
    const pick = (list: number[]) => list[Math.floor(rand() * list.length)];
    if (d < 0.3) return pick([NPC.chicken, NPC.cow, NPC.sheep, NPC.goblin, NPC.man, NPC.giantrat]);
    if (d < 0.5) return pick(b === 'swamp' ? [NPC.zombie, NPC.giantrat, NPC.spider] : [NPC.spider, NPC.wolf, NPC.bear, NPC.skeleton, NPC.goblin]);
    if (d < 0.68) return pick([NPC.hobgoblin, NPC.hillgiant, NPC.skeletonArmed, NPC.blackKnight, NPC.zombie]);
    if (d < 0.84) return pick([NPC.mossgiant, NPC.icegiant, NPC.lesserDemon, NPC.hillgiant]);
    return pick([NPC.greaterDemon, NPC.babydragon, NPC.greenDragon, NPC.lesserDemon]);
};
for (let i = 0; i < 900; i++) {
    const x = 4 + Math.floor(rand() * (N - 8));
    const z = 4 + Math.floor(rand() * (N - 8));
    const b = biome(x, z);
    if (b === 'sea' || b === 'town' || used[x][z]) continue;
    const d = dist(x, z);
    if (d < 0.16) continue;
    const id = creatureFor(d, b);
    // farm animals come in small groups
    const group = id === NPC.chicken || id === NPC.cow || id === NPC.sheep ? 3 : 1;
    for (let g = 0; g < group; g++) putNpc(x + g, z + ((g * 2) % 3), id);
}

// a few starter items on the ground near the well
objs.push({ x: C + 2, z: C - 3, id: 1351, count: 1 }); // bronze axe
objs.push({ x: C - 3, z: C + 2, id: 1265, count: 1 }); // bronze pickaxe

// ---------------------------------------------------------------- write map squares
const height = (x: number, z: number) => {
    const e = elev[x][z];
    if (e < 0) return 1;
    return Math.max(4, Math.round(8 + e * 70));
};
const under = (x: number, z: number) => {
    const b = biome(x, z);
    const m = moist[x][z];
    switch (b) {
        case 'sea':
            return UNDER.seabed;
        case 'beach':
            return UNDER.sand;
        case 'swamp':
            return UNDER.swamp;
        case 'mountain':
            return elev[x][z] > 0.75 ? UNDER.darkrock : UNDER.lightrock;
        case 'hills':
            return m > 0.55 ? UNDER.muddygrass : UNDER.sandygrass;
        case 'town':
            return UNDER.lightgrass;
        default:
            return m > 0.58 ? UNDER.vmuddygrass : m > 0.45 ? UNDER.grass : UNDER.lightgrass;
    }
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
                if (isWater(x, z)) parts.push(`o${FLOOR.water}`, 'f1');
                else if (overlay[x][z]) parts.push(overlay[x][z]!);
                parts.push(`u${under(x, z)}`);
                lines.push(`0 ${lx} ${lz}: ${parts.join(' ')}`);
            }
        }
        const inSquare = (p: { x: number; z: number }) => p.x >= sx * 64 && p.x < sx * 64 + 64 && p.z >= sz * 64 && p.z < sz * 64 + 64;
        lines.push('==== LOC ====');
        for (const l of locs.filter(inSquare)) lines.push(`0 ${l.x - sx * 64} ${l.z - sz * 64}: ${l.id} ${l.shape} ${l.angle}`);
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

const count = (ids: number[]) => locs.filter(l => ids.includes(l.id)).length;
console.log(`world seed ${SEED}: ${N}x${N} tiles, ${count([LOC.tree, LOC.tree2, LOC.oak, LOC.willow, LOC.maple, LOC.yew, LOC.magic, LOC.dead])} trees, ${count([LOC.copper, LOC.tin, LOC.clay, LOC.iron, LOC.silver, LOC.coal, LOC.gold, LOC.mithril, LOC.adamant, LOC.rune])} rocks, ${npcs.length} npcs`);
