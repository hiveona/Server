/* global window, document, requestAnimationFrame, MouseEvent, KeyboardEvent, HTMLInputElement, HTMLCanvasElement */
// Mobile HUD for the single-player web build.
//
// The game client always draws its classic 789x532 layout onto #canvas. In mobile mode this
// script scales the canvas so only the 3D view fills the screen, and shows the rest of the
// classic layout as a pixel-art stone HUD: a status box, a round minimap, a labelled tab bar, a tile
// inventory and a chat list. Anything that must stay exactly as the game draws it (other side
// panels, dialogues) is shown as a live copy of that part of the canvas. Taps are passed back
// to the client at the matching spot, so every game feature keeps working without changing it.
(() => {
    const GW = 789;
    const GH = 532;
    const VIEW = { x: 8, y: 11, w: 512, h: 334 };
    const SIDE = { x: 562, y: 231, w: 190, h: 261 };
    const MAP = { x: 598, y: 26, w: 120, h: 120 }; // just the map circle, without the old frame
    const FIRE_VARP = 310; // wm_fire (data/src/pack/varp.pack): 0 no fire near, 1 a camp fire, else 1 + minutes left
    const COMPASS = { x: 557, y: 5, w: 36, h: 36 };
    const CHAT = { x: 8, y: 352, w: 505, h: 120 };
    const LAYOUT_KEY = 'hud.layout'; // old settings, cleared on start
    const VIEW_KEY = 'hud.view';
    const PORTRAIT_FILL = 1; // share of a portrait screen the 3D view covers (all of it; the HUD floats on top)

    // icon paths (24x24, stroked)
    const ICON = {
        combat: 'M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4',
        stats: 'M4 20V11M10 20V5M16 20v-6M21 20H3',
        quests: 'M6 3h9l4 4v14H6zM9 9h6M9 13h6M9 17h4',
        inventory: 'M7 8V6a5 5 0 0 1 10 0v2M5 8h14l-1 13H6zM9 13h6',
        equipment: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
        magic: 'M3 21l11-11M15 4V2M15 12v-2M19 7h2M9 7h2M18 4l1.5-1.5M18 10l1.5 1.5',
        friends: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
        ignore: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8',
        logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
        options: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12h2M3 12h2M12 3v2M12 19v2M17 7l1.5-1.5M5.5 18.5L7 17M17 17l1.5 1.5M5.5 5.5L7 7',
        run: 'M13 2L4 14h7l-1 8 9-12h-7z',
        music: 'M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
        more: 'M5 12h.01M12 12h.01M19 12h.01',
        menu: 'M4 6h16M4 12h16M4 18h16',
        chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
        close: 'M6 6l12 12M18 6L6 18',
        map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14',
        heart: 'M12 21l-8.6-8.6a5.5 5.5 0 0 1 7.8-7.8L12 5.4l.8-.8a5.5 5.5 0 0 1 7.8 7.8z',
        star: 'M12 2l2.4 7.2H22l-6.1 4.5 2.3 7.3L12 16.5 5.8 21l2.3-7.3L2 9.2h7.6z'
    };

    // the classic tabs: id, name, icon and the spot to click on the canvas
    const TABS = [
        { id: 0, name: 'Combat', icon: 'combat', x: 566, y: 213 },
        { id: 1, name: 'Stats', icon: 'stats', x: 594, y: 212 },
        { id: 2, name: 'Quests', icon: 'quests', x: 622, y: 212 },
        { id: 3, name: 'Inventory', icon: 'inventory', x: 657, y: 211 },
        { id: 4, name: 'Equipment', icon: 'equipment', x: 691, y: 212 },
        { id: 6, name: 'Magic', icon: 'magic', x: 749, y: 213 },
        { id: 8, name: 'Friends', icon: 'friends', x: 597, y: 510 },
        { id: 9, name: 'Ignore', icon: 'ignore', x: 624, y: 510 },
        { id: 10, name: 'Logout', icon: 'logout', x: 659, y: 510 },
        { id: 11, name: 'Options', icon: 'options', x: 694, y: 510 },
        { id: 12, name: 'Run', icon: 'run', x: 721, y: 510 },
        { id: 13, name: 'Music', icon: 'music', x: 751, y: 510 }
    ];
    const tab = id => TABS.find(t => t.id === id);
    // the tab bar: three groups of classic tabs (a switch at the top of the panel picks within a group) and Menu.
    // single-player: no Quests (they point at the old world), Friends, Ignore or Logout (saves are automatic)
    const GROUPS = [
        { key: 'bag', name: 'Bag', icon: 'inventory', tabs: [3] },
        { key: 'gear', name: 'Gear', icon: 'equipment', tabs: [4, 0, 6], labels: ['Equipment', 'Combat', 'Spells'] },
        { key: 'skills', name: 'Skills', icon: 'stats', tabs: [] }, // the 12 skills: drawn by the HUD, not the classic Stats tab
        { key: 'tasks', name: 'Tasks', icon: 'tasks', tabs: [] } // scripts and town jobs: drawn by the HUD, not a game tab
    ];
    const groupOf = id => GROUPS.find(g => g.tabs.includes(id));
    const MORE = [11, 13]; // Options, with Music as its second page (run is the energy bar on the status box)

    // skills in the game's order: name, short label for the badge, colour.
    // Skill overhaul: 12 skills. Merged stats (Strength, Hitpoints, Fletching, Herblore, Runecraft) mirror the skill
    // that absorbed them and removed ones (Prayer, Firemaking, Agility, Thieving) never change, so neither is listed.
    const SKILLS = [
        ['Melee', 'Mel', '#c0392b'],
        ['Defence', 'Def', '#5b7fd6'],
        null,
        null,
        ['Ranged', 'Rng', '#6b8e23'],
        null,
        ['Magic', 'Mage', '#6c7bd8'],
        ['Cooking', 'Cook', '#9b4fc0'],
        ['Woodcutting', 'WC', '#8b6b3d'],
        null,
        ['Fishing', 'Fish', '#5aa0d8'],
        null,
        ['Crafting', 'Craft', '#a67c52'],
        ['Smithing', 'Smith', '#8a8a8a'],
        ['Mining', 'Mine', '#7a8c99'],
        null,
        null,
        null,
        null,
        ['Farming', 'Farm', '#4f9a35'],
        null
    ];
    // the Skills sheet: groups of [stat, what the skill is for]; a null stat is a skill that is still to come
    const SKILL_SHEET = [
        [
            'Gather',
            [
                [8, 'Logs for building, bows and fires'],
                [14, 'Ore, stone and gems'],
                [10, 'Fish to cook'],
                [19, 'Crops, herbs and flax from the Thornby plots']
            ]
        ],
        [
            'Make',
            [
                [13, 'Weapons, armour and tools'],
                [12, 'Bows, arrows, leather and jewellery'],
                [7, 'Food and potions'],
                [null, 'Carpentry', 'Builds the island projects. Coming soon']
            ]
        ],
        [
            'Fight',
            [
                [0, 'Hit more often and harder'],
                [1, 'Better armour and more health'],
                [4, 'Bows and arrows you made'],
                [6, 'Spells powered by runestones']
            ]
        ]
    ];
    // xp needed to reach each level (XP_AT[level]), the game's own curve
    const XP_AT = [0, 0];
    for (let l = 1, pts = 0; l < 99; l++) {
        pts += Math.floor(l + 300 * 2 ** (l / 7));
        XP_AT[l + 1] = Math.floor(pts / 4);
    }
    const XP_KEY = 'hud.xpdrops';

    const COLORS = {
        red: '#ff6b6b',
        gre: '#7ee07e',
        blu: '#8fb3ff',
        yel: '#ffe066',
        cya: '#66e3ff',
        mag: '#ff7cff',
        whi: '#ffffff',
        bla: '#cfcfcf',
        lre: '#ffa060',
        dre: '#ff7070',
        dbl: '#8fb3ff',
        or1: '#ffc040',
        or2: '#ff9040',
        or3: '#ff6030',
        gr1: '#d0ff40',
        gr2: '#a0ff40',
        gr3: '#70ff40'
    };

    const load = (key, fallback) => {
        try {
            return localStorage.getItem(key) ?? fallback;
        } catch {
            return fallback;
        }
    };
    const store = (key, value) => {
        try {
            localStorage.setItem(key, value);
        } catch {
            /* storage unavailable */
        }
    };

    // the phone layout is the only layout
    window.__hudLayout = 'mobile'; // the page's own phone fitting stays out of the way of the HUD
    try {
        localStorage.removeItem(LAYOUT_KEY);
        localStorage.removeItem(VIEW_KEY);
        localStorage.removeItem(XP_KEY);
    } catch {
        /* storage unavailable */
    }

    // phones need a 1:1 viewport for the HUD to size correctly
    {
        const meta = document.querySelector('meta[name=viewport]');
        if (meta) meta.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
        document.documentElement.classList.add('hud-on');
    }

    const el = (tag, attrs = {}, ...kids) => {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
            if (k === 'class') e.className = v;
            else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
            else e.setAttribute(k, v);
        }
        e.append(...kids);
        return e;
    };

    // pixel icons on a 12x12 grid ('#' = filled). Shown at 12 or 24 px so every pixel stays square.
    const PIXEL = {
        inventory: ['....####....', '...#....#...', '...#....#...', '.##########.', '.#........#.', '.#..####..#.', '.#........#.', '.#........#.', '.#........#.', '.#........#.', '.##########.', '............'],
        equipment: ['.##########.', '.#........#.', '.#.######.#.', '.#.######.#.', '.#.######.#.', '.#.######.#.', '.#..####..#.', '..#.####.#..', '..#..##..#..', '...#....#...', '....#..#....', '.....##.....'],
        stats: ['............', '.........##.', '.........##.', '.....##..##.', '.....##..##.', '.##..##..##.', '.##..##..##.', '.##..##..##.', '.##..##..##.', '.##..##..##.', '############', '............'],
        menu: ['............', '............', '.##########.', '.##########.', '............', '.##########.', '.##########.', '............', '.##########.', '.##########.', '............', '............'],
        heart: ['............', '.###....###.', '#####..#####', '############', '############', '############', '.##########.', '..########..', '...######...', '....####....', '.....##.....', '............'],
        star: ['.....##.....', '.....##.....', '....####....', '....####....', '############', '.##########.', '...######...', '...######...', '..###..###..', '..##....##..', '.##......##.', '............'],
        run: ['......###...', '.....###....', '....###.....', '...###......', '..#######...', '.......##...', '......##....', '.....##.....', '....##......', '...##.......', '..##........', '............'],
        map: ['............', '.##..##..##.', '.#.##..##.#.', '.#..#..#..#.', '.#..#..#..#.', '.#..#..#..#.', '.#..#..#..#.', '.#..#..#..#.', '.#.##..##.#.', '.##..##..##.', '............', '............'],
        close: ['##........##', '###......###', '.###....###.', '..###..###..', '...######...', '....####....', '....####....', '...######...', '..###..###..', '.###....###.', '###......###', '##........##'],
        options: ['....####....', '.#.######.#.', '.##########.', '..###..###..', '.###....###.', '.###....###.', '..###..###..', '.##########.', '.#.######.#.', '....####....', '............', '............'],
        tasks: ['..########..', '.#........#.', '.#.######.#.', '.#........#.', '.#.######.#.', '.#........#.', '.#.####...#.', '.#........#.', '.#.#####..#.', '.#........#.', '..########..', '............'],
        axe: ['..####......', '.######.....', '.#######....', '..#######...', '...####.#...', '.......#....', '......#.....', '.....#......', '....#.......', '...#........', '..#.........', '............'],
        pick: ['..######....', '.#......#...', '#...##...#..', '....##......', '....##......', '....##......', '....##......', '....##......', '....##......', '....##......', '....##......', '............'],
        fish: ['............', '............', '.......##...', '..#..######.', '..##########', '..#######.##', '..##########', '..#..######.', '.......##...', '............', '............', '............'],
        sword: ['..........##', '.........###', '........###.', '.......###..', '......###...', '.##..###....', '..#####.....', '...###......', '..#####.....', '.##..##.....', '##..........', '............'],
        chat: ['............', '.##########.', '#..........#', '#..........#', '#..........#', '#..........#', '.#########..', '..##........', '..#.........', '............', '............', '............'],
        build: ['............', '.#########..', '.#########..', '.#########..', '.....##.....', '.....##.....', '.....##.....', '.....##.....', '.....##.....', '.....##.....', '.....##.....', '............'],
        music: ['.....#######', '.....#######', '.....#.....#', '.....#.....#', '.....#.....#', '.....#.....#', '.....#...###', '.....#..####', '...###..###.', '..####......', '..###.......', '............']
    };

    // map symbols: original 16x16 pixel art, a bold outlined silhouette on a round badge whose colour says what
    // sort of place it is (blue storage, brown shops, charcoal workstations, purple magic, red people; gathering
    // spots get their own colour); "k" pixels are the black outline round each part. Kinds match the points of interest
    // that tools/worldgen/Generate.ts writes to worldmap/island.json; the order is the priority when symbols crowd.
    const MAP_COLOURS = {
        k: '#120d08',
        w: '#ffffff',
        y: '#ffd23f',
        Y: '#c7841a',
        g: '#dfe4ea',
        G: '#8b949e',
        H: '#545b64',
        n: '#c58a4a',
        N: '#7a4a22',
        r: '#e8402c',
        R: '#9c2418',
        o: '#ff9b21',
        b: '#9fe0ff',
        B: '#3d8fe0',
        p: '#e7b3ff',
        P: '#9a52d6',
        e: '#8ee05c',
        E: '#3b9a2e',
        s: '#f4c690',
        c: '#5fd0c0'
    };
    const MAP_ICONS = {
        chest: { label: 'Storage chest', bg: '#2a4f8c', px: ['................', '................', '................', '...kkkkkkkkkk...', '..knnnnnnnnnnk..', '.knwnnnnnnnnnNk.', '.knnnnnnnnnnnNk.', '.kYYYYYyyYYYYYk.', '.knnnnnywnnnnNk.', '.knnnnnyynnnnNk.', '.knnnnnnnnnnnNk.', '.kNNNNNNNNNNNNk.', '..kkkkkkkkkkkk..', '................', '................', '................'] },
        bank: { label: 'Bank', bg: '#2a4f8c', px: ['................', '......kkkk......', '.....kyyyyk.....', '....kywwyyyk....', '....kywyyyYk....', '....kyyyyyYk....', '....kyyyyYYk....', '..kkkkYYYYkkkk..', '.kyyyykkkkyyyyk.', 'kywwyyykkywwyyyk', 'kywyyyYkkywyyyYk', 'kyyyyyYkkyyyyyYk', 'kyyyyYYkkyyyyYYk', '.kYYYYk..kYYYYk.', '..kkkk....kkkk..', '................'] },
        camp: { label: 'Camp', bg: '#a0302a', px: ['................', '.......kk.......', '......kyyk......', '.....kyyyok.....', '....koyyyook....', '....koyywyok....', '...kooywwyook...', '....koyyyyok....', '...kkkkkkkkk....', '..kNnnnnnnnNk...', '...kkkkkkkkkNk..', '...knnnnnnnNk...', '..kNnnnnnnnNk...', '...kkkkkkkkk....', '................', '................'] },
        altar: { label: 'Altar', bg: '#5b2c8c', px: ['........k.......', '.......kpk......', '......kpppk.....', '.....kpwpPpk....', '.....kpwwPpk....', '....kpppwPPpk...', '.....kppPPpk....', '......kkkkk.....', '..kkkkkkkkkkkk..', '.kggggggggggggk.', '.kgGGGGGGGGGGHk.', '..kgGkkkkkkGHk..', '..kgGk....kGHk..', '..kHHk....kHHk..', '...kk......kk...', '................'] },
        furnace: { label: 'Furnace', bg: '#3c3f45', px: ['................', '................', '................', '......kkkk......', '....kkggggkk....', '...kggggggGGk...', '..kgggGGGGGGHk..', '..kgggkkkkGGHk..', '..kggkooookGHk..', '..kggkoyyokGHk..', '..kggkyyyykGHk..', '..kgGHHHHHHHHk..', '...kkkkkkkkkk...', '................', '................', '................'] },
        anvil: { label: 'Anvil', bg: '#3c3f45', px: ['................', '................', '................', '..kkkkkkkkkkkk..', '.kggggggggggggk.', '..kwwgggggggGHk.', '...kkGgggggGHk..', '.....kgggGGHk...', '.....kggGGHk....', '....kggggGGHk...', '...kgGGGGGGHHk..', '....kkkkkkkkk...', '................', '................', '................', '................'] },
        range: { label: 'Cooking range', bg: '#3c3f45', px: ['.....k...k......', '....kwk.kwk.....', '.....kwk.kwk....', '....kwk.kwk.....', '...kkkkkkkkkk...', '..kggggggggggk..', '..kGwgggggggHk..', '..kGgggggggGHk..', '...kGGGGGGGHk...', '....kHHHHHHk....', '.....kkkkkkk....', '....kokkokkok...', '...koyooyooyk...', '...koyyoyyyok...', '....kkkkkkkk....', '................'] },
        fishing: { label: 'Fishing spot', bg: '#1f6fb8', px: ['................', '................', '................', '................', '........kk......', '.....kkkbbk.k...', '...kkbbbbbbkbk..', '..kbbwkbbbbbbk..', '.kbbbbbbbbbbk...', '..kbbwwwwbbbbk..', '...kkwwwwbbkbk..', '.....kkkbbk.k...', '........kk......', '................', '................', '................'] },
        mine: { label: 'Rocks to mine', bg: '#6a5640', px: ['................', '................', '...kkkkk........', '..kgggggk.......', '.kgwgggGGk......', '.kggkkkGGGk.....', '.kgk...knGGk....', '..k...knnkGGk...', '.....knnk.kGk...', '....knnk...k....', '...knnk.........', '..knnk..........', '.knNk...........', '..kk............', '................', '................'] },
        trees: { label: 'Trees', bg: '#2c6e2a', px: ['................', '......kkkk......', '....kkeeeekk....', '...keeweeeeek...', '..keewweeeeeEk..', '..keeeeeeeeEEk..', '..keeeeeeeEEEk..', '...keeeeEEEEk...', '....kEEkkEEk....', '.....kknNkk.....', '......knNk......', '......kkkk......', '.....kNNNNk.....', '......kkkk......', '................', '................'] },
        herbs: { label: 'Herbs', bg: '#2c6e2a', px: ['................', '.....kkk........', '....keeek.......', '...keweeek......', '...keeeeEkkk....', '....keEEkkeek...', '.....kEkkeeek...', '..kkkkEkEeEk....', '.keeekEEkkk.....', '.keweEkk........', '..keEkEk........', '...kk.k.........', '................', '................', '................', '................'] },
        farm: { label: 'Farm', bg: '#2c6e2a', px: ['................', '...kk.....kk....', '..keekk.kkeek...', '..keweEkeewek...', '...keeEEEeEk....', '....kkEEkkk.....', '.....kEk........', '.....kEk........', '......k.........', '.....kkkkkk.....', '...kknnnnnnkk...', '..knnnnnnnnnNk..', '.knnNnnnNnnnNNk.', '..kkkkkkkkkkkk..', '................', '................'] },
        craft: { label: 'Crafting', bg: '#8a4a1c', px: ['................', '................', '...kkkkkkk....k.', '..knnnnnnnk..kgk', '...krrrrrk..kgk.', '...krwrrRk.kgk..', '...krrrrRkkgk...', '...krwrrRkgk....', '...krrrrRkk.....', '..knnnnnnnk.....', '...kkkkkkk......', '................', '................', '................', '................', '................'] },
        hermit: { label: 'Hermit', bg: '#a0302a', px: ['................', '................', '......kkkk......', '.....knnnnk.....', '....knnnnnNk....', '...knnssssnNk...', '...knskssksNk...', '...knssssssNk...', '...knnswwsnNk...', '..knnnswwsnnNk..', '.knnnnnwwnnnnNk.', '.knnnnnnnnnnnNk.', '..kkkkkkkkkkkk..', '................', '................', '................'] },
        store: { label: 'General store', bg: '#8a4a1c', px: ['................', '......k.k.......', '.....kNkNk......', '......kNk.......', '.....knNnk......', '....knnnnnkk....', '...knwnnnnnNk...', '...knwnnnnnNk...', '...knnnnnnnNk...', '...knnnnnnNNk...', '....kNNNNNNk....', '.....kkkkkk.....', '................', '................', '................', '................'] },
        smithy: { label: 'Armour and weapons', bg: '#8a4a1c', px: ['................', '...........kk...', '..........kwwk..', '.........kwwgk..', '........kwwgk...', '.......kwwgk....', '......kwwgk.....', '...k.kwwgk......', '..kYkwwgk.......', '..kYYwgk........', '...kYYk.........', '..knNYYk........', '.knNkkYk........', '..kk..k.........', '................', '................'] },
        clothes: { label: 'Clothes', bg: '#8a4a1c', px: ['................', '................', '................', '....kkk..kkk....', '...kBBBkkBBBk...', '..kBBBBBBBBBBk..', '..kBBBBBBBBBBk..', '...kkBBbbBBkk...', '....kBBBBBBk....', '....kyyyyyyk....', '....kBBBBBBk....', '....kBBBBBBk....', '.....kkkkkk.....', '................', '................', '................'] },
        bows: { label: 'Bows', bg: '#8a4a1c', px: ['................', '.....kk.........', '....knnk........', '.....knnk.......', '......knnk......', '......kwnnk.....', '..k...kwknnk....', '.krkkkkkkkkkkk..', '.krrggggggggggk.', '.krkkkkkkkkkkk..', '..k...kwnnk.....', '......knnk......', '.....knnk.......', '....knnk........', '.....kk.........', '................'] },
        runes: { label: 'Runes', bg: '#5b2c8c', px: ['................', '................', '.....kkkkkk.....', '....kggggggk....', '...kgGGGGGGHk...', '..kgGGGpGGGGHk..', '..kgGGpwpGGGHk..', '..kgGpwwwpGGHk..', '..kgGGpwpGGGHk..', '..kgGGGpGGGGHk..', '...kgGGGGGGHk...', '....kHHHHHHk....', '.....kkkkkk.....', '................', '................', '................'] },
        tackle: { label: 'Fishing tackle', bg: '#8a4a1c', px: ['................', '..........kk....', '.........krrk...', '........kkrrk...', '.......kgkkk....', '.......kgkk.....', '.......kgk......', '.......kgk......', '....kk.kgk......', '...kggkkgk......', '....kgGkgk......', '.....kGGGk......', '......kkk.......', '................', '................', '................'] },
        inn: { label: 'Inn', bg: '#a0302a', px: ['................', '................', '...kkkkkkk......', '..kwwwwwwwk.....', '..kwwwwwwwwk....', '..kyyyyyyykkk...', '..kywyyyyyNNNk..', '..kywyyyyykkNk..', '..kywyyyyykkNk..', '..kywyyyyyNNNk..', '..kyyyyyyykkk...', '..kYYYYYYYk.....', '...kkkkkkk......', '................', '................', '................'] },
        notice: { label: 'Job board', bg: '#8a4a1c', px: ['................', '................', '..kkkkkkkkkkkk..', '.knnnnnnnnnnnnk.', '.knwwwwnnwwwwNk.', '.knwGGwnnwwwwNk.', '.knwwwwnnwGGwNk.', '.knwGGwnnwwwwNk.', '.knwwwwnnnnnnNk.', '.kNNkNNNNNNkNNk.', '..kkNkkkkkkNkk..', '...kNk....kNk...', '...kNk....kNk...', '....k......k....', '................', '................'] },
        quest: { label: 'Quest', bg: '#a0302a', px: ['................', '.......kkk......', '......kyyyk.....', '.....kyyyyyk....', '.....kyyyyyk....', '.....kyyyyyk....', '......kyyyk.....', '......kyyyk.....', '.......kyk......', '........k.......', '.......kk.......', '......kyyk......', '.....kyyyyk.....', '......kyyk......', '.......kk.......', '................'] }
    };
    const MAP_KINDS = Object.keys(MAP_ICONS);
    const mapIcon = kind => {
        const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        s.setAttribute('viewBox', '0 0 16 16');
        s.setAttribute('aria-hidden', 'true');
        s.classList.add('hud-mapicon');
        let rects = `<circle cx="8" cy="8" r="7.6" fill="${MAP_ICONS[kind].bg}" stroke="#120d08" stroke-width="0.8"/><g shape-rendering="crispEdges">`;
        MAP_ICONS[kind].px.forEach((row, y) => [...row].forEach((c, x) => MAP_COLOURS[c] && (rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${MAP_COLOURS[c]}"/>`)));
        s.innerHTML = rects + '</g>';
        return s;
    };

    const icon = (name, fill = false) => {
        if (PIXEL[name]) {
            const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            s.setAttribute('viewBox', '0 0 12 12');
            s.setAttribute('aria-hidden', 'true');
            s.setAttribute('shape-rendering', 'crispEdges');
            s.classList.add('hud-px');
            let rects = '';
            PIXEL[name].forEach((row, y) => [...row].forEach((c, x) => c === '#' && (rects += `<rect x="${x}" y="${y}" width="1" height="1"/>`)));
            s.innerHTML = `<g fill="currentColor">${rects}</g>`;
            return s;
        }
        const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        s.setAttribute('viewBox', '0 0 24 24');
        s.setAttribute('aria-hidden', 'true');
        s.innerHTML = fill ? `<path d="${ICON[name]}" fill="currentColor"/>` : `<path d="${ICON[name]}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
        return s;
    };

    window.addEventListener('DOMContentLoaded', start);

    function start() {
        const game = document.getElementById('canvas');
        const box = document.getElementById('game');
        const mirrors = [];
        let client = null;
        const viewMode = 'fill'; // the game always fills the screen
        let windowOpen = false;

        // ---------- sending input to the client ----------
        const toClient = (gx, gy) => {
            const r = game.getBoundingClientRect();
            return { clientX: r.left + (gx * r.width) / GW, clientY: r.top + (gy * r.height) / GH };
        };

        // The client works out what is under the cursor once per frame and a click uses that list,
        // so move the cursor there first and click a few frames later.
        const hover = (gx, gy) => client && game.dispatchEvent(new MouseEvent('mousemove', toClient(gx, gy)));
        // Waiting a fixed time isn't enough: when the game is slow (a busy phone, the GPU renderer) a frame can
        // take longer than that, the click then uses the list for wherever the finger last was in the world,
        // and the character walks there. So wait until the game has drawn twice since the cursor moved.
        // (hud's frame loop wraps the game's draw() so every frame it draws is counted.)
        let draws = 0;
        const countDraws = () => {
            if (!client || client.hudDraws) return;
            const draw = client.draw;
            client.draw = function (...args) {
                draws++;
                return draw.apply(this, args);
            };
            client.hudDraws = true;
        };
        const afterDraws = (since, n, fn, started = performance.now()) => {
            countDraws();
            if (draws - since >= n || performance.now() - started > 1500) fn();
            else requestAnimationFrame(() => afterDraws(since, n, fn, started));
        };

        // a click at a point on the classic 789x532 layout. On phones the client decides left vs
        // right click from how long the finger was down, so set that up too.
        // hoveredAt: the draw count when the cursor was already moved there (null = move it now)
        const click = (gx, gy, right = false, hoveredAt = null, tries = 0) => {
            if (!client) return;
            countDraws();
            if (hoveredAt === null || draws - hoveredAt < 2) {
                if (hoveredAt === null) {
                    hover(gx, gy);
                    hoveredAt = draws;
                }
                afterDraws(hoveredAt, 2, () => click(gx, gy, right, -Infinity, tries));
                return;
            }
            // something else moved the game's cursor meanwhile (the browser's own mouse events after a touch):
            // put it back and wait again, so the click never uses the list for some other spot
            if (tries < 3 && (Math.abs(client.mouseX - gx) > 2 || Math.abs(client.mouseY - gy) > 2)) {
                click(gx, gy, right, null, tries + 1);
                return;
            }
            const p = toClient(gx, gy);
            client.time = right ? performance.now() - 1000 : performance.now();
            game.dispatchEvent(new MouseEvent('mousemove', p));
            game.dispatchEvent(new MouseEvent('mousedown', { ...p, button: right ? 2 : 0 }));
            game.dispatchEvent(new MouseEvent('mouseup', { ...p, button: right ? 2 : 0 }));
        };

        const press = key => {
            const code = key === 'Enter' ? 'Enter' : key === ' ' ? 'Space' : 'Key' + key.toUpperCase();
            game.dispatchEvent(new KeyboardEvent('keydown', { key, code }));
            game.dispatchEvent(new KeyboardEvent('keyup', { key, code }));
        };
        const typeText = text => {
            for (const ch of text) press(ch);
            press('Enter');
        };

        // the 2D canvas the game really draws into (lighting effects may put a WebGL canvas in front)
        const source = () => game.__fx2d?.canvas || game;

        // ---------- live copies of parts of the canvas ----------
        const mirror = (region, { interactive = true } = {}) => {
            const cv = el('canvas', { class: 'hud-mirror' });
            cv.width = region.w;
            cv.height = region.h;
            mirrors.push({ cv, region, ctx: cv.getContext('2d') });
            if (interactive) touchable(cv, region);
            return cv;
        };

        // tap = left click, hold = right click (options menu)
        const touchable = (node, region) => {
            let timer = null;
            let start = null;
            let held = false;
            const point = e => {
                const r = node.getBoundingClientRect();
                return { x: region.x + ((e.clientX - r.left) * region.w) / r.width, y: region.y + ((e.clientY - r.top) * region.h) / r.height };
            };
            node.addEventListener('pointerdown', e => {
                e.preventDefault();
                node.setPointerCapture?.(e.pointerId);
                countDraws();
                start = { x: e.clientX, y: e.clientY, p: point(e), d: draws };
                hover(start.p.x, start.p.y);
                held = false;
                clearTimeout(timer);
                timer = setTimeout(() => {
                    held = true;
                    click(start.p.x, start.p.y, true, start.d);
                    navigator.vibrate?.(15);
                }, 300); // same hold time as the 3D view
            });
            node.addEventListener('pointermove', e => {
                if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) clearTimeout(timer);
            });
            node.addEventListener('pointerup', e => {
                clearTimeout(timer);
                if (!start) return;
                const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12;
                if (!held && !moved) click(start.p.x, start.p.y, false, start.d);
                start = null;
            });
            node.addEventListener('pointercancel', () => (clearTimeout(timer), (start = null)));
            node.addEventListener('contextmenu', e => e.preventDefault());
        };

        // ---------- build the HUD ----------
        window.hudIcon = icon; // bot.js draws its icons with the same pixel set
        const hud = el('div', { id: 'hud' });

        // The client has its own phone keyboard: a hidden text box it focuses for amount prompts
        // (and marks "autofocus"). The HUD has its own amount box instead, and while that hidden
        // box holds focus, Android brings up the keyboard on every tap. So it never gets focus here.
        // (The party sheet's name box, party.js, is a real text box and keeps it.)
        const keepClientKeyboardShut = t => {
            if (t instanceof HTMLInputElement && !hud.contains(t) && !t.closest('.party')) {
                t.removeAttribute('autofocus');
                t.blur();
            }
        };
        document.addEventListener('focusin', e => keepClientKeyboardShut(e.target), true);
        keepClientKeyboardShut(document.activeElement);

        // status: health and run energy as short bars in one box; tap for skills
        const stat = (cls, iconName) => {
            const value = el('b', {}, '');
            const fill = el('i', {});
            const row = el('span', { class: 'hud-stat ' + cls }, icon(iconName, true), el('span', { class: 'hud-stat-bar' }, fill), value);
            row.fill = fill;
            row.num = value;
            return row;
        };
        const hp = stat('hp', 'heart');
        const run = stat('run', 'run');
        // campfire warmth: a line under the bars while you stand near a fire (varp wm_fire, src/engine/Campfire.ts)
        const fireLine = el('span', { class: 'hud-fire', hidden: '' }, '');
        hud.append(el('button', { class: 'hud-status hud-glass', 'aria-label': 'Health: open skills', onclick: () => openGroup('skills') }, hp, run, fireLine));
        // the run bar is its own switch: tap it to run or walk (the client presses the Run tab's button for us)
        run.setAttribute('role', 'switch');
        run.setAttribute('aria-label', 'Run');
        run.addEventListener('click', e => {
            e.stopPropagation();
            if (!client) return;
            client.pendingRunMode = client.varps?.[173] === 1 ? 0 : 1;
            navigator.vibrate?.(10);
        });

        // minimap: a clean circle with your arrow and a compass "N" on the rim, nothing else to tap by mistake.
        // Tapping it opens the world map, which holds the zoom and compass buttons.
        const northBadge = el('span', { class: 'hud-north', 'aria-hidden': 'true' }, 'N');
        const youArrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        youArrow.setAttribute('viewBox', '0 0 24 24');
        youArrow.setAttribute('aria-hidden', 'true');
        youArrow.classList.add('hud-you');
        youArrow.innerHTML = '<path d="M12 3l7 17-7-4-7 4z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/>';
        const mmLayer = el('div', { class: 'hud-mm-icons', 'aria-hidden': 'true' });
        // locked areas greyed on the minimap (drawn from the world map's picture, turned with the camera)
        const mmFog = el('canvas', { class: 'hud-mm-fog', width: String(MAP.w * 2), height: String(MAP.h * 2) });
        mmLayer.append(mmFog);
        const mapBox = el(
            'button',
            { class: 'hud-map hud-glass', 'aria-label': 'Open the world map', onclick: () => setWorldMap(true) },
            mirror(MAP, { interactive: false }),
            mmLayer,
            el('div', { class: 'hud-map-shade', 'aria-hidden': 'true' }),
            youArrow,
            northBadge
        );
        const areaLabel = el('div', { class: 'hud-area hud-glass', hidden: '' }, '');
        // minimap zoom: the client draws the ground smaller, so you see further around you
        const MM_ZOOMS = [1, 1.5, 2];
        let mmZoom = MM_ZOOMS.indexOf(Number(load('hud.minimapZoom', 1)));
        if (mmZoom < 0) mmZoom = 0;
        const mmZoomButton = el('button', { class: 'hud-wm-chip hud-wm-mini', 'aria-label': 'Minimap zoom', onclick: () => setMmZoom((mmZoom + 1) % MM_ZOOMS.length) }, '');
        const setMmZoom = i => {
            mmZoom = Math.max(0, Math.min(MM_ZOOMS.length - 1, i));
            store('hud.minimapZoom', String(MM_ZOOMS[mmZoom]));
            mmZoomButton.textContent = 'Minimap ' + ['near', 'mid', 'far'][mmZoom];
        };
        setMmZoom(mmZoom);
        hud.append(el('div', { class: 'hud-mapwrap' }, mapBox, areaLabel));
        // portrait: a small map button with the area you're in, instead of the round minimap
        const mapBtnName = el('span', { class: 'hud-mapbtn-name' }, '');
        let mapNameTimer = 0;
        hud.append(
            el(
                'div',
                { class: 'hud-mapbtn-wrap' },
                el('button', { class: 'hud-mapbtn', 'aria-label': 'Open the world map', onclick: () => setWorldMap(true) }, icon('map'), el('span', { class: 'hud-mapbtn-n', 'aria-hidden': 'true' }, 'N')),
                mapBtnName
            )
        );

        // minimap symbols, placed with the same maths the client uses for its own map dots
        const mmIcons = new Map();
        const MM_CENTRE = { x: 655 - MAP.x, y: 88 - MAP.y }; // your white dot, in MAP pixels
        const MM_RADIUS = 54;
        const drawMinimapIcons = () => {
            const me = client?.localPlayer;
            if (!island || !me) return;
            const yaw = (((client.orbitCameraYaw || 0) + (client.minimapAnticheatAngle || 0)) & 0x7ff) * ((2 * Math.PI) / 2048);
            const sin = Math.sin(yaw);
            const cos = Math.cos(yaw);
            const zoom = (((client.minimapZoom || 0) + 256) * (client.minimapScale || 1)) / 256;
            const reach = (MM_RADIUS * zoom) / 4 + 2; // tiles
            const meX = (me.x >> 7) + client.sceneBaseTileX;
            const meZ = (me.z >> 7) + client.sceneBaseTileZ;
            const placed = [];
            const scale = MAP.w / Math.max(1, mmLayer.clientWidth);
            const gap = 17 * scale; // symbols (16px badges) don't overlap on screen
            drawMinimapFog(me, sin, cos, zoom);
            drawMinimapParty(me, sin, cos, zoom);
            for (const p of island.pois || []) {
                let node = mmIcons.get(p);
                const near = shown(p.kind) && Math.abs(p.x - meX) < reach && Math.abs(p.z - meZ) < reach && !fogLock(p.x, p.z);
                if (!near) {
                    if (node) node.style.display = 'none';
                    continue;
                }
                // fine units (1/32 tile, like the client's minimap) from you to the middle of the tile
                const dx = ((p.x - client.sceneBaseTileX) * 128 + 64 - me.x) / 32;
                const dy = ((p.z - client.sceneBaseTileZ) * 128 + 64 - me.z) / 32;
                const x = (dy * sin + dx * cos) / zoom;
                const y = (dy * cos - dx * sin) / zoom;
                const show = Math.hypot(x, y) < MM_RADIUS - 8 * scale && !placed.some(q => Math.abs(q.x - x) < gap && Math.abs(q.y - y) < gap);
                if (!node) {
                    node = mapIcon(p.kind);
                    mmIcons.set(p, node);
                    mmLayer.append(node);
                }
                node.style.display = show ? '' : 'none';
                if (!show) continue;
                placed.push({ x, y });
                node.style.left = ((MM_CENTRE.x + x) / MAP.w) * 100 + '%';
                node.style.top = ((MM_CENTRE.y - y) / MAP.h) * 100 + '%';
            }
        };

        // locked areas on the minimap: the same picture as the world map's, turned and scaled the way the client
        // draws its map (k minimap pixels per tile; the canvas is twice the MAP's pixels)
        const mmFogCtx = mmFog.getContext('2d');
        const drawMinimapFog = (me, sin, cos, zoom) => {
            mmFogCtx.setTransform(1, 0, 0, 1, 0, 0);
            mmFogCtx.clearRect(0, 0, mmFog.width, mmFog.height);
            if (!fog.locked || !fog.w) return;
            const k = (4 / zoom) * 2;
            const mx = me.x / 128 + client.sceneBaseTileX - island.originX;
            const mz = me.z / 128 + client.sceneBaseTileZ - island.originZ;
            const cx = MM_CENTRE.x * 2;
            const cy = MM_CENTRE.y * 2;
            const top = island.size; // canvas row 0 is the north edge
            const c = FOG_CELL * k;
            mmFogCtx.imageSmoothingEnabled = true;
            mmFogCtx.filter = 'blur(2px)'; // soft edges, like the world map's
            mmFogCtx.setTransform(c * cos, c * sin, -c * sin, c * cos, cx + k * cos * (0 - mx) + k * sin * (top - mz), cy - k * cos * (top - mz) + k * sin * (0 - mx));
            mmFogCtx.drawImage(fogCanvas, 0, 0);
        };
        // your other characters on the minimap: a coloured dot with their initial, pinned to the rim when further away
        const mmMembers = new Map();
        const drawMinimapParty = (me, sin, cos, zoom) => {
            const seen = new Set();
            for (const m of fog.party) {
                if (m.me || m.level !== client.currentLevel) continue;
                seen.add(m.name);
                let node = mmMembers.get(m.name);
                if (!node) {
                    node = el('i', { class: 'hud-mm-member' }, m.display.charAt(0).toUpperCase());
                    mmMembers.set(m.name, node);
                    mmLayer.append(node);
                }
                node.style.setProperty('--c', memberColour(m.name));
                const dx = ((m.x - client.sceneBaseTileX) * 128 + 64 - me.x) / 32;
                const dy = ((m.z - client.sceneBaseTileZ) * 128 + 64 - me.z) / 32;
                let x = (dy * sin + dx * cos) / zoom;
                let y = (dy * cos - dx * sin) / zoom;
                const d = Math.hypot(x, y);
                const rim = MM_RADIUS - 7;
                node.classList.toggle('far', d > rim);
                if (d > rim) {
                    x = (x / d) * rim;
                    y = (y / d) * rim;
                }
                node.style.left = ((MM_CENTRE.x + x) / MAP.w) * 100 + '%';
                node.style.top = ((MM_CENTRE.y - y) / MAP.h) * 100 + '%';
                node.style.display = '';
            }
            for (const [name, node] of mmMembers) if (!seen.has(name)) node.style.display = 'none';
        };

        // world map of the generated island
        let island = null;
        const build = typeof BUILD !== 'undefined' ? BUILD : String(Date.now()); // eslint-disable-line no-undef
        fetch('worldmap/island.json?v=' + build)
            .then(r => (r.ok ? r.json() : null))
            .then(j => {
                island = j;
                island.pois = (island.pois || []).filter(p => MAP_ICONS[p.kind]).sort((a, b) => MAP_KINDS.indexOf(a.kind) - MAP_KINDS.indexOf(b.kind));
                buildWorldIcons();
                drawWorld();
                fogStart();
            })
            .catch(() => {});

        // ---------- locked areas: greyed on the maps until an island project opens them (src/engine/Fog.ts) ----------
        // (there was a fog of war here until December 2026; its old saves are cleared below)
        for (const k of ['singleplayer.fog', 'singleplayer.fog.done', 'singleplayer.fog2', 'singleplayer.fog2.done']) localStorage.removeItem(k);
        const FOG_CELL = 2; // tiles per cell
        const LOCK_COLOUR = [70, 72, 78, 120]; // a grey veil over places an island project still has to open
        const fog = { w: 0, locked: null, locks: [], party: [] };
        const fogCanvas = document.createElement('canvas');
        const fogCtx = fogCanvas.getContext('2d');
        // is this island tile behind a project that isn't built yet? (the lock, or null)
        const fogLock = (x, z) => {
            if (!fog.locked || !island) return null;
            const lx = x - island.originX;
            const lz = z - island.originZ;
            if (lx < 0 || lz < 0 || lx >= island.size || lz >= island.size) return null;
            const i = fog.locked[Math.floor(lz / FOG_CELL) * fog.w + Math.floor(lx / FOG_CELL)];
            return i >= 0 ? (fog.locks.find(l => l.i === i) ?? null) : null;
        };
        const fogStart = () => {
            if (typeof window.singlePlayerFog !== 'function' || !island) return;
            const send = () => window.singlePlayerFog({ type: 'load', originX: island.originX, originZ: island.originZ, size: island.size });
            if (window.singlePlayerWorldUp) send();
            else (window.singlePlayerReady || Promise.resolve()).then(send);
        };
        // the picture: one pixel per cell, row 0 = north, a grey veil where it's locked
        const paintFog = () => {
            const w = fog.w;
            fogCanvas.width = fogCanvas.height = w;
            const img = fogCtx.createImageData(w, w);
            for (let cz = 0; cz < w; cz++) {
                for (let cx = 0; cx < w; cx++) {
                    if (fog.locked[cz * w + cx] < 0) continue;
                    const o = ((w - 1 - cz) * w + cx) * 4;
                    for (let k = 0; k < 4; k++) img.data[o + k] = LOCK_COLOUR[k];
                }
            }
            fogCtx.putImageData(img, 0, 0);
        };
        // each character keeps one colour on both maps (in the order of the party portraits)
        const MEMBER_COLOURS = ['#ffd24a', '#5ad1ff', '#ff86c8', '#9be36b'];
        const memberOrder = [];
        const memberColour = name => {
            let roster = [];
            try {
                roster = JSON.parse(load('singleplayer.party', '[]'));
            } catch {
                roster = [];
            }
            let i = Array.isArray(roster) ? roster.indexOf(name) : -1;
            if (i === -1) {
                if (!memberOrder.includes(name)) memberOrder.push(name);
                i = (Array.isArray(roster) ? roster.length : 0) + memberOrder.indexOf(name);
            }
            return MEMBER_COLOURS[i % MEMBER_COLOURS.length];
        };
        window.addEventListener('sp-fog', e => {
            const m = e.detail;
            if (!m || !island) return;
            if (m.kind === 'fog-all') {
                fog.w = Math.ceil(island.size / FOG_CELL);
                // each cell's locked area ('.' = open): a number per cell, -1 where it's open
                fog.locked = new Int8Array(fog.w * fog.w).fill(-1);
                if (typeof m.locked === 'string' && m.locked.length === fog.locked.length) {
                    for (let i = 0; i < m.locked.length; i++) if (m.locked[i] !== '.') fog.locked[i] = parseInt(m.locked[i], 36);
                }
                fog.locks = Array.isArray(m.locks) ? m.locks : [];
                buildLockLabels();
                paintFog();
                drawWorld();
            } else if (m.kind === 'fog') {
                if (Array.isArray(m.party)) fog.party = m.party;
                if (worldOpen) drawWorld();
            }
        });
        // ---------- world map: pinch or buttons to zoom, drag to look around, symbols for useful places ----------
        const HIDDEN_KEY = 'hud.mapHidden';
        let hiddenKinds = new Set(String(load(HIDDEN_KEY, '')).split(',').filter(Boolean));
        const shown = kind => MAP_ICONS[kind] && !hiddenKinds.has(kind);
        const wmView = el('div', { class: 'hud-wm-view' });
        const wmImg = el('img', { class: 'hud-wm-img', src: 'worldmap/island.png?v=' + build, alt: 'Map of the island', draggable: 'false' });
        const wmLayer = el('div', { class: 'hud-wm-layer' });
        fogCanvas.className = 'hud-wm-fog';
        // every character of yours, each in its own colour; the one you play glows
        const wmMembers = el('div', { class: 'hud-wm-layer' });
        const youMarker = el('div', { class: 'hud-wm-you' }, el('span', {}, 'You'));
        // tap a symbol or any spot: its name and a Walk here button; the walk itself is auto-play's (bot.js)
        const wmTipName = el('span', {});
        const wmWalk = el('button', { class: 'hud-wm-walk', type: 'button' }, 'Walk here');
        const wmTip = el('div', { class: 'hud-wm-tip', hidden: '' }, wmTipName, wmWalk);
        const wmPin = el('div', { class: 'hud-wm-pin', hidden: '' });
        const wmDest = el('div', { class: 'hud-wm-dest', hidden: '' });
        wmView.append(wmImg, fogCanvas, wmLayer, wmDest, wmMembers, youMarker, wmPin, wmTip);
        const zoomBtn = (label, text, fn) => el('button', { class: 'hud-wm-btn', 'aria-label': label, onclick: fn }, text);
        const wmLegend = el('div', { class: 'hud-wm-legend' });
        const worldMap = el(
            'section',
            { class: 'hud-worldmap hud-glass', 'aria-label': 'World map', hidden: '' },
            el(
                'div',
                { class: 'hud-panel-head' },
                el('h2', {}, 'Wenmoor'),
                el(
                    'div',
                    { class: 'hud-wm-tools' },
                    zoomBtn('Zoom out', '−', () => zoomBy(1 / 1.6)),
                    zoomBtn('Zoom in', '+', () => zoomBy(1.6)),
                    zoomBtn('Centre on me', '◎', () => centreOnMe()),
                    zoomBtn('Face north', 'N', () => click(COMPASS.x + 18, COMPASS.y + 18)),
                    el('button', { class: 'hud-wm-close', 'aria-label': 'Close map', onclick: () => setWorldMap(false) }, icon('close'))
                )
            ),
            wmView,
            wmLegend
        );
        hud.append(worldMap);

        // the view: `scale` screen pixels per tile, centred on island tile (cx, cz) (z counts up to the north)
        const wm = { scale: 2, cx: 0, cz: 0, w: 1, h: 1, ready: false };
        const MAX_SCALE = 12;
        const minScale = () => Math.min(wm.w, wm.h) / (island ? island.size : 384);
        const clampView = () => {
            const size = island ? island.size : 384;
            wm.scale = Math.max(minScale(), Math.min(MAX_SCALE, wm.scale));
            const hw = wm.w / 2 / wm.scale;
            const hh = wm.h / 2 / wm.scale;
            wm.cx = hw * 2 >= size ? size / 2 : Math.max(hw, Math.min(size - hw, wm.cx));
            wm.cz = hh * 2 >= size ? size / 2 : Math.max(hh, Math.min(size - hh, wm.cz));
        };
        // island tile -> pixel in the view
        const toView = (x, z) => ({ x: wm.w / 2 + (x - wm.cx) * wm.scale, y: wm.h / 2 - (z - wm.cz) * wm.scale });
        const wmIcons = [];
        const buildWorldIcons = () => {
            wmLayer.textContent = '';
            wmIcons.length = 0;
            if (!island) return;
            for (const l of island.labels || []) {
                const node = el('div', { class: 'hud-wm-label' }, l.name);
                wmLayer.append(node);
                wmIcons.push({ node, label: true, x: l.x - island.originX, z: l.z - island.originZ });
            }
            const pois = (island.pois || []).filter(p => MAP_ICONS[p.kind]).sort((a, b) => MAP_KINDS.indexOf(a.kind) - MAP_KINDS.indexOf(b.kind));
            for (const p of pois) {
                const node = el('button', { class: 'hud-wm-poi', 'aria-label': p.name }, mapIcon(p.kind));
                node.addEventListener('click', e => {
                    e.stopPropagation();
                    showTip(p, node);
                });
                wmLayer.append(node);
                wmIcons.push({ node, poi: p, x: p.x - island.originX + 0.5, z: p.z - island.originZ + 0.5 });
            }
            // the legend doubles as a filter
            wmLegend.textContent = '';
            for (const kind of MAP_KINDS.filter(k => pois.some(p => p.kind === k))) {
                const chip = el('button', { class: 'hud-wm-chip', 'aria-pressed': String(shown(kind)) }, mapIcon(kind), MAP_ICONS[kind].label);
                chip.addEventListener('click', () => {
                    if (hiddenKinds.has(kind)) hiddenKinds.delete(kind);
                    else hiddenKinds.add(kind);
                    store(HIDDEN_KEY, [...hiddenKinds].join(','));
                    chip.setAttribute('aria-pressed', String(shown(kind)));
                    drawWorld();
                });
                wmLegend.append(chip);
            }
            wmLegend.append(mmZoomButton); // the minimap's own zoom lives here now, off the minimap
        };
        // places an island project opens: their name, what it takes, and a tap to the Island sheet
        const wmLocks = [];
        const buildLockLabels = () => {
            for (const it of wmLocks) it.node.remove();
            wmLocks.length = 0;
            if (!island) return;
            for (const l of fog.locks) {
                // the ones you can build now say what opens them; the ones further on only their name
                const node = el('button', { class: 'hud-wm-lock' + (l.next ? '' : ' far'), type: 'button' }, el('b', {}, '🔒 ' + l.name), l.next ? el('small', {}, l.label) : '');
                node.addEventListener('click', e => {
                    e.stopPropagation();
                    setWorldMap(false);
                    setTasks(true, 'island');
                });
                node.addEventListener('pointerdown', e => e.stopPropagation());
                wmLayer.append(node);
                wmLocks.push({ node, x: l.x - island.originX + 0.5, z: l.z - island.originZ + 0.5 });
            }
        };
        let tipFor = null;
        let tipAt = null; // { x, z, name, walkName, pin } in island tiles
        let walkingTo = null; // where a walk from the map is going, shown as a flag while it lasts
        const canWalk = () => typeof window.singlePlayerBot === 'function';
        const showTip = (p, node) => {
            tipFor = p;
            openTip({ x: p.x - island.originX + 0.5, z: p.z - island.originZ + 0.5, name: p.name, walkName: p.name, pin: false });
            placeTip(node);
        };
        const openTip = at => {
            tipAt = at;
            const lock = fogLock(Math.floor(at.x) + island.originX, Math.floor(at.z) + island.originZ);
            wmTipName.textContent = lock && !at.name.includes('(locked)') ? `${at.name} · opens with: ${lock.label}` : at.name;
            wmWalk.hidden = !canWalk() || !!lock;
            wmTip.hidden = false;
            wmPin.hidden = !at.pin;
            drawWorld();
        };
        const closeTip = () => {
            tipFor = null;
            tipAt = null;
            wmTip.hidden = true;
            wmPin.hidden = true;
        };
        const placeTip = node => {
            wmTip.style.left = node.style.left;
            wmTip.style.top = node.style.top;
            keepTipInView();
        };
        // the tip is centred over its spot; near an edge, slide it back inside the map
        const keepTipInView = () => {
            const half = wmTip.offsetWidth / 2;
            const x = parseFloat(wmTip.style.left) || 0;
            if (half && wm.w > half * 2 + 8) wmTip.style.left = Math.max(half + 4, Math.min(wm.w - half - 4, x)) + 'px';
        };
        // a name for a plain spot: the village it's in, or the kind of land
        const spotName = (x, z) => {
            const t = { x: Math.floor(x) + island.originX, z: Math.floor(z) + island.originZ };
            const lock = fogLock(t.x, t.z);
            if (lock) return `${lock.name} (locked)`;
            for (const l of island.labels || []) if (Math.hypot(l.x - t.x, l.z - 20 - t.z) < 22) return l.name;
            const a = areaName(t);
            return a ? 'the ' + a.charAt(0).toLowerCase() + a.slice(1) : 'the marked spot';
        };
        wmWalk.addEventListener('click', e => {
            e.stopPropagation();
            if (!tipAt || !island) return;
            const to = { x: Math.floor(tipAt.x) + island.originX, z: Math.floor(tipAt.z) + island.originZ, name: tipAt.walkName };
            window.singlePlayerBot({ type: 'start', settings: { walk: to } });
            walkingTo = { x: Math.floor(tipAt.x) + 0.5, z: Math.floor(tipAt.z) + 0.5 };
            closeTip();
            setWorldMap(false);
        });
        wmWalk.addEventListener('pointerdown', e => e.stopPropagation());
        window.addEventListener('sp-bot', e => {
            const st = e.detail && e.detail.status;
            if (st && !(st.running && st.walk)) walkingTo = null;
        });
        const drawWorld = () => {
            if (!island || worldMap.hidden) return;
            const r = wmView.getBoundingClientRect();
            if (!r.width) return;
            wm.w = r.width;
            wm.h = r.height;
            if (!wm.ready) {
                wm.ready = true;
                const t = playerTile();
                wm.scale = Number(load('hud.mapScale', 3)) || 3;
                wm.cx = t ? t.x - island.originX : island.town[0] - island.originX;
                wm.cz = t ? t.z - island.originZ : island.town[1] - island.originZ;
            }
            clampView();
            const size = island.size;
            const tl = toView(0, size);
            wmImg.style.width = wmImg.style.height = size * wm.scale + 'px';
            wmImg.style.transform = `translate(${tl.x}px, ${tl.y}px)`;
            fogCanvas.hidden = !fog.locked;
            fogCanvas.style.width = fogCanvas.style.height = fog.w * FOG_CELL * wm.scale + 'px';
            fogCanvas.style.transform = `translate(${tl.x}px, ${tl.y}px)`;
            // symbols keep their size; when they crowd together, the more useful one wins
            const placed = [];
            const gap = 15;
            for (const it of wmIcons) {
                const p = toView(it.x, it.z);
                let show = p.x > -20 && p.y > -20 && p.x < wm.w + 20 && p.y < wm.h + 20;
                // a locked place shows its symbols greyed (what's there to work towards), and its own label instead of a name
                const lockAt = it.poi ? fogLock(Math.floor(it.x) + island.originX, Math.floor(it.z) + island.originZ) : null;
                it.node.classList.toggle('locked', !!lockAt);
                // a locked area's own name gives way to its lock label
                if (show && it.label && fogLock(Math.floor(it.x) + island.originX, Math.floor(it.z - 20) + island.originZ)) show = false;
                if (show && it.poi) {
                    show = shown(it.poi.kind) && !placed.some(q => Math.abs(q.x - p.x) < gap && Math.abs(q.y - p.y) < gap);
                    if (show) placed.push(p);
                }
                it.node.hidden = !show;
                if (show) {
                    it.node.style.left = p.x + 'px';
                    it.node.style.top = p.y + 'px';
                }
                if (it.poi && it.poi === tipFor) {
                    if (show) placeTip(it.node);
                    else wmTip.hidden = true;
                }
            }
            if (tipAt && !tipFor) {
                const p = toView(tipAt.x, tipAt.z);
                wmTip.style.left = wmPin.style.left = p.x + 'px';
                wmTip.style.top = wmPin.style.top = p.y + 'px';
                keepTipInView();
            }
            for (const it of wmLocks) {
                const p = toView(it.x, it.z);
                it.node.style.left = p.x + 'px';
                it.node.style.top = p.y + 'px';
            }
            wmDest.hidden = !walkingTo;
            if (walkingTo) {
                const p = toView(walkingTo.x, walkingTo.z);
                wmDest.style.left = p.x + 'px';
                wmDest.style.top = p.y + 'px';
            }
            const t = playerTile();
            const me = fog.party.find(m => m.me);
            youMarker.hidden = !t;
            if (t) {
                const p = toView(t.x - island.originX + 0.5, t.z - island.originZ + 0.5);
                youMarker.style.left = p.x + 'px';
                youMarker.style.top = p.y + 'px';
                if (me) {
                    youMarker.style.setProperty('--c', memberColour(me.name));
                    youMarker.firstChild.textContent = fog.party.length > 1 ? `${me.display} (you)` : 'You';
                }
            }
            drawMembers();
        };
        // your other characters, wherever they are on the island
        const wmMemberNodes = new Map();
        const drawMembers = () => {
            const seen = new Set();
            for (const m of fog.party) {
                if (m.me) continue;
                seen.add(m.name);
                let node = wmMemberNodes.get(m.name);
                if (!node) {
                    node = el('div', { class: 'hud-wm-member' }, el('span', {}, m.display));
                    wmMemberNodes.set(m.name, node);
                    wmMembers.append(node);
                }
                node.style.setProperty('--c', memberColour(m.name));
                const p = toView(m.x - island.originX + 0.5, m.z - island.originZ + 0.5);
                node.style.left = p.x + 'px';
                node.style.top = p.y + 'px';
                node.hidden = false;
            }
            for (const [name, node] of wmMemberNodes) if (!seen.has(name)) node.hidden = true;
        };
        const zoomAt = (factor, px, py) => {
            // keep the point under (px, py) where it is
            const before = { x: wm.cx + (px - wm.w / 2) / wm.scale, z: wm.cz - (py - wm.h / 2) / wm.scale };
            wm.scale = Math.max(minScale(), Math.min(MAX_SCALE, wm.scale * factor));
            wm.cx = before.x - (px - wm.w / 2) / wm.scale;
            wm.cz = before.z + (py - wm.h / 2) / wm.scale;
            store('hud.mapScale', String(wm.scale));
            drawWorld();
        };
        const zoomBy = f => zoomAt(f, wm.w / 2, wm.h / 2);
        const centreOnMe = () => {
            const t = playerTile();
            if (!t || !island) return;
            wm.cx = t.x - island.originX;
            wm.cz = t.z - island.originZ;
            drawWorld();
        };
        // one finger drags, two fingers pinch; a mouse wheel zooms on desktop
        const fingers = new Map();
        let pinch = null;
        let dragged = false;
        wmView.addEventListener('pointerdown', e => {
            if (e.target.closest('.hud-wm-poi')) return;
            wmView.setPointerCapture?.(e.pointerId);
            fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            dragged = false;
            pinch = null;
        });
        wmView.addEventListener('pointermove', e => {
            const f = fingers.get(e.pointerId);
            if (!f) return;
            const r = wmView.getBoundingClientRect();
            if (fingers.size >= 2) {
                f.x = e.clientX;
                f.y = e.clientY;
                const [a, b] = [...fingers.values()];
                const dist = Math.hypot(a.x - b.x, a.y - b.y);
                const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
                if (pinch) {
                    wm.cx -= (mid.x - pinch.mid.x) / wm.scale;
                    wm.cz += (mid.y - pinch.mid.y) / wm.scale;
                    zoomAt(dist / pinch.dist, mid.x, mid.y);
                }
                pinch = { dist: Math.max(1, dist), mid };
                dragged = true;
                return;
            }
            const dx = e.clientX - f.x;
            const dy = e.clientY - f.y;
            if (!dragged && Math.hypot(dx, dy) < 6) return;
            dragged = true;
            f.x = e.clientX;
            f.y = e.clientY;
            wm.cx -= dx / wm.scale;
            wm.cz += dy / wm.scale;
            drawWorld();
        });
        const lift = e => {
            fingers.delete(e.pointerId);
            pinch = null;
            if (!dragged && fingers.size === 0 && !e.target.closest('.hud-wm-poi, .hud-wm-tip')) {
                // tap an empty spot to mark it (and walk there); tap again to clear the mark
                if (tipAt || !island) closeTip();
                else {
                    const r = wmView.getBoundingClientRect();
                    const x = wm.cx + (e.clientX - r.left - wm.w / 2) / wm.scale;
                    const z = wm.cz - (e.clientY - r.top - wm.h / 2) / wm.scale;
                    if (x >= 0 && z >= 0 && x < island.size && z < island.size) {
                        const name = spotName(x, z);
                        openTip({ x: Math.floor(x) + 0.5, z: Math.floor(z) + 0.5, name: name.charAt(0).toUpperCase() + name.slice(1), walkName: name, pin: true });
                    }
                }
            }
        };
        wmView.addEventListener('pointerup', lift);
        wmView.addEventListener('pointercancel', lift);
        wmView.addEventListener(
            'wheel',
            e => {
                e.preventDefault();
                const r = wmView.getBoundingClientRect();
                zoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - r.left, e.clientY - r.top);
            },
            { passive: false }
        );
        // double tap zooms in
        let lastTap = 0;
        wmView.addEventListener('pointerup', e => {
            if (dragged || e.target.closest('.hud-wm-poi, .hud-wm-tip')) return;
            const now = performance.now();
            if (now - lastTap < 300) {
                const r = wmView.getBoundingClientRect();
                zoomAt(2, e.clientX - r.left, e.clientY - r.top);
                lastTap = 0;
            } else lastTap = now;
        });
        window.addEventListener('resize', () => drawWorld());

        let worldOpen = false;
        const setWorldMap = open => {
            worldOpen = open;
            worldMap.hidden = !open;
            hud.classList.toggle('world-open', open);
            if (open) {
                wm.ready = false; // open on where you are
                closeTip();
                requestAnimationFrame(drawWorld);
            }
        };

        // the skill guide's Find: open the map on a spot (absolute tile coords) with a pin, its name and Walk here
        window.hudShowOnMap = (x, z, name) => {
            if (!island) return;
            setWorldMap(true);
            wm.ready = true;
            wm.scale = Math.max(3, Number(load('hud.mapScale', 3)) || 3);
            wm.cx = x - island.originX + 0.5;
            wm.cz = z - island.originZ + 0.5;
            openTip({ x: x - island.originX + 0.5, z: z - island.originZ + 0.5, name, walkName: name, pin: true });
        };

        // where you are, as island tile coordinates
        const playerTile = () => {
            const p = client?.localPlayer;
            if (!p) return null;
            return { x: (p.x >> 7) + client.sceneBaseTileX, z: (p.z >> 7) + client.sceneBaseTileZ };
        };
        // each area's mood on the GPU renderer: the colour of its light and of its haze, how much haze colour, how thick.
        // Blended by how near each area's heart is, so the light changes gradually as you walk (GpuWorld.setMood).
        const MOODS = {
            'Driftwood Cove': [1.02, 1.0, 0.97, 0.8, 0.86, 0.91, 0, 1],
            'Redwood Vale': [1.07, 0.99, 0.9, 0.93, 0.84, 0.7, 0.4, 1.1],
            'Willow Banks': [0.97, 1.04, 0.96, 0.78, 0.9, 0.84, 0.25, 1],
            Thornwood: [0.86, 0.95, 0.9, 0.42, 0.52, 0.5, 0.6, 1.5],
            'Gull Bay': [1.0, 1.02, 1.06, 0.78, 0.88, 0.96, 0.2, 0.85],
            'Spore Marsh': [0.92, 1.0, 0.84, 0.58, 0.66, 0.46, 0.7, 1.7],
            'Highland Moors': [0.96, 0.97, 1.03, 0.8, 0.82, 0.9, 0.35, 1.15],
            Greyspine: [0.93, 0.99, 1.09, 0.92, 0.95, 1.0, 0.6, 1.3],
            'Ash Fields': [1.1, 0.93, 0.82, 0.62, 0.48, 0.4, 0.65, 1.5],
            'The Hollow Keep': [0.88, 0.86, 0.98, 0.36, 0.34, 0.44, 0.7, 1.6],
            // a small place inside the marsh: dim violet light so the mushrooms' glow carries (9th value: how far it reaches)
            'The Capwood': [0.7, 0.7, 0.95, 0.4, 0.3, 0.6, 0.8, 1.8, 14],
            "Wyrm's Ring": [0.62, 0.78, 0.8, 0.22, 0.4, 0.42, 0.85, 1.9, 12]
        };
        setInterval(() => {
            const t = island && window.GpuWorld?.setMood && playerTile();
            if (!t) return;
            const mood = [0, 0, 0, 0, 0, 0, 0, 0];
            let total = 0;
            for (const place of [...island.places, ...(island.labels || [])]) {
                const m = MOODS[place.name];
                if (!m) continue;
                // small places (9th value) count for far more than the area round them while you stand in them
                const w = (m[8] ? 12 : 1) / (1 + Math.pow(Math.hypot(t.x - place.x, t.z - place.z) / (m[8] || 40), 4));
                total += w;
                for (let i = 0; i < 8; i++) mood[i] += m[i] * w;
            }
            if (total > 0) window.GpuWorld.setMood(mood.map(v => v / total));
        }, 500);
        // ---------- boss bar: the Sporewyrm's name and health while it is on screen, and the shake when its spores burst ----------
        {
            const fill = el('span', { class: 'hud-boss-fill' });
            const name = el('span', { class: 'hud-boss-name' });
            const bar = el('div', { class: 'hud-boss', hidden: '' }, name, el('span', { class: 'hud-boss-bar' }, fill));
            hud.append(bar);
            const canvas = document.getElementById('canvas');
            const tick = () => {
                requestAnimationFrame(tick);
                const fx = window.GpuFx;
                if (!fx || !window.GpuWorld?.enabled) {
                    if (!bar.hidden) bar.hidden = true;
                    return;
                }
                const now = fx.now();
                const seen = fx.wyrmSeen >= 0 && now - fx.wyrmSeen < 0.5;
                if (bar.hidden === seen) bar.hidden = !seen;
                if (seen) {
                    if (name.textContent !== fx.wyrmName) name.textContent = fx.wyrmName;
                    fill.style.width = `${Math.max(0, Math.min(1, fx.wyrmHp)) * 100}%`;
                    bar.classList.toggle('low', fx.wyrmHp <= 0.34);
                }
                const left = fx.wyrmShakeUntil - now;
                canvas.style.translate = left > 0 ? `${(Math.random() - 0.5) * 14 * left}px ${(Math.random() - 0.5) * 14 * left}px` : '';
            };
            tick();
        }
        const AREA = { g: 'meadows', f: 'forest', w: 'swamp', h: 'hills', m: 'mountains', b: 'beach', s: 'coast' };
        const areaName = t => {
            if (!island || !t) return null;
            const lx = t.x - island.originX;
            const lz = t.z - island.originZ;
            if (lx < 0 || lz < 0 || lx >= island.size || lz >= island.size) return null;
            const dx = t.x - island.town[0];
            const dz = t.z - island.town[1];
            const d = Math.hypot(dx, dz);
            if (d < island.townRadius + 4) return 'Brackenford';
            const cols = island.size / island.cell;
            const code = island.areas[Math.floor(lz / island.cell) * cols + Math.floor(lx / island.cell)];
            const kind = AREA[code] || 'wilds';
            if (d < 60) return kind[0].toUpperCase() + kind.slice(1) + ' near town';
            const side = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'Eastern' : 'Western') : dz > 0 ? 'Northern' : 'Southern';
            return `${side} ${kind}`;
        };

        // ---------- skill icons, cut out of the game's own Stats tab ----------
        // The Stats tab draws each skill's icon in a 3x7 grid. The first time after login the HUD opens Stats for a
        // few frames (without showing a panel), lifts each icon off its stone background and keeps it, so XP drops,
        // level-ups, the Tasks sheet and the strips show the game's real icons.
        const ICON_KEY = 'hud.skillIcons.v1';
        const STAT_CELLS = { 0: [0, 0], 3: [1, 0], 14: [2, 0], 2: [0, 1], 16: [1, 1], 13: [2, 1], 1: [0, 2], 15: [1, 2], 10: [2, 2], 4: [0, 3], 17: [1, 3], 7: [2, 3], 5: [0, 4], 12: [1, 4], 11: [2, 4], 6: [0, 5], 9: [1, 5], 8: [2, 5], 20: [0, 6] };
        let skillIcons = null;
        try {
            skillIcons = JSON.parse(load(ICON_KEY, 'null'));
        } catch {
            skillIcons = null;
        }
        const skillIcon = i => {
            if (i === 19) return newSkillIcon('farming'); // Farming: drawn for Wenmoor
            const url = skillIcons?.[i];
            return url ? el('img', { class: 'hud-skill-icon', src: url, alt: '', draggable: 'false' }) : null;
        };
        window.hudSkillIcon = skillIcon; // bot.js uses them too
        // icons for the skills still to come, drawn for Wenmoor in the same 25x27 size as the game's skill icons
        const NEW_ICON_COLOURS = { k: '#140e06', g: '#3d9a2a', G: '#7cd04a', d: '#24611a', b: '#6b4421', B: '#966230', n: '#462c14', s: '#9696a0', S: '#cdd0d7', D: '#5a5c64', w: '#b0783e', W: '#d6a05c', o: '#784e24', r: '#3c2814' };
        const NEW_ICONS = {
            farming: [
                '.........................',
                '...............kkkk......',
                '.............kkGGGGk.....',
                '............kGGGGGgk.....',
                '...kkkk....kGGGGggdk.....',
                '..kGGGGk...kGGgggddk.....',
                '.kGGGgggk..kGgggdddk.....',
                '.kGgggggdk.kgggddk.k.....',
                '.kkgggggddkkgddkk........',
                '...kkggdddkkgdk..........',
                '.....kkkddkgdk...........',
                '.......kkkkgdk...........',
                '..........kgdk...........',
                '..........kgdk...........',
                '..........kgdk...........',
                '.......kkkkgdkkkk........',
                '.....kkBBBkgdkBBBkk......',
                '....kBBBBBkgdkBBBBBk.....',
                '...kBBbBBBBkkBBBbBBBk....',
                '..kBBBBBBbBBBBBBBBbBBk...',
                '..kbBBbBBBBBbBBBBBBBbk...',
                '.kbbbbbbbbbbbbbbbbbbbbk..',
                '.knbbnbbbbnbbbbnbbbnbbk..',
                '.knnnnnnnnnnnnnnnnnnnnk..',
                '..kkkkkkkkkkkkkkkkkkkk...',
                '.........................',
                '.........................'
            ],
            carpentry: [
                '.........................',
                '.........................',
                '..kkkk...................',
                '.kSSSSk..................',
                '.kSsssDk.................',
                '..kSsssDDk...............',
                '...kSsssDk...............',
                '....kSsssDDk.............',
                '.....kSsssDk.............',
                '......kSsssDDk...........',
                '.......kSsssDk...........',
                '........kSsssDDk.........',
                '.........kSssDkWWk.......',
                '..........kSDkWwwok......',
                '...........kkWwwwok......',
                '..........kkWwwwok.......',
                '.kkkkkkkkkWwwwokkkkkkkk..',
                'kWWWWWWWWkWwwokWWWWWWWWk.',
                'kWwwwwwwwkkookwwwwwwwwok.',
                'kWwwrwwwwwwkkwwwwwrwwwok.',
                'kWwwwwwwwwwwwwwwwwwwwwok.',
                'kWwwwwwwwwwwwwwwwwwwwwok.',
                'kooooooooooooooooooooook.',
                '.kkkkkkkkkkkkkkkkkkkkkk..',
                '.........................',
                '.........................',
                '.........................'
            ]
        };
        const newIconUrls = {};
        const newSkillIcon = name => {
            if (!newIconUrls[name]) {
                const cv = el('canvas');
                cv.width = 25;
                cv.height = 27;
                const ctx = cv.getContext('2d');
                NEW_ICONS[name].forEach((row, y) =>
                    [...row].forEach((c, x) => {
                        if (c === '.') return;
                        ctx.fillStyle = NEW_ICON_COLOURS[c];
                        ctx.fillRect(x, y, 1, 1);
                    })
                );
                newIconUrls[name] = cv.toDataURL();
            }
            return el('img', { class: 'hud-skill-icon', src: newIconUrls[name], alt: '', draggable: 'false' });
        };
        const captureSkillIcons = () => {
            const ctx = source().getContext('2d', { willReadFrequently: true });
            if (!ctx) return false;
            const icons = {};
            const W = 25;
            const H = 27;
            for (const [i, [col, row]] of Object.entries(STAT_CELLS)) {
                const img = ctx.getImageData(SIDE.x + 4 + 63 * col, SIDE.y + 4 + 31 * row, W, H);
                const d = img.data;
                // flood the stone background away from the edges; the icons' dark outlines stop it
                const stone = k => {
                    const mx = Math.max(d[k], d[k + 1], d[k + 2]);
                    return d[k + 3] && mx - Math.min(d[k], d[k + 1], d[k + 2]) < 26 && mx >= 50 && mx <= 150;
                };
                const stack = [];
                for (let x = 0; x < W; x++) stack.push(x, 0, x, H - 1);
                for (let y = 0; y < H; y++) stack.push(0, y, W - 1, y);
                while (stack.length) {
                    const y = stack.pop();
                    const x = stack.pop();
                    if (x < 0 || y < 0 || x >= W || y >= H) continue;
                    const k = (y * W + x) * 4;
                    if (!stone(k)) continue;
                    d[k + 3] = 0;
                    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
                }
                let solid = 0;
                for (let k = 3; k < d.length; k += 4) if (d[k]) solid++;
                if (solid < 30) return false; // not drawn yet
                const cv = el('canvas');
                cv.width = W;
                cv.height = H;
                cv.getContext('2d').putImageData(img, 0, 0);
                icons[i] = cv.toDataURL();
            }
            skillIcons = icons;
            store(ICON_KEY, JSON.stringify(icons));
            return true;
        };
        let iconGrab = null;
        const grabSkillIcons = () => {
            if (skillIcons || !client?.ingame || windowOpen || client.tabInterfaceId?.[1] === -1) return;
            if (!iconGrab) {
                if (performance.now() - ingameSince < 2500 || panelTab !== null) return;
                iconGrab = { back: client.selectedTab, since: draws, tries: 0 };
                click(tab(1).x, tab(1).y);
                return;
            }
            if (draws - iconGrab.since < 4) return;
            if (client.selectedTab === 1 && captureSkillIcons()) {
                const back = tab(iconGrab.back);
                if (back && panelTab === null) click(back.x, back.y);
                iconGrab = null;
            } else if (++iconGrab.tries > 120) iconGrab = null;
        };
        // XP drops (under the minimap) and level-up toasts, like RuneLite
        const xpColumn = el('div', { class: 'hud-xp', 'aria-hidden': 'true' });
        const levelToast = el('div', { class: 'hud-level hud-glass', role: 'status', 'aria-live': 'polite' });
        hud.append(xpColumn, levelToast);
        const xpDrops = true; // always on
        const badge = i => {
            const img = skillIcon(i);
            if (img) return el('span', { class: 'hud-skill has-icon', title: SKILLS[i][0] }, img);
            const b = el('span', { class: 'hud-skill' }, SKILLS[i][1]);
            b.style.background = SKILLS[i][2];
            return b;
        };
        const showDrop = gains => {
            if (!xpDrops) return;
            const total = gains.reduce((n, g) => n + g.xp, 0);
            const drop = el('div', { class: 'hud-drop' }, ...gains.map(g => badge(g.skill)), el('b', {}, '+' + total.toLocaleString()));
            xpColumn.append(drop);
            setTimeout(() => drop.remove(), 2200);
        };
        // items you gain: a line per item (icon, +count, name; no box) ("+5 Logs"), bottom left; the same item again adds to its pill,
        // so auto-play stays one line per item instead of a stream
        const lootColumn = el('div', { class: 'hud-loot', 'aria-live': 'polite' });
        hud.append(lootColumn);
        const lootPills = new Map();
        // the item pops out of the world near you and arcs into the bag button, which bumps (a few at a time at most)
        let flying = 0;
        const flyToBag = (id, count) => {
            const bag = hud.querySelector('.hud-tab[data-group="bag"]');
            if (!bag || !bag.getClientRects().length || flying >= 3 || document.hidden) return;
            // you are always in the middle of the screen (the canvas itself can be wider than the screen)
            const b = bag.getBoundingClientRect();
            const sx = window.innerWidth / 2 + (Math.random() - 0.5) * 30;
            const sy = window.innerHeight * 0.44;
            const ex = b.left + b.width / 2;
            const ey = b.top + b.height / 2;
            const mx = sx + (ex - sx) * 0.35;
            const my = Math.min(sy, ey) - 70;
            const img = itemIcon(id, count);
            img.className = 'hud-fly';
            hud.append(img);
            flying++;
            const at = (x, y, sc) => `translate(${x}px, ${y}px) scale(${sc})`;
            const anim = img.animate(
                [
                    { transform: at(sx, sy, 0.4), opacity: 0 },
                    { transform: at(sx, sy - 34, 1.25), opacity: 1, offset: 0.22 },
                    { transform: at(mx, my, 1), opacity: 1, offset: 0.55 },
                    { transform: at(ex, ey, 0.55), opacity: 0.9 }
                ],
                { duration: 820, easing: 'ease-in' }
            );
            anim.onfinish = anim.oncancel = () => {
                img.remove();
                flying--;
                bag.classList.remove('hud-bump');
                void bag.offsetWidth;
                bag.classList.add('hud-bump');
            };
        };
        const showLoot = (id, name, count) => {
            flyToBag(id, count);
            let pill = lootPills.get(id);
            if (pill) {
                pill.count += count;
                pill.num.textContent = '+' + pill.count.toLocaleString();
                pill.classList.remove('bump');
                void pill.offsetWidth; // restart the bump
                pill.classList.add('bump');
            } else {
                if (lootPills.size >= 4) {
                    const [oldId, old] = lootPills.entries().next().value;
                    old.remove();
                    lootPills.delete(oldId);
                }
                const num = el('b', {}, '+' + count.toLocaleString());
                pill = el('div', { class: 'hud-loot-pill' }, itemIcon(id, count), num, el('span', {}, name));
                pill.count = count;
                pill.num = num;
                lootPills.set(id, pill);
                lootColumn.append(pill);
            }
            clearTimeout(pill.timer);
            pill.timer = setTimeout(() => {
                pill.classList.add('out');
                setTimeout(() => {
                    pill.remove();
                    if (lootPills.get(id) === pill) lootPills.delete(id);
                }, 350);
            }, 2800);
        };
        let lastBag = null;
        const watchBag = () => {
            const items = client.hudInv?.(3214); // inventory:inv
            if (!items) return;
            const counts = new Map();
            for (const i of items) {
                const c = counts.get(i.id) || { name: i.name, n: 0 };
                c.n += i.count;
                counts.set(i.id, c);
            }
            // moving things in and out of the bank or a shop isn't "getting" them
            if (lastBag && !bankOpen && !shopOpen && performance.now() - ingameSince > 3000) {
                for (const [id, c] of counts) {
                    const before = lastBag.get(id)?.n || 0;
                    if (c.n > before) showLoot(id, c.name, c.n - before);
                }
            }
            lastBag = counts;
        };
        const levelQueue = [];
        let levelBusy = false;
        const nextLevel = () => {
            const up = levelQueue.shift();
            if (!up) {
                levelBusy = false;
                return;
            }
            levelBusy = true;
            levelToast.textContent = '';
            if (up.title) levelToast.append(el('span', { class: 'hud-level-icon' }, icon(up.icon)), el('div', {}, el('b', {}, up.title), el('span', {}, up.text)));
            else levelToast.append(badge(up.skill), el('div', {}, el('b', {}, 'Level up!'), el('span', {}, `${SKILLS[up.skill][0]} is now level ${up.level}`)));
            levelToast.classList.add('show');
            setTimeout(() => {
                levelToast.classList.remove('show');
                setTimeout(nextLevel, 400);
            }, 3500);
        };
        const showLevel = (skill, level) => {
            levelQueue.push({ skill, level });
            if (!levelBusy) nextLevel();
        };
        // other good news in the same toast (a project's Put in)
        const showToast = (iconName, title, text) => {
            levelQueue.push({ icon: iconName, title, text });
            if (!levelBusy) nextLevel();
        };

        // side panel: a copy of the classic panel, or the tile inventory
        // other tabs (magic, equipment, combat...): the classic panel with its stone background removed
        const panelMirror = el('canvas', { class: 'hud-mirror hud-panel-canvas' });
        panelMirror.width = SIDE.w;
        panelMirror.height = SIDE.h;
        const panelCtx = panelMirror.getContext('2d');
        touchable(panelMirror, SIDE);
        const grid = el('div', { class: 'hud-inv-grid' });
        const slots = [];
        let lastUsingSlot = -1;
        for (let i = 0; i < 28; i++) {
            const col = i % 4;
            const row = (i / 4) | 0;
            const region = { x: SIDE.x + 16 + 42 * col, y: SIDE.y + 4 + 36 * row, w: 32, h: 32 };
            const cv = el('canvas', { class: 'hud-slot-icon' });
            cv.width = 36;
            cv.height = 36;
            const tile = el('button', { class: 'hud-slot empty', 'aria-label': 'Inventory slot ' + (i + 1) }, cv);
            touchable(tile, region);
            slots.push({ tile, cv, ctx: cv.getContext('2d'), col, row });
            grid.append(tile);
        }
        const invCount = el('span', { class: 'hud-muted' }, '');
        const invView = el('div', { class: 'hud-inv' }, el('div', { class: 'hud-panel-head' }, el('h2', {}, 'Inventory ', invCount), el('span', { class: 'hud-muted' }, 'Hold an item for options')), grid);
        const panel = el('section', { class: 'hud-panel hud-glass', 'aria-label': 'Side panel', hidden: '' }, panelMirror, invView);
        hud.append(panel);

        // switch between the tabs of a group (Equipment / Combat), at the top of the panel
        const seg = el('div', { class: 'hud-seg', role: 'tablist', hidden: '' });
        panel.prepend(seg);
        let segGroup = null;
        const showSeg = id => {
            const g = typeof id === 'number' ? groupOf(id) : null;
            const multi = g && g.tabs.length > 1;
            panel.classList.toggle('has-seg', !!multi);
            seg.hidden = !multi;
            if (!multi || segGroup === g) return;
            segGroup = g;
            seg.textContent = '';
            g.tabs.forEach((t, i) => seg.append(el('button', { role: 'tab', 'data-tab': t, onclick: () => openTab(t, true) }, g.labels[i])));
        };

        const dockButtons = {};
        const groupButton = g => (dockButtons[g.key] = el('button', { class: 'hud-tab', 'aria-label': g.name, 'data-group': g.key, onclick: () => openGroup(g.key) }, icon(g.icon), el('span', {}, g.name)));
        // Corner layout: no tab bar, just two thumb buttons. Bag opens the bag; Menu fans out everything else.
        const moreButton = el('button', { class: 'hud-tab hud-more-btn', 'aria-label': 'Menu', 'aria-expanded': 'false', onclick: () => toggleMore() }, icon('menu'), el('span', {}, 'Menu'));
        // Portrait: no Menu. One bar of five buttons along the bottom, each one tap away (landscape keeps Bag + Menu)
        const barButton = (key, ic, name, onclick) => (dockButtons[key] = el('button', { class: 'hud-tab hud-bar-btn', 'aria-label': name, 'data-bar': key, onclick }, icon(ic), el('span', {}, name)));
        hud.append(
            el(
                'nav',
                { class: 'hud-dock', 'aria-label': 'Bag and menu' },
                moreButton,
                groupButton(GROUPS[0]),
                barButton('gear', 'equipment', 'Gear', () => openGroup('gear')),
                barButton('skills', 'stats', 'Skills', () => openGroup('skills')),
                barButton('island', 'build', 'Island', () => (tasksOpen && sheetMode === 'island' ? setTasks(false) : setTasks(true, 'island'))),
                barButton('options', 'options', 'Options', () => (tasksOpen && (sheetMode === 'options' || sheetMode === 'music') ? setTasks(false) : setTasks(true, 'options')))
            )
        );

        // "More" sheet
        const fullscreen = () => {
            const d = document.documentElement;
            if (document.fullscreenElement) document.exitFullscreen?.();
            else (d.requestFullscreen || d.webkitRequestFullscreen)?.call(d);
        };
        // the lighting picker (if this build has one) sits in the hidden controls row; cycle it from here
        const lightingSelect = [...document.querySelectorAll('#controls select')].find(sel => [...sel.options].some(o => /lighting/i.test(o.text)));
        // lighting is fixed: HD light, always daytime (no day/night cycle, no picker)
        if (lightingSelect) {
            const hd = [...lightingSelect.options].findIndex(o => o.value === 'hd');
            if (hd >= 0 && lightingSelect.selectedIndex !== hd) {
                lightingSelect.selectedIndex = hd;
                lightingSelect.dispatchEvent(new Event('change'));
            }
        }
        // the renderer picker (GPU by default), also in the hidden controls row
        const rendererSelect = [...document.querySelectorAll('#controls select')].find(sel => [...sel.options].some(o => /^Renderer/.test(o.text)));
        // the view distance picker (web/fx.js), in the same hidden row; Options drives it
        const distanceSelect = [...document.querySelectorAll('#controls select')].find(sel => [...sel.options].some(o => /^View distance/.test(o.text)));
        // Menu: a small grid of icon tiles over the thumb buttons. Spells live in Gear, Music in Options,
        // the minimap opens the world map, and game messages float up on their own, so four tiles are enough.
        const fanRow = (attrs, ic, name, onclick) => el('button', { class: 'hud-fan-row', role: 'menuitem', 'aria-label': name, title: name, ...attrs, onclick }, icon(ic));
        const more = el(
            'div',
            { class: 'hud-more', role: 'menu', hidden: '' },
            ...GROUPS.slice(1).map(g => fanRow({ 'data-group': g.key }, g.icon, g.name, () => openGroup(g.key))),
            fanRow({ 'data-sheet': 'island' }, 'build', 'Island', () => setTasks(true, 'island')),
            fanRow({ 'data-tab': 11 }, tab(11).icon, 'Options', () => setTasks(true, 'options'))
        );
        hud.append(more);

        // ---------- Tasks: the bot scripts ----------
        const tasks = el('section', { class: 'hud-tasks hud-glass', 'aria-label': 'Tasks', hidden: '' });
        hud.append(tasks);
        let tasksOpen = false;
        let sheetMode = 'tasks'; // 'tasks', 'skills', 'island', 'options' or 'music': one sheet, five pages
        let sheetKey = '';
        const sheetHead = title => el('div', { class: 'hud-panel-head' }, el('h2', {}, title), el('button', { class: 'hud-sheet-x', 'aria-label': 'Close', onclick: () => setTasks(false) }, icon('close')));
        // Options and Music share one sheet: a switch under the title picks the page
        const pageSwitch = () =>
            el(
                'div',
                { class: 'hud-seg hud-sheet-seg', role: 'tablist' },
                ...[
                    ['options', 'Options'],
                    ['music', 'Music']
                ].map(([mode, name]) => el('button', { role: 'tab', 'aria-selected': String(sheetMode === mode), class: sheetMode === mode ? 'on' : '', onclick: () => sheetMode !== mode && setTasks(true, mode) }, name))
            );
        // a row of choices; value() is read live so a tap shows at once
        const segRow = (label, choices, current, pick) =>
            el(
                'div',
                { class: 'hud-opt' },
                el('span', { class: 'hud-opt-label' }, label),
                el(
                    'div',
                    { class: 'hud-opt-seg', role: 'radiogroup', 'aria-label': label },
                    ...choices.map(([text, value]) => el('button', { role: 'radio', 'aria-checked': String(value === current), class: value === current ? 'on' : '', onclick: () => pick(value) }, text))
                )
            );
        // Game options: the classic tab's buttons (options.if), pressed through the client so the server sees them
        const VOL = ['Off', '1', '2', '3', 'Max']; // varp value 4 is off, 0 is loudest
        const renderOptions = () => {
            const v = client?.varps || [];
            const press = id => (client?.hudAction(960, 0, 0, id), setTimeout(renderSheet, 60));
            const rows = [
                el('h3', {}, 'Screen'),
                segRow(
                    'Brightness',
                    ['Dark', 'Normal', 'Bright', 'Max'].map((t, i) => [t, i + 1]),
                    v[166],
                    b => press(905 + 2 * (b - 1))
                ),
                el('h3', {}, 'Sound'),
                segRow(
                    'Music',
                    VOL.map((t, i) => [t, 4 - i]),
                    v[168],
                    m => press(930 + (4 - m))
                ),
                segRow(
                    'Effects',
                    VOL.map((t, i) => [t, 4 - i]),
                    v[169],
                    m => press(941 + (4 - m))
                )
            ];
            if (rendererSelect) {
                const pickRenderer = i => {
                    rendererSelect.selectedIndex = i;
                    rendererSelect.dispatchEvent(new Event('change'));
                    renderSheet();
                };
                rows.push(
                    el('h3', {}, 'Graphics'),
                    segRow(
                        'Renderer',
                        [...rendererSelect.options].map((o, i) => [o.text.replace(/^Renderer:?\s*/, ''), i]),
                        rendererSelect.selectedIndex,
                        pickRenderer
                    )
                );
            }
            if (distanceSelect) {
                const pickDistance = i => {
                    distanceSelect.selectedIndex = i;
                    distanceSelect.dispatchEvent(new Event('change'));
                    renderSheet();
                };
                if (!rendererSelect) rows.push(el('h3', {}, 'Graphics'));
                rows.push(
                    segRow(
                        'View distance',
                        [...distanceSelect.options].map((o, i) => [o.text.replace(/^View distance:?\s*/, ''), i]),
                        distanceSelect.selectedIndex,
                        pickDistance
                    )
                );
            }
            rows.push(el('button', { class: 'hud-opt-wide', onclick: () => (fullscreen(), setTimeout(renderSheet, 300)) }, document.fullscreenElement ? 'Leave fullscreen' : 'Go fullscreen'));
            tasks.replaceChildren(sheetHead('Options'), pageSwitch(), ...rows);
        };
        // Music: the track list from the classic tab (music.if); unlocked tracks play when tapped
        const MUSIC = { playing: 4439, auto: 6269, manual: 6270, mode: 18 };
        const musicState = () => {
            const root = client?.tabInterfaceId?.[13];
            if (!client?.hudComs || root === undefined || root < 0) return null;
            const coms = client.hudComs(root);
            const text = coms.find(c => c.id === MUSIC.playing)?.text || '';
            const playing = /^auto$/i.test(text) ? '' : text; // AUTO is the interface's placeholder before a tune starts
            const tracks = coms.filter(c => c.button === 1 && c.text).map(c => ({ id: c.id, name: c.text, open: c.active }));
            return { playing, auto: client.varps[MUSIC.mode] === 1, tracks };
        };
        let musicFilter = '';
        const renderMusic = (state = musicState()) => {
            if (!state) return tasks.replaceChildren(sheetHead('Options'), pageSwitch(), el('p', { class: 'hud-muted hud-task-empty' }, 'Music is not ready yet.'));
            const open = state.tracks.filter(t => t.open).length;
            const now = state.playing.toLowerCase();
            const list = el('div', { class: 'hud-tracks' });
            const fill = () =>
                list.replaceChildren(
                    ...state.tracks
                        .filter(t => !musicFilter || t.name.toLowerCase().includes(musicFilter))
                        .sort((a, b) => b.open - a.open)
                        .map(t =>
                            el(
                                'button',
                                { class: 'hud-track' + (t.name.toLowerCase() === now ? ' on' : ''), ...(t.open ? {} : { disabled: '' }), onclick: () => (client.hudAction(951, 0, 0, t.id), setTimeout(renderSheet, 200)) },
                                t.name.toLowerCase() === now ? icon('music') : '',
                                t.name
                            )
                        )
                );
            fill();
            const search = el('input', { class: 'hud-track-search', type: 'search', placeholder: 'Find a track', value: musicFilter, 'aria-label': 'Find a track' });
            search.addEventListener('input', () => ((musicFilter = search.value.trim().toLowerCase()), fill()));
            tasks.replaceChildren(
                sheetHead('Options'),
                pageSwitch(),
                el('div', { class: 'hud-now' }, icon('music'), el('span', {}, el('small', {}, 'Now playing'), el('b', {}, state.playing || 'Nothing'))),
                segRow(
                    'Play',
                    [
                        ['Area music', true],
                        ['My pick', false]
                    ],
                    state.auto,
                    auto => (client.hudAction(960, 0, 0, auto ? MUSIC.auto : MUSIC.manual), setTimeout(renderSheet, 60))
                ),
                el('h3', {}, `Tracks · ${open} of ${state.tracks.length} unlocked`),
                open ? search : el('p', { class: 'hud-muted hud-task-empty' }, 'No tracks unlocked yet. Exploring new areas unlocks their tunes.'),
                list
            );
        };
        // keep an open Options or Music sheet in step with the game (a new area tune, a volume set elsewhere)
        const updateSheet = () => {
            if (tasksOpen && sheetMode === 'skills') {
                if (skillsKey() !== sheetKey) renderSheet();
                return;
            }
            if (tasksOpen && sheetMode === 'pick') {
                if (pickKey() !== sheetKey) renderSheet();
                return;
            }
            if (tasksOpen && sheetMode === 'island') {
                // storage changes while bots work: ask again every few seconds
                if (performance.now() - islandAsked > 3000) askIsland();
                return;
            }
            if (!tasksOpen || sheetMode === 'tasks' || document.activeElement?.classList.contains('hud-track-search')) return;
            const v = client?.varps || [];
            const st = sheetMode === 'music' ? musicState() : null;
            const key =
                sheetMode === 'music' ? st && JSON.stringify([st.playing, st.auto, st.tracks.filter(t => t.open).length]) : [v[166], v[168], v[169], rendererSelect?.selectedIndex, distanceSelect?.selectedIndex, !!document.fullscreenElement].join();
            if (key !== sheetKey) renderSheet();
        };
        const renderSheet = () => {
            const v = client?.varps || [];
            if (sheetMode === 'skills') {
                sheetKey = skillsKey();
                return renderSkills();
            }
            if (sheetMode === 'options') {
                sheetKey = [v[166], v[168], v[169], rendererSelect?.selectedIndex, distanceSelect?.selectedIndex, !!document.fullscreenElement].join();
                return renderOptions();
            }
            if (sheetMode === 'music') {
                const st = musicState();
                sheetKey = st && JSON.stringify([st.playing, st.auto, st.tracks.filter(t => t.open).length]);
                return renderMusic(st);
            }
            if (sheetMode === 'island') return renderIsland();
            if (sheetMode === 'pick') {
                sheetKey = pickKey();
                return renderPick();
            }
            renderTasks();
        };
        // ---------- Skills: the 12 skills with level and progress, drawn by the HUD ----------
        const skillsKey = () => [...SKILLS.map((sk, i) => (sk ? client?.skillExperience?.[i] : '')), client?.skillLevel?.[3], client?.skillBaseLevel?.[3], guideFor].join();
        // the classic Stats tab look: a 3-column grid of stone tiles, icon and "level/level" in yellow, total level last.
        // Columns: fight, gather, make. Tap a tile for its xp and what the skill is for.
        const SKILL_GRID = [0, 8, 13, 1, 14, 12, 4, 10, 7, 6, 19, 'carpentry'];
        let guideFor = null; // the skill whose guide is open (a stat, or 'carpentry'), else the grid shows
        const renderSkills = () => {
            if (guideFor !== null) return renderGuide();
            const exp = client?.skillExperience || [];
            const base = client?.skillBaseLevel || [];
            const now = client?.skillLevel || [];
            let total = 0;
            const tiles = SKILL_GRID.map(i => {
                if (typeof i === 'string') {
                    // a skill still to come: no level yet
                    return el(
                        'button',
                        { class: 'hud-skilltile off', 'aria-label': i, onclick: () => openGuide(i) },
                        el('span', { class: 'hud-skilltile-icon' }, newSkillIcon(i)),
                        el('span', { class: 'hud-skilltile-lv hud-skilltile-soon' }, 'Soon')
                    );
                }
                const level = base[i] ?? 1;
                total += level;
                // a tiny bar along the bottom of the tile: progress to the next level
                const xp = exp[i] ?? 0;
                const bar = el('i', {});
                bar.style.width = (level >= 99 ? 100 : Math.max(0, Math.min(100, ((xp - XP_AT[level]) / (XP_AT[level + 1] - XP_AT[level])) * 100))) + '%';
                return el(
                    'button',
                    { class: 'hud-skilltile', 'aria-label': SKILLS[i][0], onclick: () => openGuide(i) },
                    el('span', { class: 'hud-skilltile-icon' }, skillIcon(i) || icon('stats')),
                    el('span', { class: 'hud-skilltile-lv' }, el('b', {}, String(now[i] ?? level)), '/', el('b', {}, String(level))),
                    el('span', { class: 'hud-skilltile-bar' }, bar)
                );
            });
            tiles.push(el('div', { class: 'hud-skilltile hud-skilltile-total' }, el('span', {}, 'Total level:'), el('b', {}, String(total))));
            tasks.replaceChildren(sheetHead('Skills'), el('div', { class: 'hud-skillgrid' }, ...tiles), el('p', { class: 'hud-muted hud-skill-info' }, 'Tap a skill to see what it unlocks.'));
        };

        // ---------- Skill guides: everything a skill unlocks by level (dist/web/skillguide.json, built from the
        // game's own skill tables by tools/guide/SkillGuide.ts), with Find on the map and Do this (a bot script) ----------
        let guide = null; // { skills: { [stat]: [{ name, rows }] } }
        let guideLoading = null;
        const loadGuide = () =>
            (guideLoading ??= fetch('skillguide.json?v=' + build)
                .then(r => (r.ok ? r.json() : null))
                .then(g => {
                    guide = g;
                    if (tasksOpen && sheetMode === 'skills') renderSheet();
                })
                .catch(() => (guideLoading = null)));
        const guideTabs = {}; // the tab last open per skill
        let guideOpenRow = null; // the row whose buttons show
        let guideNote = null; // { row, text }: what Find or Do this had to say
        const FIGHT_SKILLS = { 0: 'Combat', 1: 'Combat', 4: 'Combat', 6: 'Magic' };
        const openGuide = i => {
            guideFor = i;
            guideOpenRow = null;
            guideNote = null;
            tasks.scrollTop = 0;
            loadGuide();
            window.hudBot?.refresh(); // which scripts you can start, for Do this
            renderSkills();
        };
        const objName = id => (guide?.names?.[id] || 'item').toLowerCase();
        const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
        const fmtXp = n => (Math.round(n * 10) / 10).toLocaleString();
        const rowKey = (tab, r) => tab + ':' + r.obj + ':' + r.name;
        // monsters to fight, from the scripts list (they live on the map, so the world knows them, not the guide file)
        const fightRows = i => {
            const bot = window.hudBot;
            if (!bot?.scripts) return [];
            return bot.scripts
                .filter(sc => sc.fight && sc.skill === FIGHT_SKILLS[i])
                .map(sc => ({ name: cap(sc.name.replace(/^(Fight|Cast spells at) /, '')), level: sc.level, xp: 0, fight: sc, note: sc.note, find: { npcName: sc.id.replace(/^\w+:/, '') } }));
        };
        const scriptFor = row => {
            if (row.fight) return row.fight;
            // the script that gathers or makes it at this level or below (an oak script is no use on the ancient oak)
            const fits = (window.hudBot?.scripts || []).filter(sc => !sc.fight && sc.products?.includes(row.obj) && sc.level <= row.level);
            return fits.sort((a, b) => b.level - a.level)[0] || null;
        };
        const findOnMap = (key, row) => {
            if (typeof window.singlePlayerBot !== 'function') return;
            guideNote = { row: key, text: 'Looking...' };
            renderSkills();
            window.singlePlayerBot({ type: 'find', key, find: row.find });
        };
        window.addEventListener('sp-bot', e => {
            const reply = e.detail?.reply;
            if (reply?.kind === 'found' && guideNote && reply.key === guideNote.row) {
                if (reply.spot && reply.spot.x !== undefined) {
                    guideNote = null;
                    setTasks(false);
                    window.hudShowOnMap?.(reply.spot.x, reply.spot.z, 'Nearest ' + reply.spot.name.toLowerCase());
                } else {
                    guideNote.text = reply.spot?.none || 'Not found.';
                    if (tasksOpen && sheetMode === 'skills') renderSkills();
                }
            } else if (reply?.kind === 'scripts' && tasksOpen && sheetMode === 'skills' && guideFor !== null) renderSkills();
        });
        const renderGuide = () => {
            const i = guideFor;
            const scroll = tasks.scrollTop;
            const back = el('button', { class: 'hud-guide-back', 'aria-label': 'All skills', onclick: () => ((guideFor = null), renderSkills()) }, '‹');
            const close = el('button', { class: 'hud-sheet-x', 'aria-label': 'Close', onclick: () => setTasks(false) }, icon('close'));
            const notes = Object.fromEntries(SKILL_SHEET.flatMap(([, list]) => list.map(([n, note, soon]) => [n === null ? note.toLowerCase() : n, n === null ? soon : note])));
            if (typeof i === 'string') {
                const name = i[0].toUpperCase() + i.slice(1);
                tasks.replaceChildren(
                    el('div', { class: 'hud-panel-head hud-guide-head' }, back, el('span', { class: 'hud-guide-icon' }, newSkillIcon(i)), el('h2', {}, name), close),
                    el('div', { class: 'hud-skill-info' }, el('small', {}, notes[i] || 'Coming soon'))
                );
                return;
            }
            const exp = client?.skillExperience || [];
            const base = client?.skillBaseLevel || [];
            const now = client?.skillLevel || [];
            const level = base[i] ?? 1;
            const xp = exp[i] ?? 0;
            const to = XP_AT[level + 1];
            const fill = el('i', {});
            fill.style.width = (level >= 99 ? 100 : Math.max(0, Math.min(100, ((xp - XP_AT[level]) / (to - XP_AT[level])) * 100))) + '%';
            const tabs = [...(guide?.skills?.[i] || [])];
            if (FIGHT_SKILLS[i] !== undefined) {
                const fights = fightRows(i);
                if (fights.length) tabs.push({ name: 'Monsters', rows: fights, fights: true });
            }
            const levelFor = r => (r.fight ? 0 : base[r.stat ?? i] ?? 1);
            const open = r => (r.fight ? !r.fight.locked : levelFor(r) >= r.level);
            // the next thing to unlock: the lowest level above yours, across every tab
            const ahead = tabs.flatMap(t => (t.fights ? [] : t.rows.filter(r => (r.stat ?? i) === i && r.level > level)));
            const nextLv = ahead.length ? Math.min(...ahead.map(r => r.level)) : 0;
            const nextNames = [...new Set(ahead.filter(r => r.level === nextLv).map(r => r.name))];
            const next = nextLv ? `Next: ${nextNames.slice(0, 2).join(', ')}${nextNames.length > 2 ? ` +${nextNames.length - 2} more` : ''} at level ${nextLv}` : tabs.length ? 'Everything here is unlocked.' : '';
            const extra = i === 1 ? ` Health ${now[3] ?? 10} of ${base[3] ?? 10}.` : '';
            const head = el('div', { class: 'hud-panel-head hud-guide-head' }, back, el('span', { class: 'hud-guide-icon' }, skillIcon(i) || icon('stats')), el('h2', {}, SKILLS[i][0]), close);
            const info = el(
                'div',
                { class: 'hud-skill-info' },
                el('b', {}, `Level ${now[i] ?? level}/${level}`),
                el('small', {}, `${notes[i] || ''}.${extra}`),
                el('small', {}, `XP: ${xp.toLocaleString()}` + (level >= 99 ? '' : ` · ${(to - xp).toLocaleString()} to level ${level + 1}`)),
                el('span', { class: 'hud-skill-bar' }, fill),
                next ? el('small', { class: 'hud-guide-next' }, next) : ''
            );
            if (i === 6) info.append(el('button', { class: 'hud-guide-btn', onclick: () => openGroup('spells') }, 'Open spellbook'));
            const parts = [head, info];
            if (!guide) {
                parts.push(el('p', { class: 'hud-muted hud-task-empty' }, guideLoading ? 'Loading the guide...' : 'The guide could not load.'));
                return tasks.replaceChildren(...parts);
            }
            let tab = tabs.find(t => t.name === guideTabs[i]) || tabs[0];
            if (tabs.length > 1)
                parts.push(
                    el(
                        'div',
                        { class: 'hud-seg hud-guide-tabs', role: 'tablist' },
                        ...tabs.map(t =>
                            el(
                                'button',
                                {
                                    role: 'tab',
                                    'aria-selected': String(t === tab),
                                    class: t === tab ? 'on' : '',
                                    onclick: () => {
                                        guideTabs[i] = t.name;
                                        guideOpenRow = null;
                                        renderSkills();
                                    }
                                },
                                t.name
                            )
                        )
                    )
                );
            if (!tab) return tasks.replaceChildren(...parts, el('p', { class: 'hud-muted hud-task-empty' }, 'Nothing listed for this skill yet.'));
            const list = el('div', { class: 'hud-guide-list' });
            for (const r of tab.rows) {
                const key = rowKey(tab.name, r);
                const can = open(r);
                const sc = scriptFor(r);
                const bits = [];
                if (r.xp) bits.push(`${fmtXp(r.xp)} xp`);
                if (r.count) bits.push(`makes ${r.count}`);
                if (r.uses?.length) bits.push('uses ' + r.uses.map(([o, n]) => `${n > 1 ? n + ' ' : ''}${objName(o)}`).join(' + '));
                if (!r.uses?.length && r.note && !r.fight) bits.push(r.note);
                if (r.fight) bits.push(r.note);
                const lv = el('span', { class: 'hud-guide-lv' + (can ? '' : ' locked') }, r.fight ? `Lv ${r.level}` : String(r.level));
                const ic = r.obj !== undefined ? itemIcon(r.obj, 1) : skillIcon(i) || icon('sword');
                const row = el(
                    'button',
                    { class: 'hud-guide-row' + (can ? '' : ' off') + (guideOpenRow === key ? ' open' : ''), 'aria-expanded': String(guideOpenRow === key) },
                    el('span', { class: 'hud-guide-ic' }, ic),
                    el('span', { class: 'hud-task-text' }, el('b', {}, r.name), el('small', {}, bits.join(' · '))),
                    lv
                );
                row.addEventListener('click', () => {
                    guideOpenRow = guideOpenRow === key ? null : key;
                    if (guideNote?.row !== guideOpenRow) guideNote = null;
                    renderSkills();
                });
                list.append(row);
                if (guideOpenRow !== key) continue;
                // the open row: what else it needs, and Find / Do this
                const more = el('div', { class: 'hud-guide-more' });
                const needs = [];
                if (!can && !r.fight) needs.push(`Needs ${SKILLS[r.stat ?? i]?.[0] || 'level'} ${r.level}. You have ${levelFor(r)}.`);
                if (r.tools?.length) needs.push('Keep in the bag: ' + r.tools.map(objName).join(', ') + '.');
                if (r.uses?.length && r.note) needs.push(r.note + '.');
                for (const n of needs) more.append(el('small', {}, n));
                const btns = el('div', { class: 'hud-guide-btns' });
                if (r.find) btns.append(el('button', { class: 'hud-guide-btn', onclick: () => findOnMap(key, r) }, icon('map'), 'Find'));
                if (sc) {
                    const go = el('button', { class: 'hud-guide-btn go', ...(sc.ready && !window.hudBot.running ? {} : { disabled: '' }) }, `Do this: ${sc.name}`);
                    go.addEventListener('click', () => {
                        if (!sc.ready || window.hudBot.running) return;
                        setTasks(false);
                        window.hudBot.start(sc.id);
                    });
                    btns.append(go);
                    if (window.hudBot.running) more.append(el('small', {}, 'A script is running. Stop it first.'));
                    else if (!sc.ready && !r.fight) more.append(el('small', {}, sc.note + '.'));
                }
                if (btns.childNodes.length) more.append(btns);
                if (guideNote?.row === key) more.append(el('small', { class: 'hud-guide-said' }, guideNote.text));
                if (more.childNodes.length) list.append(more);
            }
            parts.push(list);
            tasks.replaceChildren(...parts);
            tasks.scrollTop = scroll;
        };
        let optsFor = null; // the script whose options card is open
        // the options card: a few choices, remembered per script, then Start
        const optionsCard = (sc, start) => {
            const bot = window.hudBot;
            const o = bot.options(sc.id);
            const group = (label, key, choices, hint) => {
                const chips = choices.map(([value, text]) => {
                    const b = el('button', { class: 'hud-chip', 'aria-pressed': String(o[key] === value) }, text);
                    b.addEventListener('click', () => {
                        bot.setOptions(sc.id, { [key]: value });
                        renderTasks();
                    });
                    return b;
                });
                return el('div', { class: 'hud-opt-group' }, el('b', {}, label), el('div', { class: 'hud-chips' }, ...chips), hint ? el('small', {}, hint) : '');
            };
            const recipe = !sc.fight && !['Woodcutting', 'Mining', 'Fishing'].includes(sc.skill);
            const stops = [
                ['never', recipe ? 'Out of items' : 'Never'],
                ['30m', '30 min'],
                ['1h', '1 hour'],
                ['level', 'Next level']
            ];
            if (!sc.fight && !recipe) stops.push(['items', '100 items']);
            const card = el('div', { class: 'hud-opts' }, group('Stop when', 'stop', stops));
            if (sc.fight) {
                card.append(
                    group(
                        'Food',
                        'food',
                        [
                            ['auto', 'Auto'],
                            ['always', 'Always'],
                            ['none', 'None']
                        ],
                        o.food === 'auto' ? (sc.food ? 'This monster hits hard: it takes food from the bank.' : 'This monster is weak: no food needed.') : o.food === 'always' ? 'Takes up to 10 food from the bank.' : 'Takes no food. It still eats any in the bag.'
                    ),
                    group('Eat at', 'eatAt', [
                        [40, '40%'],
                        [50, '50%'],
                        [60, '60%']
                    ])
                );
            }
            if (sc.then && sc.then.length) {
                const waits = !recipe && o.stop === 'never';
                card.append(group('Then', 'then', [['', 'Nothing'], ...sc.then.map(t => [t.id, t.name])], o.then && waits ? 'Pick when to stop first, so it knows when to move on.' : ''));
            }
            const go = el('button', { class: 'hud-opt-start' }, 'Start');
            go.addEventListener('click', start);
            card.append(go);
            return card;
        };
        const renderTasks = () => {
            const scroll = tasks.scrollTop;
            const bot = window.hudBot;
            const row = (ic, title, sub, right, onclick, skill) =>
                el('button', { class: 'hud-task', onclick }, el('span', { class: 'hud-task-icon' }, (skill !== undefined && skillIcon(skill)) || icon(ic)), el('span', { class: 'hud-task-text' }, el('b', {}, title), el('small', {}, sub)), right);
            // auto-play scripts, grouped by skill; ones you can't run yet say why
            const SKILL_ICON = { Woodcutting: 'axe', Mining: 'pick', Fishing: 'fish', Combat: 'sword' }; // the others use the game's own skill icons
            const scriptRow = sc => {
                const isOn = bot.running && bot.current === sc.name;
                const right = el('span', { class: 'hud-task-go' }, isOn ? 'Running' : bot.running ? '' : sc.ready ? 'Start' : sc.locked ? 'Locked' : '');
                const start = () => {
                    if (bot.running) return;
                    if (sc.ready) setTasks(false);
                    bot.start(sc.id);
                };
                const r = row(SKILL_ICON[sc.skill] || 'tasks', sc.name, sc.note, right, start, sc.stat);
                if (!sc.ready) r.classList.add('off');
                if (!sc.ready || !bot.options) return r;
                // ⚙ opens the script's options under its row: when to stop, food, what to do next
                const open = optsFor === sc.id;
                const gear = el('button', { class: 'hud-task-opt', 'aria-label': `${sc.name} options`, 'aria-expanded': String(open) }, icon('options'));
                gear.addEventListener('click', () => {
                    optsFor = open ? null : sc.id;
                    renderTasks();
                });
                const wrap = el('div', { class: 'hud-task-wrap' + (open ? ' open' : '') }, el('div', { class: 'hud-task-line' }, r, gear));
                if (open) wrap.append(optionsCard(sc, start));
                return wrap;
            };
            const scriptRows = [];
            if (!bot || !bot.scripts) scriptRows.push(el('p', { class: 'hud-muted hud-task-empty' }, 'Loading scripts…'));
            else {
                for (const skill of bot.order || ['Woodcutting', 'Mining', 'Fishing', 'Combat']) {
                    const list = bot.scripts.filter(x => x.skill === skill);
                    if (!list.length) continue;
                    scriptRows.push(el('h3', {}, `Scripts: ${skill}`));
                    if (skill === 'Combat') {
                        // one switch for every fight: pick up drops, and bank them when the bag is full
                        const on = bot.loot;
                        const toggle = el(
                            'button',
                            { class: 'hud-task hud-task-toggle', 'aria-pressed': String(on) },
                            el('span', { class: 'hud-task-icon' }, icon('inventory')),
                            el('span', { class: 'hud-task-text' }, el('b', {}, 'Pick up loot'), el('small', {}, on ? 'Fights pick up drops and bank them when the bag is full' : 'Fights leave drops on the ground')),
                            el('span', { class: 'hud-task-go' }, on ? 'On' : 'Off')
                        );
                        toggle.addEventListener('click', () => {
                            bot.loot = !bot.loot;
                            renderTasks();
                        });
                        scriptRows.push(toggle);
                    }
                    scriptRows.push(...list.map(scriptRow));
                }
            }
            tasks.replaceChildren(
                sheetHead('Tasks'),
                ...scriptRows,
                el('p', { class: 'hud-muted hud-task-empty' }, 'Tap a script and it starts. Tap ⚙ to choose when it stops, food for fights, and what to do next. It stores what it gets in the nearest storage chest when the bag is full, uses your own tools from the bag or storage, and stops and says why if it gets stuck.')
            );
            tasks.scrollTop = scroll;
        };
        // ---------- What next: tap your own party card. The best task of each skill for you right now ----------
        // instead of every tree, rock and monster on the island: the top one you can do per skill, the ones the next
        // project needs first, what you're missing for others, and what unlocks next. The full list is one tap further.
        const pickKey = () => {
            const bot = window.hudBot;
            const me = (window.partyMembers || []).find(m => m.controlled);
            return JSON.stringify([bot?.scripts?.map(x => x.id + x.ready + x.note), bot?.running, bot?.current, me?.stopped, (window.partyMembers || []).map(m => m.script), board?.projects?.find(x => !x.built && x.ready !== false)?.cost]);
        };
        const startWhenFree = id => {
            const bot = window.hudBot;
            if (!bot) return;
            if (!bot.running) return bot.start(id);
            bot.stop();
            let tries = 0;
            const wait = setInterval(() => {
                if (!bot.running || ++tries > 12) {
                    clearInterval(wait);
                    bot.start(id);
                }
            }, 250);
        };
        const renderPick = () => {
            const bot = window.hudBot;
            const party = window.partyMembers || [];
            const me = party.find(m => m.controlled);
            const body = [sheetHead(`${me?.display || 'You'}: what next?`)];
            if (bot?.running && bot.current) {
                const stop = el('button', { class: 'hud-pick-stop' }, 'Stop');
                stop.addEventListener('click', () => {
                    bot.stop();
                    setTasks(false);
                });
                body.push(el('div', { class: 'hud-pick-now' }, el('span', {}, 'Now: ', el('b', {}, bot.current)), stop));
            } else if (me?.stopped) body.push(el('p', { class: 'hud-pick-why' }, `Stopped: ${me.stopped}`));
            if (!bot?.scripts) {
                body.push(el('p', { class: 'hud-muted hud-task-empty' }, 'Loading…'));
                tasks.replaceChildren(...body);
                return;
            }
            const list = bot.scripts;
            const order = bot.order || [];
            // what the next island project still needs
            const pr = board?.projects?.find(x => !x.built && x.ready !== false);
            const wanted = new Map(pr ? pr.cost.filter(c => c.obj >= 0 && c.given + c.have < c.need).map(c => [c.obj, c.name.toLowerCase()]) : []);
            // it makes something the project needs, or gathers what a recipe that does needs (ore for bronze bars)
            const direct = sc => sc.products?.map(o => wanted.get(o)).find(Boolean);
            const needs = sc =>
                direct(sc) ||
                sc.then
                    ?.map(t => list.find(x => x.id === t.id))
                    .map(x => x && direct(x))
                    .find(Boolean);
            const busy = new Map(party.filter(m => !m.controlled && m.script).map(m => [m.script, m.display]));
            const best = [];
            const missing = [];
            const next = [];
            for (const skill of order) {
                const mine = list.filter(x => x.skill === skill);
                const ready = mine.filter(x => x.ready).sort((a, b) => b.level - a.level || (needs(b) ? 1 : 0) - (needs(a) ? 1 : 0));
                // the best of the skill, plus any other that feeds the project
                const pick = ready.filter((x, i) => i === 0 || needs(x));
                best.push(...pick);
                if (!ready.length) missing.push(...mine.filter(x => !x.ready && !x.locked).slice(0, 1));
                const lock = mine.filter(x => x.locked && !x.fight).sort((a, b) => a.level - b.level)[0];
                if (lock) next.push(lock);
            }
            best.sort((a, b) => (needs(b) ? 1 : 0) - (needs(a) ? 1 : 0));
            const rowOf = (sc, go) => {
                const need = needs(sc);
                const who = busy.get(sc.name);
                const title = el('b', {}, sc.name);
                const tag = need && go ? el('span', { class: 'hud-pick-tag' }, `Project needs ${need}`) : '';
                const row = el(
                    'button',
                    { class: 'hud-task hud-pick-row' + (go ? '' : ' off') + (need && go ? ' best' : '') },
                    el('span', { class: 'hud-task-icon' }, skillIcon(sc.stat) || icon('tasks')),
                    el('span', { class: 'hud-task-text' }, title, tag, el('small', {}, sc.note + (who ? ` · ${who} is on it` : ''))),
                    go ? el('span', { class: 'hud-task-go' }, bot.current === sc.name ? 'Running' : 'Go') : ''
                );
                if (go)
                    row.addEventListener('click', () => {
                        if (bot.current === sc.name) return setTasks(false);
                        setTasks(false);
                        startWhenFree(sc.id);
                    });
                return row;
            };
            body.push(el('h3', {}, 'Best for you right now'));
            if (!best.length) body.push(el('p', { class: 'hud-muted hud-task-empty' }, 'Nothing you can start here yet.'));
            body.push(...best.map(sc => rowOf(sc, true)));
            if (missing.length) {
                body.push(el('h3', {}, 'Needs something first'));
                body.push(...missing.map(sc => rowOf(sc, false)));
            }
            if (next.length) body.push(el('p', { class: 'hud-pick-next' }, 'Next unlocks: ', ...next.slice(0, 4).flatMap((sc, i) => [i ? ', ' : '', el('b', {}, sc.name), ` at ${sc.note.replace(/^Needs /, '')}`])));
            const all = el('button', { class: 'hud-pick-more' }, 'All tasks');
            all.addEventListener('click', () => setTasks(true, 'tasks'));
            const chars = el('button', { class: 'hud-pick-more' }, 'Characters');
            chars.addEventListener('click', () => {
                setTasks(false);
                window.partyOpenSheet?.();
            });
            body.push(el('div', { class: 'hud-pick-foot' }, all, chars));
            tasks.replaceChildren(...body);
        };
        window.hudOpenPicker = () => (tasksOpen && sheetMode === 'pick' ? setTasks(false) : setTasks(true, 'pick'));

        // ---------- Island: projects and the upgrade board (src/engine/Island.ts) ----------
        // Materials get spent here instead of piling up: big projects you fill bit by bit, and upgrades that
        // speed every character up, each level dearer than the last. Both take from storage first, then the bag.
        let board = null; // the world's last reply (the island map is `island`)
        let islandSaid = '';
        let islandAsked = -1e9;
        let islandKey = '';
        const askIsland = (cmd = { type: 'get' }) => {
            islandAsked = performance.now();
            window.singlePlayerIsland?.(cmd);
        };
        window.addEventListener('sp-island', e => {
            board = e.detail;
            if (board?.said) islandSaid = board.said;
            const key = JSON.stringify(board) + islandSaid;
            if (tasksOpen && sheetMode === 'island' && key !== islandKey) renderIsland();
        });
        // the goal banner (portrait, top): the next project, how far along it is, and Put in when you have some
        const goal = el('div', { class: 'hud-goal', hidden: '' });
        hud.append(goal);
        let goalKey = '';
        const renderGoal = () => {
            const pr = board?.projects?.find(x => !x.built && x.ready !== false);
            const key = pr ? JSON.stringify(pr) : '';
            if (key === goalKey) return;
            goalKey = key;
            goal.hidden = !pr;
            if (!pr) return goal.replaceChildren();
            const need = pr.cost.reduce((t, c) => t + c.need, 0);
            const given = pr.cost.reduce((t, c) => t + c.given, 0);
            const pct = Math.floor((100 * given) / Math.max(1, need));
            const fill = el('i');
            fill.style.width = pct + '%';
            const can = pr.cost.some(c => c.need > c.given && c.have > 0);
            // a slim pill: the first thing it still needs, its name, a bar and the %; Put in beside it when you have some
            const next = pr.cost.find(c => c.given < c.need) || pr.cost[0];
            const left = pr.cost
                .filter(c => c.given < c.need)
                .map(c => `${c.need - c.given} ${c.name.toLowerCase()}`)
                .join(', ');
            const open = el(
                'button',
                { class: 'hud-goal-open', 'aria-label': `Next ${pr.camp ? 'camp build' : 'project'}: ${pr.name}, ${pct}%${left ? `, needs ${left}` : ''}. Open the island projects`, onclick: () => setTasks(true, 'island') },
                next && next.obj >= 0 ? itemIcon(next.obj, 1) : '',
                el('span', { class: 'hud-goal-name' }, pr.name),
                el('span', { class: 'hud-goal-bar' }, fill),
                el('b', {}, pct + '%')
            );
            const parts = [open];
            if (can) parts.push(el('button', { class: 'hud-goal-give', onclick: () => askIsland({ type: 'give', id: pr.id }) }, 'Put in'));
            goal.replaceChildren(...parts);
        };
        window.addEventListener('sp-island', e => {
            renderGoal();
            // Put in on the banner: say what happened (the sheet shows it itself)
            if (e.detail?.said && !(tasksOpen && sheetMode === 'island')) showToast('build', 'Island', e.detail.said);
        });
        // keep it fresh while you play (bags fill, characters bank): ask the world every few seconds
        setInterval(() => {
            if (client?.ingame && !document.hidden && hud.classList.contains('portrait')) askIsland();
        }, 4000);
        const fmt = n => (n >= 10000 ? Math.round(n / 1000) + 'k' : String(n));
        const costChip = c => {
            const ok = c.have >= c.need - (c.given || 0);
            return el('span', { class: 'hud-isl-chip' + (ok ? ' ok' : '') }, c.obj >= 0 ? itemIcon(c.obj, 1) : '', el('span', {}, `${fmt(c.have)}/${fmt(c.need - (c.given || 0))}`), el('small', {}, c.name));
        };
        // the hearth camp's builds, in order (src/engine/Island.ts): a strip of steps (built, now, later), the one
        // you're on as a card you fill like a project, and what the rest will need
        const campSection = camp => {
            const out = [el('h3', {}, 'Camp: build up your camp')];
            const now = camp.find(c => !c.built && c.ready !== false);
            out.push(el('div', { class: 'hud-camp-steps' }, ...camp.map((c, i) => el('div', { class: 'hud-camp-step' + (c.built ? ' done' : c === now ? ' now' : '') }, el('b', {}, c.built ? '✓' : String(i + 1)), el('small', {}, c.camp)))));
            if (now) {
                const card = el('div', { class: 'hud-isl-card hud-camp-now' });
                card.append(el('div', { class: 'hud-isl-title' }, icon('build'), el('b', {}, now.name), el('span', { class: 'hud-isl-lv' }, 'Next build')));
                card.append(el('small', {}, now.about));
                const need = now.cost.reduce((t, c) => t + c.need, 0);
                const given = now.cost.reduce((t, c) => t + c.given, 0);
                const pct = Math.floor((100 * given) / Math.max(1, need));
                const fill = el('i');
                fill.style.width = pct + '%';
                card.append(el('div', { class: 'hud-isl-bar' }, fill, el('span', {}, `${pct}%`)));
                const rows = el('div', { class: 'hud-isl-need' });
                for (const c of now.cost) {
                    const left = c.need - c.given;
                    rows.append(el('div', { class: 'hud-isl-row' + (left <= 0 ? ' ok' : '') }, c.obj >= 0 ? itemIcon(c.obj, 1) : el('span'), el('span', {}, c.name), el('b', {}, `${fmt(c.given)}/${fmt(c.need)}`), el('small', {}, left <= 0 ? 'done' : `have ${fmt(c.have)}`)));
                }
                card.append(rows);
                const can = now.cost.some(c => c.need > c.given && c.have > 0);
                const go = el('button', { class: 'hud-opt-start', ...(can ? {} : { disabled: '' }) }, can ? 'Put in what I have' : 'Gather more first');
                go.addEventListener('click', () => askIsland({ type: 'give', id: now.id }));
                card.append(go);
                card.append(el('small', { class: 'hud-isl-reward' }, 'Unlocks: ' + now.reward));
                out.push(card);
            }
            for (const c of camp.filter(c => !c.built && c !== now))
                out.push(
                    el(
                        'div',
                        { class: 'hud-camp-later' },
                        el('b', {}, c.name),
                        el('small', {}, c.reward),
                        el('span', { class: 'hud-camp-cost' }, ...c.cost.map(x => el('span', {}, x.obj >= 0 ? itemIcon(x.obj, 1) : '', fmt(x.need))), c.ready === false && c.needs ? el('em', {}, 'after ' + c.needs) : '')
                    )
                );
            return out;
        };
        const renderIsland = () => {
            const scroll = tasks.scrollTop;
            islandKey = JSON.stringify(board) + islandSaid;
            const body = [sheetHead('Island')];
            if (!board) {
                body.push(el('p', { class: 'hud-muted hud-task-empty' }, 'Loading…'));
                tasks.replaceChildren(...body);
                return;
            }
            if (islandSaid) body.push(el('p', { class: 'hud-isl-said', role: 'status' }, islandSaid));
            const camp = board.projects.filter(pr => pr.camp);
            if (camp.length) body.push(...campSection(camp));
            body.push(el('h3', {}, 'Projects: open the island'));
            // the ones you can work on now first, then the ones further on, then what's built
            const order = pr => (pr.built ? 2 : pr.ready === false ? 1 : 0);
            for (const pr of board.projects.filter(x => !x.camp).sort((a, b) => order(a) - order(b))) {
                const later = !pr.built && pr.ready === false;
                const card = el('div', { class: 'hud-isl-card' + (pr.built ? ' done' : '') + (later ? ' later' : '') });
                card.append(el('div', { class: 'hud-isl-title' }, icon('build'), el('b', {}, pr.name), el('span', { class: 'hud-isl-lv' }, pr.built ? 'Built' : later ? 'Locked' : '')));
                card.append(el('small', {}, pr.built ? pr.reward : later ? `${pr.about} Open ${pr.needs} first.` : pr.about));
                if (!pr.built && !later) {
                    const need = pr.cost.reduce((t, c) => t + c.need, 0);
                    const given = pr.cost.reduce((t, c) => t + c.given, 0);
                    const fill = el('i');
                    fill.style.width = Math.floor((100 * given) / need) + '%';
                    card.append(el('div', { class: 'hud-isl-bar', title: `${given} of ${need}` }, fill, el('span', {}, `${Math.floor((100 * given) / need)}%`)));
                    const rows = el('div', { class: 'hud-isl-need' });
                    for (const c of pr.cost) {
                        const left = c.need - c.given;
                        rows.append(
                            el(
                                'div',
                                { class: 'hud-isl-row' + (left <= 0 ? ' ok' : '') },
                                c.obj >= 0 ? itemIcon(c.obj, 1) : el('span'),
                                el('span', {}, c.name),
                                el('b', {}, `${fmt(c.given)}/${fmt(c.need)}`),
                                el('small', {}, left <= 0 ? 'done' : `have ${fmt(c.have)}`)
                            )
                        );
                    }
                    card.append(rows);
                    const can = pr.cost.some(c => c.need > c.given && c.have > 0);
                    const go = el('button', { class: 'hud-opt-start', ...(can ? {} : { disabled: '' }) }, can ? 'Put in what I have' : 'Gather more first');
                    go.addEventListener('click', () => askIsland({ type: 'give', id: pr.id }));
                    card.append(go);
                    card.append(el('small', { class: 'hud-isl-reward' }, 'Reward: ' + pr.reward));
                }
                body.push(card);
            }
            body.push(el('h3', {}, 'Upgrades: every character, for good'));
            for (const u of board.upgrades) {
                const top = u.level >= u.max;
                const can = !top && u.cost.every(c => c.have >= c.need);
                const card = el('div', { class: 'hud-isl-card hud-isl-up' + (top ? ' done' : '') });
                card.append(el('div', { class: 'hud-isl-title' }, el('b', {}, u.name), el('span', { class: 'hud-isl-lv' }, `Lv ${u.level}/${u.max}`)));
                card.append(el('small', {}, top ? u.now : u.now ? `Now: ${u.now}. Next: ${u.next}` : `Next: ${u.next}`));
                if (!top) {
                    const buy = el('button', { class: 'hud-isl-buy', ...(can ? {} : { disabled: '' }) }, 'Buy');
                    buy.addEventListener('click', () => askIsland({ type: 'buy', id: u.id }));
                    card.append(el('div', { class: 'hud-isl-cost' }, ...u.cost.map(costChip), buy));
                }
                body.push(card);
            }
            body.push(el('p', { class: 'hud-muted hud-task-empty' }, 'Projects and upgrades take from storage first, then the bag. Each upgrade level costs half as much again as the last.'));
            tasks.replaceChildren(...body);
            tasks.scrollTop = scroll;
        };
        const setTasks = (open, mode = 'tasks') => {
            if (open && mode === 'skills' && !(tasksOpen && sheetMode === 'skills')) guideFor = null; // Skills opens on the grid
            tasksOpen = open;
            if (open) sheetMode = mode;
            tasks.hidden = !open;
            tasks.setAttribute('aria-label', { tasks: 'Tasks', skills: 'Skills', island: 'Island', options: 'Options', pick: 'What next' }[sheetMode] || 'Music');
            hud.classList.toggle('tasks-open', open);
            dockButtons.tasks?.classList.toggle('on', open && sheetMode === 'tasks');
            if (open) {
                toggleMore(false);
                showPanel(null);
                musicFilter = '';
                renderSheet();
                if (sheetMode === 'tasks' || sheetMode === 'pick') window.hudBot?.refresh(); // levels and tools may have changed
                if (sheetMode === 'pick') askIsland(); // what the next project still needs
                if (sheetMode === 'island') {
                    islandSaid = '';
                    tasks.scrollTop = 0;
                    askIsland();
                }
            }
        };
        window.addEventListener('sp-bot', () => tasksOpen && sheetMode === 'tasks' && renderTasks());

        // ---------- bank: a phone bank drawn by the HUD over the classic window ----------
        // Reads the bank and bag through the client (Client.hudInv) and acts like taps on the classic window would
        // (Client.hudAction: the inventory's ops 1-5, and the item/note buttons), so all the server rules still apply.
        const BANK = { main: 5292, inv: 5382, side: 2006, item: 5387, note: 5386, close: 5384, varp: 115 };
        const OPS = [602, 596, 22, 892, 415]; // 1, 5, 10, All, X
        const AMOUNTS = ['1', '5', '10', 'All', 'X'];
        const BANK_TABS = [
            { key: 'all', name: 'All', test: () => true },
            { key: 'gather', name: 'Gathered', test: n => /\b(logs?|ore|coal|raw|clay|essence|bar|uncut|feather|hide|wool|flax)\b/i.test(n) },
            {
                key: 'food',
                name: 'Food',
                test: n => /\b(bread|cake|pie|pizza|stew|meat|chicken|shrimps?|sardine|herring|anchovies|trout|salmon|tuna|lobster|swordfish|shark|cooked|potato|cabbage|onion|beer|wine|tea)\b/i.test(n) && !/^raw\b/i.test(n)
            },
            {
                key: 'gear',
                name: 'Gear',
                test: n =>
                    /\b(sword|scimitar|dagger|axe|mace|spear|bow|arrows?|bolts|shield|helm|helmet|platebody|platelegs|plateskirt|chainbody|boots|gloves|cape|amulet|ring|staff|hat|hood|robe|coif|chaps|body|legs|pickaxe|harpoon|net|rod|hammer|chisel|knife|tinderbox)\b/i.test(
                        n
                    )
            },
            { key: 'runes', name: 'Runes', test: n => /\b(rune|runestones?|rune essence|frost scale|manaleaf)\b/i.test(n) && !/\b(sword|axe|helm|plate|chain|shield|mace|dagger|scimitar|spear|boots|pickaxe)\b/i.test(n) }
        ];
        let bankTab = load('hud.bankTab', 'all');
        let bankAmount = Number(load('hud.bankAmount', 0)) || 0; // index into AMOUNTS
        let bankQuery = '';
        let bankOpen = false;
        let bankSig = '';
        const fmtCount = n => (n >= 10_000_000 ? Math.floor(n / 1_000_000) + 'M' : n >= 100_000 ? Math.floor(n / 1000) + 'K' : String(n));
        const iconCache = new Map();
        const itemIcon = (id, count) => {
            const key = id + ':' + count;
            let url = iconCache.get(key);
            if (!url) {
                const ic = client.hudIcon(id, count);
                const cv = el('canvas');
                cv.width = ic.width;
                cv.height = ic.height;
                const cx = cv.getContext('2d');
                const img = cx.createImageData(ic.width, ic.height);
                for (let i = 0; i < ic.pixels.length; i++) {
                    const c = ic.pixels[i];
                    if (!c) continue;
                    img.data[i * 4] = (c >> 16) & 0xff;
                    img.data[i * 4 + 1] = (c >> 8) & 0xff;
                    img.data[i * 4 + 2] = c & 0xff;
                    img.data[i * 4 + 3] = 255;
                }
                cx.putImageData(img, 0, 0);
                url = cv.toDataURL();
                if (iconCache.size > 400) iconCache.clear();
                iconCache.set(key, url);
            }
            return el('img', { class: 'hud-item-icon', src: url, alt: '', draggable: 'false' });
        };
        const act = (action, item, com) => client?.hudAction?.(action, item.id, item.slot, com);
        // tap = the chosen amount; hold = pick an amount for this item
        const itemButton = (item, com, verb) => {
            const b = el(
                'button',
                { class: 'hud-bank-slot', 'aria-label': `${verb} ${item.name}` },
                itemIcon(item.id, item.count),
                item.count > 1 ? el('span', { class: 'hud-bank-count' + (item.count >= 10_000_000 ? ' m' : item.count >= 100_000 ? ' k' : '') }, fmtCount(item.count)) : ''
            );
            let timer = null;
            let held = false;
            b.addEventListener('pointerdown', () => {
                held = false;
                clearTimeout(timer);
                timer = setTimeout(() => {
                    held = true;
                    navigator.vibrate?.(15);
                    showAmountPicker(item, com, verb);
                }, 380);
            });
            const cancel = () => clearTimeout(timer);
            b.addEventListener('pointerleave', cancel);
            b.addEventListener('pointercancel', cancel);
            b.addEventListener('pointerup', () => {
                clearTimeout(timer);
                if (held) return;
                act(OPS[bankAmount], item, com);
                navigator.vibrate?.(8);
            });
            b.addEventListener('contextmenu', e => e.preventDefault());
            return b;
        };
        const bankPicker = el('div', { class: 'hud-bank-picker', hidden: '' });
        const showAmountPicker = (item, com, verb) => {
            bankPicker.replaceChildren(
                el(
                    'div',
                    { class: 'hud-bank-picker-card hud-glass' },
                    el('b', {}, item.name),
                    ...AMOUNTS.map((a, i) => el('button', { onclick: () => (act(OPS[i], item, com), (bankPicker.hidden = true)) }, `${verb} ${a}`)),
                    el('button', { class: 'hud-bank-picker-x', onclick: () => (bankPicker.hidden = true) }, 'Cancel')
                )
            );
            bankPicker.hidden = false;
        };
        bankPicker.addEventListener('pointerdown', e => e.target === bankPicker && (bankPicker.hidden = true));

        const bankTitle = el('h2', {}, 'Storage ', el('span', { class: 'hud-muted' }, ''));
        const bankSearch = el('input', { type: 'search', class: 'hud-bank-search', placeholder: 'Search the bank', autocomplete: 'off', enterkeyhint: 'search', 'aria-label': 'Search the bank' });
        bankSearch.addEventListener('input', () => {
            bankQuery = bankSearch.value.trim().toLowerCase();
            bankSig = '';
        });
        const noteSwitch = el(
            'div',
            { class: 'hud-seg hud-bank-note', role: 'radiogroup', 'aria-label': 'Withdraw as' },
            el('button', { 'data-note': '0', onclick: () => client?.hudAction?.(960, 0, 0, BANK.item) }, 'Items'),
            el('button', { 'data-note': '1', onclick: () => client?.hudAction?.(960, 0, 0, BANK.note) }, 'Notes')
        );
        const amountBar = el(
            'div',
            { class: 'hud-seg hud-bank-amount', role: 'radiogroup', 'aria-label': 'Amount per tap' },
            ...AMOUNTS.map((a, i) => el('button', { 'data-i': String(i), onclick: () => ((bankAmount = i), store('hud.bankAmount', String(i)), (bankSig = '')) }, a))
        );
        const tabBar = el('div', { class: 'hud-bank-tabs', role: 'tablist' }, ...BANK_TABS.map(t => el('button', { 'data-tab': t.key, onclick: () => ((bankTab = t.key), store('hud.bankTab', t.key), (bankSig = '')) }, t.name)));
        const bankGrid = el('div', { class: 'hud-bank-grid' });
        const bagGrid = el('div', { class: 'hud-bank-grid bag' });
        const depositAll = el('button', { class: 'hud-bank-deposit' }, 'Deposit all');
        depositAll.addEventListener('click', async () => {
            const items = client?.hudInv?.(BANK.side) || [];
            const seen = new Set();
            for (const it of items) {
                if (seen.has(it.id)) continue;
                seen.add(it.id);
                await act(892, it, BANK.side);
            }
        });
        const bankSheet = el(
            'section',
            { class: 'hud-bank hud-glass', 'aria-label': 'Storage', hidden: '' },
            el('div', { class: 'hud-panel-head' }, bankTitle, el('button', { class: 'hud-sheet-x', 'aria-label': 'Close bank', onclick: () => client?.hudAction?.(947, 0, 0, BANK.close) }, icon('close'))),
            bankSearch,
            el('div', { class: 'hud-bank-tools' }, amountBar, noteSwitch),
            tabBar,
            el('div', { class: 'hud-bank-main' }, bankGrid),
            el('div', { class: 'hud-bank-bag' }, el('div', { class: 'hud-bank-bagbar' }, el('h3', {}, 'Your bag'), depositAll, el('button', { class: 'hud-bank-done', onclick: () => client?.hudAction?.(947, 0, 0, BANK.close) }, 'Close')), bagGrid),
            bankPicker
        );
        hud.append(bankSheet);
        const updateBank = () => {
            const open = !!client?.hudInv && client.viewportInterfaceId === BANK.main;
            if (open !== bankOpen) {
                bankOpen = open;
                bankSheet.hidden = !open;
                bankPicker.hidden = true;
                hud.classList.toggle('bank-open', bankOpen || shopOpen);
                document.documentElement.classList.toggle('bank-open', bankOpen || shopOpen);
                bankSig = '';
                if (!open) {
                    bankSearch.value = '';
                    bankQuery = '';
                    bankSearch.blur();
                }
            }
            if (!open) return;
            const bank = client.hudInv(BANK.inv) || [];
            const bag = client.hudInv(BANK.side) || [];
            const note = client.varps?.[BANK.varp] === 1;
            const sig = JSON.stringify([bank.map(i => [i.id, i.count]), bag.map(i => [i.slot, i.id, i.count]), note, bankTab, bankAmount, bankQuery]);
            if (sig === bankSig) return;
            bankSig = sig;
            const tabTest = (BANK_TABS.find(t => t.key === bankTab) || BANK_TABS[0]).test;
            const shownItems = bank.filter(i => tabTest(i.name) && (!bankQuery || i.name.toLowerCase().includes(bankQuery)));
            bankTitle.lastChild.textContent = `${bank.length} items`;
            bankGrid.replaceChildren(...shownItems.map(i => itemButton(i, BANK.inv, 'Withdraw')));
            if (!shownItems.length) bankGrid.append(el('p', { class: 'hud-muted hud-bank-empty' }, bank.length ? 'Nothing here matches.' : 'Your bank is empty. Tap items in your bag to put them in.'));
            bagGrid.replaceChildren(...bag.map(i => itemButton(i, BANK.side, 'Deposit')));
            if (!bag.length) bagGrid.append(el('p', { class: 'hud-muted hud-bank-empty' }, 'Your bag is empty.'));
            depositAll.disabled = !bag.length;
            for (const b of noteSwitch.children) b.classList.toggle('on', (b.dataset.note === '1') === note);
            for (const b of amountBar.children) b.classList.toggle('on', Number(b.dataset.i) === bankAmount);
            for (const b of tabBar.children) b.classList.toggle('on', b.dataset.tab === bankTab);
        };

        // ---------- shop: the same phone screen as the bank ----------
        // Tap an item to see its price (the shop's own Value op, read back from the game message), then Buy or Sell.
        const SHOP = { main: 3824, inv: 3900, title: 3901, side: 3822, sideInv: 3823 };
        const SHOP_OPS = { value: 602, 1: 596, 5: 22, 10: 892 };
        let shopOpen = false;
        let shopSig = '';
        let shopPick = null; // { item, com }
        let shopPrice = '';
        const shopTitle = el('h2', {}, 'Shop ', el('span', { class: 'hud-muted' }, ''));
        const shopGrid = el('div', { class: 'hud-bank-grid' });
        const shopBag = el('div', { class: 'hud-bank-grid bag' });
        const shopBar = el('div', { class: 'hud-shop-bar' });
        const closeShop = () => client?.hudAction?.(947, 0, 0, SHOP.main);
        const shopTile = (item, com) => {
            const on = shopPick && shopPick.com === com && shopPick.item.slot === item.slot;
            const b = el(
                'button',
                { class: 'hud-bank-slot' + (on ? ' picked' : ''), 'aria-label': item.name, 'aria-pressed': String(!!on) },
                itemIcon(item.id, item.count),
                item.count > 1 || com === SHOP.inv ? el('span', { class: 'hud-bank-count' }, fmtCount(item.count)) : ''
            );
            b.addEventListener('click', () => {
                shopPick = { item, com };
                shopPrice = '';
                lastShopMsg = client.messageText?.[0];
                act(SHOP_OPS.value, item, com); // the game answers in the chat: "Logs: currently costs 4 coins."
                shopSig = '';
            });
            return b;
        };
        let lastShopMsg = null;
        const shopSheet = el(
            'section',
            { class: 'hud-bank hud-shop hud-glass', 'aria-label': 'Shop', hidden: '' },
            el('div', { class: 'hud-panel-head' }, shopTitle, el('button', { class: 'hud-sheet-x', 'aria-label': 'Close shop', onclick: closeShop }, icon('close'))),
            el('div', { class: 'hud-bank-main' }, shopGrid),
            shopBar,
            el('div', { class: 'hud-bank-bag' }, el('div', { class: 'hud-bank-bagbar' }, el('h3', {}, 'Your bag'), el('button', { class: 'hud-bank-done', onclick: closeShop }, 'Close')), shopBag)
        );
        hud.append(shopSheet);
        const updateShop = () => {
            const open = !!client?.hudInv && client.viewportInterfaceId === SHOP.main;
            if (open !== shopOpen) {
                shopOpen = open;
                shopSheet.hidden = !open;
                shopPick = null;
                shopPrice = '';
                shopSig = '';
                hud.classList.toggle('bank-open', bankOpen || shopOpen);
                document.documentElement.classList.toggle('bank-open', bankOpen || shopOpen);
            }
            if (!open) return;
            const msg = client.messageText?.[0];
            if (shopPick && msg && msg !== lastShopMsg && /costs|coins?|gp\b/i.test(msg)) {
                lastShopMsg = msg;
                shopPrice = msg.replace(/@[a-z0-9]{3}@/g, '').replace(/^[^:]*:\s*/, ''); // "Pot: currently costs 1gp." -> "currently costs 1gp."
                shopPrice = shopPrice.charAt(0).toUpperCase() + shopPrice.slice(1);
            }
            const stock = client.hudInv(SHOP.inv) || [];
            const bag = client.hudInv(SHOP.sideInv) || [];
            // the picked item may have moved or run out
            if (shopPick) {
                const list = shopPick.com === SHOP.inv ? stock : bag;
                const now = list.find(i => i.slot === shopPick.item.slot && i.id === shopPick.item.id);
                if (now) shopPick.item = now;
                else shopPick = null;
            }
            const sig = JSON.stringify([stock.map(i => [i.id, i.count]), bag.map(i => [i.slot, i.id, i.count]), shopPick && [shopPick.com, shopPick.item.slot], shopPrice]);
            if (sig === shopSig) return;
            shopSig = sig;
            const title = (client.hudComs?.(SHOP.main) || []).find(c => c.id === SHOP.title)?.text || 'Shop';
            const coins = bag.filter(i => i.name === 'Coins').reduce((n, i) => n + i.count, 0);
            shopTitle.firstChild.textContent = title + ' ';
            shopTitle.lastChild.textContent = `${coins.toLocaleString()} coins`;
            shopGrid.replaceChildren(...stock.map(i => shopTile(i, SHOP.inv)));
            if (!stock.length) shopGrid.append(el('p', { class: 'hud-muted hud-bank-empty' }, 'Sold out.'));
            shopBag.replaceChildren(...bag.map(i => shopTile(i, SHOP.sideInv)));
            if (!bag.length) shopBag.append(el('p', { class: 'hud-muted hud-bank-empty' }, 'Your bag is empty.'));
            if (!shopPick) {
                shopBar.replaceChildren(el('p', { class: 'hud-muted' }, 'Tap an item to see its price, then buy or sell.'));
                return;
            }
            const buying = shopPick.com === SHOP.inv;
            const verb = buying ? 'Buy' : 'Sell';
            const pick = shopPick;
            shopBar.replaceChildren(
                el('div', { class: 'hud-shop-pick' }, itemIcon(pick.item.id, 1), el('span', {}, el('b', {}, pick.item.name), el('small', {}, shopPrice || 'Checking the price...'))),
                el('div', { class: 'hud-shop-buy' }, ...[1, 5, 10].map(n => el('button', { onclick: () => (act(SHOP_OPS[n], pick.item, pick.com), navigator.vibrate?.(8)) }, `${verb} ${n}`)))
            );
        };

        // ---------- talking to people, and "what would you like to make?" ----------
        // Dialogues live in the chatbox (client.chatInterfaceId). The HUD reads their parts (Client.hudComs) and
        // draws a card: who is talking, what they say, big answer buttons, item tiles for make-menus, and
        // tap anywhere to continue. Buttons press the classic ones (OK 951, continue 44), so scripts run as before.
        const talk = el('section', { class: 'hud-talk hud-glass', 'aria-label': 'Conversation', 'aria-live': 'polite', hidden: '' });
        hud.append(talk);
        let talkSig = '';
        const TITLE_COLOUR = 0x800000;
        const updateTalk = () => {
            const id = client?.chatInterfaceId ?? -1;
            const coms = id !== -1 && client.hudComs ? client.hudComs(id).filter(c => !c.hidden) : [];
            const texts = coms.filter(c => c.type === 4 && c.text && c.text.trim());
            const usable = texts.length > 0;
            talk.hidden = !usable;
            hud.classList.toggle('talk-open', usable);
            if (!usable) {
                talkSig = '';
                return;
            }
            const sig = JSON.stringify([id, coms.map(c => [c.id, c.text, c.obj])]);
            if (sig === talkSig) return;
            talkSig = sig;
            const cont = coms.find(c => c.button === 6);
            const options = texts.filter(c => c.button === 1);
            const objs = coms.filter(c => c.type === 6 && c.obj >= 0);
            const title = texts.find(c => c.colour === TITLE_COLOUR && c.button !== 1);
            const lines = texts.filter(c => c !== title && c.button !== 1 && c.button !== 6);
            const press = (action, comId) => client.hudAction(action, 0, 0, comId);
            const parts = [];
            if (title) parts.push(el('h2', { class: 'hud-talk-who' }, colored(title.text)));
            if (lines.length) parts.push(el('div', { class: 'hud-talk-text' }, ...lines.map(l => el('p', {}, colored(l.text)))));
            if (objs.length) {
                // make-menus: one tile per product, labelled with the text button under it
                const labels = options.slice(0, objs.length);
                parts.push(el('div', { class: 'hud-talk-objs' }, ...objs.map((o, i) => el('button', { class: 'hud-talk-obj', onclick: () => press(951, o.id) }, itemIcon(o.obj, 1), el('span', {}, colored(labels[i]?.text || 'Make'))))));
                options.splice(0, objs.length);
            }
            if (options.length) parts.push(el('div', { class: 'hud-talk-options' }, ...options.map(o => el('button', { onclick: () => press(951, o.id) }, colored(o.text)))));
            if (cont) parts.push(el('div', { class: 'hud-talk-next' }, 'Tap to continue'));
            talk.replaceChildren(...parts);
            talk.classList.toggle('continue', !!cont && !options.length && !objs.length);
            talk.onclick = cont && !options.length && !objs.length ? () => (press(44, cont.id), navigator.vibrate?.(6)) : null;
        };

        // ---------- crafting stations: tap a furnace, anvil, wheel, kiln or fire for its make menu ----------
        // The world (src/engine/Stations.ts) sends what the station makes once you get there, greyed out where a
        // level, tool or materials are missing; a tap on a tile makes 1, 5 or as many as the bag allows.
        const station = el('section', { class: 'hud-station hud-glass', 'aria-label': 'Make', hidden: '' });
        hud.append(station);
        let stationCount = localStorage.getItem('hud.makeCount') || 'all';
        let stationMenu = null;
        const stationOpenGroups = new Set();
        const sendStation = cmd => window.singlePlayerStation?.(cmd);
        const renderStation = () => {
            const m = stationMenu;
            station.hidden = !m;
            hud.classList.toggle('station-open', !!m);
            if (!m) return;
            const scroll = station.querySelector('.hud-station-list')?.scrollTop ?? 0;
            const seg = el(
                'div',
                { class: 'hud-seg hud-station-seg', role: 'radiogroup', 'aria-label': 'How many' },
                ...[
                    ['1', '1'],
                    ['5', '5'],
                    ['all', 'All']
                ].map(([k, label]) =>
                    el(
                        'button',
                        {
                            role: 'radio',
                            'aria-checked': String(stationCount === k),
                            class: stationCount === k ? 'on' : '',
                            onclick: () => {
                                stationCount = k;
                                localStorage.setItem('hud.makeCount', k);
                                renderStation();
                            }
                        },
                        label
                    )
                )
            );
            const head = el('div', { class: 'hud-panel-head' }, el('h2', {}, m.title), seg, el('button', { class: 'hud-sheet-x', 'aria-label': 'Close', onclick: () => sendStation({ type: 'close' }) }, icon('close')));
            const list = el('div', { class: 'hud-station-list' });
            let grid = null;
            let group = null;
            // a metal you can't work yet and have no bars of folds into one line (tap it to look anyway)
            const later = new Map();
            for (const r of m.rows) {
                if (!r.group) continue;
                const g = later.get(r.group) ?? { locked: true, level: Infinity, skill: r.skill };
                g.locked &&= /^Needs .* \d+$/.test(r.why) && r.inputs.every(i => i.have === 0);
                g.level = Math.min(g.level, r.level);
                later.set(r.group, g);
            }
            for (const r of m.rows) {
                if (!grid || r.group !== group) {
                    group = r.group;
                    grid = el('div', { class: 'hud-station-grid' });
                    const g = later.get(group);
                    if (g?.locked && !stationOpenGroups.has(group)) {
                        const name = group;
                        list.append(el('button', { class: 'hud-station-later', onclick: () => (stationOpenGroups.add(name), renderStation()) }, el('b', {}, group), el('small', {}, `from ${g.skill} ${g.level}`)));
                        grid.hidden = true;
                    } else if (group) list.append(el('h3', {}, group));
                    list.append(grid);
                }
                if (grid.hidden) continue;
                const needs = r.inputs.map(i => el('span', { class: 'hud-station-need' + (i.have >= i.count ? ' ok' : '') }, itemIcon(i.obj, 1), `${i.have}/${i.count}`));
                const tile = el(
                    'button',
                    { class: 'hud-station-tile' + (r.ok ? '' : ' off'), 'aria-disabled': String(!r.ok), title: r.inputs.map(i => `${i.count} ${i.name}`).join(' + ') },
                    itemIcon(r.obj, r.amount),
                    el('b', {}, r.name),
                    r.ok ? (r.max ? el('small', {}, `can make ${r.max}`) : el('small', {}, r.skill)) : el('small', { class: 'why' }, r.why),
                    needs.length ? el('span', { class: 'hud-station-needs' }, ...needs) : ''
                );
                tile.addEventListener('click', () => {
                    if (!r.ok) {
                        navigator.vibrate?.([10, 40, 10]);
                        return;
                    }
                    navigator.vibrate?.(8);
                    sendStation({ type: 'make', id: r.id, count: stationCount === 'all' ? 0 : Number(stationCount) });
                });
                grid.append(tile);
            }
            station.replaceChildren(head, list);
            list.scrollTop = scroll;
        };
        window.addEventListener('sp-station', e => {
            const reply = e.detail;
            // a building plot at the camp: show the camp builds
            if (reply?.kind === 'build') {
                setTasks(true, 'island');
                return;
            }
            if (reply?.kind === 'menu' && stationMenu?.title !== reply.title) stationOpenGroups.clear();
            stationMenu = reply?.kind === 'menu' ? reply : null;
            if (stationMenu) {
                toggleMore(false);
                showPanel(null);
                if (tasksOpen) setTasks(false);
            }
            renderStation();
        });

        // chat (single-player): no chat button or message box. Recent game messages float at the bottom,
        // and the panel only pops up for NPC dialogues and amount prompts
        const recent = el('div', { class: 'hud-recent hud-glass', 'aria-live': 'polite' });
        hud.append(el('div', { class: 'hud-chatbar' }, recent));

        const input = el('input', { type: 'text', placeholder: 'Amount', inputmode: 'numeric', autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'done', 'aria-label': 'Amount' });
        const form = el('form', { class: 'hud-chat-input' }, input, el('button', { type: 'submit' }, 'OK'));
        form.addEventListener('submit', e => {
            e.preventDefault();
            if (!input.value) return;
            typeText(input.value);
            input.value = '';
            input.blur();
        });
        const dialogue = el('div', { class: 'hud-dialogue' }, mirror(CHAT));
        const chat = el(
            'section',
            { class: 'hud-chat hud-glass', 'aria-label': 'Chat', hidden: '' },
            el('button', { class: 'hud-close hud-glass', 'aria-label': 'Close chat', onclick: () => setChat(false, true) }, icon('close')),
            dialogue,
            form
        );
        hud.append(chat);

        // options menu
        const menu = el('div', { class: 'hud-menu hud-glass', role: 'menu' });
        const menuLayer = el('div', { class: 'hud-menu-layer', hidden: '' }, menu);
        menuLayer.addEventListener('pointerdown', e => e.target === menuLayer && performance.now() - menuOpenedAt > 450 && closeMenu());
        hud.append(menuLayer);

        document.body.append(hud);

        // ---------- taps on the HUD never reach the 3D world ----------
        // Two ways a tap meant for the HUD used to walk the character: a finger landing just off a button or panel
        // edge (or on a message box, which lets taps through), and the browser's "ghost" mouse click that follows a
        // touch, which lands on the game when the HUD element under the finger closed itself on touch.
        const GUARD_PX = 14;
        const GUARDED = '.hud-talk, .hud-station, #hud .hud-status, #hud .hud-map, #hud .hud-strip, .bot-paint, .bot-sheet, .party-bar, .party-sheet, #hud .hud-dock, .hud-panel, .hud-tasks, .hud-more, .hud-chat, .hud-worldmap, .hud-recent.show, .hud-area, .hud-level.show';
        function nearHud(x, y, selector = GUARDED) {
            for (const n of document.querySelectorAll(selector)) {
                if (!n.getClientRects().length || n.closest('[hidden]')) continue; // (fixed elements have no offsetParent)
                const r = n.getBoundingClientRect();
                if (!r.width || !r.height) continue;
                if (x >= r.left - GUARD_PX && x <= r.right + GUARD_PX && y >= r.top - GUARD_PX && y <= r.bottom + GUARD_PX) return true;
            }
            return false;
        }
        const onGame = e => !hud.contains(e.target) && e.target instanceof HTMLCanvasElement;
        const guardedTouches = new Set();
        let hudTouchedAt = -1e9;
        window.addEventListener(
            'touchstart',
            e => {
                if (!onGame(e)) {
                    if (hud.contains(e.target)) hudTouchedAt = performance.now();
                    return;
                }
                const t = e.changedTouches[0];
                // a second finger joining a guarded touch is guarded too; big game windows (bank, shop) sit
                // right beside the HUD, so near-misses aren't guarded while one is open
                const guard = guardedTouches.size > 0 || (client?.ingame && !windowOpen && nearHud(t.clientX, t.clientY));
                if (guard) {
                    for (const c of e.changedTouches) guardedTouches.add(c.identifier);
                    hudTouchedAt = performance.now();
                    e.stopImmediatePropagation();
                    e.preventDefault();
                }
            },
            { capture: true, passive: false }
        );
        for (const type of ['touchmove', 'touchend', 'touchcancel']) {
            window.addEventListener(
                type,
                e => {
                    const mine = [...e.changedTouches].filter(c => guardedTouches.has(c.identifier));
                    if (!mine.length) return;
                    if (type !== 'touchmove') for (const c of mine) guardedTouches.delete(c.identifier);
                    hudTouchedAt = performance.now();
                    e.stopImmediatePropagation();
                    e.preventDefault(); // also stops the ghost mouse click
                },
                { capture: true, passive: false }
            );
        }
        // the browser's own mouse events right after a HUD touch (ours, from click(), are untrusted and pass).
        // Besides clicking, they move the game's cursor, which decides what the next click does
        for (const type of ['mousedown', 'mouseup', 'click', 'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave']) {
            window.addEventListener(
                type,
                e => {
                    if (e.isTrusted && onGame(e) && performance.now() - hudTouchedAt < 700) {
                        e.stopImmediatePropagation();
                        e.preventDefault();
                    }
                },
                true
            );
        }

        // ---------- behaviour ----------
        let panelTab = null; // tab shown in the side panel, or 'side' for a server-opened side interface
        let panelSince = 0;
        let moreOpen = false;
        let chatOpen = false;
        let chatDismissed = false;

        const toggleMore = force => {
            moreOpen = force ?? !moreOpen;
            if (moreOpen) setTasks(false);
            more.hidden = !moreOpen;
            moreButton.classList.toggle('on', moreOpen);
            moreButton.setAttribute('aria-expanded', String(moreOpen));
            hud.classList.toggle('more-open', moreOpen);
        };

        const showPanel = which => {
            panelTab = which;
            panelSince = performance.now();
            panel.hidden = which === null;
            hud.classList.toggle('panel-open', which !== null);
            showSeg(which);
            lastInvSum = -1;
            lastPanelSum = -1;
        };

        function openTab(id, keepOpen = false) {
            toggleMore(false);
            setTasks(false);
            if (!client || client.tabInterfaceId[id] === -1) return;
            if (panelTab === id && client.selectedTab === id) return keepOpen ? undefined : showPanel(null);
            const t = tab(id);
            click(t.x, t.y);
            showPanel(id);
            const g = groupOf(id);
            if (g) lastInGroup[g.key] = id;
        }

        // a tab bar button: open the group's last used tab, or close the panel if it's showing that group
        const lastInGroup = {};
        function openGroup(key) {
            const g = GROUPS.find(x => x.key === key);
            if (!client || !g) return;
            if (key === 'tasks' || key === 'skills') return setTasks(!(tasksOpen && sheetMode === key), key);
            setTasks(false);
            if (typeof panelTab === 'number' && g.tabs.includes(panelTab) && client.selectedTab === panelTab) return showPanel(null);
            const open = g.tabs.filter(t => client.tabInterfaceId[t] !== -1);
            if (!open.length) return;
            openTab(open.includes(lastInGroup[key]) ? lastInGroup[key] : open[0]);
        }

        function setChat(open, dismissed = false) {
            chatOpen = open;
            chatDismissed = dismissed;
            chat.hidden = !open;
            hud.classList.toggle('chat-open', open);
        }

        const colored = text => {
            const out = el('span');
            let color = null;
            for (const part of String(text).split(/(@[a-z0-9]{3}@)/)) {
                const m = /^@([a-z0-9]{3})@$/.exec(part);
                if (m) {
                    color = COLORS[m[1]] || color;
                } else if (part) {
                    const s = el('span', {}, part);
                    if (color) s.style.color = color;
                    out.append(s);
                }
            }
            return out;
        };

        // what a tap would do ("Chop down Tree", "Use Logs with..."), as the classic top-left text; the client's own copy
        // is switched off because a portrait view crops that corner. It sits under the health bars and any strips.
        const tooltip = el('div', { class: 'hud-tooltip', 'aria-live': 'polite', hidden: '' });
        hud.append(tooltip);
        let lastTip = '';
        const updateTooltip = () => {
            client.hudTooltip = true;
            const c = client;
            let tip = '';
            if (!c.menuVisible && (c.menuSize >= 2 || c.objSelected === 1 || c.spellSelected === 1)) {
                if (c.objSelected === 1 && c.menuSize < 2) tip = 'Use ' + c.objSelectedName + ' with...';
                else if (c.spellSelected === 1 && c.menuSize < 2) tip = c.spellCaption + '...';
                else tip = c.menuOption[c.menuSize - 1] || '';
                if (c.menuSize > 2) tip += '@whi@ / ' + (c.menuSize - 2) + ' more options';
            }
            if (/^(Walk here|Cancel)$/.test(tip)) tip = ''; // nothing worth reading
            if (tip !== lastTip) {
                lastTip = tip;
                tooltip.replaceChildren(colored(tip));
                tooltip.hidden = !tip;
            }
            if (!tip) return;
            let top = 0;
            for (const n of document.querySelectorAll('#hud .hud-status, #hud .hud-strip, .bot-paint')) {
                if (n.hidden || !n.getClientRects().length) continue; // the bot strip is position: fixed
                top = Math.max(top, n.getBoundingClientRect().bottom);
            }
            tooltip.style.top = Math.round(top + 6) + 'px';
        };

        // chat lines from the client's message history (index 0 is the newest)
        const line = i => {
            const text = client.messageText[i];
            if (!text) return null;
            const sender = client.messageTextSender[i];
            const row = el('div', { class: 'hud-line' });
            if (sender) row.append(el('b', {}, sender + ': '));
            row.append(colored(text));
            return row;
        };
        let recentTimer = null;
        const renderRecent = () => {
            recent.textContent = '';
            for (let i = 2; i >= 0; i--) {
                const row = line(i);
                if (row) recent.append(row);
            }
            recent.classList.add('show');
            clearTimeout(recentTimer);
            recentTimer = setTimeout(() => recent.classList.remove('show'), 6000);
        };

        // options menu: show the client's menu as big buttons
        let menuShown = false;
        let menuOpenedAt = 0;
        let armedButton = null;
        const closeMenu = () => {
            if (client) {
                const area = client.menuArea;
                client.menuVisible = false;
                if (area === 1) client.redrawSidebar = true;
                if (area === 2) client.redrawChatback = true;
            }
            menuLayer.hidden = true;
            menuShown = false;
        };
        const showMenu = () => {
            menu.textContent = '';
            const n = client.menuSize;
            for (let i = n - 1; i >= 0; i--) {
                const b = el('button', { role: 'menuitem', class: i === n - 1 ? 'first' : '' }, colored(client.menuOption[i]));
                // only a tap that starts on the button counts: the finger that opened the menu
                // lifts right after, often over a button, and must not pick an option
                b.addEventListener('pointerdown', () => (armedButton = b));
                b.addEventListener('click', () => {
                    if (armedButton !== b) return;
                    client.useMenuOption(i);
                    closeMenu();
                });
                menu.append(b);
            }
            // place it next to where it was opened
            const area = client.menuArea;
            let p = toClient(client.menuX, client.menuY);
            if (area === 1) {
                const r = panel.getBoundingClientRect();
                p = { clientX: r.left - 8, clientY: r.top };
            }
            if (area === 2) {
                const r = chat.getBoundingClientRect();
                p = { clientX: r.right + 8, clientY: r.top };
            }
            menuLayer.hidden = false;
            const w = menu.offsetWidth;
            const h = menu.offsetHeight;
            const x = Math.max(8, Math.min(window.innerWidth - w - 8, area === 1 ? p.clientX - w : p.clientX));
            const y = Math.max(8, Math.min(window.innerHeight - h - 8, p.clientY));
            menu.style.left = x + 'px';
            menu.style.top = y + 'px';
            menuShown = true;
            menuOpenedAt = performance.now();
            armedButton = null;
        };

        // ---------- layout ----------
        function fit() {
            const W = window.innerWidth;
            const H = window.innerHeight;
            const portrait = H > W;
            // windows like the bank, shops and the character designer need the whole picture
            const fill = viewMode === 'fill' && !windowOpen;
            // The 3D view is a wide 512x334 picture. In portrait it fills the whole screen height
            // (PORTRAIT_FILL), cropping the sides; pinch to zoom out for a wider look.
            const fillH = portrait ? Math.min(H, Math.max(W * (VIEW.h / VIEW.w), H * PORTRAIT_FILL)) : H;
            const s = fill ? Math.max(W / VIEW.w, fillH / VIEW.h) : Math.min(W / VIEW.w, H / VIEW.h);
            const vw = VIEW.w * s;
            const vh = VIEW.h * s;
            // #game becomes a window onto just the 3D view
            // with a window open, keep the view to the left so the side panel fits beside it
            const bx = fill ? 0 : windowOpen && !portrait ? 0 : (W - vw) / 2;
            const by = fill ? 0 : portrait ? 0 : (H - vh) / 2;
            const bw = fill ? W : vw;
            const bh = fill ? fillH : vh;
            Object.assign(box.style, { left: bx + 'px', top: by + 'px', width: bw + 'px', height: bh + 'px' });
            Object.assign(game.style, {
                position: 'absolute',
                width: GW * s + 'px',
                height: GH * s + 'px',
                maxWidth: 'none',
                left: (bw - vw) / 2 - VIEW.x * s + 'px',
                top: (bh - vh) / 2 - VIEW.y * s + 'px'
            });
            hud.style.setProperty('--view-bottom', by + bh + 'px');
            // side panel: as big as fits beside the dock
            const ps = portrait ? Math.min((H * 0.45) / SIDE.h, (W - 32) / SIDE.w, 1.45) : windowOpen ? Math.max(0.6, Math.min((H - 24) / SIDE.h, (W - vw - 28) / SIDE.w, 1.45)) : Math.min((H - 96) / SIDE.h, (W - 140) / SIDE.w, 1.45);
            hud.style.setProperty('--pw', Math.round(SIDE.w * ps + 16) + 'px');
            hud.style.setProperty('--ph', Math.round(SIDE.h * ps + 16) + 'px');
            hud.classList.toggle('portrait', portrait);
        }
        window.addEventListener('resize', fit);
        window.visualViewport?.addEventListener('resize', fit);
        fit();

        // ---------- tile inventory: item pictures lifted off the classic panel ----------
        let lastInvSum = -1;
        const isBackground = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) < 34 && Math.max(r, g, b) > 35 && Math.max(r, g, b) < 125 && r >= b;
        const updateInventory = () => {
            const sctx = source().getContext('2d');
            if (!sctx) return;
            const px = sctx.getImageData(SIDE.x, SIDE.y, SIDE.w, SIDE.h).data;
            let sum = 0;
            for (let i = 0; i < px.length; i += 28) sum = (sum * 31 + px[i] + px[i + 1] * 3 + px[i + 2] * 7) % 1000000007;
            if (sum === lastInvSum) return;
            lastInvSum = sum;
            let used = 0;
            for (const s of slots) {
                const sx = 16 + 42 * s.col - 2;
                const sy = 4 + 36 * s.row - 2;
                const img = s.ctx.createImageData(36, 36);
                const out = img.data;
                for (let y = 0; y < 36; y++) {
                    for (let x = 0; x < 36; x++) {
                        const si = ((sy + y) * SIDE.w + sx + x) * 4;
                        const di = (y * 36 + x) * 4;
                        out[di] = px[si];
                        out[di + 1] = px[si + 1];
                        out[di + 2] = px[si + 2];
                        out[di + 3] = 255;
                    }
                }
                // clear the panel background, flooding in from the edges
                const stack = [];
                for (let k = 0; k < 36; k++) stack.push(k, 0, k, 35, 0, k, 35, k);
                let solid = 36 * 36;
                while (stack.length) {
                    const y = stack.pop();
                    const x = stack.pop();
                    if (x < 0 || y < 0 || x > 35 || y > 35) continue;
                    const di = (y * 36 + x) * 4;
                    if (out[di + 3] === 0 || !isBackground(out[di], out[di + 1], out[di + 2])) continue;
                    out[di + 3] = 0;
                    solid--;
                    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
                }
                // the outer edge belongs to the neighbouring slots
                for (let k = 0; k < 36; k++)
                    for (const [x, y] of [
                        [k, 0],
                        [k, 35],
                        [0, k],
                        [35, k],
                        [k, 34],
                        [34, k]
                    ])
                        out[(y * 36 + x) * 4 + 3] = 0;
                const filled = solid > 40;
                if (filled) used++;
                s.ctx.putImageData(img, 0, 0);
                s.tile.classList.toggle('empty', !filled);
            }
            invCount.textContent = used + ' / 28';
        };

        let lastPanelSum = -1;
        const updatePanel = () => {
            const sctx = source().getContext('2d');
            if (!sctx) return;
            const img = sctx.getImageData(SIDE.x, SIDE.y, SIDE.w, SIDE.h);
            const px = img.data;
            let sum = 0;
            for (let i = 0; i < px.length; i += 28) sum = (sum * 31 + px[i] + px[i + 1] * 3 + px[i + 2] * 7) % 1000000007;
            if (sum === lastPanelSum) return;
            lastPanelSum = sum;
            // flood the stone background away from the edges; icons, text, slots and buttons stay.
            // The stone is warm brown; slot boxes are neutral grey and outlines are dark, so they stop the flood.
            const W = SIDE.w;
            const H = SIDE.h;
            const isPanelStone = (r, g, b) => r - b >= 12 && Math.max(r, g, b) >= 60 && Math.max(r, g, b) <= 125 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
            const stack = [];
            for (let x = 0; x < W; x++) stack.push(x, 0, x, H - 1);
            for (let y = 0; y < H; y++) stack.push(0, y, W - 1, y);
            while (stack.length) {
                const y = stack.pop();
                const x = stack.pop();
                if (x < 0 || y < 0 || x >= W || y >= H) continue;
                const i = (y * W + x) * 4;
                if (px[i + 3] === 0 || !isPanelStone(px[i], px[i + 1], px[i + 2])) continue;
                px[i + 3] = 0;
                stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
            }
            panelCtx.putImageData(img, 0, 0);
        };

        // ---------- per-frame updates ----------
        let lastMessage = null;
        let lastArea = null;
        let areaTimer = null;
        let lastSide = -1;
        let lastChatInterface = false;
        let frameNo = 0;
        let lastExp = null;
        let lastLv = null;
        let ingameSince = 0;
        let wasIn = false;
        // after switching characters (party.js) the stats and bag change at once: don't show them as gains
        window.hudResync = () => {
            ingameSince = performance.now();
            lastExp = null;
        };
        const setRing = (row, value, max) => {
            const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
            row.fill.style.width = pct + '%';
            const text = String(value);
            if (row.num.textContent !== text) row.num.textContent = text;
        };

        const frame = () => {
            requestAnimationFrame(frame);
            client = window.gameClient || null;
            if (!client) return;
            countDraws();
            if (!client.hudPatched) {
                // the client uses different maths when it thinks it is fullscreen; the HUD handles that itself
                client.isFullScreen = () => false;
                client.hudPatched = true;
            }
            hud.classList.toggle('ingame', !!client.ingame);
            if (client.ingame && !wasIn) {
                ingameSince = performance.now();
                lastExp = null;
            }
            wasIn = !!client.ingame;
            if (!client.ingame) {
                if (panelTab !== null) showPanel(null);
                if (chatOpen) setChat(false);
                if (menuShown) closeMenu();
                return;
            }
            frameNo++;

            const win = (client.viewportInterfaceId ?? -1) !== -1;
            if (win !== windowOpen) {
                windowOpen = win;
                hud.classList.toggle('window-open', win);
                fit();
            }
            updateBank();
            updateShop();
            updateTalk();

            // which side panel view
            const side = client.sidebarInterfaceId ?? -1;
            const tiles = panelTab === 3 && side === -1 && client.selectedTab === 3;
            panel.classList.toggle('tiles', tiles);

            // copy the visible regions
            const src = source();
            for (const m of mirrors) {
                if (m.cv.offsetParent === null) continue;
                m.ctx.drawImage(src, m.region.x, m.region.y, m.region.w, m.region.h, 0, 0, m.region.w, m.region.h);
            }
            // (not while a menu is open: the game draws its own small menu over the panel)
            if (tiles && !client.menuVisible && frameNo % 3 === 0) updateInventory();
            updateTooltip();
            // the item picked with "Use" gets a white outline, like the classic panel draws it
            const usingSlot = client.objSelected === 1 && client.objSelectedInterface === 3214 ? client.objSelectedSlot : -1; // 3214 = inventory:inv
            if (usingSlot !== lastUsingSlot) {
                lastUsingSlot = usingSlot;
                slots.forEach((t, i) => t.tile.classList.toggle('using', i === usingSlot));
            }
            if (!tiles && panelTab !== null && !client.menuVisible && frameNo % 3 === 0) updatePanel();

            if (client.minimapScale !== MM_ZOOMS[mmZoom]) client.minimapScale = MM_ZOOMS[mmZoom];
            if (mapBox.offsetParent !== null) drawMinimapIcons();

            // compass: the N sits on the rim where north is
            hud.style.setProperty('--north', ((client.orbitCameraYaw || 0) * 360) / 2048 + 'deg');
            if (frameNo % 15 === 0) {
                const t = playerTile();
                const name = areaName(t);
                // the area name shows for a few seconds when it changes
                if (name !== lastArea) {
                    lastArea = name;
                    clearTimeout(areaTimer);
                    areaLabel.hidden = !name;
                    if (name) {
                        areaLabel.textContent = name;
                        areaTimer = setTimeout(() => (areaLabel.hidden = true), 4000);
                    }
                }
                if (worldOpen) drawWorld();
                // the map button names the island area you're in (the world says which; else the nearest one's centre)
                let here = board?.here || null;
                if (!here && island?.places && t) {
                    let near = null;
                    let best = Infinity;
                    for (const pl of island.places) {
                        const d = Math.hypot(pl.x - t.x, pl.z - t.z);
                        if (d < best) {
                            best = d;
                            near = pl.name;
                        }
                    }
                    here = near;
                }
                // the area's name shows under the map button for a few seconds when you walk into a new one
                if (here && mapBtnName.textContent !== here) {
                    mapBtnName.textContent = here;
                    mapBtnName.classList.add('show');
                    clearTimeout(mapNameTimer);
                    mapNameTimer = setTimeout(() => mapBtnName.classList.remove('show'), 4000);
                }
            }

            // tab buttons: enabled, selected, flashing (tutorial)
            for (const b of hud.querySelectorAll('.hud-seg [data-tab], .hud-fan-row[data-tab]')) {
                const id = +b.dataset.tab;
                b.disabled = client.tabInterfaceId[id] === -1;
                b.classList.toggle('on', b.classList.contains('hud-fan-row') ? tasksOpen && (sheetMode === 'options' || sheetMode === 'music') : panelTab === id && client.selectedTab === id);
                b.classList.toggle('flash', client.flashingTab === id || (id === 11 && client.flashingTab === 13));
            }
            for (const b of hud.querySelectorAll('.hud-fan-row[data-sheet]')) b.classList.toggle('on', tasksOpen && sheetMode === b.dataset.sheet);
            for (const b of hud.querySelectorAll('.hud-tab[data-group], .hud-fan-row[data-group]')) {
                const g = GROUPS.find(x => x.key === b.dataset.group);
                if (!g.tabs.length) {
                    b.classList.toggle('on', tasksOpen && sheetMode === g.key);
                    continue;
                }
                b.disabled = g.tabs.every(t => client.tabInterfaceId[t] === -1);
                b.classList.toggle('on', g.tabs.includes(panelTab) && client.selectedTab === panelTab);
                b.classList.toggle('flash', g.tabs.includes(client.flashingTab));
            }
            {
                const gear = GROUPS[1];
                dockButtons.gear.classList.toggle('on', gear.tabs.includes(panelTab) && client.selectedTab === panelTab);
                dockButtons.gear.classList.toggle('flash', gear.tabs.includes(client.flashingTab));
                dockButtons.skills.classList.toggle('on', tasksOpen && sheetMode === 'skills');
                dockButtons.island.classList.toggle('on', tasksOpen && sheetMode === 'island');
                dockButtons.options.classList.toggle('on', tasksOpen && (sheetMode === 'options' || sheetMode === 'music'));
                dockButtons.options.classList.toggle('flash', MORE.includes(client.flashingTab));
            }
            moreButton.classList.toggle('flash', MORE.includes(client.flashingTab) || GROUPS.slice(1).some(g => g.tabs.includes(client.flashingTab)));
            // Menu lights up for anything it opened: its fan, a Gear or Skills panel, Tasks, Options or Music
            moreButton.classList.toggle('on', moreOpen || tasksOpen || (typeof panelTab === 'number' && !GROUPS[0].tabs.includes(panelTab)));
            updateSheet();
            if (frameNo % 6 === 0) watchBag();
            grabSkillIcons();

            // side interfaces the game opens itself (shop, bank inventory...) show the panel
            if (side !== lastSide) {
                if (side !== -1) showPanel('side');
                else if (panelTab === 'side') showPanel(null);
                lastSide = side;
            }
            if (typeof panelTab === 'number' && client.selectedTab !== panelTab && side === -1 && performance.now() - panelSince > 600) showPanel(null);

            // dialogues and number prompts live in the chatbox, so open chat for them
            // (tutorial hints are 'sticky' and stay up for minutes, so those only badge the chat button)
            const chatInterface = (client.chatInterfaceId !== -1 && talk.hidden) || client.chatbackInputOpen || client.showSocialInput; // the talk card shows dialogues itself
            if (chatInterface && !lastChatInterface && !chatOpen) setChat(true);
            if (!chatInterface && lastChatInterface && chatOpen && !chatDismissed) setChat(false);
            lastChatInterface = chatInterface;
            chat.classList.toggle('dialogue', chatInterface || client.stickyChatInterfaceId !== -1);
            form.hidden = !client.chatbackInputOpen; // only for amount prompts

            // new chat lines
            const msg = client.messageText[0];
            if (msg !== lastMessage) {
                if (lastMessage !== null) renderRecent();
                lastMessage = msg;
            }

            // XP drops and level-ups (wait a moment after logging in, while the stats arrive)
            const exp = client.skillExperience;
            const baseLv = client.skillBaseLevel;
            if (exp && baseLv) {
                if (!lastExp || performance.now() - ingameSince < 3000) {
                    lastExp = SKILLS.map((_, i) => exp[i] ?? 0);
                    lastLv = SKILLS.map((_, i) => baseLv[i] ?? 1);
                } else {
                    const gains = [];
                    for (let i = 0; i < SKILLS.length; i++) {
                        if (!SKILLS[i]) continue;
                        const xp = exp[i] ?? 0;
                        if (xp > lastExp[i]) gains.push({ skill: i, xp: xp - lastExp[i] });
                        lastExp[i] = xp;
                        const lv = baseLv[i] ?? 1;
                        if (lv > lastLv[i]) showLevel(i, lv);
                        lastLv[i] = lv;
                    }
                    if (gains.length) showDrop(gains);
                }
            }

            // status bars
            const lvl = client.skillLevel;
            const base = client.skillBaseLevel;
            if (lvl && base) {
                setRing(hp, lvl[3], base[3]);
            }
            setRing(run, client.energy ?? 0, 100);
            const fire = client.varps?.[FIRE_VARP] || 0;
            if (fire !== fireLine.shown) {
                fireLine.shown = fire;
                fireLine.hidden = fire === 0;
                fireLine.textContent = fire === 1 ? '🔥 Warm · +10% XP' : '🔥 ' + (fire - 1) + ' min · +10% XP';
                fireLine.title = 'Near a fire: health comes back and skills give +10% XP';
            }
            const running = client.varps?.[173] === 1;
            if (run.classList.contains('off') === running) {
                run.classList.toggle('off', !running);
                run.setAttribute('aria-checked', String(running));
            }

            // options menu
            if (client.menuVisible && !menuShown) showMenu();
            else if (!client.menuVisible && menuShown) closeMenu();
        };
        requestAnimationFrame(frame);
    }
})();
