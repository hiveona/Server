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
// and lakes; three hand-laid villages (Brackenford, Gullhaven, Thornby) with real buildings (walls,
// doors, windows, floors and roofs); and landmarks round the island. See "the island of Wenmoor" below.
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

// ---------------------------------------------------------------- settings
export const ORIGIN_MX = 20; // first map square (x)
export const ORIGIN_MZ = 30; // first map square (z)
export const SQUARES = 8; // the island is SQUARES x SQUARES map squares
// The island's plan below is drawn for 6x6 squares and stretched to SQUARES: places move apart, while rivers, camps
// and landmarks keep their size, so there is more land between them.
const S = SQUARES / 6;
const s = (v: number) => Math.round(v * S);
const N = SQUARES * 64;
const C = N / 2;
const MAPS_DIR = 'data/src/maps';
const CONST_FILE = 'data/src/scripts/worldgen/configs/worldgen.constant';
const LAYOUT = 2; // 2: the 8x8 island with full-scale terrain
const WEB_DIR = 'web/worldmap'; // the world map image and area names for the phone HUD

const argSeed = process.argv.indexOf('--seed');
const SEED = argSeed > -1 ? Number(process.argv[argSeed + 1]) : Math.floor(Math.random() * 1e9);

// floors (map files store floor id + 1)
const FLOOR = { water: 6, road: 22, pebbles: 12, bridge: 35, wood: 5, marble: 20, brick: 28, oldbrick: 27 };
const UNDER = {
    grass: 48,
    muddygrass: 49,
    vmuddygrass: 50,
    lightgrass: 51,
    sandygrass: 52,
    swamp: 53,
    swamp2: 54,
    lightrock: 55,
    darkrock: 56,
    sand: 68,
    mud: 63,
    mud2: 64,
    seabed: 65,
    // Wenmoor's own ground colours (underlay.flo, wn_*): pale sand, wet sand at the waterline, clearer greens, grey cliff rock
    drysand: 79,
    wetsand: 80,
    dunegrass: 81,
    shingle: 82,
    mudflat: 83,
    meadow: 84,
    meadow2: 85,
    forestfloor: 86,
    cliffrock: 87,
    cliffdark: 88,
    snow: 89, // the Greyspine's peaks
    heath: 90, // heather moor on the coast
    fieldsoil: 91, // ploughed fields
    pinefloor: 92, // under Thornwood's pines
    // the wild island's biomes (underlay.flo)
    redgrass: 93,
    redgrass2: 94,
    redfloor: 95,
    goldgrass: 96,
    goldgrass2: 97,
    ash: 98,
    ash2: 99,
    sporemoss: 100,
    sporemoss2: 101
};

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
    // region trees: all chop like a normal tree
    pine: 1315,
    bigPine: 1316,
    snowPine: 1319,
    snowPine2: 1318,
    deadLarge: 1283,
    deadThin: 1289,
    deadTwisted: 1290,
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
    well: 884,
    // skills (see "skills" below)
    essence: 2491,
    spinningWheel: 2644,
    pottersWheel: 2642,
    potteryOven: 2643,
    sandPit: 2645,
    flax: 2646,
    plot: 3393, // Farming plot (worldgen/configs/farming.loc)
    frostSpring: 3402, // Magic: soak plain runestones with frost scales here (skill_magic/configs/runestones.loc)
    // the biomes' own trees (worldgen/configs/biomes.loc)
    redwood: 3404,
    redwoodYoung: 3405,
    redTree: 3406,
    redOak: 3407,
    birch: 3408,
    birch2: 3409,
    charred: 3410,
    charredLarge: 3411,
    sporeWillow: 3412
};
// the biomes' plants, and things to forage that grow back (worldgen/scripts/biomes.rs2)
const BIO = {
    redGrass: 3413,
    redFerns: [3414, 3415],
    redBush: 3416,
    goldGrass: 3417,
    goldFern: 3418,
    ashGrass: 3419,
    violetGrass: 3420,
    glowFungus: 3421,
    giantMushroom: 3422,
    berryBush: 3423,
    wildOnions: 3424,
    wildHerbs: 3425,
    seedheads: 3426
};
// the old rune altars: since the Magic rework they are quiet shrines (skill_runecraft/configs/runecraft.loc), kept so
// the island doesn't move. Runestones are made by hand (skill_magic/scripts/runestones.rs2).
const RUNE_ALTARS = { air: 2478, mind: 2479, water: 2480, earth: 2481, fire: 2482, body: 2483, cosmic: 2484, law: 2485, nature: 2486, chaos: 2487, death: 2488 };
const TREES = [LOC.tree, LOC.tree2, LOC.oak, LOC.willow, LOC.maple, LOC.yew, LOC.magic, LOC.dead, LOC.pine, LOC.bigPine, LOC.snowPine, LOC.snowPine2, LOC.deadLarge, LOC.deadThin, LOC.deadTwisted, LOC.redwood, LOC.redwoodYoung, LOC.redTree, LOC.redOak, LOC.birch, LOC.birch2, LOC.charred, LOC.charredLarge, LOC.sporeWillow];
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
    lilies: [1175, 1176, 1177],
    shells: [1266, 1267, 1269, 1270],
    driftwood: 1338, // a small hollow log, washed up
    // region scenery
    pineNeedles: 1261,
    fallenTree: 1297,
    bullrushes: 1162,
    fungus: [1170, 1171],
    vineTree: 1333,
    snow: [559, 560, 561],
    heather: [1178, 1179, 1180],
    hay: [1262, 1263],
    wheat: 313,
    cabbage: 1161,
    hedge: 1116,
    scarecrow: 297
};
const SIZE: Record<number, number> = {
    [LOC.tree]: 2,
    [LOC.tree2]: 2,
    [LOC.oak]: 3,
    [LOC.willow]: 2,
    [LOC.maple]: 2,
    [LOC.yew]: 3,
    [LOC.magic]: 2,
    [LOC.dead]: 1,
    [LOC.pine]: 2,
    [LOC.bigPine]: 3,
    [LOC.snowPine]: 3,
    [LOC.snowPine2]: 3,
    [LOC.deadLarge]: 2,
    [LOC.deadThin]: 1,
    [LOC.deadTwisted]: 2,
    [LOC.redwood]: 3,
    [LOC.redwoodYoung]: 2,
    [LOC.redTree]: 2,
    [LOC.redOak]: 3,
    [LOC.birch]: 2,
    [LOC.birch2]: 2,
    [LOC.charred]: 2,
    [LOC.charredLarge]: 2,
    [LOC.sporeWillow]: 2,
    [BIO.redBush]: 1,
    [BIO.berryBush]: 2,
    1297: 3,
    1333: 2,
    296: 3,
    720: 3,
    306: 3,
    [LOC.furnace]: 2,
    [LOC.well]: 2,
    [LOC.essence]: 5,
    [LOC.sandPit]: 2
};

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
    capling: 1046, // wm_capling, wm_capwarden, wm_sporewyrm (capwood.npc)
    capwarden: 1047,
    sporewyrm: 1048,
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
    nell: 1027,
    // fishing spots that stay put (worldgen/configs/skills.npc); the old world's spots wander off to its own waters
    saltfish: 1028,
    freshfish: 1029,
    rarefish: 1030,
    deepfish: 1031,
    // townsfolk to fight, and the skill shopkeepers (worldgen/configs/skills.npc)
    farmhand: 1032,
    sellsword: 1033,
    footpad: 1034,
    guard: 1035,
    knight: 1036,
    warden: 1037,
    champion: 1038,
    hesper: 1039,
    wren: 1041,
    sorrel: 1040,
    tanner: 804,
    chaosDruid: 181
};
const FISH = [NPC.saltfish, NPC.freshfish, NPC.rarefish, NPC.deepfish];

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
const heathNoise = fbm(SEED + 71, 2, 12);

// ---------------------------------------------------------------- the island of Wenmoor
//
// The shape is designed, not random: the coast, the mountains, the rivers, the roads and the regions
// are laid out below (in tiles from the town centre, +x east, +z north), and the seed only adds
// the wiggles, the bumps and where each tree and rock goes.
//
//   Greyspine Mountains along the north, with a pass the north road climbs to Cragmouth
//   Thornwood, a forested western lobe cut off by an inlet, with the Thorn running through it
//   Brackenford in the middle, where the north road fords the Bracken
//   Bracken farms south-west of town; Gullhaven on a sheltered southern bay at the Bracken's mouth
//   Fenmarsh, low swamp in the east where the Fen spreads out to the sea
//   The Hollow Keep on a rocky headland in the north-east, reached by a causeway
type P = [number, number];
// three small villages instead of one big town (tiles from the island centre)
const BRACKENFORD: P = [-22, -88]; // the hearth camp where you start, in Driftwood Cove above Gullhaven bay
const GULLHAVEN: P = [62, -104]; // the shore camp on the east side of the bay
const THORNBY: P = [-82, 6]; // at the edge of Thornwood
const VILLAGES: P[] = [BRACKENFORD, GULLHAVEN, THORNBY];
// The island is wild: no towns, roads or banks. The three places below are small camps, each with a storage chest.
const TOWN_R = 9; // each camp's flat, tree-free ground
const elev: number[][] = [];
const moist: number[][] = [];
const townDist = (x: number, z: number) => Math.min(...VILLAGES.map(([vx, vz]) => Math.hypot(x - C - vx, z - C - vz)));
const segDist = (px: number, pz: number, [ax, az]: P, [bx, bz]: P) => {
    const vx = bx - ax;
    const vz = bz - az;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz)));
    return Math.hypot(px - ax - vx * t, pz - az - vz * t);
};
const lineDist = (px: number, pz: number, pts: P[]) => {
    let d = Infinity;
    for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(px, pz, pts[i - 1], pts[i]));
    return d;
};

// land: a few overlapping lobes, less the bays, plus the causeway [cx, cz, rx, rz]
const LOBES: [number, number, number, number][] = [
    [0, 0, 122, 112], // the heartland round Brackenford
    [-16, 98, 128, 60], // the Greyspine
    [-114, 6, 64, 92], // Thornwood
    [16, -96, 110, 58], // the south coast
    [108, -26, 66, 80], // Fenmarsh
    [160, 142, 26, 22], // the Hollow Keep's headland
    [-148, -142, 13, 11] // a lonely islet
];
const BAYS: [number, number, number, number][] = [
    [8, -142, 44, 38], // Gullhaven bay
    [-132, 88, 34, 30], // Thornwood inlet
    [64, 156, 26, 26], // a northern cove
    [118, 150, 22, 20], // the channel west of the headland
    [150, 84, 34, 28] // the sound south of the headland
];
const CAUSEWAY: P[] = [
    [104, 100],
    [128, 118],
    [150, 134]
];
// the mountains: a ridge with a low pass where the north road goes over
const GREYSPINE: P[] = [
    [-138, 108],
    [-92, 128],
    [-40, 124],
    [-12, 114],
    [16, 114],
    [52, 128],
    [92, 108],
    [104, 102]
];
const PASS: P = [3, 114];
// lesser high ground [cx, cz, r, height]
const HILLS: [number, number, number, number][] = [
    [-58, 24, 22, 0.3], // Stonering Hill, west of town
    [160, 142, 16, 0.32], // the Keep's bluff
    [-150, 50, 26, 0.2], // the Thornwood heights
    [62, -64, 24, 0.18], // downs between the Bracken and the fen
    [-74, -100, 20, 0.16] // sea cliffs west of the bay
];
// rivers, from source to sea
const RIVERS: { pts: P[]; lake?: number }[] = [
    {
        // the Bracken: out of Mirrormere, past the town to Gullhaven bay
        pts: [
            [-78, 88],
            [-48, 68],
            [-8, 54],
            [36, 42],
            [50, 8],
            [46, -30],
            [30, -72],
            [16, -110]
        ],
        lake: 11
    },
    {
        // the Fen: down from the mountains and out through the marsh
        pts: [
            [76, 104],
            [100, 62],
            [108, 22],
            [124, -18],
            [150, -44],
            [190, -56]
        ]
    },
    {
        // the Thorn: through the forest to the west coast
        pts: [
            [-94, 66],
            [-118, 32],
            [-140, -4],
            [-190, -22]
        ]
    }
];
// roads out of town to every region
const ROADS: P[][] = [
    [
        [0, 46],
        [3, 70],
        [4, 98],
        [3, 114],
        [6, 136]
    ], // north from Brackenford, over the pass to Cragmouth
    [
        [0, -2],
        [-1, -20],
        [-4, -46],
        [-6, -62]
    ], // south from Brackenford, past the crossroads, down to Gullhaven
    [
        [0, -20],
        [30, -16],
        [70, -10],
        [96, -20],
        [112, -28]
    ], // east from the crossroads, over the Bracken to Fenmarsh
    [
        [112, -28],
        [96, 10],
        [84, 50],
        [94, 84],
        [106, 100],
        [128, 118],
        [156, 138]
    ], // the old track north to the Keep
    [
        [0, -20],
        [-28, -12],
        [-56, 2]
    ], // west from the crossroads to Thornby
    [
        [-108, 10],
        [-116, 12]
    ], // on from Thornby to the woodcutter's lodge
    [
        [-3, -42],
        [-26, -46],
        [-46, -46]
    ], // the farm lane
    [
        [96, -20],
        [150, -4]
    ], // over the Fen in the Spore marsh
    [
        [56, 92],
        [112, 92]
    ] // over the Fen in the Ash fields
];
// places: the regions' hearts, how dangerous each is (0 safe .. 1 deadly) and how far it reaches
// how dangerous (and rich) each tile is, 0 safe .. 1 deadly: set from the areas (below). It picks trees, ores and monsters.
const dangerGrid: number[][] = Array.from({ length: N }, () => Array(N).fill(0));
const dist = (x: number, z: number) => dangerGrid[Math.max(0, Math.min(N - 1, x))][Math.max(0, Math.min(N - 1, z))];
// how much a tile belongs to a region, 0..1
const near = (dx: number, dz: number, [cx, cz]: P, r: number) => smoothstep(r, r * 0.4, Math.hypot(dx - cx, dz - cz));
const FEN: P = [120, -22];
const THORNWOOD: P = [-120, 20];
// stretch the plan to the island's size (see S)
for (const p of [BRACKENFORD, GULLHAVEN, THORNBY, PASS, FEN, THORNWOOD, ...CAUSEWAY, ...GREYSPINE, ...RIVERS.flatMap(r => r.pts), ...ROADS.flat()]) {
    p[0] = s(p[0]);
    p[1] = s(p[1]);
}
for (const l of [...LOBES, ...BAYS, ...HILLS]) {
    l[0] = s(l[0]);
    l[1] = s(l[1]);
    l[2] *= S;
    if (l.length === 4 && LOBES.concat(BAYS).includes(l)) l[3] *= S; // HILLS' last value is a height
}
// the lonely islet stays a footbridge away: stretched with the rest it sat 130 tiles out, so pull it back towards the island
{
    const PULL = 40;
    const d = Math.hypot(LOBES[6][0], LOBES[6][1]);
    LOBES[6][0] = Math.round(LOBES[6][0] * (1 - PULL / d));
    LOBES[6][1] = Math.round(LOBES[6][1] * (1 - PULL / d));
}

const warpA = fbm(SEED + 51, 3, 30);
const warpB = fbm(SEED + 53, 3, 30);
for (let x = 0; x < N; x++) {
    elev[x] = [];
    moist[x] = [];
    for (let z = 0; z < N; z++) {
        // a wobbly coast: look the shapes up at a slightly shifted spot
        const dx = x - C + (warpA(x, z) - 0.5) * 34;
        const dz = z - C + (warpB(x, z) - 0.5) * 34;
        let land = -1;
        for (const [cx, cz, rx, rz] of LOBES) land = Math.max(land, 1 - Math.hypot((dx - cx) / rx, (dz - cz) / rz));
        for (const [cx, cz, rx, rz] of BAYS) land = Math.min(land, Math.hypot((dx - cx) / rx, (dz - cz) / rz) - 1);
        land = Math.max(land, (5 - lineDist(dx, dz, CAUSEWAY)) / 40);
        land += (coastNoise(x, z) - 0.5) * 0.14;
        let e: number;
        if (land < 0) e = Math.max(-0.4, land * 2.2);
        else {
            // lowland: rolling, rising gently inland
            e = 0.04 + Math.min(land, 0.5) * 0.32 + (elevNoise(x, z) - 0.5) * 0.14;
            // the Greyspine: steep sides, rugged tops, dipping to a pass
            const rd = lineDist(dx, dz, GREYSPINE);
            const pass = 1 - 0.55 * smoothstep(26 * S, 4 * S, Math.hypot(dx - PASS[0], dz - PASS[1]));
            e += 0.7 * smoothstep(30 * S, 6 * S, rd) * (0.65 + elevNoise(x * 2, z * 2) * 0.6) * pass;
            for (const [cx, cz, r, h] of HILLS) e += h * smoothstep(r, 0, Math.hypot(dx - cx, dz - cz));
            // Fenmarsh sinks to just above the water
            e = e * (1 - near(dx, dz, FEN, 56 * S) * 0.65) + near(dx, dz, FEN, 56 * S) * 0.03;
            e = Math.max(e, 0.005);
        }
        // keep the town flat and dry
        const td = townDist(x, z);
        if (td < TOWN_R + 10 && e >= 0) {
            const k = Math.max(0, Math.min(1, (TOWN_R + 10 - td) / 10));
            e = e * (1 - k) + 0.22 * k;
        }
        // a sea border all round
        const edge = Math.min(x, z, N - 1 - x, N - 1 - z);
        if (edge < 6) e = Math.min(e, -0.2);
        elev[x][z] = e;
        moist[x][z] = Math.max(moistNoise(x, z) * 0.85 * (1 - near(dx, dz, FEN, 62 * S)), near(dx, dz, FEN, 62 * S) * 0.9); // swamp only in the fen
    }
}

// fresh water: the rivers above, each widening as it goes, and Mirrormere at the Bracken's source
const fresh: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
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
// a smooth curve through the points (Catmull-Rom), about one sample per tile
const curve = (pts: P[]) => {
    const out: P[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        const steps = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * 1.5);
        for (let s = 0; s < steps; s++) {
            const t = s / steps;
            const t2 = t * t;
            const t3 = t2 * t;
            const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
            out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
        }
    }
    out.push(pts[pts.length - 1]);
    return out;
};
for (const r of RIVERS) {
    const meander = fbm(SEED + r.pts[0][0] * 13 + r.pts[0][1], 2, 18);
    const path = curve(r.pts);
    if (r.lake) lake(C + r.pts[0][0], C + r.pts[0][1], r.lake);
    path.forEach(([px, pz], i) => {
        // wiggle sideways a little, so it doesn't look drawn with a ruler
        const [nx, nz] = path[Math.min(path.length - 1, i + 1)];
        const [ox, oz] = path[Math.max(0, i - 1)];
        const len = Math.hypot(nx - ox, nz - oz) || 1;
        const side = (meander(px, pz) - 0.5) * 14;
        const x = Math.round(C + px - ((nz - oz) / len) * side);
        const z = Math.round(C + pz + ((nx - ox) / len) * side);
        carve(x, z, Math.min(2.8, 1 + i / 90));
    });
}

// ---- areas: Wenmoor opens a piece at a time.
// The island is cut into ten areas in a chain, starting from a small cove. Every border is something you can see:
// a ridge of rock, a river, a bog or a thorn hedge. Each area has one way in from an earlier one (its gate), shut by
// something in the way (a fallen tree, rocks, snow, a gate...) or missing its bridge, until its island project is
// built (src/engine/Island.ts). Deeper areas are richer (better trees, ores, fish and monsters: PLACES below).
type Barrier = 'ridge' | 'river' | 'bog' | 'thorns';
type Obstacle = 'tree' | 'thorns' | 'rocks' | 'snow' | 'lava' | 'gate' | 'bridge' | 'boardwalk';
const AREAS: { id: string; name: string; at: P; weight: number; danger: number; from?: number; border?: Barrier; obstacle?: Obstacle; project?: string }[] = [
    { id: 'cove', name: 'Driftwood Cove', at: [-24, -86], weight: 2.1, danger: 0 },
    { id: 'vale', name: 'Redwood Vale', at: [-78, -46], weight: 1.1, danger: 0.18, from: 0, border: 'ridge', obstacle: 'tree', project: 'Saw through the fallen tree' },
    { id: 'banks', name: 'Willow Banks', at: [24, -40], weight: 1.15, danger: 0.3, from: 1, border: 'river', obstacle: 'bridge', project: 'Rope bridge' },
    { id: 'thornwood', name: 'Thornwood', at: [-132, 22], weight: 1, danger: 0.42, from: 1, border: 'thorns', obstacle: 'thorns', project: 'Burn back the thorns' },
    { id: 'bay', name: 'Gull Bay', at: [72, -100], weight: 1.1, danger: 0.5, from: 2, border: 'ridge', obstacle: 'rocks', project: 'Cliff stairs' },
    { id: 'marsh', name: 'Spore Marsh', at: [128, -24], weight: 1, danger: 0.6, from: 4, border: 'bog', obstacle: 'boardwalk', project: 'Marsh boardwalk' },
    { id: 'moors', name: 'Highland Moors', at: [4, 48], weight: 1, danger: 0.66, from: 2, border: 'ridge', obstacle: 'rocks', project: 'Ridge path' },
    { id: 'greyspine', name: 'Greyspine', at: [-70, 122], weight: 1, danger: 0.8, from: 6, border: 'ridge', obstacle: 'snow', project: 'Dig through the snow' },
    { id: 'ash', name: 'Ash Fields', at: [84, 112], weight: 1, danger: 0.88, from: 6, border: 'ridge', obstacle: 'lava', project: 'Basalt causeway' },
    { id: 'keep', name: 'The Hollow Keep', at: [160, 142], weight: 0.9, danger: 0.97, from: 8, border: 'ridge', obstacle: 'gate', project: 'Raise the keep gate' }
];
for (const a of AREAS) a.at = [s(a.at[0]), s(a.at[1])];
const PLACES = AREAS.map(a => ({ name: a.name, at: a.at, danger: a.danger })); // the named regions (island.json places)
const ISLET = AREAS.length; // Saltwind islet: its own area, reached by the footbridge (below)
const AREA_NONE = -1;
// which area each tile is in: the nearest area's heart, measured on a wobbly grid so the borders wander
const areaOf: number[][] = Array.from({ length: N }, () => Array(N).fill(AREA_NONE));
{
    const wa = fbm(SEED + 101, 3, 40);
    const wb = fbm(SEED + 103, 3, 40);
    for (let x = 0; x < N; x++) {
        for (let z = 0; z < N; z++) {
            const dx = x - C;
            const dz = z - C;
            if (Math.hypot(dx - LOBES[6][0], dz - LOBES[6][1]) < 34) {
                if (elev[x][z] >= 0 || fresh[x][z]) areaOf[x][z] = ISLET;
                dangerGrid[x][z] = 0.85; // yews, a magic tree and rich rocks
                continue;
            }
            const wx = dx + (wa(x, z) - 0.5) * 50;
            const wz = dz + (wb(x, z) - 0.5) * 50;
            let best = 0;
            let bd = Infinity;
            AREAS.forEach((a, i) => {
                const d = Math.hypot(wx - a.at[0], wz - a.at[1]) * a.weight;
                if (d < bd) {
                    bd = d;
                    best = i;
                }
            });
            // a little richer away from the area's heart, but never the next area's tier
            dangerGrid[x][z] = Math.min(0.99, AREAS[best].danger + Math.min(0.07, bd / 1200));
            if (elev[x][z] < 0 && !fresh[x][z]) continue;
            areaOf[x][z] = best;
        }
    }
}
// the borders: a band about four tiles wide wherever two areas meet
const borderOf: number[][] = Array.from({ length: N }, () => Array(N).fill(-1)); // the area on the far side
const borderKind: (Barrier | null)[][] = Array.from({ length: N }, () => Array(N).fill(null));
const pairKind = (a: number, b: number): Barrier => {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return AREAS[hi].from === lo ? AREAS[hi].border! : 'ridge';
};
{
    const edge: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
    for (let x = 1; x < N - 1; x++) {
        for (let z = 1; z < N - 1; z++) {
            const a = areaOf[x][z];
            if (a < 0 || a === ISLET) continue;
            for (let ox = -1; ox <= 1; ox++)
                for (let oz = -1; oz <= 1; oz++) {
                    const b = areaOf[x + ox][z + oz];
                    if (b >= 0 && b !== ISLET && b !== a && b < a) {
                        edge[x][z] = true;
                        borderOf[x][z] = b;
                    }
                }
        }
    }
    for (let x = 2; x < N - 2; x++) {
        for (let z = 2; z < N - 2; z++) {
            if (!edge[x][z]) continue;
            const kind = pairKind(areaOf[x][z], borderOf[x][z]);
            const r = 1.5;
            for (let ox = -2; ox <= 2; ox++)
                for (let oz = -2; oz <= 2; oz++) {
                    const tx = x + ox;
                    const tz = z + oz;
                    if (Math.hypot(ox, oz) > r || areaOf[tx][tz] < 0 || areaOf[tx][tz] === ISLET) continue;
                    if (borderKind[tx][tz] && borderKind[tx][tz] !== 'ridge') continue; // water wins where kinds meet
                    borderKind[tx][tz] = kind;
                    if (borderOf[tx][tz] < 0) borderOf[tx][tz] = areaOf[tx][tz] === areaOf[x][z] ? borderOf[x][z] : areaOf[x][z];
                }
        }
    }
}
// each gate: the spot on its border nearest the line between the two areas' hearts, on dry, low ground away from the sea
type Gate = { area: number; x: number; z: number; tiles: P[] };
const gates: Gate[] = [];
AREAS.forEach((a, k) => {
    if (a.from === undefined) return;
    const p = AREAS[a.from];
    const mx = C + (p.at[0] + a.at[0]) / 2;
    const mz = C + (p.at[1] + a.at[1]) / 2;
    let best: P | null = null;
    let bd = Infinity;
    for (const clear of [7, 0]) {
        for (let x = 4; x < N - 4; x++) {
            for (let z = 4; z < N - 4; z++) {
                if (!borderKind[x][z]) continue;
                const pair = [areaOf[x][z], borderOf[x][z]];
                if (!(pair.includes(k) && pair.includes(a.from))) continue;
                // away from the sea if it can be (the Keep's only way in is its causeway)
                let bad = false;
                for (let ox = -clear; ox <= clear && !bad; ox++) for (let oz = -clear; oz <= clear && !bad; oz++) if (elev[x + ox]?.[z + oz] < 0 && !fresh[x + ox][z + oz]) bad = true;
                if (bad) continue;
                const d = Math.hypot(x - mx, z - mz) + Math.max(0, elev[x][z] - 0.3) * 200;
                if (d < bd) {
                    bd = d;
                    best = [x, z];
                }
            }
        }
        if (best) break;
    }
    if (!best) {
        console.log(`area ${a.name}: no gate found!`);
        return;
    }
    // the gate: a gap about three tiles wide straight through the border, from the nearest open ground on one side
    // to the nearest on the other
    const nearestIn = (area: number): P => {
        let pt: P = best!;
        let pd = Infinity;
        for (let ox = -12; ox <= 12; ox++)
            for (let oz = -12; oz <= 12; oz++) {
                const x = best![0] + ox;
                const z = best![1] + oz;
                if (!inBounds(x, z) || areaOf[x][z] !== area || borderKind[x][z] || (elev[x][z] < 0 && !fresh[x][z])) continue;
                const d = Math.hypot(ox, oz);
                if (d < pd) {
                    pd = d;
                    pt = [x, z];
                }
            }
        return pt;
    };
    const [ax, az] = nearestIn(a.from);
    const [bx, bz] = nearestIn(k);
    const tiles: P[] = [];
    for (let x = Math.min(ax, bx) - 3; x <= Math.max(ax, bx) + 3; x++)
        for (let z = Math.min(az, bz) - 3; z <= Math.max(az, bz) + 3; z++)
            if (inBounds(x, z) && borderKind[x][z] && segDist(x, z, [ax, az], [bx, bz]) <= 1.6) tiles.push([x, z]);
    gates.push({ area: k, x: best[0], z: best[1], tiles });
});
const gateAt = new Map<number, number>(); // tile -> area the gate opens
for (const g of gates) for (const [x, z] of g.tiles) gateAt.set(x * N + z, g.area);
// shape the land along the borders: ridges rise into rocky walls, rivers and bogs are water
{
    const ridgeNoise = fbm(SEED + 107, 2, 8);
    const ridgeD: number[][] = Array.from({ length: N }, () => Array(N).fill(99)); // distance to the nearest ridge tile
    let queue: P[] = [];
    for (let x = 0; x < N; x++)
        for (let z = 0; z < N; z++)
            if (borderKind[x][z] === 'ridge' && !gateAt.has(x * N + z)) {
                ridgeD[x][z] = 0;
                queue.push([x, z]);
            }
    for (let d = 1; d < 6 && queue.length; d++) {
        const next: P[] = [];
        for (const [x, z] of queue)
            for (const [ox, oz] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1]
            ] as P[])
                if (inBounds(x + ox, z + oz) && ridgeD[x + ox][z + oz] > d) {
                    ridgeD[x + ox][z + oz] = d;
                    next.push([x + ox, z + oz]);
                }
        queue = next;
    }
    for (let x = 0; x < N; x++) {
        for (let z = 0; z < N; z++) {
            const kind = borderKind[x][z];
            if (kind === 'river' || kind === 'bog') {
                if (elev[x][z] >= 0) fresh[x][z] = true;
                elev[x][z] = Math.min(elev[x][z], kind === 'bog' ? -0.01 : -0.03);
            } else if (ridgeD[x][z] < 6 && elev[x][z] >= 0) {
                // a rocky ridge, steepest in the middle
                elev[x][z] += 0.3 * smoothstep(6, 0, ridgeD[x][z]) * (0.7 + ridgeNoise(x, z) * 0.5);
            }
        }
    }
}

const isWater = (x: number, z: number) => !inBounds(x, z) || elev[x][z] < 0;
// roads: three tiles wide; where one crosses a river it becomes a plank bridge
const isBridge: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
const roadTiles: P[] = [];
const onRoad: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
for (const road of ROADS) {
    const wobble = fbm(SEED + road[0][0] * 5 + road[0][1] * 3, 2, 20);
    for (const [px, pz] of curve(road)) {
        const cx = Math.round(C + px + (wobble(px, pz) - 0.5) * 6);
        const cz = Math.round(C + pz + (wobble(pz, px) - 0.5) * 6);
        for (let ox = -1; ox <= 1; ox++) {
            for (let oz = -1; oz <= 1; oz++) {
                const x = cx + ox;
                const z = cz + oz;
                if (!inBounds(x, z) || onRoad[x][z] || townDist(x, z) < TOWN_R + 4 || borderKind[x][z]) continue; // no way over a border but its gate
                if (fresh[x][z]) isBridge[x][z] = true;
                else if (!isWater(x, z)) {
                    onRoad[x][z] = true;
                    roadTiles.push([x, z]);
                }
            }
        }
    }
}
// widen the bridges along the road a little so they reach dry land on both banks
for (let pass = 0; pass < 2; pass++) {
    const add: P[] = [];
    for (let x = 1; x < N - 1; x++)
        for (let z = 1; z < N - 1; z++)
            if (isBridge[x][z])
                for (const [ox, oz] of [
                    [1, 0],
                    [-1, 0],
                    [0, 1],
                    [0, -1]
                ] as P[])
                    if (fresh[x + ox][z + oz] && (onRoad[x - ox]?.[z - oz] || isBridge[x - ox][z - oz])) add.push([x + ox, z + oz]);
    for (const [x, z] of add) isBridge[x][z] = true;
}

// ---- proper bridges: each road crossing above is a ragged blob of planks. Straighten each one into a three-tile-wide
// deck running straight across the river, the shortest way, with railings on both sides (placed at the end, "bridge
// railings"). isBridge keeps the old shape so the island's random scenery doesn't move; what gets drawn is `deck`.
const roadBridge: boolean[][] = isBridge.map(col => col.slice());
const deck: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
type Span = { alongX: boolean; a: number; b: number; lanes: number[] }; // a..b: first and last deck tile along the bridge; lanes: the three rows across it
const spans: Span[] = [];
{
    const seen: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
    for (let x = 0; x < N; x++) {
        for (let z = 0; z < N; z++) {
            if (!roadBridge[x][z] || seen[x][z]) continue;
            const tiles: P[] = [];
            const todo: P[] = [[x, z]];
            seen[x][z] = true;
            while (todo.length) {
                const [tx, tz] = todo.pop()!;
                tiles.push([tx, tz]);
                for (let ox = -1; ox <= 1; ox++)
                    for (let oz = -1; oz <= 1; oz++) {
                        const nx = tx + ox;
                        const nz = tz + oz;
                        if (inBounds(nx, nz) && roadBridge[nx][nz] && !seen[nx][nz]) {
                            seen[nx][nz] = true;
                            todo.push([nx, nz]);
                        }
                    }
            }
            const cx = Math.round(tiles.reduce((t, p) => t + p[0], 0) / tiles.length);
            const cz = Math.round(tiles.reduce((t, p) => t + p[1], 0) / tiles.length);
            // the shortest straight crossing through the middle, along x or z, sliding a little to find it
            let best: Span | null = null;
            for (const alongX of [true, false]) {
                for (let shift = -3; shift <= 3; shift++) {
                    const mid = (alongX ? cz : cx) + shift;
                    const at = (u: number, lane: number): P => (alongX ? [u, lane] : [lane, u]);
                    const lanes = [mid - 1, mid, mid + 1];
                    let a = Infinity;
                    let b = -Infinity;
                    let ok = true;
                    for (const lane of lanes) {
                        const start = alongX ? cx : cz;
                        let lo = start;
                        let hi = start;
                        while (lo > start - 24 && inBounds(...at(lo - 1, lane)) && fresh[at(lo - 1, lane)[0]][at(lo - 1, lane)[1]]) lo--;
                        while (hi < start + 24 && inBounds(...at(hi + 1, lane)) && fresh[at(hi + 1, lane)[0]][at(hi + 1, lane)[1]]) hi++;
                        const [lx, lz] = at(lo - 1, lane);
                        const [hx, hz] = at(hi + 1, lane);
                        if (!inBounds(lx, lz) || !inBounds(hx, hz) || isWater(lx, lz) || isWater(hx, hz)) ok = false;
                        a = Math.min(a, lo);
                        b = Math.max(b, hi);
                    }
                    if (ok && (!best || b - a < best.b - best.a)) best = { alongX, a, b, lanes };
                }
            }
            if (!best) {
                for (const [tx, tz] of tiles) deck[tx][tz] = true; // no straight way across: keep it as it was
                continue;
            }
            spans.push(best);
            for (let u = best.a; u <= best.b; u++)
                for (const lane of best.lanes) {
                    const [tx, tz] = best.alongX ? [u, lane] : [lane, u];
                    if (fresh[tx][tz]) deck[tx][tz] = true;
                }
        }
    }
}
// what is drawn as planks: the straightened bridges, and anything else marked a bridge later (the broken bridge's stubs)
const planked = (x: number, z: number) => isBridge[x][z] && !roadBridge[x][z];
// what the island map shows as a bridge
const bridgeOnMap = (x: number, z: number) => deck[x][z] || planked(x, z);

// ---- the coast
//
// How far each land tile is from the sea decides the shore. Most of the coast gets a beach: flat sand at the
// waterline, a few tiles wide, rising into the land behind. High ground at the sea stays a rocky cliff, the
// fen runs out into mudflats, and here and there a cove is shingle instead of sand.
const beachNoise = fbm(SEED + 61, 2, 24);
const shingleNoise = fbm(SEED + 67, 2, 40);
const COAST_REACH = 16;
const coastD: number[][] = Array.from({ length: N }, () => Array(N).fill(COAST_REACH + 1));
{
    let queue: P[] = [];
    for (let x = 0; x < N; x++) {
        for (let z = 0; z < N; z++) {
            if (elev[x][z] < 0 && !fresh[x][z]) {
                coastD[x][z] = 0;
                queue.push([x, z]);
            }
        }
    }
    for (let d = 1; d <= COAST_REACH && queue.length; d++) {
        const next: P[] = [];
        for (const [x, z] of queue) {
            for (const [ox, oz] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
                [1, 1],
                [1, -1],
                [-1, 1],
                [-1, -1]
            ] as P[]) {
                const a = x + ox;
                const b = z + oz;
                if (inBounds(a, b) && coastD[a][b] > d) {
                    coastD[a][b] = d;
                    next.push([a, b]);
                }
            }
        }
        queue = next;
    }
}
// near a sea jetty the shore keeps its height, so the planks meet the land
const jettyNear: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) if (isBridge[x][z] && !fresh[x][z]) for (let ox = -6; ox <= 6; ox++) for (let oz = -6; oz <= 6; oz++) if (inBounds(x + ox, z + oz)) jettyNear[x + ox][z + oz] = true;
type Coast = 'sand' | 'shingle' | 'cliff' | 'mudflat';
const beachW = (x: number, z: number) => 4 + beachNoise(x, z) * 6; // 4..10 tiles from the water to the grass (wide enough to survive the ground-colour blending)
const coastKind = (x: number, z: number): Coast => {
    if (elev[x][z] > 0.24) return 'cliff';
    if (near(x - C, z - C, FEN, 60) > 0.25) return 'mudflat';
    return shingleNoise(x, z) > 0.62 ? 'shingle' : 'sand';
};
// on the shore: lowered to the water, and not a village, a jetty or a river mouth
const shoreTile = (x: number, z: number) => coastD[x][z] <= COAST_REACH && !fresh[x][z] && !jettyNear[x][z] && townDist(x, z) > TOWN_R + 6 && coastKind(x, z) !== 'cliff';
const isBeach = (x: number, z: number) => elev[x][z] >= 0 && shoreTile(x, z) && coastD[x][z] <= beachW(x, z);

// ---- regions: each part of Wenmoor has its own trees, plants and ground, so they don't all look alike
//   Thornwood: dark pine forest with fallen trunks and needles underfoot
//   Fenmarsh: dead and twisted trees, bullrushes and fungus
//   the Greyspine: snow on the peaks, snowy pines on the slopes
//   the farms: hedged fields of wheat and cabbages
//   the coast: open heather moor, few trees
//   the heartland round Brackenford: the green meadows and mixed woods it always had
//   the Redwood grove (where the Bracken farms were): red trees, red ferns and red grass
//   the Birch woods east of the Bracken: white trunks and golden leaves
//   the Ash fields on the way to the Keep: charred trees and grey ground
// (Fenmarsh is the Spore marsh now: violet willows, giant mushrooms and glowing fungus.)
type Region = 'thornwood' | 'fen' | 'greyspine' | 'redwood' | 'birch' | 'ash' | 'coast' | 'heart';
// each area has its own look (see AREAS): the Redwood Vale is red, Thornwood dark pine, the Moors open heather...
const AREA_REGION: Record<string, Region> = { cove: 'heart', vale: 'redwood', banks: 'heart', thornwood: 'thornwood', bay: 'heart', marsh: 'fen', moors: 'coast', greyspine: 'greyspine', ash: 'ash', keep: 'ash' };
const regionAt = (x: number, z: number): Region => {
    if (elev[x][z] > 0.47) return 'greyspine'; // snow on every high top
    const a = areaOf[x][z];
    const region = a >= 0 && a < AREAS.length ? AREA_REGION[AREAS[a].id] : 'coast';
    if (region === 'heart' && coastD[x][z] <= 18) return 'coast';
    return region;
};
const nearWater = (x: number, z: number, r: number, freshOnly = false) => {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (isWater(x + dx, z + dz) && (!freshOnly || (inBounds(x + dx, z + dz) && fresh[x + dx][z + dz]))) return true;
    return false;
};
type Biome = 'sea' | 'beach' | 'grass' | 'forest' | 'swamp' | 'hills' | 'mountain' | 'town';
// Thornwood is thick forest, the farmland and the coast round Gullhaven are open
const forestBias = (x: number, z: number) => near(x - C, z - C, THORNWOOD, 90 * S) * 0.2 - near(x - C, z - C, [s(-44), s(-48)], 40 * S) * 0.25 - near(x - C, z - C, [s(-12), s(-102)], 30 * S) * 0.2;
const forestDensity = (x: number, z: number) => smoothstep(0.47, 0.64, forestNoise(x, z) + forestBias(x, z));
const biome = (x: number, z: number): Biome => {
    const e = elev[x][z];
    if (e < 0) return 'sea';
    if (townDist(x, z) < TOWN_R) return 'town';
    if (isBeach(x, z)) return coastKind(x, z) === 'mudflat' ? 'swamp' : 'beach';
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
for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) if (borderKind[x][z]) used[x][z] = true; // the borders get their own scenery (below)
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

// ---- the building kit
//
// Real buildings (walls, doors, windows, floors and roofs), laid out by hand rather than generated,
// stamped from the 2004 cache's generic pieces: plain walls, roof slopes and roof edges in a few materials.
const BLD = {
    door: 1530,
    torch: 724,
    table: 602,
    chair: 1088,
    barrel: 362,
    crate: 366,
    bed: 417,
    counter: 612,
    altar: 3388, // bf_chapel_altar: no Pray-at (Prayer was cut)
    fence: 980,
    candles: 202,
    jobboard: 3387 // bf_jobboard (data/src/scripts/worldgen/configs/brackenford.loc)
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

// bridge scenery (worldgen/configs/projects.loc)
const BRIDGE = { rail: 3434, post: 3435, pile: 3436 };
const LM = {
    pillar: 1867,
    brokenPillar: 1866,
    castleWall: 1911,
    oldWall: 1631,
    rubble: [174, 175],
    logpile: 309,
    hollowlog: 1334,
    stump: 1341,
    graves: [403, 404, 405],
    net: 969
};

// ---- the camps (laid out below). Everything is in tiles from each camp's own centre (VILLAGES above).
// shorthand: a prop or person in camp v
const vp = (v: P, dx: number, dz: number, id: number, angle = 0, w = 1, l = 1) => prop(v[0] + dx, v[1] + dz, id, angle, w, l);
const vn = (v: P, dx: number, dz: number, id: number) => townNpc(v[0] + dx, v[1] + dz, id);
const vpoi = (v: P, kind: string, dx: number, dz: number, name: string) => poi(kind, v[0] + dx, v[1] + dz, name);
// some greenery round the camps: trees, bushes, flowers and grass
for (let x = 0; x < N; x++) {
    for (let z = 0; z < N; z++) {
        if (townDist(x, z) >= TOWN_R - 1 || overlay[x][z] || used[x][z] || isWater(x, z)) continue;
        let crowded = false;
        for (let ox = -2; ox <= 2 && !crowded; ox++) for (let oz = -2; oz <= 2 && !crowded; oz++) if (roofSpace[x + ox]?.[z + oz] || overlay[x + ox]?.[z + oz]) crowded = true;
        const r = rand();
        if (!crowded && r < 0.02) putLoc(x, z, pick([LOC.tree, LOC.tree2, LOC.oak]), Math.floor(rand() * 4), 1);
        else if (!crowded && r < 0.03) putLoc(x, z, pick(DECOR.bushes), Math.floor(rand() * 4));
        else if (r < 0.045) putLoc(x, z, pick(DECOR.flowers), Math.floor(rand() * 4));
        else if (r < 0.14) putGround(x, z, pick(DECOR.grass));
    }
}

// ---- landmarks round the island (tiles from the town centre). Each site is levelled and kept clear of trees
const flatSites: { x: number; z: number; r: number }[] = [];
const clearSite = (dx: number, dz: number, r: number) => {
    flatSites.push({ x: C + dx, z: C + dz, r });
    for (let x = C + dx - r; x <= C + dx + r; x++) for (let z = C + dz - r; z <= C + dz + r; z++) if (inBounds(x, z) && Math.hypot(x - C - dx, z - C - dz) <= r) used[x][z] = true;
};
const dry = (dx: number, dz: number) => !isWater(C + dx, C + dz);
// a loose prop that skips water and taken tiles
const scatter = (dx: number, dz: number, id: number, angle = 0, shape = 10) => {
    const x = C + dx;
    const z = C + dz;
    if (!inBounds(x, z) || isWater(x, z) || overlay[x][z]) return;
    locs.push({ x, z, id, shape, angle });
    used[x][z] = true;
};
// a broken square of walls: straight pieces with gaps, rubble where the wall has fallen
const ruin = (dx0: number, dz0: number, dx1: number, dz1: number, wall: number, intact: number, floor?: number) => {
    for (let dx = dx0; dx <= dx1; dx++) {
        for (let dz = dz0; dz <= dz1; dz++) {
            const x = C + dx;
            const z = C + dz;
            if (isWater(x, z)) continue;
            if (floor && rand() < 0.8) overlay[x][z] = `o${floor}`;
            const s: Side | null = dx === dx0 ? 'w' : dx === dx1 ? 'e' : dz === dz0 ? 's' : dz === dz1 ? 'n' : null;
            if (!s) continue;
            const corner = (dx === dx0 || dx === dx1) && (dz === dz0 || dz === dz1);
            if (corner) locs.push({ x, z, id: wall, shape: 2, angle: dx === dx0 && dz === dz1 ? 0 : dx === dx1 && dz === dz1 ? 1 : dx === dx1 ? 2 : 3 });
            else if (rand() < intact) locs.push({ x, z, id: wall, shape: 0, angle: WALL_ANGLE[s] });
            else if (rand() < 0.5) locs.push({ x, z, id: pick(LM.rubble), shape: 22, angle: Math.floor(rand() * 4) });
        }
    }
};

// ---- the camps. Each has a fire, a storage chest and whatever suits the spot.
const CHEST = 3403; // wm_storage_chest: every chest opens the same storage (worldgen/configs/camps.loc)
const FIRE = 2732;
const CAMP_SEAT = 3442; // wm_camp_seat (worldgen/configs/camps.loc)
const PLOT = { smelter: 3443, anvil: 3444, craft: 3446, stall: 3447 }; // wm_plot_* (camps.loc): where a camp build will go
const CAMP_STALL = 3445; // wm_camp_stall
// the camp builds: each one's plot and what replaces it (src/engine/IslandData.ts CAMP_BUILDS)
const campBuilds: { id: string; plot: { id: number; x: number; z: number }; locs: { id: number; x: number; z: number; angle: number }[] }[] = [];
const ring = (v: P, cx: number, cz: number, r: number, id: number | number[], n: number) => {
    for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + 0.3;
        const x = Math.round(cx + Math.cos(a) * r);
        const z = Math.round(cz + Math.sin(a) * r);
        if (!used[C + v[0] + x]?.[C + v[1] + z]) vp(v, x, z, Array.isArray(id) ? pick(id) : id, Math.floor(rand() * 4));
    }
};
// trodden earth under the hearth camp, tile -> underlay (read by under() below)
const campFloor = new Map<number, number>();
const campLocs = new Set<object>(); // the camp's own things; anything else on its floor is cleared away before writing
// The camp before its rework drew from the island's random stream (stump turns, flowers round the fire). Make the
// same draws, against the old layout, so the rest of the island comes out exactly as before.
const oldCampDraws = (v: P) => {
    const taken = new Set<number>();
    const mark = (dx: number, dz: number, w = 1, l = 1) => {
        for (let i = 0; i < w; i++) for (let j = 0; j < l; j++) taken.add((dx + i) * 1000 + dz + j);
    };
    mark(0, 0);
    for (const [x, z] of [[-2, 0], [2, -1], [0, -2]]) {
        mark(x, z);
        rand();
    }
    for (const [x, z] of [[1, 2], [3, 2], [-1, 3], [-4, -1], [5, -3], [6, -5]]) mark(x, z);
    mark(-7, -1, 3, 3);
    mark(4, -6, 1, 2);
    for (let i = 0; i < 14; i++) {
        const a = rand() * Math.PI * 2;
        const r = 5 + rand() * 3;
        const x = Math.round(Math.cos(a) * r);
        const z = Math.round(Math.sin(a) * r);
        if (used[C + v[0] + x][C + v[1] + z] || taken.has(x * 1000 + z)) continue;
        pick([0]);
        rand();
        if (free(C + v[0] + x, C + v[1] + z)) mark(x, z);
    }
};
{
    // the hearth camp where you wake up: a clearing of trodden earth round the fire, log seats, the chest and
    // firewood to the north, a clay furnace and an anvil on a stump to the west, the potter's wheel, kiln and
    // spinning wheel to the east. Models: tools/models/camp-models.mjs
    const v = BRACKENFORD;
    for (let dx = -11; dx <= 10; dx++)
        for (let dz = -7; dz <= 8; dz++) {
            const a = Math.atan2(dz, dx);
            const d = Math.hypot(dx / 9, (dz - 0.5) / 5.5) * (1 + 0.12 * Math.sin(a * 3 + 1) + 0.06 * Math.sin(a * 7));
            const x = C + v[0] + dx;
            const z = C + v[1] + dz;
            if (d < 0.8) campFloor.set(x * N + z, UNDER.mud);
            else if (d < 1) campFloor.set(x * N + z, (dx * 7 + dz * 13) % 5 < 3 ? UNDER.muddygrass : UNDER.mud);
        }
    oldCampDraws(v);
    const first = locs.length;
    vp(v, 0, 0, FIRE);
    vp(v, -2, 0, CAMP_SEAT, 1);
    vp(v, 2, 0, CAMP_SEAT, 3);
    vp(v, 0, -2, CAMP_SEAT, 0);
    vp(v, 0, 3, CHEST, 2);
    vpoi(v, 'bank', 0, 3, 'Storage chest');
    vp(v, 2, 3, LM.logpile, 0);
    vp(v, -1, 3, BLD.barrel);
    // the camp grows as you build it (Island > Camp, src/engine/Island.ts): each build starts as a building plot on
    // the map, and the engine swaps the plot for these once it's built. The forge's furnace mouth and anvil face the fire.
    const build = (id: string, plot: number, at: [number, number], parts: [number, number, number, number][]) => {
        const size = plot === PLOT.smelter || plot === PLOT.stall ? 2 : 1;
        vp(v, at[0], at[1], plot, 0, size, size);
        for (const [, dx, dz] of parts) used[C + v[0] + dx][C + v[1] + dz] = true;
        campBuilds.push({ id, plot: { id: plot, x: C + v[0] + at[0], z: C + v[1] + at[1] }, locs: parts.map(([lid, dx, dz, angle]) => ({ id: lid, x: C + v[0] + dx, z: C + v[1] + dz, angle })) });
    };
    build('smelter', PLOT.smelter, [-7, -1], [
        [LOC.furnace, -7, -1, 0],
        [BLD.crate, -6, 2, 0]
    ]);
    build('anvil', PLOT.anvil, [-4, -2], [[LOC.anvil, -4, -2, 0]]);
    build('craft', PLOT.craft, [5, 0], [
        [LOC.spinningWheel, 4, -2, 3],
        [LOC.pottersWheel, 5, 0, 0],
        [LOC.potteryOven, 5, 2, 0]
    ]);
    build('stall', PLOT.stall, [-4, 5], [[CAMP_STALL, -4, 5, 0]]);
    for (const [kind, dx, dz, name] of [
        ['furnace', -6, 0, 'Furnace'],
        ['anvil', -4, -2, 'Anvil'],
        ['craft', 5, 0, 'Craft corner']
    ] as const)
        vpoi(v, kind, dx, dz, name);
    // a pedlar who wanders the island and rests here: tools, needles and thread, and not much else
    vn(v, -2, 4, NPC.shopkeeper);
    vpoi(v, 'store', -2, 4, 'Pedlar');
    const crand = rng(SEED + 1);
    for (let i = 0; i < 14; i++) {
        const a = crand() * Math.PI * 2;
        const r = 9 + crand() * 3; // round the edge of the clearing
        const x = Math.round(Math.cos(a) * r);
        const z = Math.round(Math.sin(a) * r);
        if (!used[C + v[0] + x][C + v[1] + z]) {
            const decor = [...DECOR.flowers, ...DECOR.ferns, ...DECOR.bushes];
            putLoc(C + v[0] + x, C + v[1] + z, decor[Math.floor(crand() * decor.length)], Math.floor(crand() * 4));
        }
    }
    for (const l of locs.slice(first)) campLocs.add(l);
    // a shore camp on Gullhaven bay, on the sand just above the tideline: a chest, old Tam who knows the waters, and the tanner
    let g: P = GULLHAVEN;
    let gd = Infinity;
    for (let dx = -30; dx <= 30; dx++)
        for (let dz = -30; dz <= 30; dz++) {
            const x = C + GULLHAVEN[0] + dx;
            const z = C + GULLHAVEN[1] + dz;
            if (isWater(x, z) || coastD[x][z] !== 4 || Math.hypot(dx, dz) >= gd) continue;
            gd = Math.hypot(dx, dz);
            g = [GULLHAVEN[0] + dx, GULLHAVEN[1] + dz];
        }
    vp(g, 0, 0, FIRE);
    ring(g, 0, 0, 2, DECOR.boulders, 3);
    vp(g, -3, 2, CHEST, 0);
    vpoi(g, 'bank', -3, 2, 'Storage chest');
    vp(g, 3, 3, BLD.barrel);
    vp(g, 4, 2, BLD.crate);
    vp(g, -5, -2, LM.logpile, 0);
    vn(g, 2, -2, NPC.tam);
    vpoi(g, 'tackle', 2, -2, 'Old Tam');
    vn(g, -2, -3, NPC.tanner);
    vpoi(g, 'craft', -2, -3, 'Tanner');
    // Thornby is gone: a ruined stone house, half swallowed by the wood, with a chest in the corner and a druid
    const t = THORNBY;
    const [rx, rz] = [t[0] - 4, t[1] - 3];
    ruin(rx, rz, rx + 7, rz + 6, LM.oldWall, 0.5, FLOOR.oldbrick);
    vp(t, -2, 1, CHEST, 1);
    vpoi(t, 'bank', -2, 1, 'Storage chest');
    vp(t, 6, -4, FIRE);
    ring(t, 6, -4, 2, LM.stump, 3);
    vn(t, 5, 1, NPC.sorrel);
    vpoi(t, 'herbs', 5, 1, 'Sorrel');
    for (let i = 0; i < 10; i++) {
        const x = C + t[0] + Math.floor(rand() * 16) - 8;
        const z = C + t[1] + Math.floor(rand() * 16) - 8;
        if (!used[x][z] && !roofed[x][z]) putLoc(x, z, pick([...DECOR.ferns, ...DECOR.mushrooms, LOC.dead]), Math.floor(rand() * 4));
    }
}

// Stonering Hill: a ring of standing stones on the hilltop west of town
{
    const [hx, hz] = [s(-58), s(24)];
    clearSite(hx, hz, 10);
    for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        scatter(Math.round(hx + Math.cos(a) * 6), Math.round(hz + Math.sin(a) * 6), i % 3 === 2 ? LM.brokenPillar : LM.pillar, i % 4);
    }
    prop(hx - 1, hz - 1, RUNE_ALTARS.air, 0, 3, 3); // an old shrine in the middle of the ring
}

// the woodcutter's lodge in Thornwood, where the west road ends
{
    const [lx, lz] = [s(-116), s(10)];
    clearSite(lx + 3, lz + 2, 9);
    building(lx, lz, lx + 6, lz + 4, STYLE.timber, [['e', 2]]);
    prop(lx + 1, lz + 3, BLD.bed);
    prop(lx + 5, lz + 3, BLD.table);
    prop(lx + 4, lz + 3, BLD.chair, 2);
    scatter(lx + 8, lz + 5, LM.logpile, 1);
    scatter(lx + 8, lz - 1, LM.logpile, 0);
    scatter(lx + 8, lz + 2, CHEST, 1);
    poi('chest', lx + 8, lz + 2, 'Storage chest');
    scatter(lx - 2, lz + 6, LM.stump);
    scatter(lx + 3, lz - 3, LM.stump);
    scatter(lx + 6, lz + 7, LM.stump);
}

// Cragmouth: a stone hut and a forge on the far side of the pass, below the mines
{
    const [cx, cz] = [s(10), s(134)];
    clearSite(cx + 3, cz + 2, 9);
    if (dry(cx, cz) && dry(cx + 7, cz + 5)) {
        building(cx, cz, cx + 7, cz + 5, STYLE.workshop, [['w', 2]]);
        prop(cx + 2, cz + 3, LOC.anvil);
        prop(cx + 5, cz + 1, BLD.barrel);
        prop(cx + 6, cz + 1, BLD.crate);
    }
    scatter(cx - 3, cz + 7, LM.logpile, 1);
    scatter(cx - 3, cz + 3, CHEST, 1);
    poi('chest', cx - 3, cz + 3, 'Storage chest');
}

// Fenmarsh ruins: a sunken chapel with a graveyard, where the dead walk
{
    const [fx, fz] = [s(116), s(-32)];
    clearSite(fx + 5, fz + 4, 12);
    ruin(fx, fz, fx + 9, fz + 8, LM.oldWall, 0.55, FLOOR.oldbrick);
    for (let i = 0; i < 8; i++) scatter(fx - 6 + (i % 4) * 2, fz + 1 + Math.floor(i / 4) * 3, pick(LM.graves), 1);
    scatter(fx + 4, fz + 6, LM.brokenPillar);
    for (let i = 0; i < 4; i++) putNpc(C + fx + 2 + i * 2, C + fz + 2 + (i % 2) * 3, i % 2 ? NPC.zombie : NPC.skeleton);
}

// the Hollow Keep: a broken fortress on the headland, guarded by the toughest things on Wenmoor
{
    const [kx, kz] = [s(152), s(134)];
    clearSite(kx + 8, kz + 8, 14);
    ruin(kx, kz, kx + 16, kz + 16, LM.castleWall, 0.7, FLOOR.oldbrick);
    ruin(kx + 5, kz + 5, kx + 11, kz + 11, LM.castleWall, 0.6);
    for (const [px, pz] of [[2, 2], [14, 2], [2, 14], [14, 14]] as P[]) scatter(kx + px, kz + pz, pick([LM.pillar, LM.brokenPillar]));
    prop(kx + 6, kz + 6, RUNE_ALTARS.death, 0, 3, 3); // an old shrine, in the heart of the keep
    for (let i = 0; i < 6; i++) putNpc(C + kx + 2 + ((i * 5) % 13), C + kz + 3 + ((i * 7) % 11), i < 2 ? NPC.greaterDemon : i < 4 ? NPC.lesserDemon : NPC.blackKnight);

    // The Hollow King's arena fills the keep's heart. The old inner ruin and shrine above are cleared away again
    // afterwards (not removed) so the island's random numbers, and everything placed after this, stay the same.
    const inside = (x: number, z: number) => x > C + kx && x < C + kx + 16 && z > C + kz && z < C + kz + 16;
    const [ax, az] = [C + kx + 8, C + kz + 8]; // arena centre
    // (and the south wall falls away in front of it, so the fight can be seen from the way in)
    for (let i = locs.length - 1; i >= 0; i--) if (inside(locs[i].x, locs[i].z) || (locs[i].z === C + kz && Math.abs(locs[i].x - ax) <= 5)) locs.splice(i, 1);
    for (let x = C + kx + 1; x < C + kx + 16; x++) for (let z = C + kz + 1; z < C + kz + 16; z++) overlay[x][z] = `o${FLOOR.oldbrick}`;
    const HK = { heartroot: 3540, pillar: 3541, pillar2: 3542, brazier: 3543, root: 3544, root2: 3545, ring: 3546, king: 1043 };
    locs.push({ x: ax, z: az, id: HK.ring, shape: 10, angle: 0 });
    locs.push({ x: ax - 2, z: az + 5, id: HK.heartroot, shape: 10, angle: 0 }); // north side, facing the ring
    // strangled pillars round the ring, a gap to the south where you come in
    for (const [i, a] of [0.5, 1.5, 2.5, 3.5, 5.5, 6.5, 7.5].map((k, i) => [i, (k / 8) * Math.PI * 2 - Math.PI / 2] as P)) {
        const px = Math.round(ax + Math.cos(a) * 7), pz = Math.round(az + Math.sin(a) * 7);
        if (Math.abs(px - ax) <= 3 && pz > az) continue; // not in front of the heartroot
        locs.push({ x: px, z: pz, id: i % 2 ? HK.pillar2 : HK.pillar, shape: 10, angle: i % 4 });
    }
    for (const [dx, dz] of [[-6, -6], [6, -6], [-6, 4], [6, 4]] as P[]) locs.push({ x: ax + dx, z: az + dz, id: HK.brazier, shape: 10, angle: 0 });
    // roots creeping out from the heartroot over the floor
    for (const [dx, dz, ang, v] of [[-4, 3, 3, 0], [3, 3, 1, 1], [-6, 0, 0, 1], [5, -1, 2, 0], [0, -6, 1, 0], [-3, -4, 2, 1]]) locs.push({ x: ax + dx, z: az + dz, id: v ? HK.root2 : HK.root, shape: 10, angle: ang });
    npcs.push({ x: ax - 2, z: az - 1, id: HK.king });
}

// ---- more places to find, each with its name on the world map
const landmarkLabels: { x: number; z: number; name: string }[] = [];
const label = (dx: number, dz: number, name: string) => landmarkLabels.push({ x: C + dx, z: C + dz, name });
label(s(-58), s(30), 'Stonering Hill');
// each area's name on the map, at its heart (the Keep has its own label)
for (const a of AREAS) if (a.id !== 'keep' && a.id !== 'cove') label(a.at[0], a.at[1] + 6, a.name);
label(s(121), s(-22), 'Sunken chapel');
label(s(160), s(156), 'The Hollow Keep');
// the nearest spot (tiles from the centre) within r where every tile of a w x l footprint is dry, free and off the roads
const findSpot = (tx: number, tz: number, r: number, w: number, l: number, ok: (x: number, z: number) => boolean = () => true): P | null => {
    let best: P | null = null;
    let bd = Infinity;
    for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
            const d = Math.hypot(dx, dz);
            if (d >= bd) continue;
            let good = true;
            for (let i = -1; i <= w && good; i++) {
                for (let j = -1; j <= l && good; j++) {
                    const x = C + tx + dx + i;
                    const z = C + tz + dz + j;
                    if (!inBounds(x, z) || isWater(x, z) || used[x][z] || overlay[x][z] || onRoad[x][z] || !ok(x, z)) good = false;
                }
            }
            if (good) {
                best = [tx + dx, tz + dz];
                bd = d;
            }
        }
    }
    return best;
};

// the Bracken farms are gone with the villages: the land there is wild meadow now
const field: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));

// the Old Watchtower: a broken stone tower on the downs between the Bracken and the fen
{
    const spot = findSpot(s(62), s(-64), 12, 7, 7);
    if (spot) {
        const [tx, tz] = spot;
        clearSite(tx + 3, tz + 3, 7);
        ruin(tx, tz, tx + 6, tz + 6, LM.castleWall, 0.5, FLOOR.oldbrick);
        scatter(tx + 3, tz + 3, LM.brokenPillar);
        scatter(tx + 2, tz + 4, 659, 0, 22); // charred bones
        scatter(tx + 8, tz + 1, 327, 1); // a broken cart wheel
        scatter(tx - 2, tz + 5, 697, 2, 22); // an animal skull
        label(tx + 3, tz + 10, 'Old Watchtower');
    }
}

// a wreck on the west coast, below Thornwood
{
    let best: P | null = null;
    let bd = Infinity;
    for (let x = 2; x < N - 2; x++) {
        for (let z = 2; z < N - 2; z++) {
            if (coastD[x][z] !== 2 || biome(x, z) !== 'beach' || used[x][z]) continue;
            const d = Math.hypot(x - C + s(170), z - C + s(50));
            if (d < bd) {
                bd = d;
                best = [x, z];
            }
        }
    }
    if (best && bd < 60) {
        const [wx, wz] = best;
        // which way the sea is, so the hull lies along the shore
        let sx = 0;
        let sz = 0;
        for (let ox = -4; ox <= 4; ox++)
            for (let oz = -4; oz <= 4; oz++)
                if (inBounds(wx + ox, wz + oz) && sea(wx + ox, wz + oz)) {
                    sx += ox;
                    sz += oz;
                }
        const alongX = Math.abs(sz) > Math.abs(sx); // sea to the north or south: the hull runs east-west
        const at = (i: number, j: number): P => (alongX ? [wx + i, wz + j] : [wx + j, wz + i]);
        const hull = [283, 285, 286, 285, 284];
        hull.forEach((id, i) => {
            const [x, z] = at(i - 2, 0);
            if (inBounds(x, z) && !used[x][z]) {
                locs.push({ x, z, id, shape: 10, angle: alongX ? 0 : 1 });
                used[x][z] = true;
            }
        });
        const place = (i: number, j: number, id: number, angle = 0, shape = 10) => {
            const [x, z] = at(i, j);
            if (!inBounds(x, z) || isWater(x, z) || used[x][z]) return;
            locs.push({ x, z, id, shape, angle });
            used[x][z] = true;
        };
        place(0, 2, 263, alongX ? 0 : 1); // the broken mast
        place(-4, 1, 260, alongX ? 1 : 0); // the figurehead
        place(3, 2, BLD.barrel);
        place(4, 3, 356, 1);
        place(-2, 3, 358);
        place(1, -2, DECOR.driftwood, 2);
        landmarkLabels.push({ x: wx, z: wz + 6, name: 'Wreck of the Gannet' });
    }
}

// the old Cragmouth mine: a caved-in tunnel on the mountainside, its cart left on the tracks
{
    const spot = findSpot(s(-16), s(124), 14, 6, 6);
    if (spot) {
        const [mx, mz] = spot;
        clearSite(mx + 2, mz + 2, 6);
        scatter(mx + 1, mz + 4, 720, 0); // the cave mouth
        for (let i = 0; i < 4; i++) scatter(mx + 2, mz + 3 - i, 638, 0, 22); // track
        scatter(mx + 2, mz + 1, 637, 0); // mine cart
        scatter(mx + 5, mz + 4, 471, 0); // the rockfall
        scatter(mx - 1, mz + 1, 306, 1); // a broken cart
        scatter(mx + 4, mz, LM.logpile, 0);
        label(mx + 2, mz + 9, 'Old Cragmouth mine');
    }
}

// a hermit's hut deep in Fenmarsh
{
    const spot = findSpot(s(96), s(-52), 16, 6, 5, (x, z) => elev[x][z] > 0.01);
    if (spot) {
        const [hx, hz] = spot;
        clearSite(hx + 2, hz + 2, 6);
        building(hx, hz, hx + 4, hz + 3, STYLE.timber, [['s', 2]]);
        prop(hx + 1, hz + 2, BLD.bed);
        prop(hx + 3, hz + 2, BLD.table);
        scatter(hx + 2, hz - 2, 714, 0); // the ashes of a fire
        scatter(hx + 5, hz - 1, BLD.barrel);
        label(hx + 2, hz + 7, "Hermit's hut");
    }
}

// a broken bridge over the Thorn: stone piers on each bank and in the stream
{
    const dz = -2;
    const z = C + dz;
    let run: P | null = null;
    for (let x = C - 160; x < C - 110; x++) {
        if (fresh[x][z] && !fresh[x - 1][z]) run = [x, x];
        if (run && fresh[x][z]) run[1] = x;
        if (run && !fresh[x][z] && x > run[0]) break;
    }
    if (run) {
        const [a, b] = run;
        for (const x of [a - 1, b + 1]) {
            if (!isWater(x, z)) locs.push({ x, z, id: LM.pillar, shape: 10, angle: 0 }, { x, z: z + 1, id: LM.brokenPillar, shape: 10, angle: 0 });
            for (const t of [x - 1, x + 1]) if (inBounds(t, z) && !isWater(t, z) && !used[t][z]) locs.push({ x: t, z: z + 2, id: pick(LM.rubble), shape: 22, angle: 0 });
        }
        // what's left of the deck: planks out from each bank, broken off over the stream
        for (const x of [a, a + 1, b - 1, b]) for (const t of [z, z + 1]) if (fresh[x][t]) isBridge[x][t] = true;
        const mid = Math.round((a + b) / 2);
        locs.push({ x: mid, z, id: LM.brokenPillar, shape: 10, angle: 0 });
        for (let x = a - 1; x <= b + 1; x++) used[x][z] = used[x][z + 1] = true;
        landmarkLabels.push({ x: mid, z: z + 6, name: 'Broken bridge' });
    }
}

// ================================================================ skills
// Everything a skill needs that the wild land does not give by itself: flax and sand, the runestone
// quarry and the rune shrines, sure veins of the rarer ores,
// and a few people and beasts. It has its own random stream and only ever takes free ground, so it can
// be changed without moving anything else on the island.
const srand = rng(SEED ^ 0x5c111);
const sint = (n: number) => Math.floor(srand() * n);
const skillSites: { name: string; x: number; z: number }[] = [];
// the nearest spot to (dx,dz) with r tiles of free, dry ground all round, away from roads and villages
const findSite = (name: string, dx: number, dz: number, r: number): P => {
    const ok = (cx: number, cz: number) => {
        if (cx - r < 8 || cz - r < 8 || cx + r >= N - 8 || cz + r >= N - 8) return false;
        if (townDist(cx, cz) < TOWN_R + r + 2) return false;
        for (let x = cx - r - 1; x <= cx + r + 1; x++) for (let z = cz - r - 1; z <= cz + r + 1; z++) if (isWater(x, z) || used[x][z] || overlay[x][z] || onRoad[x][z] || roofed[x][z]) return false;
        return true;
    };
    for (let ring = 0; ring < 60; ring++) {
        for (let ox = -ring; ox <= ring; ox++) {
            for (let oz = -ring; oz <= ring; oz++) {
                if (Math.max(Math.abs(ox), Math.abs(oz)) !== ring) continue;
                if (ok(C + dx + ox, C + dz + oz)) {
                    clearSite(dx + ox, dz + oz, r);
                    skillSites.push({ name, x: dx + ox, z: dz + oz });
                    return [dx + ox, dz + oz];
                }
            }
        }
    }
    throw new Error(`no room for ${name}`);
};
// the nearest free tile (or square of tiles) to a spot
const nearFree = (dx: number, dz: number, size = 1): P | null => {
    for (let ring = 0; ring < 30; ring++) {
        for (let ox = -ring; ox <= ring; ox++) {
            for (let oz = -ring; oz <= ring; oz++) {
                if (Math.max(Math.abs(ox), Math.abs(oz)) !== ring) continue;
                const x = C + dx + ox;
                const z = C + dz + oz;
                if (free(x, z, size) && !onRoad[x][z] && !roofed[x][z]) return [dx + ox, dz + oz];
            }
        }
    }
    return null;
};
// people and beasts near a spot, each on free ground of its own
const settle = (dx: number, dz: number, id: number, count: number, spread: number) => {
    for (let i = 0; i < count; i++) {
        const at = nearFree(dx + sint(spread * 2 + 1) - spread, dz + sint(spread * 2 + 1) - spread);
        if (!at) continue;
        npcs.push({ x: C + at[0], z: C + at[1], id });
        used[C + at[0]][C + at[1]] = true;
    }
};
// a prop or person inside a cleared site
const sprop = (dx: number, dz: number, id: number, angle = 0, w = 1, l = 1) => prop(dx, dz, id, angle, w, l);
const sfolk = (dx: number, dz: number, id: number) => npcs.push({ x: C + dx, z: C + dz, id });

const pave = (dx: number, dz: number, floor: number) => {
    if (!isWater(C + dx, C + dz)) overlay[C + dx][C + dz] = `o${floor}`;
};

findSite('market', BRACKENFORD[0] + 14, BRACKENFORD[1] - 36, 8); // where the market was (see the note at the courses below)

// Crafting and Fletching: a flax field outside Thornby and a sand pit on Gullhaven beach
{
    const [fx, fz] = findSite('flax field', THORNBY[0] + 8, THORNBY[1] + 34, 5);
    for (let ox = -4; ox <= 4; ox++) for (let oz = -4; oz <= 4; oz++) if ((ox + oz) % 2 === 0 && srand() < 0.85) locs.push({ x: C + fx + ox, z: C + fz + oz, id: LOC.flax, shape: 10, angle: sint(4) });
    poi('craft', fx, fz, 'Flax field');
    const pit = nearFree(GULLHAVEN[0] - 18, GULLHAVEN[1] - 13, 2);
    if (pit) {
        putLoc(C + pit[0], C + pit[1], LOC.sandPit);
        poi('craft', pit[0], pit[1], 'Sand pit');
    }
}

// Magic: the runestone quarry below Stonering Hill (rune essence for plain runestones), the Frost spring, and the
// old rune shrines further and further out. (Two more old shrines stand in the Stonering and the Hollow Keep.)
{
    const [qx, qz] = findSite('runestone quarry', s(-40), s(46), 6);
    sprop(qx - 2, qz - 2, LOC.essence, 0, 5, 5);
    for (const [ox, oz] of [[-5, -4], [5, 4], [-4, 5]] as P[]) sprop(qx + ox, qz + oz, LM.brokenPillar);
    poi('mine', qx, qz, 'Runestone quarry');
    const shrines: [string, number, number, P][] = [
        ['Mind', RUNE_ALTARS.mind, 2, [s(-26), s(-22)]],
        ['Water', RUNE_ALTARS.water, 5, [s(22), s(-98)]],
        ['Earth', RUNE_ALTARS.earth, 9, [s(-112), s(-14)]],
        ['Fire', RUNE_ALTARS.fire, 14, [s(30), s(126)]],
        ['Body', RUNE_ALTARS.body, 20, [s(96), s(-44)]],
        ['Cosmic', RUNE_ALTARS.cosmic, 27, [s(-84), s(112)]],
        ['Chaos', RUNE_ALTARS.chaos, 35, [s(118), s(84)]],
        ['Nature', RUNE_ALTARS.nature, 44, [s(-150), s(46)]],
        ['Law', RUNE_ALTARS.law, 54, [s(70), s(112)]]
    ];
    for (const [name, id, , [tx, tz]] of shrines) {
        const [ax, az] = findSite(`${name} shrine`, tx, tz, 5);
        // Magic: the shrine nearest town became the Frost spring; the rest are quiet old shrines
        if (name === 'Mind') sprop(ax - 1, az - 1, LOC.frostSpring, 0, 2, 2);
        else sprop(ax - 1, az - 1, id, 0, 3, 3);
        for (const [ox, oz] of [[-4, -4], [4, -4], [-4, 4], [4, 4]] as P[]) sprop(ax + ox, az + oz, srand() < 0.6 ? LM.pillar : LM.brokenPillar);
        if (name === 'Mind') poi('altar', ax, az, 'Frost spring');
        if (name === 'Nature') for (const [ox, oz] of [[-3, 0], [3, 1], [0, -3], [1, 4]] as P[]) sfolk(ax + ox, az + oz, NPC.chaosDruid); // herbs for Herblore
    }
}

// Thieving and Agility were cut in the skill overhaul, so the Brackenford market (its stalls and guard) and the
// three agility courses are no longer built. Their ground is still cleared and the 36 numbers the courses drew
// for their boulders are still drawn, so everything else on the island stays exactly where it was.
for (const [name, tx, tz] of [
    ['Thornby scramble', THORNBY[0] + 6, THORNBY[1] - 36],
    ['Cragmouth run', -22, 126],
    ["Wardens' gauntlet", 124, 122]
] as [string, number, number][]) {
    findSite(name, tx, tz, 10);
    for (let i = 0; i < 12; i++) sint(4);
}

// Mining and Smithing: sure veins of the ores the hills are short of
const vein = (dx: number, dz: number, ores: number[]) => {
    for (const id of ores) {
        for (let tries = 0; tries < 40; tries++) {
            const x = C + dx + sint(13) - 6;
            const z = C + dz + sint(13) - 6;
            if (!onRoad[x]?.[z] && townDist(x, z) > TOWN_R + 4 && putLoc(x, z, id, sint(4))) break;
        }
    }
};
vein(s(36), s(52), [LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.silver, LOC.silver]); // the Bracken diggings, north of Brackenford
vein(s(24), s(144), [LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.silver, LOC.silver, LOC.silver, LOC.gold, LOC.gold, LOC.gold, LOC.gold, LOC.coal, LOC.coal, LOC.coal, LOC.coal]); // Cragmouth mine
vein(s(140), s(118), [LOC.rune, LOC.rune, LOC.rune, LOC.rune, LOC.rune, LOC.adamant, LOC.adamant, LOC.adamant, LOC.coal, LOC.coal, LOC.coal, LOC.coal]); // the Keep's black seam

// Knights at Cragmouth, the wardens' camp on the way to the Keep, and dragons for their hides
vein(s(-70), s(-40), [LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.iron, LOC.coal, LOC.coal, LOC.coal]); // the farm quarry, between Thornby and Gullhaven

settle(s(14), s(130), NPC.knight, 4, 9);
{
    const [wx, wz] = findSite("wardens' camp", s(112), s(108), 5);
    sprop(wx, wz, LM.logpile);
    sprop(wx + 2, wz - 2, BLD.crate);
    sprop(wx - 2, wz + 2, BLD.barrel);
    for (const [ox, oz] of [[-3, 0], [3, 1], [0, 3]] as P[]) sfolk(wx + ox, wz + oz, NPC.warden);
    for (const [ox, oz] of [[1, -3], [-2, -2]] as P[]) sfolk(wx + ox, wz + oz, NPC.champion);
    poi('quest', wx, wz, "Wardens' camp");
}
settle(s(150), s(112), NPC.greenDragon, 3, 8);

// more storage chests by the mines and the fishing shore, so a full bag is never a long walk from storage
for (const [tx, tz] of [
    [36, 44], // the Bracken diggings
    [-70, -32], // the farm quarry
    [26, 136], // Cragmouth mine
    [8, -108] // Gullhaven bay's east shore
].map(([x, z]) => [s(x), s(z)]) as P[]) {
    const at = nearFree(tx, tz);
    if (!at) continue;
    putLoc(C + at[0], C + at[1], CHEST, sint(4));
    poi('chest', at[0], at[1], 'Storage chest');
}

// where the teleport spells land (worldgen/scripts/skills.rs2)
const teleAt = (dx: number, dz: number): P => nearFree(dx, dz) ?? [dx, dz];
const TELEPORTS: Record<string, P> = {
    brackenford: [BRACKENFORD[0] - 4, BRACKENFORD[1] - 3],
    gullhaven: [GULLHAVEN[0] + 2, GULLHAVEN[1] + 1],
    thornby: [THORNBY[0] + 2, THORNBY[1] + 2],
    cragmouth: teleAt(s(6), s(136)),
    fenmarsh: teleAt(s(110), s(-34)),
    keep: teleAt(s(146), s(130))
};

// ---- no roads: the island is wild. The old road lines stay free of trees, like trails worn by animals, and keep their bridges over the rivers.

// ---- soft path edges: the staircase edges of roads and lanes become diagonals, like hand-made paths.
// A path tile that sticks out (path on only two neighbouring sides) keeps the half towards them, and a
// grass tile in a path's inside corner gets the path's half. Shape 1 is the diagonal half tile; its
// rotation names the half that keeps the overlay (SW 0, NW 1, NE 2, SE 3).
const PATHS = new Set([`o${FLOOR.road}`, `o${FLOOR.pebbles}`]);
const pathEdges: [number, number, string][] = [];
const solid = (x: number, z: number) => !inBounds(x, z) || isWater(x, z) || isBridge[x][z] || roofed[x][z] || (!!overlay[x][z] && !PATHS.has(overlay[x][z]!));
for (let x = 1; x < N - 1; x++) {
    for (let z = 1; z < N - 1; z++) {
        if (isWater(x, z) || isBridge[x][z] || roofed[x][z]) continue;
        const here = overlay[x][z];
        if (here && !PATHS.has(here)) continue;
        // never touch a tile next to a building, a bridge or the water, so doorways and jetties stay square
        let nearSolid = false;
        for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) if (solid(x + ox, z + oz)) nearSolid = true;
        if (nearSolid) continue;
        const kind = here ?? [overlay[x][z + 1], overlay[x + 1][z], overlay[x][z - 1], overlay[x - 1][z]].find(o => o && PATHS.has(o));
        if (!kind) continue;
        const is = (dx: number, dz: number) => overlay[x + dx][z + dz] === kind;
        const n = is(0, 1);
        const e = is(1, 0);
        const s = is(0, -1);
        const w = is(-1, 0);
        if ([n, e, s, w].filter(Boolean).length !== 2) continue;
        let rot = -1;
        if (s && w && !n && !e) rot = 0;
        else if (n && w && !s && !e) rot = 1;
        else if (n && e && !s && !w) rot = 2;
        else if (s && e && !n && !w) rot = 3;
        if (rot < 0) continue;
        // filling an inside corner needs the diagonal tile between the two sides to be path as well
        if (!here && !is(rot === 0 || rot === 1 ? -1 : 1, rot === 0 || rot === 3 ? -1 : 1)) continue;
        if (!here && used[x][z]) continue;
        pathEdges.push([x, z, rot ? `${kind};1;${rot}` : `${kind};1`]);
    }
}
for (const [x, z, o] of pathEdges) overlay[x][z] = o;
// worn verges: the grass along a path is trodden muddy, and the client blends that into a soft edge
const verge: boolean[][] = Array.from({ length: N }, () => new Array(N).fill(false));
for (let x = 1; x < N - 1; x++) for (let z = 1; z < N - 1; z++) if (overlay[x][z] && PATHS.has(overlay[x][z]!.split(';')[0])) for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) verge[x + ox][z + oz] = true;

// ---- trees: clumped forests of a few species, better trees further out
const tierTree = (d: number, s: number) => {
    if (d > 0.82) return s > 0.6 ? LOC.magic : LOC.yew;
    if (d > 0.68) return s > 0.5 ? LOC.yew : LOC.maple;
    if (d > 0.5) return s > 0.55 ? LOC.maple : LOC.oak;
    if (d > 0.3) return s > 0.5 ? LOC.oak : LOC.tree;
    return s > 0.5 ? LOC.tree : LOC.tree2;
};
const DEAD_TREES = [LOC.dead, LOC.deadLarge, LOC.deadThin, LOC.deadTwisted];
const treeFor = (x: number, z: number) => {
    const b = biome(x, z);
    const region = regionAt(x, z);
    if (b === 'swamp' || region === 'fen') return rand() < 0.6 ? pick(DEAD_TREES) : LOC.sporeWillow;
    if (region === 'ash') return rand() < 0.6 ? LOC.charred : LOC.charredLarge;
    if (nearWater(x, z, 2, true) || (nearWater(x, z, 3) && dist(x, z) > 0.25 && rand() < 0.5)) return LOC.willow;
    // mostly the local species, sometimes the tier below
    const d = dist(x, z);
    const t = tierTree(rand() < 0.18 ? Math.max(0, d - 0.2) : d, speciesNoise(x, z));
    // the plain trees take the region's own look; the better trees (oak and up) stay, for woodcutting
    if (t === LOC.tree || t === LOC.tree2) {
        if (region === 'greyspine') return elev[x][z] > 0.4 ? pick([LOC.snowPine, LOC.snowPine2]) : rand() < 0.7 ? LOC.pine : LOC.bigPine;
        if (region === 'thornwood') return rand() < 0.75 ? (rand() < 0.6 ? LOC.pine : LOC.bigPine) : t;
    }
    if (region === 'thornwood' && (t === LOC.oak || t === LOC.maple) && rand() < 0.4) return LOC.bigPine;
    if (region === 'redwood') {
        // redwoods tower over red oaks and red trees; the grove keeps its better trees too
        const r = rand();
        if (t === LOC.tree || t === LOC.tree2) return r < 0.25 ? LOC.redwood : r < 0.5 ? LOC.redwoodYoung : LOC.redTree;
        if (t === LOC.oak) return r < 0.35 ? LOC.redwood : LOC.redOak;
        if (t === LOC.maple) return r < 0.7 ? LOC.redwood : t;
        return t;
    }
    if (region === 'birch' && (t === LOC.tree || t === LOC.tree2 || t === LOC.oak)) return rand() < 0.85 ? (rand() < 0.5 ? LOC.birch : LOC.birch2) : t;
    return t;
};
for (let x = 2; x < N - 3; x++) {
    for (let z = 2; z < N - 3; z++) {
        const b = biome(x, z);
        if (b === 'sea' || b === 'beach' || b === 'town' || b === 'mountain') continue;
        const f = forestDensity(x, z);
        let chance = 0.002 + f * f * 0.2;
        if (b === 'swamp') chance = 0.05;
        if (b === 'hills') chance *= 0.4;
        const region = regionAt(x, z);
        if (region === 'coast' && b !== 'forest') chance *= 0.35; // the coast is open and windswept
        if (region === 'redwood') chance = Math.max(chance, 0.035) * 1.6; // a dense grove
        if (region === 'birch') chance = Math.max(chance, 0.02) * 1.3;
        if (region === 'ash') chance *= 0.6;
        if (region === 'greyspine' && b === 'hills') chance *= 2; // pines climb the slopes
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
        const starter = townDist(x, z) > TOWN_R + 10 && townDist(x, z) < TOWN_R + 40 && rockNoise(x, z) > 0.68 && b !== 'forest' && !onRoad[x][z];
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
        const region = regionAt(x, z);
        if (region === 'thornwood' && (b === 'forest' || f > 0.3)) {
            // pine forest: fallen trunks, ferns, needles underfoot
            if (r < 0.005) putLoc(x, z, DECOR.fallenTree, Math.floor(rand() * 4));
            else if (r < 0.05) putLoc(x, z, pick(DECOR.ferns), Math.floor(rand() * 4));
            else if (r < 0.06) putLoc(x, z, pick(DECOR.mushrooms), Math.floor(rand() * 4));
            else if (r < 0.064) putLoc(x, z, DECOR.stump, Math.floor(rand() * 4));
            else if (r < 0.2) putGround(x, z, DECOR.pineNeedles);
        } else if (region === 'fen' && b !== 'beach') {
            // the Spore marsh: reeds by the water, giant mushrooms, glowing fungus and violet moss
            if (nearWater(x, z, 1) && r < 0.2) putLoc(x, z, DECOR.bullrushes, Math.floor(rand() * 4));
            else if (r < 0.004) putLoc(x, z, DECOR.vineTree, Math.floor(rand() * 4));
            else if (r < 0.011) putLoc(x, z, BIO.giantMushroom, Math.floor(rand() * 4));
            else if (r < 0.04) putLoc(x, z, BIO.glowFungus, Math.floor(rand() * 4));
            else if (r < 0.055) putLoc(x, z, pick(DECOR.fungus), Math.floor(rand() * 4));
            else if (r < 0.25) putGround(x, z, rand() < 0.6 ? BIO.violetGrass : pick(DECOR.swampGrass));
        } else if (region === 'redwood' && b !== 'beach' && b !== 'hills') {
            // the Redwood grove: red ferns and bushes, berry bushes, red grass everywhere
            if (r < 0.004) putLoc(x, z, BIO.berryBush, Math.floor(rand() * 4));
            else if (r < 0.007) putLoc(x, z, BIO.wildHerbs, Math.floor(rand() * 4));
            else if (r < 0.05) putLoc(x, z, pick(BIO.redFerns), Math.floor(rand() * 4));
            else if (r < 0.065) putLoc(x, z, BIO.redBush, Math.floor(rand() * 4));
            else if (r < 0.07) putLoc(x, z, DECOR.fallenTree, Math.floor(rand() * 4));
            else if (r < 0.3) putGround(x, z, BIO.redGrass);
        } else if (region === 'birch' && b !== 'beach') {
            // the Birch woods: golden ferns, wild onions and seedheads in the clearings
            if (r < 0.004) putLoc(x, z, BIO.wildOnions, Math.floor(rand() * 4));
            else if (r < 0.007) putLoc(x, z, BIO.seedheads, Math.floor(rand() * 4));
            else if (r < 0.04) putLoc(x, z, BIO.goldFern, Math.floor(rand() * 4));
            else if (r < 0.05) putLoc(x, z, pick(DECOR.flowers), Math.floor(rand() * 4));
            else if (r < 0.24) putGround(x, z, BIO.goldGrass);
        } else if (region === 'ash' && b !== 'beach') {
            // the Ash fields: grey grass, stones and the odd boulder
            if (r < 0.01) putLoc(x, z, pick(DECOR.boulders), Math.floor(rand() * 4));
            else if (r < 0.05) putGround(x, z, pick(DECOR.stones));
            else if (r < 0.2) putGround(x, z, BIO.ashGrass);
        } else if (region === 'greyspine' && elev[x][z] > 0.45 && b !== 'beach') {
            // snow lying on the high ground, thicker the higher you go
            if (r < 0.01) putLoc(x, z, pick(DECOR.boulders), Math.floor(rand() * 4));
            else if (r < (elev[x][z] > 0.55 ? 0.45 : 0.2)) putGround(x, z, pick(DECOR.snow));
        } else if (region === 'coast' && b === 'grass') {
            // heather moor above the beaches
            if (heathNoise(x, z) > 0.5 && r < 0.12) putLoc(x, z, pick(DECOR.heather), Math.floor(rand() * 4));
            else if (r < 0.1) putGround(x, z, pick(DECOR.grass));
        } else if (b === 'forest' || f > 0.3) {
            if (r < 0.002) putLoc(x, z, rand() < 0.6 ? BIO.berryBush : BIO.wildHerbs, Math.floor(rand() * 4));
            else if (r < 0.03) putLoc(x, z, pick(DECOR.ferns), Math.floor(rand() * 4));
            else if (r < 0.045) putLoc(x, z, pick(DECOR.bushes), Math.floor(rand() * 4));
            else if (r < 0.055) putLoc(x, z, pick(DECOR.mushrooms), Math.floor(rand() * 4));
            else if (r < 0.06) putLoc(x, z, DECOR.stump, Math.floor(rand() * 4));
            else if (r < 0.12) putGround(x, z, pick(DECOR.grass));
        } else if (b === 'grass') {
            if (r < 0.0015) putLoc(x, z, rand() < 0.5 ? BIO.wildOnions : BIO.seedheads, Math.floor(rand() * 4));
            else if (flowerNoise(x, z) > 0.68 && r < 0.12) putLoc(x, z, pick(DECOR.flowers), Math.floor(rand() * 4));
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
            // shells and the odd stone along the tideline, a log washed up now and then, beach grass at the top
            const d = coastD[x][z];
            if (d <= 3 && r < 0.004) putLoc(x, z, DECOR.driftwood, Math.floor(rand() * 4));
            else if (d <= 3 && r < 0.035) putGround(x, z, pick(DECOR.shells));
            else if (r < 0.05) putGround(x, z, pick(DECOR.stones));
            else if (d >= beachW(x, z) - 2 && r < 0.2) putGround(x, z, pick(DECOR.grass));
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
        return pick([NPC.sheep, NPC.sheep, NPC.chicken, NPC.cow, NPC.giantrat]); // wild sheep, hens and cattle near the camps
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
    if (b === 'sea' || b === 'town' || townDist(x, z) < TOWN_R + 6 || onRoad[x][z]) continue;
    const id = creatureFor(x, z);
    // farm animals come in small groups
    const group = id === NPC.chicken || id === NPC.cow || id === NPC.sheep ? 3 : 1;
    for (let g = 0; g < group; g++) putNpc(x + g, z + ((g * 2) % 3), id);
}

// a few starter items on the ground near the well
// a few starter items on Brackenford green
objs.push({ x: C + BRACKENFORD[0] - 5, z: C + BRACKENFORD[1] - 6, id: 1351, count: 1 }); // bronze axe
objs.push({ x: C + BRACKENFORD[0] - 12, z: C + BRACKENFORD[1] - 1, id: 1265, count: 1 }); // bronze pickaxe

// ---- Driftwood Cove, where you start: a real lie of the land instead of a flat lawn. The ground rolls everywhere,
// a big round hill rises in the west with a spring on its flank, a crag of bare rock stands in the east, a low
// escarpment runs north of the camp, and the pond sits in a dell. The clearing round the hearth stays level, and it
// all fades out towards the sea and the cove's border.
const COVE = AREAS.findIndex(a => a.id === 'cove');
const HEARTH: P = [C + BRACKENFORD[0], C + BRACKENFORD[1]];
// distance from the hearth in "clearing" units (1 = the edge of the trodden earth)
const clearingD = (x: number, z: number) => Math.hypot((x - HEARTH[0]) / 9, (z - HEARTH[1] - 0.5) / 5.5);
// the set pieces, in tiles from the hearth (+x east, +z north)
const COVE_HILL = { at: [-25, 3] as P, r: 12, h: 52 };
const COVE_CRAG = { at: [23, 6] as P, r: 8, h: 72 };
const COVE_POND: P = [-15, -11];
const COVE_SPRING: P = [-21, 0];
const COVE_FALL: P = [23, -2]; // the plunge pool below the crag's waterfall
const relief: number[][] = Array.from({ length: N }, () => Array(N).fill(0));
{
    const knolls = fbm(SEED + 601, 3, 11);
    const rough = fbm(SEED + 606, 2, 3);
    const inside = (x: number, z: number) => (inBounds(x, z) && areaOf[x][z] === COVE && !isWater(x, z) && !borderKind[x][z] ? 1 : 0);
    const R = 4;
    for (let x = 0; x < N; x++)
        for (let z = 0; z < N; z++) {
            if (!inside(x, z)) continue;
            let sum = 0;
            for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) sum += inside(x + dx, z + dz);
            const w = smoothstep(0.55, 0.95, sum / (2 * R + 1) ** 2) * smoothstep(1, 1.6, clearingD(x, z)) * smoothstep(2, 8, coastD[x][z]);
            if (w <= 0) continue;
            const dx = x - HEARTH[0];
            const dz = z - HEARTH[1];
            let h = (knolls(x, z) - 0.45) * 2 * 30;
            // the hill: a broad dome
            h += COVE_HILL.h * smoothstep(COVE_HILL.r, 0, Math.hypot(dx - COVE_HILL.at[0], dz - COVE_HILL.at[1]));
            // the crag: steep, ragged sides round an uneven top (the steep faces turn to bare rock, under() below)
            const cd = Math.hypot(dx - COVE_CRAG.at[0], (dz - COVE_CRAG.at[1]) * 1.3) * (1 + (rough(x, z) - 0.5) * 0.5);
            h += COVE_CRAG.h * smoothstep(COVE_CRAG.r, COVE_CRAG.r - 2.5, cd) * (0.75 + rough(x * 2, z * 2) * 0.5) + 14 * smoothstep(COVE_CRAG.r + 5, COVE_CRAG.r, cd);
            // the escarpment: the ground north of a wavy line stands higher, dropping over a tile or two
            const edge = 13 + 3 * Math.sin(dx / 5) + 1.5 * Math.sin(dx / 2.3);
            h += 20 * smoothstep(edge - 0.6, edge + 1.4, dz) * smoothstep(-22, -14, dx) * smoothstep(16, 9, dx);
            // the dell round the pond
            h -= 16 * smoothstep(9, 2, Math.hypot(dx - COVE_POND[0], dz - COVE_POND[1]));
            relief[x][z] = Math.round(h * w);
        }
}

// ---------------------------------------------------------------- tiles
const TOWN_H = Math.round(8 + 0.22 * 70);
const rawHeight = (x: number, z: number) => Math.max(4, Math.round(8 + elev[x][z] * 70 + (bumpNoise(x, z) - 0.5) * 7));
const landHeight = (x: number, z: number) => {
    if (biome(x, z) === 'town') return TOWN_H + relief[x][z]; // flat round the hearth, so the camp sits level
    // landmark sites are levelled to their middle, blending back into the land at the edge
    for (const s of flatSites) {
        const d = Math.hypot(x - s.x, z - s.z);
        if (d <= s.r + 3) {
            const k = smoothstep(s.r + 3, s.r - 1, d);
            return Math.round(rawHeight(s.x, s.z) * k + rawHeight(x, z) * (1 - k));
        }
    }
    return rawHeight(x, z) + relief[x][z];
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
// the shore sits just above the sea (height 1), so the water meets it flat instead of climbing a bank
const SHORE_H = 2;
const shoreHeight = (x: number, z: number) => {
    const h = landHeight(x, z);
    if (!shoreTile(x, z)) return h;
    const ramp = smoothstep(0, beachW(x, z) + 6, coastD[x][z] - 1); // flat at the water, rising into the land behind
    return Math.round(SHORE_H + (h - SHORE_H) * ramp);
};
const height = (x: number, z: number) => {
    if (planked(x, z)) return fresh[x][z] ? freshLevel[x][z] + 4 : 9; // level with the banks (a sea jetty sits just above the waves)
    if (fresh[x][z]) return freshLevel[x][z];
    if (elev[x][z] < 0) return 1;
    return shoreHeight(x, z);
};
// how steep the ground is at a tile: the biggest height step to a dry neighbour (cliff faces turn to rock)
const slope: number[][] = Array.from({ length: N }, () => Array(N).fill(0));
{
    const hs: number[][] = Array.from({ length: N }, (_, x) => Array.from({ length: N }, (_, z) => height(x, z)));
    for (let x = 1; x < N - 1; x++) {
        for (let z = 1; z < N - 1; z++) {
            if (isWater(x, z)) continue;
            let m = 0;
            for (const [a, b] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1]
            ])
                m = Math.max(m, Math.abs(hs[x + a][z + b] - hs[x][z]));
            slope[x][z] = m;
        }
    }
}
const capwoodFloor = new Map<number, number>(); // the Capwood's moss (below)
const ringWall = new Set<number>(); // the Wyrm's Ring: tiles between its mushrooms that can't be walked
const wenmoorMulti: P[] = []; // tiles where several things can fight you at once (multiway.csv)
const under = (x: number, z: number) => {
    const camp = campFloor.get(x * N + z) ?? capwoodFloor.get(x * N + z);
    if (camp !== undefined) return camp;
    // the cove's high ground is a paler green and the dell lush; steep faces fall through to bare rock below
    if (areaOf[x][z] === COVE && !isWater(x, z) && slope[x][z] < 8 && !nearWater(x, z, 1)) {
        if (relief[x][z] >= 34) return UNDER.meadow2;
        if (relief[x][z] <= -8) return UNDER.grass;
    }
    const b = biome(x, z);
    const p = patchNoise(x, z);
    const m = moist[x][z];
    if (b !== 'sea' && b !== 'town' && !onRoad[x][z] && !verge[x][z]) {
        // cliff faces and steep slopes are bare rock
        if (slope[x][z] >= 8) return p > 0.5 ? UNDER.cliffrock : UNDER.cliffdark;
        // the foot of a sea cliff: a strip of shingle
        if (coastD[x][z] <= 2 && coastKind(x, z) === 'cliff') return UNDER.shingle;
        // the fen runs out into mudflats
        if (shoreTile(x, z) && coastKind(x, z) === 'mudflat' && coastD[x][z] <= beachW(x, z)) return coastD[x][z] <= 2 || p < 0.4 ? UNDER.mudflat : UNDER.swamp;
        // river banks: a little shingle and wet ground right at the water
        if (coastD[x][z] > 2 && nearWater(x, z, 1, true)) return p > 0.45 ? UNDER.shingle : UNDER.wetsand;
    }
    if (field[x][z]) return UNDER.fieldsoil;
    if (b !== 'sea' && b !== 'town' && b !== 'beach' && !verge[x][z]) {
        const region = regionAt(x, z);
        if (region === 'greyspine' && elev[x][z] > 0.58) return p > 0.3 ? UNDER.snow : UNDER.cliffrock; // snowfields on the peaks
        if (region === 'redwood' && b !== 'hills') return b === 'forest' || forestDensity(x, z) > 0.3 ? (p > 0.6 ? UNDER.redfloor : UNDER.redgrass2) : p > 0.5 ? UNDER.redgrass : UNDER.redgrass2;
        if (region === 'birch') return p > 0.55 ? UNDER.goldgrass : UNDER.goldgrass2;
        if (region === 'ash' && b !== 'mountain') return p > 0.5 ? UNDER.ash : UNDER.ash2;
        if (region === 'fen' && b === 'swamp') return p > 0.5 ? UNDER.sporemoss : p < 0.3 ? UNDER.mud2 : UNDER.sporemoss2;
        if (region === 'thornwood' && (b === 'forest' || forestDensity(x, z) > 0.3)) return p > 0.7 ? UNDER.forestfloor : p < 0.25 ? UNDER.grass : UNDER.pinefloor;
        if (region === 'coast' && b === 'grass') return heathNoise(x, z) > 0.5 ? UNDER.heath : p > 0.5 ? UNDER.meadow2 : UNDER.meadow;
    }
    switch (b) {
        case 'sea':
            return fresh[x][z] ? UNDER.mud : UNDER.seabed;
        case 'beach': {
            // wet sand at the waterline, pale dry sand above it, then dune grass into the meadow
            const d = coastD[x][z];
            const w = beachW(x, z);
            if (coastKind(x, z) === 'shingle') return d >= w - 1 ? UNDER.dunegrass : UNDER.shingle;
            if (d <= 1) return UNDER.wetsand;
            if (d >= w) return UNDER.dunegrass;
            return UNDER.drysand;
        }
        case 'swamp':
            return p > 0.55 ? UNDER.swamp2 : p < 0.35 ? UNDER.mud2 : UNDER.swamp;
        case 'mountain':
            return elev[x][z] > 0.75 || p > 0.6 ? UNDER.cliffdark : UNDER.cliffrock;
        case 'hills':
            // upland grass with rocky patches
            if (verge[x][z]) return UNDER.muddygrass;
            return p > 0.68 ? UNDER.cliffrock : p < 0.3 ? UNDER.meadow2 : m > 0.6 ? UNDER.muddygrass : UNDER.meadow;
        case 'forest':
            // a dark forest floor, with patches of grass and bare earth
            return p > 0.74 ? UNDER.mud : p < 0.3 ? UNDER.grass : UNDER.forestfloor;
        default: // meadows, and the villages, which sit in the meadow rather than on a patch of their own
            if (verge[x][z]) return p > 0.5 ? UNDER.muddygrass : UNDER.grass;
            // meadows: soft patches of different greens; the browner grasses only where it's wet
            if (p > 0.7) return m > 0.55 ? UNDER.muddygrass : UNDER.meadow2;
            if (p < 0.22) return UNDER.lightgrass;
            return m > 0.6 ? UNDER.grass : UNDER.meadow;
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

// ---- skills: fishing spots you can stand next to, and enough of every kind
// A spot is only any use from a tile you can walk on beside it. Spots without one are dropped, and
// each kind is topped up: nets and bait by Gullhaven, cages and harpoons further along the coast,
// big nets and sharks off the dangerous shores.
{
    const walkable = (x: number, z: number) => inBounds(x, z) && (isBridge[x][z] || (!isWater(x, z) && !used[x][z] && !shoreShape(x, z)));
    const fishable = (x: number, z: number) => isWater(x, z) && !isBridge[x][z] && (walkable(x + 1, z) || walkable(x - 1, z) || walkable(x, z + 1) || walkable(x, z - 1));
    for (let i = npcs.length - 1; i >= 0; i--) if (FISH.includes(npcs[i].id) && !fishable(npcs[i].x, npcs[i].z)) npcs.splice(i, 1);
    const shores: P[] = [];
    for (let x = 2; x < N - 2; x++) for (let z = 2; z < N - 2; z++) if (!fresh[x][z] && fishable(x, z) && !npcs.some(n => n.x === x && n.z === z)) shores.push([x, z]);
    // add up to `count` spots of a kind where `where` holds, spread out
    const stock = (id: number, count: number, gap: number, where: (x: number, z: number) => boolean) => {
        const placed: P[] = npcs.filter(n => n.id === id && where(n.x, n.z)).map(n => [n.x, n.z]);
        const pool = shores.filter(([x, z]) => where(x, z));
        while (placed.length < count && pool.length) {
            const [x, z] = pool.splice(sint(pool.length), 1)[0];
            if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < gap) || npcs.some(n => n.x === x && n.z === z)) continue;
            npcs.push({ x, z, id });
            placed.push([x, z]);
        }
    };
    const gull = (x: number, z: number) => Math.hypot(x - C - GULLHAVEN[0], z - C - GULLHAVEN[1]);
    stock(NPC.saltfish, 5, 6, (x, z) => gull(x, z) < 45);
    stock(NPC.saltfish, 14, 20, () => true);
    stock(NPC.rarefish, 2, 8, (x, z) => gull(x, z) < 70 && gull(x, z) > 30);
    stock(NPC.rarefish, 9, 24, (x, z) => dist(x, z) > 0.3);
    stock(NPC.deepfish, 7, 24, (x, z) => dist(x, z) > 0.55);
}

const plotAt: P[] = [];
// Farming: four plots on a patch of tilled ground outside Thornby, and Wren who sells the seeds
// (worldgen/scripts/farming.rs2). Placed last so nothing else on the island moves.
{
    const [px, pz] = findSite('Thornby farm', THORNBY[0] - 4, THORNBY[1] + 16, 4);
    for (const ox of [-5, -2, 1, 4]) {
        for (let tx = 0; tx < 2; tx++) for (let tz = 0; tz < 2; tz++) pave(px + ox + tx, pz - 1 + tz, FLOOR.road); // tilled earth
        sprop(px + ox, pz - 1, LOC.plot, 0, 2, 2);
        plotAt.push([px + ox, pz - 1]);
    }
    sfolk(px, pz + 3, NPC.wren);
    poi('farm', px, pz, 'Thornby farm');
}

// ---- rare spots: places where a golden tree, an ancient oak or a gem rock can turn up for a while (src/engine/RareSpots.ts
// moves them about). Picked last, with their own random numbers, so nothing else on the island moves.
{
    const rr = rng(SEED ^ 0x7a2e);
    const want: { kind: string; size: number; ok: (x: number, z: number) => boolean }[] = [
        { kind: 'golden_tree', size: 3, ok: (x, z) => biome(x, z) === 'forest' || forestDensity(x, z) > 0.25 },
        { kind: 'ancient_oak', size: 3, ok: (x, z) => biome(x, z) === 'grass' && dist(x, z) < 0.6 },
        { kind: 'gem_rock', size: 1, ok: (x, z) => biome(x, z) === 'hills' || biome(x, z) === 'mountain' }
    ];
    const spots: Record<string, [number, number][]> = {};
    for (const w of want) {
        const list: [number, number][] = [];
        for (let tries = 0; tries < 20000 && list.length < 12; tries++) {
            const x = 8 + Math.floor(rr() * (N - 16));
            const z = 8 + Math.floor(rr() * (N - 16));
            if (townDist(x, z) < TOWN_R + 12 || !w.ok(x, z)) continue;
            let clear = true;
            for (let dx = -1; dx <= w.size && clear; dx++) for (let dz = -1; dz <= w.size && clear; dz++) if (!free(x + dx, z + dz) || onRoad[x + dx][z + dz]) clear = false;
            if (!clear || list.some(([lx, lz]) => Math.hypot(lx - x - ORIGIN_MX * 64, lz - z - ORIGIN_MZ * 64) < 30)) continue;
            take(x, z, w.size, 1);
            list.push([ORIGIN_MX * 64 + x, ORIGIN_MZ * 64 + z]);
        }
        spots[w.kind] = list;
    }
    fs.writeFileSync(
        'src/engine/RareSpotsData.ts',
        `/* eslint-disable quotes */\n// written by tools/worldgen/Generate.ts (seed ${SEED}): where each rare spot can appear (absolute tile coords)\nexport const RARE_SPOTS: Record<string, [number, number][]> = ${JSON.stringify(spots)};\n`
    );
    console.log('rare spots:', Object.entries(spots).map(([k, v]) => `${k} ${v.length}`).join(', '));
}

// ---- XP balance (2026-12): one more coal and mithril vein, on Stonering Hill's quiet east side.
// Coal and mithril were too scarce (and too near monsters) to train on. Placed last, with its own
// random numbers, so nothing else on the island moves.
{
    const vrand = rng(SEED ^ 0xc0a1);
    const vint = (n: number) => Math.floor(vrand() * n);
    const ores = [LOC.coal, LOC.coal, LOC.coal, LOC.coal, LOC.coal, LOC.coal, LOC.mithril, LOC.mithril, LOC.mithril, LOC.mithril, LOC.mithril];
    let placed = 0;
    for (const id of ores) {
        for (let tries = 0; tries < 60; tries++) {
            const x = C + s(-46) + vint(15) - 7;
            const z = C + s(30) + vint(15) - 7;
            if (inBounds(x, z) && !isWater(x, z) && !onRoad[x]?.[z] && townDist(x, z) > TOWN_R + 4 && putLoc(x, z, id, vint(4))) {
                placed++;
                break;
            }
        }
    }
    console.log(`Stonering vein: ${placed}/${ores.length} rocks`);
}

// ---- island project: the footbridge out to the lonely islet (src/engine/Island.ts builds it).
// The shortest straight two-tile line of water from the islet to the main island. Until the footbridge is built it
// stays open water with a few posts standing in it (blocked by the world, not the map, so the game client can walk it
// later); building it lays plank decking on these tiles and makes them walkable. The islet gets a storage chest, yews and rich rocks. Placed last, with its own random numbers, so
// nothing else on the island moves.
const footbridge: P[] = [];
let footbridgeData: object = { tiles: [], islet: [0, 0], landing: [0, 0], alongX: false };
{
    const frand = rng(SEED ^ 0xb21d);
    const fint = (n: number) => Math.floor(frand() * n);
    const [ix, iz] = [C + LOBES[6][0], C + LOBES[6][1]];
    // the islet: every dry tile joined to its centre
    const islet = new Set<number>();
    const key = (x: number, z: number) => x * N + z;
    const land = (x: number, z: number) => inBounds(x, z) && !isWater(x, z) && !shoreShape(x, z);
    const todo: P[] = [[ix, iz]];
    while (todo.length) {
        const [x, z] = todo.pop()!;
        if (!land(x, z) || islet.has(key(x, z))) continue;
        islet.add(key(x, z));
        todo.push([x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]);
    }
    // try each direction and sideways offset: walk out from the islet over the water to the main island
    let best: { tiles: P[]; ends: P[]; dir: P } | null = null;
    for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1]
    ] as P[]) {
        for (let off = -6; off <= 6; off++) {
            const lanes = [off, off + 1].map(o => [ix + (dz !== 0 ? o : 0), iz + (dx !== 0 ? o : 0)] as P);
            const runs = lanes.map(([sx, sz]) => {
                let x = sx;
                let z = sz;
                while (islet.has(key(x, z))) [x, z] = [x + dx, z + dz];
                if (!islet.has(key(x - dx, z - dz))) return null; // this lane misses the islet
                const tiles: P[] = [];
                while (inBounds(x, z) && !land(x, z)) {
                    tiles.push([x, z]);
                    [x, z] = [x + dx, z + dz];
                }
                return inBounds(x, z) && !islet.has(key(x, z)) ? { tiles, end: [x, z] as P, start: [tiles[0][0] - dx, tiles[0][1] - dz] as P } : null;
            });
            if (runs.some(r => !r)) continue;
            const tiles = runs.flatMap(r => r!.tiles);
            if (best && best.tiles.length <= tiles.length) continue;
            best = { tiles, ends: runs.flatMap(r => [r!.start, r!.end]), dir: [dx, dz] };
        }
    }
    if (best) {
        for (const t of best.tiles) footbridge.push(t);
        const on = new Set([...best.tiles, ...best.ends].map(([x, z]) => key(x, z)));
        // nothing may stand on the footbridge or its landings: no fishing spots, trees or rocks
        for (let i = npcs.length - 1; i >= 0; i--) if (on.has(key(npcs[i].x, npcs[i].z))) npcs.splice(i, 1);
        for (let i = locs.length - 1; i >= 0; i--) {
            const l = locs[i];
            const s = SIZE[l.id] ?? 1;
            for (let a = 0; a < s; a++) for (let b = 0; b < s; b++) if (on.has(key(l.x + a, l.z + b)) && locs[i] === l) locs.splice(i, 1);
        }
        for (const [x, z] of [...best.tiles, ...best.ends]) used[x][z] = true;
        // wooden piles standing in the water along both sides, every few tiles: where the footbridge will go
        const [dx, dz] = best.dir;
        const side: P = [Math.abs(dz), Math.abs(dx)];
        const lane0 = best.tiles.filter(([x, z]) => (dz !== 0 ? x : z) === (dz !== 0 ? best!.ends[0][0] : best!.ends[0][1]));
        for (let i = 1; i < lane0.length - 1; i += 4) {
            const [x, z] = lane0[i];
            locs.push({ x: x - side[0], z: z - side[1], id: BRIDGE.pile, shape: 10, angle: 0 });
            locs.push({ x: x + 2 * side[0], z: z + 2 * side[1], id: BRIDGE.pile, shape: 10, angle: 0 });
        }
        // a pile of timber on the main island's shore where it will start (worldgen/configs/projects.loc)
        const site: P = [best.ends[1][0] + dx * 2 - side[0] * 2, best.ends[1][1] + dz * 2 - side[1] * 2];
        if (inBounds(...site) && land(...site)) {
            for (let i = locs.length - 1; i >= 0; i--) if (locs[i].x === site[0] && locs[i].z === site[1]) locs.splice(i, 1);
            take(site[0], site[1]);
            locs.push({ x: site[0], z: site[1], id: 3433, shape: 10, angle: 0 });
        }
        // the islet: a storage chest by the landing, yews and rich rocks
        const [lx, lz] = best.ends[0];
        const near = (r: number): P | null => {
            for (let tries = 0; tries < 200; tries++) {
                const x = ix + fint(2 * r + 1) - r;
                const z = iz + fint(2 * r + 1) - r;
                if (islet.has(key(x, z)) && free(x, z, 1) && Math.hypot(x - lx, z - lz) > 3) return [x, z];
            }
            return null;
        };
        const chestAt: P = [lx - dx * 2 + side[0] * 2, lz - dz * 2 + side[1] * 2];
        if (islet.has(key(...chestAt)) && free(...chestAt)) {
            take(chestAt[0], chestAt[1]);
            locs.push({ x: chestAt[0], z: chestAt[1], id: CHEST, shape: 10, angle: 0 });
            poi('chest', chestAt[0] - C, chestAt[1] - C, 'Storage chest');
        }
        let placed = 0;
        for (const id of [LOC.yew, LOC.yew, LOC.yew, LOC.magic, LOC.gold, LOC.gold, LOC.mithril, LOC.mithril, LOC.adamant, LOC.coal, LOC.coal]) {
            for (let tries = 0; tries < 30; tries++) {
                const at = near(9);
                if (at && putLoc(at[0], at[1], id, fint(4), 1)) {
                    placed++;
                    break;
                }
            }
        }
        poi('trees', ix - C, iz - C + 2, 'Trees: yew, magic');
        poi('mine', ix - C + 3, iz - C - 2, 'Rocks: coal, gold, mithril, adamant');
        landmarkLabels.push({ x: ix, z: iz + 14, name: 'Saltwind islet' });
        footbridgeData = { tiles: best.tiles.map(([x, z]) => [ORIGIN_MX * 64 + x, ORIGIN_MZ * 64 + z]), islet: [ORIGIN_MX * 64 + ix, ORIGIN_MZ * 64 + iz], landing: [ORIGIN_MX * 64 + best.ends[1][0], ORIGIN_MZ * 64 + best.ends[1][1]], alongX: dx !== 0 };
        console.log(`footbridge: ${best.tiles.length} tiles, islet ${islet.size} tiles, ${placed} spots`);
    } else {
        console.log('footbridge: no straight line found');
    }
}

const footbridgeAt0 = new Set(footbridge.map(([x, z]) => x * N + z));
const FOOTBRIDGE_TOP = 5; // the footbridge deck's height (the sea is at 1)

// ---- raised bridges. A bridge deck lives on the level above (level 1, flagged as a bridge), so it floats over the
// water with the river still running underneath, the way the old game did its bridges. `upper` holds those level-1
// tiles: the deck (planks, or nothing for the footbridge until it's built) and, around it, just the heights its
// corners need. Each river bridge arches a little over the middle, has a railing on both sides and stands on piles;
// tall posts mark where it meets the banks. Placed last so nothing else on the island moves; anything left on the
// water under a bridge (lily pads, fishing spots) is cleared off.
const upper = new Map<number, string>(); // x * N + z -> the level-1 tile's map data
// the ground's height at a tile corner, as the map writes it (shore corners are clamped to 5)
const groundH = (x: number, z: number) => (shoreShape(x, z) ? Math.min(height(x, z), 5) : height(x, z));
// a deck over the rectangle of tiles us x lanes (u along the bridge), at absolute height top(u) for corner u
const raise = (at: (u: number, lane: number) => P, a: number, b: number, l0: number, top: (u: number) => number, floor: string) => {
    for (let u = a; u <= b + 1; u++) {
        for (let lane = l0; lane <= l0 + 3; lane++) {
            const [x, z] = at(u, lane);
            if (!inBounds(x, z)) continue;
            const h = `h${Math.max(0, Math.round(top(u) - groundH(x, z)))}`;
            const onDeck = u <= b && lane <= l0 + 2;
            if (onDeck) upper.set(x * N + z, `${h}${floor} f2`);
            else if (!upper.has(x * N + z)) upper.set(x * N + z, h);
        }
    }
};
{
    // railings with a pile reaching down into the water, by how far the deck is above it (wm_bridge_railpile_<n>)
    const PILES: [number, number][] = [
        [32, 3437],
        [48, 3438],
        [64, 3439],
        [80, 3440],
        [96, 3441]
    ];
    let rails = 0;
    // the whole rectangle is deck, so the ends are square; clear off what was on the water there
    for (const sp of spans) for (let u = sp.a; u <= sp.b; u++) for (const lane of sp.lanes) deck[sp.alongX ? u : lane][sp.alongX ? lane : u] = true;
    for (let i = locs.length - 1; i >= 0; i--) if (deck[locs[i].x][locs[i].z]) locs.splice(i, 1);
    for (let i = npcs.length - 1; i >= 0; i--) if (deck[npcs[i].x][npcs[i].z]) npcs.splice(i, 1);
    for (const sp of spans) {
        const at = (u: number, lane: number): P => (sp.alongX ? [u, lane] : [lane, u]);
        const l0 = sp.lanes[0];
        const mid = sp.lanes[1];
        const hA = groundH(...at(sp.a - 1, mid));
        const hB = groundH(...at(sp.b + 1, mid));
        const len = sp.b + 1 - sp.a;
        const rise = Math.min(6, 2 + len / 2);
        const top = (u: number) => {
            const t = (u - sp.a) / len;
            return hA + (hB - hA) * t + rise * Math.sin(Math.PI * t) + 1;
        };
        raise(at, sp.a, sp.b, l0, top, ` o${FLOOR.bridge}`);
        for (const [k, lane] of [sp.lanes[0], sp.lanes[2]].entries()) {
            // the model's rail is on its +x side: face it outwards
            const angle = sp.alongX ? (k === 0 ? 1 : 3) : k === 0 ? 2 : 0;
            for (let u = sp.a; u <= sp.b; u++) {
                const [x, z] = at(u, lane);
                rails++;
                // every other railing stands on a pile in the water
                if (((u - sp.a) % 2 === 1 || u === sp.b) && fresh[x][z]) {
                    const gap = ((top(u) + top(u + 1)) / 2 - groundH(x, z)) * 8;
                    const pile = PILES.reduce((best, p) => (Math.abs(p[0] - gap) < Math.abs(best[0] - gap) ? p : best));
                    locs.push({ x, z, id: pile[1], shape: 10, angle, level: 1 });
                } else locs.push({ x, z, id: BRIDGE.rail, shape: 10, angle, level: 1 });
            }
            for (const u of [sp.a - 1, sp.b + 1]) {
                const [x, z] = at(u, lane);
                if (!inBounds(x, z) || isWater(x, z)) continue;
                for (let i = locs.length - 1; i >= 0; i--) if (locs[i].x === x && locs[i].z === z && locs[i].shape === 10) locs.splice(i, 1);
                used[x][z] = true;
                locs.push({ x, z, id: BRIDGE.post, shape: 10, angle: 0 });
            }
        }
    }
    // the footbridge: a flat deck a little above the sea, invisible until it's built (Island.ts lays the planks)
    if (footbridge.length) {
        const xs = footbridge.map(([x]) => x);
        const zs = footbridge.map(([, z]) => z);
        const alongX = new Set(zs).size <= 2;
        const at = (u: number, lane: number): P => (alongX ? [u, lane] : [lane, u]);
        const us = alongX ? xs : zs;
        const l0 = Math.min(...(alongX ? zs : xs));
        // two lanes wide: the third lane of raise() is left as plain heights
        const a = Math.min(...us);
        const b = Math.max(...us);
        for (let u = a; u <= b + 1; u++) {
            for (let lane = l0; lane <= l0 + 2; lane++) {
                const [x, z] = at(u, lane);
                const h = `h${Math.max(0, Math.round(FOOTBRIDGE_TOP - groundH(x, z)))}`;
                upper.set(x * N + z, u <= b && lane <= l0 + 1 && footbridgeAt0.has(x * N + z) ? `${h} f2` : h);
            }
        }
    }
    console.log(`bridges: ${spans.length} raised, ${rails} railings`);
}

const footbridgeAt = footbridgeAt0;

// ---- every area gets a storage chest you can reach (not one stuck in a border), and the cove has fish to net
{
    for (let i = locs.length - 1; i >= 0; i--) {
        const l = locs[i];
        if (l.id !== CHEST || !borderKind[l.x][l.z]) continue;
        locs.splice(i, 1);
        const at = pois.findIndex(q => q.x === l.x && q.z === l.z);
        if (at >= 0) pois.splice(at, 1);
    }
    AREAS.forEach((a, i) => {
        if (pois.some(q => (q.kind === 'bank' || q.kind === 'chest') && areaOf[q.x]?.[q.z] === i)) return;
        const spot = findSpot(a.at[0], a.at[1], 40, 1, 1, (x, z) => areaOf[x][z] === i && !borderKind[x][z] && !fresh[x][z]);
        if (!spot) return console.log(`no chest spot in ${a.name}`);
        scatter(spot[0], spot[1], CHEST, 0);
        poi('chest', spot[0], spot[1], 'Storage chest');
    });
    const cove = AREAS.findIndex(a => a.id === 'cove');
    const shore: P[] = [];
    for (let x = 1; x < N - 1; x++)
        for (let z = 1; z < N - 1; z++)
            if (sea(x, z) && !footbridgeAt.has(x * N + z) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oz]) => areaOf[x + ox][z + oz] === cove && !isWater(x + ox, z + oz) && !borderKind[x + ox][z + oz] && !used[x + ox][z + oz]))
                shore.push([x, z]);
    const camp: P = [C + BRACKENFORD[0], C + BRACKENFORD[1]];
    shore.sort((p, q) => Math.hypot(p[0] - camp[0], p[1] - camp[1]) - Math.hypot(q[0] - camp[0], q[1] - camp[1]));
    const netSpots: P[] = [];
    for (const t of shore) {
        if (netSpots.length >= 3) break;
        if (netSpots.some(o => Math.hypot(o[0] - t[0], o[1] - t[1]) < 5) || npcs.some(n => n.x === t[0] && n.z === t[1])) continue;
        netSpots.push(t);
        npcs.push({ x: t[0], z: t[1], id: NPC.saltfish });
    }
}

// ---- the borders' own scenery, and what blocks each gate until its project is built
// Ridges are boulders and stones on raised rock, thorn hedges are thick bushes. The map marks every border tile
// blocked except the gates: the world blocks those until they're built (Island.ts), then takes the obstacle away
// (or lays a bridge over the water), so the game client can walk them.
type Blocker = { id: number; x: number; z: number; shape: number; angle: number };
const gateData: { area: number; obstacle: Obstacle; tiles: P[]; blockers: Blocker[]; deck: P[]; alongX: boolean }[] = [];
{
    const brand = rng(SEED ^ 0x9a7e);
    const bpick = <T>(list: T[]) => list[Math.floor(brand() * list.length)];
    const ang = () => Math.floor(brand() * 4);
    for (let x = 1; x < N - 1; x++) {
        for (let z = 1; z < N - 1; z++) {
            const kind = borderKind[x][z];
            if (!kind || gateAt.has(x * N + z) || isWater(x, z) || footbridgeAt.has(x * N + z)) continue;
            const r = brand();
            if (kind === 'thorns') {
                if (r < 0.75) locs.push({ x, z, id: bpick(DECOR.bushes), shape: 10, angle: ang() });
                else locs.push({ x, z, id: pick(DECOR.ferns), shape: 10, angle: ang() });
            } else if (kind === 'ridge') {
                if (r < 0.22) locs.push({ x, z, id: bpick(DECOR.boulders), shape: 10, angle: ang() });
                else if (r < 0.5) locs.push({ x, z, id: bpick(DECOR.stones), shape: 22, angle: ang() });
            }
        }
    }
    for (const g of gates) {
        const a = AREAS[g.area];
        const obstacle = a.obstacle!;
        const blockers: Blocker[] = [];
        let deck: P[] = [];
        let alongX = false;
        if (obstacle === 'bridge' || obstacle === 'boardwalk') {
            // a straight two-tile-wide crossing over the water, the shortest way
            let best: { tiles: P[]; alongX: boolean } | null = null;
            for (const [dx, dz] of [
                [1, 0],
                [0, 1]
            ] as P[]) {
                for (let off = -2; off <= 2; off++) {
                    const tiles: P[] = [];
                    let ok = true;
                    for (const lane of [off, off + 1]) {
                        const sx = g.x + (dz ? lane : 0);
                        const sz = g.z + (dx ? lane : 0);
                        let lo = 0;
                        let hi = 0;
                        while (lo > -12 && isWater(sx + dx * (lo - 1), sz + dz * (lo - 1))) lo--;
                        while (hi < 12 && isWater(sx + dx * (hi + 1), sz + dz * (hi + 1))) hi++;
                        if (!isWater(sx, sz) || isWater(sx + dx * (lo - 1), sz + dz * (lo - 1)) || isWater(sx + dx * (hi + 1), sz + dz * (hi + 1))) ok = false;
                        for (let u = lo; u <= hi; u++) tiles.push([sx + dx * u, sz + dz * u]);
                    }
                    if (ok && (!best || tiles.length < best.tiles.length)) best = { tiles, alongX: dx !== 0 };
                }
            }
            if (best) {
                deck = best.tiles;
                alongX = best.alongX;
            } else console.log(`gate ${a.name}: no straight way over the water`);
            g.tiles = deck;
        } else {
            // the obstacle fills the gap
            const mid = g.tiles.reduce((m, t) => (Math.hypot(t[0] - g.x, t[1] - g.z) < Math.hypot(m[0] - g.x, m[1] - g.z) ? t : m), g.tiles[0]);
            for (const [x, z] of g.tiles) {
                for (let i = locs.length - 1; i >= 0; i--) if (locs[i].x === x && locs[i].z === z) locs.splice(i, 1);
                used[x][z] = true;
                let id: number;
                let shape = 10;
                if (obstacle === 'tree') id = x === mid[0] && z === mid[1] ? DECOR.fallenTree : bpick([LM.hollowlog, LM.logpile, LM.stump]);
                else if (obstacle === 'thorns') id = bpick(DECOR.bushes);
                else if (obstacle === 'gate') id = bpick([LM.pillar, LM.brokenPillar, ...LM.rubble]);
                else id = bpick(DECOR.boulders); // rockfall, snowdrift, cooled lava
                if (id === DECOR.fallenTree && !(x === mid[0] && z === mid[1])) continue;
                const b = { id, x, z, shape, angle: ang() };
                if (LM.rubble.includes(id)) b.shape = shape = 22;
                locs.push(b);
                blockers.push(b);
                if (obstacle === 'snow') {
                    const snow = { id: bpick(DECOR.snow), x, z, shape: 22, angle: ang() };
                    locs.push(snow);
                    blockers.push(snow);
                }
            }
        }
        gateData.push({ area: g.area, obstacle, tiles: g.tiles, blockers, deck, alongX });
    }
    // gate water isn't marked blocked either (the world blocks it until the bridge is laid)
    for (const g of gateData) for (const [x, z] of g.deck) gateAt.set(x * N + z, g.area);
}

// ---- check: walking from the camp, how much of each area can you reach with only its own gates open?
{
    const walk = (x: number, z: number, open: Set<number>) => {
        if (!inBounds(x, z)) return false;
        const gate = gateAt.get(x * N + z);
        if (gate !== undefined) return open.has(gate);
        if (footbridgeAt.has(x * N + z)) return open.has(ISLET);
        if (isWater(x, z)) return bridgeOnMap(x, z);
        return !borderKind[x][z];
    };
    const open = new Set<number>();
    const report: string[] = [];
    for (let step = 0; step <= AREAS.length; step++) {
        const seen = new Uint8Array(N * N);
        const sx = C + BRACKENFORD[0];
        const sz = C + BRACKENFORD[1];
        const todo: P[] = [[sx, sz]];
        seen[sx * N + sz] = 1;
        while (todo.length) {
            const [x, z] = todo.pop()!;
            for (const [ox, oz] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1]
            ] as P[]) {
                const a = x + ox;
                const b = z + oz;
                if (inBounds(a, b) && !seen[a * N + b] && walk(a, b, open)) {
                    seen[a * N + b] = 1;
                    todo.push([a, b]);
                }
            }
        }
        const reach = [...AREAS, null].map((_, i) => {
            let all = 0;
            let got = 0;
            for (let x = 0; x < N; x++)
                for (let z = 0; z < N; z++)
                    if (areaOf[x][z] === i && !isWater(x, z) && !borderKind[x][z]) {
                        all++;
                        if (seen[x * N + z]) got++;
                    }
            return all ? Math.round((100 * got) / all) : 0;
        });
        report.push(`  open ${[...open].map(i => AREAS[i]?.id ?? 'islet').join(',') || '(none)'}: ` + reach.map((r, i) => `${AREAS[i]?.id ?? 'islet'} ${r}%`).join(' '));
        // leaks: an area you can reach before its gate is open
        for (let i = 1; i <= AREAS.length; i++) if (!open.has(i) && reach[i] > 1) report.push(`  LEAK into ${AREAS[i]?.name ?? 'Saltwind islet'} (${reach[i]}%)`);
        if (step < AREAS.length) open.add(step + 1);
        else break;
    }
    console.log('areas:\n' + report.join('\n'));
    if (process.env.WG_AREAS) {
        // a picture of the areas, borders and gates, for checking the layout
        const px = new Uint8Array(N * N * 3);
        const COL = [[214, 196, 140], [150, 70, 50], [96, 160, 110], [40, 90, 50], [200, 190, 150], [120, 90, 140], [160, 150, 90], [230, 230, 235], [90, 80, 78], [110, 100, 130], [170, 175, 150]];
        for (let x = 0; x < N; x++)
            for (let z = 0; z < N; z++) {
                const a = areaOf[x][z];
                let c = a < 0 ? [30, 62, 112] : COL[a];
                if (isWater(x, z) && a >= 0) c = [58, 118, 178];
                if (borderKind[x][z] === 'ridge') c = [70, 60, 50];
                if (borderKind[x][z] === 'thorns') c = [20, 50, 20];
                if (gateAt.has(x * N + z)) c = [255, 220, 0];
                if (bridgeOnMap(x, z)) c = [132, 92, 52];
                const i = ((N - 1 - z) * N + x) * 3;
                px.set(c, i);
            }
        writePng(process.env.WG_AREAS, N, N, px);
    }
}

// remove any old generated squares first
for (const f of fs.readdirSync(MAPS_DIR)) {
    const m = /^m(\d+)_(\d+)\.jm2$/.exec(f);
    if (m && +m[1] >= ORIGIN_MX && +m[1] < ORIGIN_MX + SQUARES && +m[2] >= ORIGIN_MZ && +m[2] < ORIGIN_MZ + SQUARES) fs.unlinkSync(path.join(MAPS_DIR, f));
}

// the hearth camp's clearing: trees and tufts that grew where the camp stands are cleared away
for (let i = locs.length - 1; i >= 0; i--) {
    const l = locs[i];
    if (campLocs.has(l) || (l.level ?? 0) !== 0) continue;
    const size = SIZE[l.id] ?? 1;
    let onFloor = false;
    for (let dx = 0; dx < size; dx++) for (let dz = 0; dz < size; dz++) if (campFloor.has((l.x + dx) * N + l.z + dz)) onFloor = true;
    if (onFloor) locs.splice(i, 1);
}

// ---- Driftwood Cove made calm and scenic rather than evenly sprinkled: the scatter of small things is cleared, then
// a pond and streams, a waterfall, sea stacks, a few plants at the trees' feet, a handful of flower patches, rock on
// the crag, a standing stone and bits of camp life go back.
// Done last with its own random stream, so the rest of the island stays exactly as it was.
{
    const crand = rng(SEED + 602);
    const cint = (n: number) => Math.floor(crand() * n);
    const cpick = <T>(list: T[]) => list[cint(list.length)];
    const inCove = (x: number, z: number) => inBounds(x, z) && areaOf[x][z] === COVE && !borderKind[x][z];
    const key = (x: number, z: number) => x * N + z;
    // start from clean ground: the island's even sprinkle of tufts, stones, flowers, ferns and bushes is cleared
    // from the cove (trees, rocks to mine, chests and the camp stay), and put back below in a few calm groups
    const CLUTTER = new Set([...DECOR.grass, ...DECOR.stones, ...DECOR.flowers, ...DECOR.ferns, ...DECOR.bushes, ...DECOR.mushrooms, ...DECOR.heather, ...DECOR.shells, DECOR.stump, DECOR.driftwood, DECOR.fallenTree]);
    for (let i = locs.length - 1; i >= 0; i--) {
        const l = locs[i];
        if ((l.level ?? 0) === 0 && !campLocs.has(l) && inCove(l.x, l.z) && (l.shape === 22 || CLUTTER.has(l.id))) {
            locs.splice(i, 1);
            if (l.shape === 22) ground[l.x][l.z] = false;
        }
    }
    // what stands on each tile now (the camp clearing above already took its trees away)
    const blocked = new Set<number>();
    for (const l of locs) {
        if ((l.level ?? 0) !== 0 || l.shape === 22) continue;
        const size = SIZE[l.id] ?? 1;
        for (let dx = 0; dx < size; dx++) for (let dz = 0; dz < size; dz++) blocked.add(key(l.x + dx, l.z + dz));
    }
    for (const n of npcs) blocked.add(key(n.x, n.z));
    const open = (x: number, z: number) => inCove(x, z) && !isWater(x, z) && !blocked.has(key(x, z)) && !campFloor.has(key(x, z)) && !overlay[x][z];
    const clearTile = (x: number, z: number) => {
        for (let i = locs.length - 1; i >= 0; i--) if (locs[i].x === x && locs[i].z === z && (locs[i].level ?? 0) === 0 && (locs[i].shape === 22 || DECOR.grass.includes(locs[i].id) || DECOR.flowers.includes(locs[i].id) || DECOR.ferns.includes(locs[i].id))) locs.splice(i, 1);
    };
    const add = (x: number, z: number, id: number, angle = cint(4), shape = 10) => {
        const size = shape === 22 ? 1 : (SIZE[id] ?? 1);
        for (let dx = 0; dx < size; dx++) for (let dz = 0; dz < size; dz++) if (!open(x + dx, z + dz)) return false;
        if (shape === 22) clearTile(x, z);
        locs.push({ x, z, id, shape, angle });
        if (shape !== 22) for (let dx = 0; dx < size; dx++) for (let dz = 0; dz < size; dz++) blocked.add(key(x + dx, z + dz));
        return true;
    };

    // the camp's own life: a lean-to behind the fire, fish drying on the side towards the sea, a chopping block by the
    // woodpile, and stumps where the clearing's trees were felled
    const vk = (dx: number, dz: number) => [HEARTH[0] + dx, HEARTH[1] + dz] as P;
    const camp = (dx: number, dz: number, id: number, angle = 0) => {
        const [x, z] = vk(dx, dz);
        const [w, l] = id === RACK ? [2, 1] : id === LEANTO ? [1, 2] : [1, 1];
        for (let i = 0; i < w; i++) for (let j = 0; j < l; j++) clearTile(x + i, z + j);
        locs.push({ x, z, id, shape: 10, angle });
        for (let i = 0; i < w; i++) for (let j = 0; j < l; j++) blocked.add(key(x + i, z + j));
    };
    const LEANTO = 3456; // wm_camp_leanto (worldgen/configs/camps.loc)
    const RACK = 3457; // wm_camp_rack
    const BLOCK = 3458; // wm_camp_block
    const WATERFALL = 3459; // wm_waterfall
    const SEA_STACK = 3460; // wm_sea_stack
    const SEA_ROCK = 3461; // wm_sea_rock
    camp(3, 6, LEANTO, 0);
    camp(6, -4, RACK, 0);
    camp(3, 4, BLOCK, 0);
    for (const [dx, dz] of [[-9, 4], [8, 5], [-6, -6], [10, -2], [-11, 0]]) {
        const [x, z] = vk(dx, dz);
        if (!blocked.has(key(x, z))) {
            locs.push({ x, z, id: 3448, shape: 10, angle: cint(4) }); // wm_stump_normal
            blocked.add(key(x, z));
        }
    }

    // water that wasn't there when the island was laid out: tiles turn to fresh water a little below their banks
    // (still water lies flat at its lowest bank; a brook steps down with the ground)
    const wet = (tiles: P[], drop: number, flat = false) => {
        for (const [x, z] of tiles) {
            let low = Infinity;
            for (const [ox, oz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, -1], [1, -1], [-1, 1]]) if (!tiles.some(([a, b]) => a === x + ox && b === z + oz)) low = Math.min(low, height(x + ox, z + oz));
            freshLevel[x][z] = Math.max(1, (low === Infinity ? height(x, z) : low) - drop);
        }
        if (flat) {
            const level = Math.min(...tiles.map(([x, z]) => freshLevel[x][z]));
            for (const [x, z] of tiles) freshLevel[x][z] = level;
        }
        for (const [x, z] of tiles) {
            elev[x][z] = -0.05;
            fresh[x][z] = true;
            for (let i = locs.length - 1; i >= 0; i--) if (locs[i].x === x && locs[i].z === z && (locs[i].level ?? 0) === 0) locs.splice(i, 1);
            ground[x][z] = true;
        }
        for (const [x, z] of tiles)
            for (let ox = -1; ox <= 1; ox++)
                for (let oz = -1; oz <= 1; oz++) {
                    if (isWater(x + ox, z + oz)) continue;
                    const h: number[] = [];
                    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!isWater(x + ox + a, z + oz + b)) h.push(Math.abs(height(x + ox + a, z + oz + b) - height(x + ox, z + oz)));
                    slope[x + ox][z + oz] = Math.max(0, ...h);
                }
    };
    const reeds = (cx: number, cz: number, r: number, chance: number) => {
        for (let dx = -r; dx <= r; dx++)
            for (let dz = -r; dz <= r; dz++) {
                const x = cx + dx;
                const z = cz + dz;
                if (!open(x, z) || !nearWater(x, z, 1, true)) continue;
                if (crand() < chance) add(x, z, DECOR.bullrushes);
                else if (crand() < 0.3) add(x, z, cpick(DECOR.ferns));
            }
    };
    // a pond in the dell, with lily pads and reeds
    const [pcx, pcz] = vk(COVE_POND[0], COVE_POND[1]);
    const lip = fbm(SEED + 604, 2, 3);
    const pond: P[] = [];
    for (let dx = -5; dx <= 5; dx++) for (let dz = -4; dz <= 4; dz++) if (Math.hypot(dx / 3.6, dz / 2.6) * (0.8 + lip(pcx + dx, pcz + dz) * 0.4) < 1 && inCove(pcx + dx, pcz + dz)) pond.push([pcx + dx, pcz + dz]);
    wet(pond, 3, true);
    for (const [x, z] of pond) if (isWater(x + 1, z) && isWater(x - 1, z) && isWater(x, z + 1) && isWater(x, z - 1) && crand() < 0.4) locs.push({ x, z, id: cpick(DECOR.lilies), shape: 10, angle: cint(4) });
    // a winding brook between two tiles: each step shares an edge with the last, so the water runs unbroken. It
    // stops where it meets water already there
    const brook = (from: P, to: P, wiggle: number) => {
        const tiles: P[] = [];
        let [x, z] = from;
        if (!isWater(x, z)) tiles.push([x, z]);
        const steps = Math.hypot(to[0] - from[0], to[1] - from[1]) * 3;
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const bend = Math.sin(t * Math.PI * 2.2) * wiggle * (1 - t * 0.6);
            const tx = Math.round(from[0] + (to[0] - from[0]) * t + bend);
            const tz = Math.round(from[1] + (to[1] - from[1]) * t);
            while (x !== tx || z !== tz) {
                if (x !== tx) x += Math.sign(tx - x);
                else z += Math.sign(tz - z);
                if (isWater(x, z)) return tiles;
                if (!tiles.some(([a, b]) => a === x && b === z)) tiles.push([x, z]);
            }
        }
        return tiles;
    };
    const banks = (tiles: P[], chance: number) => {
        for (const [x, z] of tiles)
            for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const q = crand();
                if (q < chance) add(x + ox, z + oz, crand() < 0.5 ? DECOR.bullrushes : cpick(DECOR.ferns));
            }
    };
    // a stream from a spring among rocks on the hill's flank, winding down into the pond
    const [sx, sz] = vk(COVE_SPRING[0], COVE_SPRING[1]);
    const stream = brook([sx, sz], [pcx, pcz], 2.2);
    wet(stream, 2);
    reeds(pcx, pcz, 7, 0.3);
    banks(stream, 0.07);
    for (let i = 0; i < 3; i++) add(sx + cint(5) - 2, sz + cint(4), cpick(DECOR.boulders)); // the spring's rocks
    // a waterfall down the crag's south face into a plunge pool, and a short brook from the pool out to the sea
    const [fx, fz] = vk(COVE_FALL[0], COVE_FALL[1]);
    const pool: P[] = [];
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 1; dz++) if (Math.hypot(dx / 2.2, (dz + 0.5) / 1.8) < 1) pool.push([fx + dx, fz + dz]);
    wet(pool, 2, true);
    const outflow = brook([fx, fz - 2], [fx - 3, fz - 12], 1.5);
    wet(outflow, 2);
    for (const [x, z] of [...pool, ...outflow]) for (let i = locs.length - 1; i >= 0; i--) if (locs[i].x === x && locs[i].z === z) locs.splice(i, 1);
    locs.push({ x: fx, z: fz + 1, id: WATERFALL, shape: 10, angle: 0 });
    for (const [dx, dz] of [[-2, 1], [2, 1], [-3, 0], [3, -1], [1, 2], [-1, 2]]) add(fx + dx, fz + dz, cpick(DECOR.boulders));
    banks(outflow, 0.08);
    reeds(fx, fz, 4, 0.15);
    console.log(`cove: waterfall from h${height(fx, fz + 4)} ${height(fx, fz + 3)} ${height(fx, fz + 2)} down to the pool at h${freshLevel[fx][fz + 1]}`);
    // sea stacks: tall rocks standing in the water off the cove's shore, with smaller rocks round their feet
    let stacks = 0;
    const landWithin = (x: number, z: number, r: number) => {
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (inBounds(x + dx, z + dz) && elev[x + dx][z + dz] >= 0) return true;
        return false;
    };
    for (let tries = 0; tries < 300 && stacks < 5; tries++) {
        const x = HEARTH[0] + cint(70) - 35;
        const z = HEARTH[1] - 12 - cint(25);
        if (!inBounds(x, z) || elev[x][z] >= 0 || fresh[x][z] || landWithin(x, z, 2) || !landWithin(x, z, 7)) continue;
        if (locs.some(l => Math.abs(l.x - x) < 6 && Math.abs(l.z - z) < 6 && (l.id === SEA_STACK || l.shape !== 10))) continue;
        if (npcs.some(n => Math.abs(n.x - x) < 4 && Math.abs(n.z - z) < 4)) continue; // fishing spots
        locs.push({ x, z, id: SEA_STACK, shape: 10, angle: cint(4) });
        for (let i = 0; i < 1; i++) {
            const rx = x + cint(5) - 2;
            const rz = z + cint(5) - 2;
            if (isWater(rx, rz) && !locs.some(l => l.x === rx && l.z === rz)) locs.push({ x: rx, z: rz, id: SEA_ROCK, shape: 10, angle: cint(4) });
        }
        stacks++;
    }
    // groves: a few stands of trees on the hill's shoulders and along the top of the rise, so the skyline isn't bare
    let grove = 0;
    for (const [gx, gz, n] of [[-30, 10, 6], [-18, 12, 4], [-4, 18, 5], [10, 16, 5], [-30, -6, 4]] as const) {
        const [cx, cz] = vk(gx, gz);
        for (let i = 0; i < n * 3 && n > 0; i++) {
            const a = crand() * Math.PI * 2;
            const r = crand() * 3.5;
            const x = Math.round(cx + Math.cos(a) * r);
            const z = Math.round(cz + Math.sin(a) * r);
            if (slope[x]?.[z] < 8 && slope[x + 1]?.[z + 1] < 8 && add(x, z, crand() < 0.6 ? LOC.tree : LOC.tree2)) grove++;
        }
    }
    const pondTiles = pond.length + stream.length + pool.length + outflow.length;

    // plants grow in clumps: ferns and bushes round the foot of the trees, a fallen trunk or two among them
    const trees = locs.filter(l => TREES.includes(l.id) && inCove(l.x, l.z) && (l.level ?? 0) === 0).map(l => [l.x, l.z, SIZE[l.id] ?? 1] as const);
    let clumps = 0;
    for (const [tx, tz, size] of trees) {
        if (crand() < 0.5) continue;
        clumps++;
        const n = 1 + cint(3);
        for (let i = 0; i < n; i++) {
            const a = crand() * Math.PI * 2;
            const r = size / 2 + 1 + crand() * 1.6;
            const x = Math.round(tx + size / 2 - 0.5 + Math.cos(a) * r);
            const z = Math.round(tz + size / 2 - 0.5 + Math.sin(a) * r);
            const q = crand();
            add(x, z, q < 0.6 ? cpick(DECOR.ferns) : cpick(DECOR.bushes));
        }
        if (crand() < 0.12) add(tx + size + 1, tz + cint(3) - 1, DECOR.fallenTree);
    }
    // flower patches: drifts of one or two kinds together, thick in the middle and thinning out
    const patchSeeds: P[] = [];
    for (let tries = 0; tries < 400 && patchSeeds.length < 6; tries++) {
        const x = HEARTH[0] + cint(60) - 30;
        const z = HEARTH[1] + cint(50) - 25;
        if (open(x, z) && clearingD(x, z) > 1.4) patchSeeds.push([x, z]);
    }
    for (const [px, pz] of patchSeeds) {
        const kinds = [cpick(DECOR.flowers)];
        const r = 2.5 + crand() * 2.5;
        for (let dx = -5; dx <= 5; dx++)
            for (let dz = -5; dz <= 5; dz++) {
                const d = Math.hypot(dx, dz) / r;
                if (d < 1 && crand() < 0.75 - d * 0.5) add(px + dx, pz + dz, cpick(kinds));
            }
    }
    // rock breaks through on the crag (boulders on its faces); elsewhere only now and then on a steep bank
    let rocks = 0;
    const ores = locs.filter(l => ORES.includes(l.id) && inCove(l.x, l.z));
    const nearOre = (x: number, z: number) => ores.some(o => Math.abs(o.x - x) <= 2 && Math.abs(o.z - z) <= 2);
    for (let i = locs.length - 1; i >= 0; i--) {
        const l = locs[i];
        if (TREES.includes(l.id) && inCove(l.x, l.z) && slope[l.x][l.z] >= 10) {
            locs.splice(i, 1);
            blocked.delete(key(l.x, l.z));
        }
    }
    for (let x = HEARTH[0] - 40; x <= HEARTH[0] + 40; x++)
        for (let z = HEARTH[1] - 35; z <= HEARTH[1] + 35; z++) {
            if (!open(x, z)) continue;
            const q = crand();
            if (clearingD(x, z) < 1.6) continue; // keep the camp's surroundings clear
            if (slope[x][z] >= 8) {
                const crag = Math.hypot(x - HEARTH[0] - COVE_CRAG.at[0], z - HEARTH[1] - COVE_CRAG.at[1]) < COVE_CRAG.r + 2;
                if (q < (crag ? 0.3 : 0.06) && !nearOre(x, z) && add(x, z, cpick(DECOR.boulders))) rocks++;
            }
        }
    // an old standing stone on the top of the hill, seen from the camp
    {
        let top: P = vk(COVE_HILL.at[0], COVE_HILL.at[1]);
        for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) if (open(top[0] + dx, top[1] + dz) && relief[top[0] + dx][top[1] + dz] > relief[top[0]][top[1]]) top = [top[0] + dx, top[1] + dz];
        add(top[0], top[1], LM.pillar, 1);
        add(top[0] + 2, top[1] - 1, LM.brokenPillar, 2);
    }
    console.log(`cove: pond and stream ${pondTiles} tiles; ${clumps} tree clumps, ${patchSeeds.length} flower patches, ${rocks} boulders on steep ground, ${stacks} sea stacks, ${grove} grove trees`);
}

// ---- forests that look grown rather than stamped: glades open in the thick woods, saplings and bushes soften the
// edges, and each tree is drawn small, large or mirrored (configs from tools/worldgen/tree-variants.mjs), bigger deep
// in the woods and smaller at the edges. Own random stream and done last, so the rest of the island stays as it was;
// the variant is only swapped in when the maps are written, so every report and map symbol still sees the plain tree.
// [small, large, mirrored] per tree
const TREE_VARIANTS: Record<number, number[]> = {
    1276: [3462, 3463, 3464], // tree
    1278: [3465, 3466, 3467], // tree2
    1281: [3468, 3469, 3471], // oaktree
    1308: [3472, 3473, 3474], // willow_tree
    1307: [3475, 3476, 3477], // maple_tree
    1309: [3478, 3479, 3480], // yew_tree
    1306: [3481, 3482, 3483], // magic_tree
    1315: [3484, 3485, 3486], // loc_1315
    1316: [3487, 3488, 3489], // loc_1316
    3404: [3490, 3491, 3492], // wm_redwood
    3405: [3493, 3494, 3495], // wm_redwood_young
    3406: [3496, 3497, 3498], // wm_red_tree
    3407: [3499, 3500, 3501], // wm_red_oak
    3408: [3502, 3503, 3504], // wm_birch
    3409: [3505, 3506, 3507], // wm_birch2
    3412: [3508, 3509, 3510], // wm_spore_willow
};
const SAPLING = 3511;
const BIG_FERNS = [3512, 3513, 3514];
const BIG_BUSHES = [3515, 3516];
const RED_FERN_BIG = 3517;
const treeLook = (l: { x: number; z: number; id: number; shape: number; level?: number }) => {
    const fi = DECOR.ferns.indexOf(l.id), bi = DECOR.bushes.indexOf(l.id);
    if ((fi >= 0 || bi >= 0) && (l.level ?? 0) === 0 && forestDensity(l.x, l.z) > 0.3) return fi >= 0 ? BIG_FERNS[fi % 3] : BIG_BUSHES[bi];
    const v = TREE_VARIANTS[l.id];
    if (!v || l.shape !== 10 || (l.level ?? 0) !== 0) return l.id;
    let h = Math.imul(l.x * 73856093 ^ l.z * 19349663, 0x27d4eb2d);
    h = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
    const deep = forestDensity(l.x, l.z);
    const small = deep < 0.3 ? 0.35 : deep < 0.6 ? 0.18 : 0.08;
    const large = deep > 0.6 ? 0.4 : deep > 0.3 ? 0.25 : 0.12;
    if (h < small) return v[0];
    if (h > 1 - large) return v[1];
    return h < 0.5 ? v[2] : l.id;
};
{
    const frand = rng(SEED + 703);
    const glade = valueNoise(SEED + 704);
    const nearCamp = (x: number, z: number) => Math.hypot(x - HEARTH[0], z - HEARTH[1]) < 14;
    let glades = 0;
    let edges = 0;
    // glades: a few open clearings in the thick woods
    for (let i = locs.length - 1; i >= 0; i--) {
        const l = locs[i];
        if (!TREE_VARIANTS[l.id] || l.shape !== 10 || (l.level ?? 0) !== 0) continue;
        if (forestDensity(l.x, l.z) > 0.5 && glade(l.x / 10, l.z / 10) > 0.77) {
            locs.splice(i, 1);
            glades++;
        }
    }
    // groves: the thick woods fill in round the trees already there (same kind), so they stand in clumps
    const trees = locs.filter(l => TREE_VARIANTS[l.id] && l.shape === 10 && (l.level ?? 0) === 0);
    let grown = 0;
    for (const t of trees) {
        if (forestDensity(t.x, t.z) < 0.55 || glade(t.x / 10, t.z / 10) > 0.6 || nearCamp(t.x, t.z)) continue;
        const n = Math.floor(frand() * 4);
        for (let k = 0; k < n; k++) {
            const a = frand() * Math.PI * 2;
            const d = 3 + frand() * 2;
            const x = Math.round(t.x + Math.cos(a) * d), z = Math.round(t.z + Math.sin(a) * d);
            if (!inBounds(x, z) || borderKind[x][z] || overlay[x][z] || isWater(x, z) || slope[x][z] >= 10) continue;
            if (putLoc(x, z, t.id, Math.floor(frand() * 4))) grown++;
        }
    }
    // undergrowth: big ferns and bushes on the forest floor, thickest round the trees' feet
    const treeAt = new Set<number>();
    for (const l of locs) if (TREE_VARIANTS[l.id] && l.shape === 10 && (l.level ?? 0) === 0) for (let dx = -2; dx <= 3; dx++) for (let dz = -2; dz <= 3; dz++) treeAt.add((l.x + dx) * N + l.z + dz);
    let under = 0;
    for (let x = 2; x < N - 3; x++)
        for (let z = 2; z < N - 3; z++) {
            const f = forestDensity(x, z);
            if (f < 0.2) continue;
            if (borderKind[x][z] || overlay[x][z] || isWater(x, z) || nearCamp(x, z) || slope[x][z] >= 10) continue;
            const r = frand();
            const near = treeAt.has(x * N + z);
            const fern = (near ? 0.22 : 0.08) * Math.min(1, f + 0.4);
            const bush = (near ? 0.035 : 0.01) * Math.min(1, f + 0.4);
            if (r < fern) {
                if (putLoc(x, z, regionAt(x, z) === 'redwood' ? RED_FERN_BIG : pick2(frand, BIG_FERNS), Math.floor(frand() * 4))) under++;
            } else if (r < fern + bush && putLoc(x, z, pick2(frand, BIG_BUSHES), Math.floor(frand() * 4))) under++;
        }
    // soft edges: where the woods thin out, saplings and bushes on open ground
    for (let x = 2; x < N - 3; x++)
        for (let z = 2; z < N - 3; z++) {
            const f = forestDensity(x, z);
            if (f < 0.1 || f > 0.35) continue;
            const b = biome(x, z);
            if (b !== 'grass' && b !== 'forest' && b !== 'hills') continue;
            if (borderKind[x][z] || overlay[x][z] || isWater(x, z) || nearCamp(x, z) || slope[x][z] >= 8) continue;
            const r = frand();
            if (r < 0.03) {
                if (putLoc(x, z, SAPLING, Math.floor(frand() * 4))) edges++;
            } else if (r < 0.05 && putLoc(x, z, pick2(frand, DECOR.bushes), Math.floor(frand() * 4))) edges++;
        }
    console.log(`forests: ${glades} trees cleared for glades, ${grown} grove trees, ${under} big ferns and bushes, ${edges} saplings and bushes on the edges`);
}
function pick2<T>(r: () => number, list: T[]) {
    return list[Math.floor(r() * list.length)];
}

// ---- the Capwood: a grove in the Spore Marsh where the mushrooms grow as big as trees and houses, with room to walk
// under the caps. Placed late, with its own random numbers, so nothing else on the island moves; the trees and small
// scenery that stood there are cleared first. The ground is levelled (it counts as a site) and carpeted in spore moss.
{
    const crand = rng(SEED ^ 0xca93);
    const MARSH = AREAS.findIndex(a => a.id === 'marsh');
    const heart: P = [C + AREAS[MARSH].at[0], C + AREAS[MARSH].at[1]];
    const R = 18;
    const dryMarsh = (x: number, z: number) => inBounds(x, z) && areaOf[x][z] === MARSH && !isWater(x, z) && !borderKind[x][z] && !gateAt.has(x * N + z) && !overlay[x][z] && !campFloor.has(x * N + z);
    // the nearest spot to the marsh's heart where the whole grove fits on dry ground
    let at: P | null = null;
    let bd = Infinity;
    for (let x = heart[0] - 60; x <= heart[0] + 60; x += 2) {
        for (let z = heart[1] - 60; z <= heart[1] + 60; z += 2) {
            const d = Math.hypot(x - heart[0], z - heart[1]);
            if (d >= bd) continue;
            let ok = true;
            for (let a = -R; a <= R && ok; a += 2) for (let b = -R; b <= R && ok; b += 2) if (Math.hypot(a, b) <= R && !dryMarsh(x + a, z + b)) ok = false;
            if (ok && !locs.some(l => (l.id === CHEST || ORES.includes(l.id)) && Math.hypot(l.x - x, l.z - z) <= R + 2)) {
                bd = d;
                at = [x, z];
            }
        }
    }
    if (at) {
        const [gx, gz] = at;
        const small = new Set<number>([...TREES, ...Object.values(DECOR).flat(), ...Object.values(BIO).flat(), SAPLING, ...BIG_FERNS, ...BIG_BUSHES, RED_FERN_BIG]);
        for (let i = locs.length - 1; i >= 0; i--) if (small.has(locs[i].id) && Math.hypot(locs[i].x - gx, locs[i].z - gz) <= R + 1) locs.splice(i, 1);
        flatSites.push({ x: gx, z: gz, r: R - 4 });
        // nothing hostile under the caps: it is a place to look at
        for (let i = npcs.length - 1; i >= 0; i--) if (Math.hypot(npcs[i].x - gx, npcs[i].z - gz) <= R + 10 && ![NPC.freshfish, NPC.saltfish, NPC.rarefish].includes(npcs[i].id)) npcs.splice(i, 1);
        const taken = new Set<number>();
        const fits = (x: number, z: number, size: number, gap: number) => {
            for (let a = -gap; a < size + gap; a++) for (let b = -gap; b < size + gap; b++) if (!dryMarsh(x + a, z + b) || taken.has((x + a) * N + z + b)) return false;
            return true;
        };
        const plant = (id: number, size: number, gap: number, r0: number, r1: number) => {
            for (let tries = 0; tries < 80; tries++) {
                const ang = crand() * Math.PI * 2;
                const r = r0 + crand() * (r1 - r0);
                const x = Math.round(gx + Math.cos(ang) * r);
                const z = Math.round(gz + Math.sin(ang) * r);
                if (!fits(x, z, size, gap)) continue;
                for (let a = 0; a < size; a++) for (let b = 0; b < size; b++) { taken.add((x + a) * N + z + b); used[x + a][z + b] = true; }
                locs.push({ x, z, id, shape: 10, angle: Math.floor(crand() * 4) });
                return true;
            }
            return false;
        };
        const HUGE = [3551, 3552, 3553, 3554]; // wm_capwood_huge_* (biomes.loc)
        const TALL = [3547, 3548, 3549, 3550]; // wm_capwood_tall_*
        let n = 1;
        // the elder mushroom in the middle, in a clearing of its own, with a fairy ring of glowing fungus round it
        locs.push({ x: gx - 1, z: gz - 1, id: 3555, shape: 10, angle: 0 }); // wm_capwood_elder
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) used[gx + a][gz + b] = true;
        for (let a = -7; a <= 7; a++) for (let b = -7; b <= 7; b++) if (Math.hypot(a, b) <= 7) taken.add((gx + a) * N + gz + b);
        for (let i = 0; i < 14; i++) {
            const x = Math.round(gx + Math.cos((i / 14) * Math.PI * 2) * 6);
            const z = Math.round(gz + Math.sin((i / 14) * Math.PI * 2) * 6);
            if (dryMarsh(x, z)) locs.push({ x, z, id: BIO.glowFungus, shape: 10, angle: i % 4 });
        }
        for (let i = 0; i < 4; i++) if (plant(HUGE[(i + 1) % 4], 3, 4, 10, 14)) n++;
        for (let i = 0; i < 8; i++) if (plant(TALL[(i + 3) % 4], 2, 3, 9, R - 1)) n++;
        for (let i = 0; i < 8; i++) plant(BIO.giantMushroom, 1, 1, 8, R); // the ones you can pick spores from
        for (let i = 0; i < 8; i++) plant(BIO.glowFungus, 1, 0, 8, R);
        // mushroom folk: caplings wander the grove and two wardens stand by the elder
        for (let i = 0, put = 0; i < 60 && put < 6; i++) {
            const ang = crand() * Math.PI * 2;
            const r = 4 + crand() * (R - 6);
            const x = Math.round(gx + Math.cos(ang) * r);
            const z = Math.round(gz + Math.sin(ang) * r);
            if (dryMarsh(x, z) && putNpc(x, z, NPC.capling)) put++;
        }
        putNpc(gx - 4, gz - 4, NPC.capwarden);
        putNpc(gx + 3, gz + 4, NPC.capwarden);
        // a carpet of spore moss, ragged at the edge
        for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) if (Math.hypot(a, b) <= R - 1 + crand() * 2 && dryMarsh(gx + a, gz + b)) capwoodFloor.set((gx + a) * N + gz + b, crand() < 0.6 ? UNDER.sporemoss : UNDER.sporemoss2);
        label(gx - C, gz - C + 4, 'The Capwood');

        // ---- the Wyrm's Ring: the boss arena beside the grove. A perfect ring of tall mushrooms, stem to stem, with one
        // gap facing the grove; inside, bare moss, a ring of glowing fungus, and the Sporewyrm asleep in the middle
        // (wm_sporewyrm, capwood.npc; the fight is worldgen/scripts/capwood.rs2).
        const AR = 13; // wall radius
        let ring: P | null = null;
        let gap = 0;
        for (let k = 0; k < 16 && !ring; k++) {
            const ang = Math.PI / 2 + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * (Math.PI / 8); // north of the grove first
            const x = Math.round(gx + Math.cos(ang) * (R + AR + 6));
            const z = Math.round(gz + Math.sin(ang) * (R + AR + 6));
            let ok = true;
            for (let a = -AR - 3; a <= AR + 3 && ok; a++) for (let b = -AR - 3; b <= AR + 3 && ok; b++) if (Math.hypot(a, b) <= AR + 3 && !dryMarsh(x + a, z + b)) ok = false;
            if (ok && !locs.some(l => (l.id === CHEST || ORES.includes(l.id)) && Math.hypot(l.x - x, l.z - z) <= AR + 4)) {
                ring = [x, z];
                gap = ang + Math.PI; // the way back to the grove
            }
        }
        if (ring) {
            const [ax, az] = ring;
            for (let i = locs.length - 1; i >= 0; i--) if (small.has(locs[i].id) && Math.hypot(locs[i].x - ax, locs[i].z - az) <= AR + 4) locs.splice(i, 1);
            for (let i = npcs.length - 1; i >= 0; i--) if (Math.hypot(npcs[i].x - ax, npcs[i].z - az) <= AR + 8 && ![NPC.freshfish, NPC.saltfish, NPC.rarefish].includes(npcs[i].id)) npcs.splice(i, 1);
            flatSites.push({ x: ax, z: az, r: AR + 2 });
            const inGap = (a: number, b: number) => {
                let d = Math.atan2(b, a) - gap;
                while (d > Math.PI) d -= Math.PI * 2;
                while (d < -Math.PI) d += Math.PI * 2;
                return Math.abs(d) * AR < 2.2;
            };
            for (let a = -AR - 3; a <= AR + 3; a++) {
                for (let b = -AR - 3; b <= AR + 3; b++) {
                    const d = Math.hypot(a, b);
                    if (d > AR + 3) continue;
                    used[ax + a][az + b] = true;
                    capwoodFloor.set((ax + a) * N + az + b, d < AR - 1 && Math.abs(d - 8) > 0.8 ? UNDER.sporemoss2 : UNDER.sporemoss);
                    if (d >= AR - 1 && d < AR + 1.5 && !inGap(a, b)) ringWall.add((ax + a) * N + az + b);
                    if (((ax + a) & 7) === 0 && ((az + b) & 7) === 0) wenmoorMulti.push([ax + a, az + b]);
                }
            }
            for (const [a, b] of [[-AR - 3, -AR - 3], [-AR - 3, 0], [0, -AR - 3]] as P[]) wenmoorMulti.push([(ax + a) & ~7, (az + b) & ~7]);
            // the wall: tall mushrooms shoulder to shoulder, colours in turn
            const COUNT = 30;
            for (let i = 0; i < COUNT; i++) {
                const ang = (i / COUNT) * Math.PI * 2;
                const a = Math.round(Math.cos(ang) * AR - 0.5);
                const b = Math.round(Math.sin(ang) * AR - 0.5);
                if (inGap(a, b) || inGap(a + 1, b + 1)) continue;
                locs.push({ x: ax + a, z: az + b, id: TALL[i % 4], shape: 10, angle: i % 4 });
            }
            // a ring of glowing fungus inside, and the wyrm in the middle (5 x 5, placed by its south-west corner)
            for (let i = 0; i < 20; i++) locs.push({ x: Math.round(ax + Math.cos((i / 20) * Math.PI * 2) * 8), z: Math.round(az + Math.sin((i / 20) * Math.PI * 2) * 8), id: BIO.glowFungus, shape: 10, angle: i % 4 });
            npcs.push({ x: ax - 2, z: az - 2, id: NPC.sporewyrm });
            label(ax - C, az - C + 4, "Wyrm's Ring");
            const ex = Math.round(ax + Math.cos(gap) * (AR + 3));
            const ez = Math.round(az + Math.sin(gap) * (AR + 3));
            console.log(`wyrm's ring: at ${ax},${az}, gate ::tele 0,${ORIGIN_MX + (ex >> 6)},${ORIGIN_MZ + (ez >> 6)},${ex & 63},${ez & 63}`);
        } else console.log("wyrm's ring: no room beside the grove");
        console.log(`capwood: ${n} great mushrooms at ${gx},${gz}  ::tele 0,${ORIGIN_MX + (gx >> 6)},${ORIGIN_MZ + ((gz - 3) >> 6)},${gx & 63},${(gz - 3) & 63}`);
    } else console.log('capwood: no room in the marsh');
}

// ---- terrain at full scale (2026-12): the heights above are the island's plan; what the map gets is twice as tall,
// plus real landforms on top: the Greyspine as a rugged range, rolling high ground that falls away into the river
// valleys, steeper hills and sea cliffs. Everything placed above keeps its spot; only the ground's height changes.
// The cove (hand-shaped, with its waterfall), the camps, landmark sites, gates and the water's edge are only doubled.
// Ground too steep to climb is blocked, as long as everything stays reachable.
const VS = 2; // vertical scale over the plan's heights
const finalH: number[][] = Array.from({ length: N }, () => Array(N).fill(0));
const cliffAt: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
{
    // distance (tiles) to fresh water, for the valleys
    const riverD: number[][] = Array.from({ length: N }, () => Array(N).fill(99));
    const riverH: number[][] = Array.from({ length: N }, () => Array(N).fill(0)); // the nearest fresh water's level
    const todo: P[] = [];
    for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) if (fresh[x][z]) { riverD[x][z] = 0; riverH[x][z] = VS * freshLevel[x][z]; todo.push([x, z]); }
    for (let i = 0; i < todo.length; i++) {
        const [x, z] = todo[i];
        for (const [a, b] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]] as P[]) {
            if (inBounds(a, b) && riverD[a][b] > riverD[x][z] + 1 && riverD[x][z] < 40) {
                riverD[a][b] = riverD[x][z] + 1;
                riverH[a][b] = riverH[x][z];
                todo.push([a, b]);
            }
        }
    }
    // how close to a gate (gates and their obstacles sit on level ground)
    const gateD: number[][] = Array.from({ length: N }, () => Array(N).fill(99));
    const gq: P[] = [];
    for (const k of [...gateAt.keys(), ...footbridgeAt]) {
        const x = Math.floor(k / N), z = k % N;
        gateD[x][z] = 0;
        gq.push([x, z]);
    }
    for (let i = 0; i < gq.length; i++) {
        const [x, z] = gq[i];
        for (const [a, b] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]] as P[]) {
            if (inBounds(a, b) && gateD[a][b] > gateD[x][z] + 1 && gateD[x][z] < 8) {
                gateD[a][b] = gateD[x][z] + 1;
                gq.push([a, b]);
            }
        }
    }
    const rolling = fbm(SEED + 701, 3, 34);
    const ridged = fbm(SEED + 703, 4, 9);
    const crags = fbm(SEED + 705, 2, 5);
    const base: number[][] = Array.from({ length: N }, () => Array(N).fill(0));
    const extraAt: number[][] = Array.from({ length: N }, () => Array(N).fill(0));
    for (let x = 0; x < N; x++) {
        for (let z = 0; z < N; z++) {
            let h = height(x, z);
            if (shoreShape(x, z)) h = Math.min(h, riverD[x][z] <= 1 ? riverH[x][z] / VS + 2 : 5); // a corner of the water's edge sits at the waterline
            else if (x > 0 && z > 0 && x < N - 1 && z < N - 1 && areaOf[x][z] !== COVE && !nearWater(x, z, 2)) {
                // smooth the plan's small bumps away, so the bigger landforms read cleanly
                let sum = 0;
                for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) sum += height(x + a, z + b);
                h = sum / 9;
            }
            let extra = 0;
            if (!isWater(x, z) && !planked(x, z) && areaOf[x][z] !== COVE) {
                const dx = x - C;
                const dz = z - C;
                const cliff = coastKind(x, z) === 'cliff';
                // where the landforms fade out: water's edge, camps, landmark sites, gates
                let k = cliff ? smoothstep(0, 3, coastD[x][z]) : smoothstep(2, 14, coastD[x][z]);
                k *= smoothstep(TOWN_R + 2, TOWN_R + 12, townDist(x, z));
                k *= smoothstep(2, 7, gateD[x][z]);
                k *= smoothstep(1, 7, riverD[x][z]); // river banks stay low; the valley sides rise behind them
                if (campFloor.has(x * N + z)) k = 0;
                // high ground between the rivers, so each river runs down a valley
                const valley = 16 * smoothstep(1, 20, riverD[x][z]);
                // broad rolling hills
                const roll = 26 * (rolling(x, z) - 0.42);
                // the Greyspine: a rugged range with sharp ridges and peaks, still low at the pass
                const rd = lineDist(dx, dz, GREYSPINE);
                const pass = 1 - 0.7 * smoothstep(28 * S, 4 * S, Math.hypot(dx - PASS[0], dz - PASS[1]));
                const r = 1 - Math.abs(2 * ridged(x, z) - 1);
                const range = 85 * smoothstep(34 * S, 3, rd) * pass * (0.35 + 0.65 * r * r) + 18 * smoothstep(20 * S, 2, rd) * crags(x, z) * pass;
                // the old hills stand higher and steeper
                let hills = 0;
                for (const [cx, cz, rr, hh] of HILLS) hills += 70 * hh * Math.pow(smoothstep(rr * 1.1, 0, Math.hypot(dx - cx, dz - cz)), 1.6);
                // sea cliffs: the land stands well above the waves
                const sea = cliff ? 22 * smoothstep(0, 4, coastD[x][z]) : 0;
                extra = k * (valley + roll + range + hills + sea);
            }
            base[x][z] = VS * h;
            extraAt[x][z] = extra;
        }
    }
    // landmark sites stay level: at the height the land round them got, not sunk into it
    for (const st of flatSites) {
        const mid = extraAt[st.x][st.z];
        const R = Math.ceil(st.r + 8);
        for (let x = st.x - R; x <= st.x + R; x++)
            for (let z = st.z - R; z <= st.z + R; z++) {
                if (!inBounds(x, z) || isWater(x, z)) continue;
                const w = smoothstep(st.r + 8, st.r + 1, Math.hypot(x - st.x, z - st.z));
                extraAt[x][z] = extraAt[x][z] * (1 - w) + mid * w;
            }
    }
    let top = 0;
    for (let x = 0; x < N; x++) {
        for (let z = 0; z < N; z++) {
            let v = base[x][z] + extraAt[x][z];
            // river banks: a gentle rise out of the water for a few tiles, then the valley side behind
            const rd = riverD[x][z];
            if (rd >= 1 && rd <= 5 && !isWater(x, z) && !planked(x, z) && areaOf[x][z] !== COVE) v = Math.min(v, riverH[x][z] + [0, 3, 7, 12, 19, 28][rd]);
            if (v > 190) v = 190 + 60 * (1 - Math.exp(-(v - 190) / 60)); // peaks round off under the map's limit (255)
            finalH[x][z] = Math.max(1, Math.round(v));
            top = Math.max(top, finalH[x][z]);
        }
    }

    // ground too steep to climb is blocked: off the water, camps, borders and gates, and never in the cove
    let cliffs = 0;
    for (let x = 1; x < N - 1; x++) {
        for (let z = 1; z < N - 1; z++) {
            if (isWater(x, z) || planked(x, z) || borderKind[x][z] || gateAt.has(x * N + z) || campFloor.has(x * N + z) || areaOf[x][z] === COVE || areaOf[x][z] === AREA_NONE) continue;
            let m = 0;
            for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) m = Math.max(m, Math.abs(finalH[x + a][z + b] - finalH[x][z]));
            if (m >= 26) {
                cliffAt[x][z] = true;
                cliffs++;
            }
        }
    }
    // ...unless that cuts something off: walk from the camp with every gate open, and wherever open ground or
    // something to use (a loc, npc or item) can't be reached, open the cliff tiles that would let you in
    const passable = (x: number, z: number) => {
        if (!inBounds(x, z)) return false;
        if (gateAt.has(x * N + z) || footbridgeAt.has(x * N + z)) return true;
        if (isWater(x, z)) return bridgeOnMap(x, z);
        return !borderKind[x][z];
    };
    const targets: P[] = [...locs, ...npcs, ...objs].filter(t => areaOf[t.x]?.[t.z] !== AREA_NONE).map(t => [t.x, t.z]);
    const flood = (useCliffs: boolean) => {
        const seen = new Uint8Array(N * N);
        const sx = C + BRACKENFORD[0];
        const sz = C + BRACKENFORD[1];
        const q: P[] = [[sx, sz]];
        seen[sx * N + sz] = 1;
        for (let i = 0; i < q.length; i++) {
            const [x, z] = q[i];
            for (const [a, b] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]] as P[]) {
                if (!passable(a, b) || (useCliffs && cliffAt[a][b]) || seen[a * N + b]) continue;
                seen[a * N + b] = 1;
                q.push([a, b]);
            }
        }
        return seen;
    };
    // only what can be reached without any cliffs has to stay reachable
    const before = flood(false);
    const was = (x: number, z: number) => inBounds(x, z) && before[x * N + z] === 1;
    let opened = 0;
    for (let pass = 0; pass < 60; pass++) {
        const seen = flood(true);
        const reached = (x: number, z: number) => inBounds(x, z) && seen[x * N + z] === 1;
        // open ground nobody can reach, and things nobody can stand next to
        const stuck = new Set<number>();
        for (let x = 1; x < N - 1; x++) for (let z = 1; z < N - 1; z++) if (!cliffAt[x][z] && was(x, z) && !isWater(x, z) && !reached(x, z)) stuck.add(x * N + z);
        for (const [x, z] of targets) {
            const around: P[] = [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]];
            if (around.some(([a, b]) => was(a, b)) && !around.some(([a, b]) => reached(a, b))) stuck.add(x * N + z);
        }
        if (!stuck.size) break;
        // open every cliff tile next to a stuck tile that also touches reached ground (or another cliff, next pass)
        let any = 0;
        for (const k of stuck) {
            const x = Math.floor(k / N), z = k % N;
            for (let a = x - 1; a <= x + 1; a++)
                for (let b = z - 1; b <= z + 1; b++) {
                    if (!inBounds(a, b) || !cliffAt[a][b]) continue;
                    if ([[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]].some(([c, d]) => reached(c, d)) || pass > 20) {
                        cliffAt[a][b] = false;
                        any++;
                    }
                }
        }
        // grow the stuck set's reach by one ring of cliffs if nothing touched reached ground this pass
        if (!any) {
            for (const k of stuck) {
                const x = Math.floor(k / N), z = k % N;
                for (const [a, b] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]] as P[]) if (inBounds(a, b) && cliffAt[a][b]) { cliffAt[a][b] = false; any++; }
            }
        }
        opened += any;
        if (!any) {
            console.log(`terrain: ${stuck.size} tiles still out of reach`);
            break;
        }
    }
    console.log(`terrain: heights up to h${top}; ${cliffs - opened} cliff tiles blocked (${opened} opened to keep everything reachable)`);
}
// a level-1 tile's height is counted from the ground under it: rescale it so bridges keep their absolute height
const scaleUpper = (x: number, z: number, data: string) =>
    data.replace(/^h(\d+)/, (_, n) => `h${Math.max(0, Math.round(VS * (groundH(x, z) + Number(n)) - finalH[x][z]))}`);

for (let sx = 0; sx < SQUARES; sx++) {
    for (let sz = 0; sz < SQUARES; sz++) {
        const lines: string[] = ['==== MAP ===='];
        for (let lx = 0; lx < 64; lx++) {
            for (let lz = 0; lz < 64; lz++) {
                const x = sx * 64 + lx;
                const z = sz * 64 + lz;
                const parts = [`h${finalH[x][z]}`];
                const corner = shoreShape(x, z);
                // the footbridge's water isn't marked blocked, so the game client will walk it once it's built;
                // until then the world blocks it (Island.ts)
                const gate = footbridgeAt.has(x * N + z) || gateAt.has(x * N + z);
                const block = gate ? [] : ['f1'];
                if (planked(x, z)) parts.push(`o${FLOOR.bridge}`);
                else if (isWater(x, z)) parts.push(`o${FLOOR.water}`, ...block);
                else if (corner) {
                    const rot = DIAGONAL[corner];
                    parts.push(rot ? `o${FLOOR.water};1;${rot}` : `o${FLOOR.water};1`, ...block);
                } else if (overlay[x][z]) parts.push(overlay[x][z]!);
                if (borderKind[x][z] && !gate && !isWater(x, z)) parts.push('f1'); // a border: only its gate gets through
                else if (cliffAt[x][z] || ringWall.has(x * N + z)) parts.push('f1'); // too steep to climb, or the Wyrm's Ring wall
                if (roofed[x][z]) parts.push('f4'); // indoors: the roof hides while you stand here
                parts.push(`u${under(x, z)}`);
                lines.push(`0 ${lx} ${lz}: ${parts.join(' ')}`);
            }
        }
        for (let lx = 0; lx < 64; lx++)
            for (let lz = 0; lz < 64; lz++) {
                const bridge = upper.get((sx * 64 + lx) * N + sz * 64 + lz);
                if (bridge) lines.push(`1 ${lx} ${lz}: ${scaleUpper(sx * 64 + lx, sz * 64 + lz, bridge)}`);
                else if (roofSpace[sx * 64 + lx][sz * 64 + lz]) lines.push(`1 ${lx} ${lz}: f16`);
            }
        const inSquare = (p: { x: number; z: number }) => p.x >= sx * 64 && p.x < sx * 64 + 64 && p.z >= sz * 64 && p.z < sz * 64 + 64;
        lines.push('==== LOC ====');
        for (const l of locs.filter(inSquare)) lines.push(`${l.level ?? 0} ${l.x - sx * 64} ${l.z - sz * 64}: ${treeLook(l)} ${l.shape} ${l.angle}`);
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
        '// bump LAYOUT when the island is reshaped: characters saved on an older layout wake at the hearth camp (login.rs2)',
        `^worldgen_layout = ${LAYOUT}`,
        `^worldgen_spawn = ${coord(C + BRACKENFORD[0] - 4, C + BRACKENFORD[1] - 3)}`,
        `^worldgen_min = ${coord(0, 0)}`,
        `^worldgen_max = 3_${ORIGIN_MX + SQUARES - 1}_${ORIGIN_MZ + SQUARES - 1}_63_63`,
        '// skills: where the teleport spells land (worldgen/scripts/skills.rs2)',
        ...Object.entries(TELEPORTS).map(([name, [dx, dz]]) => `^wm_tele_${name} = ${coord(C + dx, C + dz)}`),
        '// Farming: the four Thornby plots (worldgen/scripts/farming.rs2)',
        ...plotAt.map(([x, z], i) => `^wm_plot${i + 1} = ${coord(C + x, C + z)}`),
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
    town: [104, 156, 74] // villages read by their roofs and lanes, not as a disc
};
// buildings show as roofs with a dark outline, so the villages read when the map is zoomed in
const roofEdge = (x: number, z: number) => !roofed[x - 1]?.[z] || !roofed[x + 1]?.[z] || !roofed[x]?.[z - 1] || !roofed[x]?.[z + 1];
const pixels = new Uint8Array(N * N * 3);
for (let x = 0; x < N; x++) {
    for (let z = 0; z < N; z++) {
        const b = biome(x, z);
        let [r, g, bl] = BIOME_COLOUR[b];
        if (bridgeOnMap(x, z)) [r, g, bl] = [132, 92, 52];
        else if (fresh[x][z]) [r, g, bl] = [58, 118, 178];
        else if (b === 'sea' && elev[x][z] > -0.06) [r, g, bl] = [44, 92, 150];
        else if (roofed[x][z]) [r, g, bl] = roofEdge(x, z) ? [70, 44, 34] : [142, 74, 52];
        else if (overlay[x][z]) [r, g, bl] = [150, 132, 104];
        else if (treeTiles.has(x * N + z)) [r, g, bl] = [38, 84, 34];
        else if (oreTiles.has(x * N + z)) [r, g, bl] = [226, 146, 48];
        if (b === 'mountain' && elev[x][z] > 0.75 && !oreTiles.has(x * N + z)) [r, g, bl] = [112, 110, 104];
        // the borders between areas: rocky ridges and thorn hedges
        if (borderKind[x][z] === 'ridge' && !isWater(x, z)) [r, g, bl] = [124, 112, 96];
        else if (borderKind[x][z] === 'thorns' && !isWater(x, z)) [r, g, bl] = [40, 66, 34];
        // the biomes show in their own colours
        if (b !== 'sea' && b !== 'beach' && !bridgeOnMap(x, z) && !fresh[x][z]) {
            const region = regionAt(x, z);
            const tree = treeTiles.has(x * N + z);
            if (region === 'redwood') [r, g, bl] = tree ? [112, 30, 26] : [150, 58, 46];
            else if (region === 'birch') [r, g, bl] = tree ? [150, 120, 40] : [176, 156, 70];
            else if (region === 'ash' && b !== 'mountain') [r, g, bl] = tree ? [40, 36, 34] : [86, 82, 78];
            else if (region === 'fen' && b === 'swamp') [r, g, bl] = tree ? [70, 40, 86] : [96, 70, 110];
            else if (region === 'greyspine' && elev[x][z] > 0.58 && b !== 'grass') [r, g, bl] = [226, 230, 234];
        }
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
// stands of the better woodcutting trees (one icon per stand); plain trees are everywhere, so they get none
const TREE_NAME: Record<number, string> = { [LOC.willow]: 'willow', [LOC.maple]: 'maple', [LOC.yew]: 'yew', [LOC.magic]: 'magic' };
const GOOD_TREES = [LOC.willow, LOC.maple, LOC.yew, LOC.magic];
for (const c of clusters(
    locs.filter(l => GOOD_TREES.includes(l.id)),
    5
)) {
    if (c.members.length < 3 && !c.members.some(l => l.id === LOC.magic)) continue;
    const kinds = GOOD_TREES.filter(id => c.members.some(l => l.id === id)).map(id => TREE_NAME[id]);
    pois.push({ kind: 'trees', x: c.x, z: c.z, name: 'Trees: ' + kinds.join(', ') });
}
// village names sit just north of each village on the world map
const VILLAGE_NAMES = ['Hearth camp', 'Gullhaven shore', 'Thornby ruins'];
const labels = VILLAGES.map(([vx, vz], i) => ({ x: ORIGIN_MX * 64 + C + vx, z: ORIGIN_MZ * 64 + C + vz + 10, name: VILLAGE_NAMES[i] }));
// several things can fight you at once in the Wyrm's Ring: our block at the end of multiway.csv (one line per 8x8 zone)
{
    const file = 'data/src/maps/multiway.csv';
    const old = fs.readFileSync(file, 'ascii').replace(/\r/g, '').split('\n// wenmoor\n')[0].replace(/\n+$/, '');
    const zones = [...new Set(wenmoorMulti.map(([x, z]) => `0_${ORIGIN_MX + (x >> 6)}_${ORIGIN_MZ + (z >> 6)}_${x & 56}_${z & 56}`))];
    fs.writeFileSync(file, old + '\n// wenmoor\n' + zones.join('\n') + '\n');
}
for (const l of landmarkLabels) labels.push({ x: ORIGIN_MX * 64 + l.x, z: ORIGIN_MZ * 64 + l.z, name: l.name });
fs.writeFileSync(
    path.join(WEB_DIR, 'island.json'),
    JSON.stringify({
        seed: SEED,
        originX: ORIGIN_MX * 64,
        originZ: ORIGIN_MZ * 64,
        size: N,
        cell: CELL,
        town: [ORIGIN_MX * 64 + C + BRACKENFORD[0], ORIGIN_MZ * 64 + C + BRACKENFORD[1]],
        townRadius: TOWN_R,
        villages: VILLAGES.map(([vx, vz]) => [ORIGIN_MX * 64 + C + vx, ORIGIN_MZ * 64 + C + vz]),
        places: PLACES.map(p => ({ name: p.name, x: ORIGIN_MX * 64 + C + p.at[0], z: ORIGIN_MZ * 64 + C + p.at[1] })),
        areas: cells,
        labels,
        pois: pois.map(p => ({ kind: p.kind, x: ORIGIN_MX * 64 + p.x, z: ORIGIN_MZ * 64 + p.z, name: p.name }))
    }) + '\n'
);

// the areas for the engine (src/engine/Island.ts locks them, src/engine/Fog.ts greys them on the map): one character
// per 2x2 tiles, the area's index in base 36 ('.' for the sea), and each gate's tiles and what blocks it
{
    const AREA_CELL = 2;
    let grid = '';
    for (let cz = 0; cz < N / AREA_CELL; cz++) {
        for (let cx = 0; cx < N / AREA_CELL; cx++) {
            const counts = new Map<number, number>();
            for (let dx = 0; dx < AREA_CELL; dx++)
                for (let dz = 0; dz < AREA_CELL; dz++) {
                    const a = areaOf[cx * AREA_CELL + dx][cz * AREA_CELL + dz];
                    if (a >= 0) counts.set(a, (counts.get(a) ?? 0) + 1);
                }
            const top = [...counts].sort((p, q) => q[1] - p[1])[0];
            grid += top ? top[0].toString(36) : '.';
        }
    }
    const abs = ([x, z]: P) => [ORIGIN_MX * 64 + x, ORIGIN_MZ * 64 + z];
    const xz = ([x, z]: number[]) => ({ x, z });
    const areas = AREAS.map((a, i) => {
        const g = gateData.find(d => d.area === i);
        return {
            id: a.id,
            name: a.name,
            at: abs([C + a.at[0], C + a.at[1]]),
            from: a.from ?? -1,
            project: a.project ?? null,
            obstacle: a.obstacle ?? null,
            gate: g ? { tiles: g.tiles.map(abs), blockers: g.blockers.map(b => ({ ...b, x: ORIGIN_MX * 64 + b.x, z: ORIGIN_MZ * 64 + b.z })), alongX: g.alongX } : null
        };
    });
    fs.writeFileSync(
        'src/engine/IslandData.ts',
        [
            '/* eslint-disable quotes */',
            `// written by tools/worldgen/Generate.ts (seed ${SEED}). Coordinates are absolute tiles.`,
            "// the footbridge's tiles, the islet's centre and which way the planks run",
            `export const FOOTBRIDGE = ${JSON.stringify(footbridgeData)};`,
            '// the areas in the order they open: where each is, the project that opens it and its gate (tiles, and the scenery blocking it)',
            `export const AREAS: { id: string; name: string; at: number[]; from: number; project: string | null; obstacle: string | null; gate: { tiles: number[][]; blockers: { id: number; x: number; z: number; shape: number; angle: number }[]; alongX: boolean } | null }[] = ${JSON.stringify(areas)};`,
            `// which area each 2x2 tiles of the island is in (base 36 index into AREAS, ${ISLET.toString(36)} = Saltwind islet, '.' = sea), rows from the south`,
            "// where you start, and where anyone found in an area that isn't open yet is sent back to",
            `export const CAMP = ${JSON.stringify(abs([C + BRACKENFORD[0] - 4, C + BRACKENFORD[1] - 3]))};`,
            "// the hearth camp's builds (src/engine/Island.ts): the plot on the map, and what stands there once it's built",
            `export const CAMP_BUILDS: { id: string; plot: { id: number; x: number; z: number }; locs: { id: number; x: number; z: number; angle: number }[] }[] = ${JSON.stringify(
                campBuilds.map(b => ({ id: b.id, plot: { ...b.plot, ...xz(abs([b.plot.x, b.plot.z])) }, locs: b.locs.map(l => ({ ...l, ...xz(abs([l.x, l.z])) })) }))
            )};`,
            `export const AREA_GRID = { originX: ${ORIGIN_MX * 64}, originZ: ${ORIGIN_MZ * 64}, size: ${N}, cell: ${AREA_CELL}, islet: ${ISLET}, cells: '${grid}' };`,
            ''
        ].join('\n')
    );
}

// what each area holds, to check every area has a chest and the start has the basics
{
    const inArea = (x: number, z: number) => areaOf[x]?.[z] ?? -1;
    const rows = [...AREAS.map(a => a.id), 'islet'].map((id, i) => {
        const p = pois.filter(q => inArea(q.x, q.z) === i);
        const onBorder = pois.filter(q => inArea(q.x, q.z) === i && borderKind[q.x][q.z]).map(q => q.name);
        const ores = new Set(locs.filter(l => ORES.includes(l.id) && inArea(l.x, l.z) === i).map(l => ORE_NAME[l.id]));
        const trees = new Set(locs.filter(l => TREES.includes(l.id) && inArea(l.x, l.z) === i).map(l => TREE_NAME[l.id] ?? 'plain'));
        const fish = npcs.filter(n => FISH.includes(n.id) && (inArea(n.x, n.z) === i || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oz]) => inArea(n.x + ox, n.z + oz) === i))).length;
        return `  ${id}: chests ${p.filter(q => q.kind === 'bank' || q.kind === 'chest').length}, fish ${fish}, ores ${[...ores].join('/')}, trees ${[...trees].join('/')}${onBorder.length ? ', ON BORDER: ' + onBorder.join(', ') : ''}`;
    });
    console.log('area contents:\n' + rows.join('\n'));
}

const count = (ids: number[]) => locs.filter(l => ids.includes(l.id)).length;
if (process.env.WG_SITES) for (const t of skillSites) console.log(`${t.name}: ${t.x},${t.z}  ::tele ${coord(C + t.x, C + t.z).replace(/_/g, ',')}`);
const freshTiles = fresh.flat().filter(Boolean).length;
console.log(
    `world seed ${SEED}: ${N}x${N} tiles, ${RIVERS.length} rivers, ${isBridge.flat().filter(Boolean).length} bridge tiles, ${freshTiles} fresh water tiles, ${count(TREES)} trees, ${count(ORES)} rocks, ${locs.length - count(TREES) - count(ORES)} other objects, ${npcs.length} npcs`
);
