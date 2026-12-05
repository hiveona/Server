import InvType from '#/cache/config/InvType.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import Loc from '#/engine/entity/Loc.js';
import Npc from '#/engine/entity/Npc.js';
import { isClientConnected } from '#/engine/entity/NetworkPlayer.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import { changeLandCollision } from '#/engine/GameMap.js';
import { AREA_GRID, AREAS, CAMP, CAMP_BUILDS, FOOTBRIDGE } from '#/engine/IslandData.js';
import World from '#/engine/World.js';

// Island projects and the upgrade board (single-player web build, Menu > Island on the phone HUD).
// They give everything your characters gather somewhere to go, so materials get spent instead of piling up:
//   - projects: big builds you fill up over time from storage (the shared bank) and the bag. Wenmoor is ten areas in
//     a chain (tools/worldgen: AREAS): you start in Driftwood Cove and each project opens the way into the next one,
//     clearing what blocks its gate (a fallen tree, thorns, rocks...) or bridging the water. The footbridge opens
//     Saltwind islet (a chest, yews, a magic tree and rich rocks) and room for a 4th character.
//   - camp builds: the hearth camp starts with just a fire, seats, a chest and the pedlar. Building plots on the map
//     mark the smelter, the anvil, the craft corner and the trader's stall; each is a small project, and once built
//     the plot is swapped for the real thing (CAMP_BUILDS, from tools/worldgen).
//   - upgrades: levels bought with materials, each one dearer than the last (x1.5), that speed every character up.
// Progress belongs to the whole party: it is kept in every character's save (Player.island, in the offline
// trailer) and the newest copy (highest rev) wins when they log in.
//
// Page commands (worker message { type: 'island', cmd }):
//   { type: 'get' }               replies { kind: 'island', ... } (see view())
//   { type: 'give', id }          put what you have towards a project
//   { type: 'buy', id }           buy the next level of an upgrade
// Replies also carry { said } after a give or buy: what happened, for a toast.

export type IslandState = { rev: number; built: string[]; given: Record<string, Record<string, number>>; levels: Record<string, number> };

type Cost = Record<string, number>; // obj name -> how many

// what it takes to open each area, from what the areas before it give
const AREA_PROJECTS: Record<string, { name: string; about: string; reward: string; cost: Cost }> = {
    vale: {
        name: 'Saw through the fallen tree',
        about: 'A giant fallen tree blocks the only way out of the cove, up into the Redwood Vale.',
        reward: 'Opens the Redwood Vale: redwoods, iron and coal.',
        cost: { logs: 60, bronze_bar: 10 }
    },
    banks: {
        name: 'Rope bridge',
        about: 'A rope bridge over the river east of the vale.',
        reward: 'Opens Willow Banks: oaks, willows and river fish.',
        cost: { wm_redwood_logs: 60, iron_bar: 15 }
    },
    thornwood: {
        name: 'Burn back the thorns',
        about: 'A wall of thorns shuts the dark pine forest off from the vale. Cut and burn a way through.',
        reward: "Opens Thornwood: deep pine forest, with the woodcutter's lodge.",
        cost: { logs: 150, wm_redwood_logs: 60 }
    },
    bay: {
        name: 'Cliff stairs',
        about: 'Rock-cut steps down the cliffs from Willow Banks to Gull Bay.',
        reward: 'Opens Gull Bay: sea fishing, maples, and old Tam and the tanner.',
        cost: { oak_logs: 100, iron_bar: 30 }
    },
    marsh: {
        name: 'Marsh boardwalk',
        about: 'Planks laid over the bog between Gull Bay and the Spore Marsh.',
        reward: 'Opens the Spore Marsh: spores, swamp fish and the sunken chapel.',
        cost: { maple_logs: 100, steel_bar: 20 }
    },
    moors: {
        name: 'Ridge path',
        about: 'A path cut up the rocky ridge north of Willow Banks.',
        reward: 'Opens the Highland Moors: yews, gold and mithril, and Stonering Hill.',
        cost: { willow_logs: 150, steel_bar: 30 }
    },
    greyspine: {
        name: 'Dig through the snow',
        about: 'Snow fills the pass up into the Greyspine mountains.',
        reward: 'Opens the Greyspine: adamant and rune, magic trees, Cragmouth.',
        cost: { maple_logs: 150, mithril_bar: 25 }
    },
    ash: {
        name: 'Basalt causeway',
        about: 'Cooled lava blocks the way over the ridge into the Ash Fields.',
        reward: 'Opens the Ash Fields: rune ore and fire beasts.',
        cost: { yew_logs: 100, mithril_bar: 40 }
    },
    keep: {
        name: 'Raise the keep gate',
        about: "The Hollow Keep's fallen gate blocks the causeway out to the headland.",
        reward: 'Opens the Hollow Keep and the fight at its heart.',
        cost: { yew_logs: 200, adamantite_bar: 30 }
    }
};

// the hearth camp's builds, in order; `needs` is what has to be built first
const CAMP_PROJECTS: Record<string, { name: string; short: string; about: string; reward: string; cost: Cost; needs: string }> = {
    smelter: {
        name: 'Clay smelter',
        short: 'Smelter',
        about: 'A squat clay furnace on a stone footing, by the fire.',
        reward: 'Smelting: copper and tin into bronze bars, and every other bar later on.',
        cost: { logs: 30, clay: 20 },
        needs: 'cove'
    },
    anvil: {
        name: 'Anvil',
        short: 'Anvil',
        about: 'An anvil on a sawn stump beside the smelter, with a hammer left on it.',
        reward: 'Smithing: axes, picks and armour. A hammer goes into storage.',
        cost: { bronze_bar: 5, logs: 20 },
        needs: 'smelter'
    },
    craft: {
        name: 'Craft corner',
        short: 'Craft corner',
        about: 'A corner of the camp for crafting.',
        reward: "A potter's wheel, a clay kiln and a spinning wheel for Crafting.",
        cost: { clay: 40, logs: 40, bronze_bar: 5 },
        needs: 'anvil'
    },
    stall: {
        name: "Trader's stall",
        short: "Trader's stall",
        about: 'A plank counter under an awning, so a trader will stay at the camp.',
        reward: 'A trader moves in: iron and steel tools, moulds and more, and pays more than the pedlar for what you bring.',
        cost: { willow_logs: 60, iron_bar: 10 },
        needs: 'banks'
    }
};

// every project, in the order they open; `needs` is the area (or camp build) a project is built from. The camp
// builds sit where they're useful, since the HUD's goal banner offers the first one that can be worked on
export const PROJECTS: { id: string; name: string; about: string; reward: string; cost: Cost; needs: string; area: number; camp?: string }[] = [];
const campProject = (id: string) => {
    const { short, ...info } = CAMP_PROJECTS[id];
    PROJECTS.push({ id, ...info, area: -1, camp: short });
};
campProject('smelter');
AREAS.forEach((a, i) => {
    const info = AREA_PROJECTS[a.id];
    if (info && a.from >= 0) PROJECTS.push({ id: a.id, ...info, needs: AREAS[a.from].id, area: i });
    if (a.id === 'vale') {
        campProject('anvil');
        campProject('craft');
    }
    if (a.id === 'banks') campProject('stall');
    if (a.id === 'vale')
        PROJECTS.push({
            id: 'footbridge',
            name: 'Footbridge',
            about: 'A long plank walk on floats from the south-west shore out to Saltwind islet.',
            reward: 'Opens Saltwind islet: yews, a magic tree, gold, mithril and adamant rocks, and a storage chest. Room for a 4th character.',
            cost: { logs: 400, oak_logs: 200, iron_bar: 50 },
            needs: 'vale',
            area: AREA_GRID.islet
        });
});

export const UPGRADES: { id: string; name: string; effect: (level: number) => string; max: number; cost: Cost; stats?: number[]; speed?: number; xp?: number; awayHours?: number }[] = [
    { id: 'axes', name: 'Sharper axes', effect: l => `Woodcutting ${l * 5}% faster`, max: 10, cost: { bronze_bar: 8 }, stats: [PlayerStat.WOODCUTTING], speed: 0.05 },
    { id: 'picks', name: 'Sharper picks', effect: l => `Mining ${l * 5}% faster`, max: 10, cost: { logs: 40 }, stats: [PlayerStat.MINING], speed: 0.05 },
    { id: 'nets', name: 'Stronger nets', effect: l => `Fishing ${l * 5}% faster`, max: 10, cost: { logs: 25, flax: 10 }, stats: [PlayerStat.FISHING], speed: 0.05 },
    { id: 'stores', name: 'Camp stores', effect: l => `+${l} hour${l === 1 ? '' : 's'} of progress while away`, max: 12, cost: { shrimp: 15, logs: 20 }, awayHours: 1 },
    { id: 'bench', name: 'Workbench', effect: l => `+${l * 4}% Smithing, Crafting and Cooking xp`, max: 10, cost: { oak_logs: 20, iron_bar: 4 }, stats: [PlayerStat.SMITHING, PlayerStat.CRAFTING, PlayerStat.COOKING], xp: 0.04 },
    { id: 'yard', name: 'Training yard', effect: l => `+${l * 4}% Melee, Defence, Ranged and Magic xp`, max: 10, cost: { logs: 30, bronze_bar: 6 }, stats: [PlayerStat.ATTACK, PlayerStat.DEFENCE, PlayerStat.RANGED, PlayerStat.MAGIC], xp: 0.04 }
];
const GROWTH = 1.5; // each level costs this much more than the last

// how many of an item the next level of an upgrade costs: x1.5 a level, rounded to a tidy number
export function levelCost(base: number, level: number): number {
    const n = base * Math.pow(GROWTH, level);
    return n < 20 ? Math.round(n) : Math.round(n / 5) * 5;
}

const fresh = (): IslandState => ({ rev: 0, built: [], given: {}, levels: {} });

export function parseIsland(v: unknown): IslandState | null {
    if (!v || typeof v !== 'object') return null;
    const s = v as IslandState;
    if (!Number.isFinite(s.rev) || !Array.isArray(s.built)) return null;
    return { rev: +s.rev, built: s.built.filter(b => typeof b === 'string'), given: s.given && typeof s.given === 'object' ? s.given : {}, levels: s.levels && typeof s.levels === 'object' ? s.levels : {} };
}

/** extra time away that pays out (Offline.ts), from the camp stores in a character's saved progress */
export function awayBonusMs(state: IslandState | null): number {
    let h = 0;
    for (const u of UPGRADES) if (u.awayHours) h += u.awayHours * (state?.levels[u.id] ?? 0);
    return h * 60 * 60 * 1000;
}

// the island part of a save's offline trailer (Player.save)
export function islandFromSave(json: string): IslandState | null {
    try {
        return parseIsland(JSON.parse(json)?.island);
    } catch {
        return null;
    }
}

class IslandManager {
    state: IslandState = fresh();
    private laid = false;
    private blocked = false;
    private opened = new Set<string>(); // areas whose gate has been cleared since the world started
    private commands: any[] = [];
    onReply: ((data: any) => void) | null = null;

    command(cmd: any): void {
        this.commands.push(cmd);
    }

    // ---- what the rest of the engine asks

    level(id: string): number {
        return this.state.levels[id] ?? 0;
    }

    built(id: string): boolean {
        return this.state.built.includes(id);
    }

    /** is this area (index into AREAS, or AREA_GRID.islet) open to walk in? */
    areaOpen(area: number): boolean {
        if (area <= 0) return true; // the cove, and the sea
        if (area === AREA_GRID.islet) return this.built('footbridge');
        const a = AREAS[area];
        return !a || this.built(a.id);
    }

    /** which area a tile is in (-1 off the island or at sea) */
    areaAt(x: number, z: number): number {
        const lx = x - AREA_GRID.originX;
        const lz = z - AREA_GRID.originZ;
        if (lx < 0 || lz < 0 || lx >= AREA_GRID.size || lz >= AREA_GRID.size) return -1;
        const w = AREA_GRID.size / AREA_GRID.cell;
        const c = AREA_GRID.cells[Math.floor(lz / AREA_GRID.cell) * w + Math.floor(lx / AREA_GRID.cell)];
        return c === '.' || c === undefined ? -1 : parseInt(c, 36);
    }

    /** STAT_RANDOM's success value (out of 256) after the gathering upgrades */
    gatherChance(stat: number, value: number): number {
        for (const u of UPGRADES) if (u.speed && u.stats?.includes(stat) && this.level(u.id)) return Math.min(255, Math.floor(value * (1 + u.speed * this.level(u.id))));
        return value;
    }

    /** xp after the workbench and training yard */
    xp(stat: number, xp: number): number {
        let k = 1;
        for (const u of UPGRADES) if (u.xp && u.stats?.includes(stat)) k += u.xp * this.level(u.id);
        return k === 1 ? xp : Math.round(xp * k);
    }

    /** how many characters the party can have */
    partyMax(): number {
        return 3 + (this.built('footbridge') ? 1 : 0);
    }

    // ---- once a tick, from World

    tick(): void {
        if (!this.blocked) this.blockFootbridge();
        if (World.currentTick % 5 === 0) {
            this.sync();
            this.keepOut();
        }
        if (!this.laid && this.built('footbridge')) this.layFootbridge();
        for (const a of AREAS) if (a.gate && !this.opened.has(a.id) && this.built(a.id)) this.openGate(a);
        for (const b of CAMP_BUILDS) if (!this.opened.has(b.id) && this.built(b.id)) this.buildCamp(b);
        while (this.commands.length) this.run(this.commands.shift());
    }

    // nobody stands in an area that isn't open (an old save from before the areas, or a teleport): back to camp
    private keepOut(): void {
        for (const p of World.players) {
            if (!p.isActive || p.level !== 0 || this.areaOpen(this.areaAt(p.x, p.z))) continue;
            p.teleJump(CAMP[0], CAMP[1], 0);
            p.messageGame("That part of the island isn't open yet. Build the way in from Menu > Island.");
        }
    }

    // the newest progress any character has wins; then every character carries it in its save
    private sync(): void {
        for (const p of World.players) {
            const s = p.island;
            if (s && s !== this.state && s.rev > this.state.rev) this.state = parseIsland(JSON.parse(JSON.stringify(s))) ?? this.state;
        }
        for (const p of World.players) p.island = this.state;
    }

    private player(): Player | null {
        for (const p of World.players) if (isClientConnected(p)) return p;
        return null;
    }

    private run(cmd: any): void {
        if (!cmd || typeof cmd !== 'object') return;
        this.sync();
        const p = this.player();
        let said: string | null = null;
        if (p && cmd.type === 'give') said = this.give(p, String(cmd.id));
        if (p && cmd.type === 'buy') said = this.buy(p, String(cmd.id));
        this.onReply?.({ ...this.view(p), said });
    }

    // ---- storage and bag

    private bankOf(p: Player) {
        const id = InvType.getId('bank');
        return id === -1 ? null : p.getInventory(id);
    }

    private have(p: Player | null, obj: number): number {
        if (!p) return 0;
        let n = 0;
        for (const inv of [this.bankOf(p), p.getInventory(InvType.INV)]) if (inv) for (const item of inv.items) if (item && item.id === obj) n += item.count;
        return n;
    }

    // take n out of storage first, then the bag
    private take(p: Player, obj: number, n: number): void {
        const bankId = InvType.getId('bank');
        const bank = this.bankOf(p);
        let fromBank = 0;
        if (bank) for (const item of bank.items) if (item && item.id === obj) fromBank += item.count;
        fromBank = Math.min(fromBank, n);
        if (fromBank > 0) p.invDel(bankId, obj, fromBank);
        if (n - fromBank > 0) p.invDel(InvType.INV, obj, n - fromBank);
    }

    private give(p: Player, id: string): string {
        const project = PROJECTS.find(x => x.id === id);
        if (!project) return 'There is no such project.';
        if (this.built(id)) return `The ${project.name.toLowerCase()} is already built.`;
        if (!this.built(project.needs) && project.needs !== 'cove') return project.camp && CAMP_PROJECTS[project.needs] ? `Build the ${CAMP_PROJECTS[project.needs].name.toLowerCase()} first.` : `Open ${AREAS.find(a => a.id === project.needs)?.name ?? 'the way there'} first.`;
        const given = (this.state.given[id] ??= {});
        const put: string[] = [];
        for (const [name, need] of Object.entries(project.cost)) {
            const obj = ObjType.getId(name);
            if (obj === -1) continue;
            const n = Math.min(need - (given[name] ?? 0), this.have(p, obj));
            if (n <= 0) continue;
            this.take(p, obj, n);
            given[name] = (given[name] ?? 0) + n;
            put.push(`${n} ${ObjType.get(obj).name?.toLowerCase()}`);
        }
        if (!put.length) return 'You have nothing it still needs. Gather more and come back.';
        this.state.rev++;
        if (Object.entries(project.cost).every(([name, need]) => (given[name] ?? 0) >= need)) {
            this.state.built.push(id);
            delete this.state.given[id];
            if (id === 'anvil') this.store(p, 'hammer');
            for (const pl of World.players) pl.messageGame(`${project.name}: done! ${project.reward}`);
            return `${project.name}: done!`;
        }
        return `Put in ${put.join(', ')}.`;
    }

    private buy(p: Player, id: string): string {
        const u = UPGRADES.find(x => x.id === id);
        if (!u) return 'There is no such upgrade.';
        const level = this.level(id);
        if (level >= u.max) return `${u.name} is at its top level.`;
        const cost = Object.entries(u.cost).map(([name, base]) => ({ obj: ObjType.getId(name), n: levelCost(base, level) }));
        const short = cost.find(c => c.obj === -1 || this.have(p, c.obj) < c.n);
        if (short) return `Not enough ${short.obj === -1 ? 'materials' : ObjType.get(short.obj).name?.toLowerCase()}.`;
        for (const c of cost) this.take(p, c.obj, c.n);
        this.state.levels[id] = level + 1;
        this.state.rev++;
        return `${u.name} level ${level + 1}: ${u.effect(level + 1)}.`;
    }

    // ---- what the page shows

    private item(p: Player | null, name: string, need: number, given = 0) {
        const obj = ObjType.getId(name);
        return { obj, name: obj === -1 ? name : (ObjType.get(obj).name ?? name), need, given, have: obj === -1 ? 0 : this.have(p, obj) };
    }

    // the name of the island area a character stands in (for the HUD's map button)
    private areaName(p: Player | null): string | null {
        if (!p) return null;
        const x = p.x - AREA_GRID.originX;
        const z = p.z - AREA_GRID.originZ;
        if (x < 0 || z < 0 || x >= AREA_GRID.size || z >= AREA_GRID.size) return null;
        const c = AREA_GRID.cells[Math.floor(z / AREA_GRID.cell) * (AREA_GRID.size / AREA_GRID.cell) + Math.floor(x / AREA_GRID.cell)];
        if (!c || c === '.') return null;
        const i = parseInt(c, 36);
        return i === AREA_GRID.islet ? 'Saltwind islet' : (AREAS[i]?.name ?? null);
    }

    view(p: Player | null = this.player()) {
        return {
            kind: 'island',
            partyMax: this.partyMax(),
            here: this.areaName(p),
            projects: PROJECTS.map(x => ({
                id: x.id,
                name: x.name,
                about: x.about,
                reward: x.reward,
                built: this.built(x.id),
                ready: x.needs === 'cove' || this.built(x.needs), // its way in is open, so it can be worked on
                needs: AREAS.find(a => a.id === x.needs)?.name ?? CAMP_PROJECTS[x.needs]?.name ?? null,
                camp: x.camp ?? null,
                cost: Object.entries(x.cost).map(([name, need]) => this.item(p, name, need, this.state.given[x.id]?.[name] ?? 0))
            })),
            upgrades: UPGRADES.map(u => {
                const level = this.level(u.id);
                return {
                    id: u.id,
                    name: u.name,
                    level,
                    max: u.max,
                    now: level ? u.effect(level) : null,
                    next: level < u.max ? u.effect(level + 1) : null,
                    cost: level < u.max ? Object.entries(u.cost).map(([name, base]) => this.item(p, name, levelCost(base, level))) : []
                };
            })
        };
    }

    // put one of something into storage (the bag if storage is full)
    private store(p: Player, name: string): void {
        const obj = ObjType.getId(name);
        const bankId = InvType.getId('bank');
        if (obj === -1) return;
        if (bankId === -1 || p.invAdd(bankId, obj, 1, false) < 1) p.invAdd(InvType.INV, obj, 1, false);
    }

    // ---- the camp: a build is done, so its plot makes way for the real thing (and the stall brings the trader)

    private buildCamp(b: (typeof CAMP_BUILDS)[number]): void {
        this.opened.add(b.id);
        const plot = World.getLoc(b.plot.x, b.plot.z, 0, b.plot.id);
        if (plot) World.removeLoc(plot, 1 << 30);
        for (const l of b.locs) {
            const type = LocType.get(l.id);
            World.addLoc(new Loc(0, l.x, l.z, type.width, type.length, EntityLifeCycle.DESPAWN, l.id, 10, l.angle), 1 << 30);
        }
        const trader = b.id === 'stall' ? NpcType.getId('wm_trader') : -1;
        if (trader !== -1) {
            const type = NpcType.get(trader);
            const at = b.locs[0];
            World.addNpc(new Npc(0, at.x + 1, at.z + 1, type.size, type.size, EntityLifeCycle.DESPAWN, World.getNextNid(), trader, type.moverestrict, type.blockwalk), 1 << 30);
        }
    }

    // ---- the footbridge: decking on every tile of it, and the water under it made walkable

    // the map leaves the footbridge's water unblocked (so the client walks it once it's built): block it until then
    private blockFootbridge(): void {
        this.blocked = true;
        if (!this.laid) for (const [x, z] of FOOTBRIDGE.tiles) changeLandCollision(x, z, 0, true);
        // every area's gate, too, until its project is built
        for (const a of AREAS) if (a.gate && !this.opened.has(a.id)) for (const [x, z] of a.gate.tiles) changeLandCollision(x, z, 0, true);
    }

    // a project is built: take away what blocks its gate, or lay planks over the water
    private openGate(a: (typeof AREAS)[number]): void {
        this.opened.add(a.id);
        const gate = a.gate!;
        for (const b of gate.blockers) {
            const loc = World.getLoc(b.x, b.z, 0, b.id);
            if (loc) World.removeLoc(loc, 1 << 30);
        }
        const deck = a.obstacle === 'bridge' || a.obstacle === 'boardwalk' ? LocType.getId('wm_footbridge') : -1;
        const xs = gate.tiles.map(([x, z]) => (gate.alongX ? z : x));
        const outer = Math.max(...xs);
        for (const [x, z] of gate.tiles) {
            changeLandCollision(x, z, 0, false);
            if (deck === -1) continue;
            const side = gate.alongX ? z : x;
            const angle = gate.alongX ? (side === outer ? 3 : 1) : side === outer ? 0 : 2;
            World.addLoc(new Loc(0, x, z, 1, 1, EntityLifeCycle.DESPAWN, deck, 10, angle), 1 << 30);
        }
    }

    private layFootbridge(): void {
        const type = LocType.getId('wm_footbridge');
        if (type === -1 || !FOOTBRIDGE.tiles.length) return;
        this.laid = true;
        const xs = FOOTBRIDGE.tiles.map(([x, z]) => (FOOTBRIDGE.alongX ? z : x));
        const outer = Math.max(...xs);
        for (const [x, z] of FOOTBRIDGE.tiles) {
            changeLandCollision(x, z, 0, false);
            // the rope rail is on the model's +x side: face it out on both lanes
            const side = FOOTBRIDGE.alongX ? z : x;
            const angle = FOOTBRIDGE.alongX ? (side === outer ? 3 : 1) : side === outer ? 0 : 2;
            World.addLoc(new Loc(0, x, z, 1, 1, EntityLifeCycle.DESPAWN, type, 10, angle), 1 << 30);
        }
    }
}

export default new IslandManager();
