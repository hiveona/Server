import InvType from '#/cache/config/InvType.js';
import LocType from '#/cache/config/LocType.js';
import ObjType from '#/cache/config/ObjType.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import Loc from '#/engine/entity/Loc.js';
import { isClientConnected } from '#/engine/entity/NetworkPlayer.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import { changeLandCollision } from '#/engine/GameMap.js';
import { FOOTBRIDGE } from '#/engine/IslandData.js';
import World from '#/engine/World.js';

// Island projects and the upgrade board (single-player web build, Menu > Island on the phone HUD).
// They give everything your characters gather somewhere to go, so materials get spent instead of piling up:
//   - projects: big builds you fill up over time from storage (the shared bank) and the bag. The footbridge opens
//     Saltwind islet (a chest, yews, a magic tree and rich rocks) and room for a 4th character.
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

export const PROJECTS: { id: string; name: string; about: string; reward: string; cost: Cost }[] = [
    {
        id: 'footbridge',
        name: 'Footbridge',
        about: 'A long plank walk on floats from the south-west shore out to Saltwind islet.',
        reward: 'Opens Saltwind islet: yews, a magic tree, gold, mithril and adamant rocks, and a storage chest. Room for a 4th character.',
        cost: { logs: 400, oak_logs: 200, iron_bar: 50 }
    }
];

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
        if (World.currentTick % 5 === 0) this.sync();
        if (!this.laid && this.built('footbridge')) this.layFootbridge();
        while (this.commands.length) this.run(this.commands.shift());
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
            for (const pl of World.players) pl.messageGame(`The ${project.name.toLowerCase()} is built! ${project.reward}`);
            return `The ${project.name.toLowerCase()} is built!`;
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

    view(p: Player | null = this.player()) {
        return {
            kind: 'island',
            partyMax: this.partyMax(),
            projects: PROJECTS.map(x => ({
                id: x.id,
                name: x.name,
                about: x.about,
                reward: x.reward,
                built: this.built(x.id),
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

    // ---- the footbridge: decking on every tile of it, and the water under it made walkable

    // the map leaves the footbridge's water unblocked (so the client walks it once it's built): block it until then
    private blockFootbridge(): void {
        this.blocked = true;
        if (this.laid) return;
        for (const [x, z] of FOOTBRIDGE.tiles) changeLandCollision(x, z, 0, true);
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
