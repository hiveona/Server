// Building at camp (RimWorld style): you place blueprints from the colony view, and survivors with Building work
// walk over, pay the wood from their bag or the shared storage, and put the thing up.
//
// - A blueprint shows as a building site (a log pile you can walk through) until it's built.
// - Finished structures are ordinary locs that last for good. The page keeps the list (localStorage) and sends it
//   back when the game opens, so the camp is still there next time.
// - Taking something down gives its wood back to the storage.
//
// Commands (on the colony channel, handled by Colony.ts):
//   { type: 'build', action: 'load', plans, built }   once on start: what the page saved
//   { type: 'build', action: 'place', kind, x, z, angle }
//   { type: 'build', action: 'remove', x, z }        takes down a structure or a blueprint on that tile
//   { type: 'build', action: 'clear' }               drops every blueprint
import { CollisionFlag, LocAngle, LocShape, isFlagged, isZoneAllocated } from '@2004scape/rsmod-pathfinder';
import CategoryType from '#/cache/config/CategoryType.js';
import InvType from '#/cache/config/InvType.js';
import LocType from '#/cache/config/LocType.js';
import ObjType from '#/cache/config/ObjType.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import Loc from '#/engine/entity/Loc.js';
import Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

export type Kind = { id: string; name: string; loc: string; wall: boolean; wood: number; ticks: number; note: string };

// what can be built, in the order the build bar shows them
export const KINDS: Kind[] = [
    { id: 'wall', name: 'Wall', loc: 'timberwall', wall: true, wood: 2, ticks: 8, note: 'A timber wall along one side of a tile.' },
    { id: 'bed', name: 'Bed', loc: 'bed', wall: false, wood: 6, ticks: 25, note: 'Sleep in a bed: quicker rest and a better mood.' },
    { id: 'fire', name: 'Campfire', loc: 'loc_2732', wall: false, wood: 4, ticks: 10, note: 'Warmth, cooking and a place to sleep. A camp fire never goes out.' },
    { id: 'chest', name: 'Storage chest', loc: 'wm_storage_chest', wall: false, wood: 10, ticks: 30, note: 'Opens the shared storage. Survivors drop off here.' },
    { id: 'table', name: 'Table', loc: 'table', wall: false, wood: 4, ticks: 15, note: 'Eating at a table lifts the mood.' },
    { id: 'chair', name: 'Chair', loc: 'chair', wall: false, wood: 2, ticks: 8, note: 'Somewhere to sit by the table.' }
];
const MAX_PLANS = 60;
const MAX_BUILT = 400;
const FOREVER = 1 << 30; // ticks: built things never go away on their own

export type Plan = { id: number; kind: Kind; x: number; z: number; level: number; angle: number; work: number; paid: boolean; by: string | null; site: Loc | null };
type Built = { kind: Kind; x: number; z: number; level: number; angle: number; loc: Loc };

function kindOf(id: unknown): Kind | undefined {
    return KINDS.find(k => k.id === id);
}

let woodCategory = -2;
/** Any kind of logs. */
export function isWood(obj: number): boolean {
    if (woodCategory === -2) woodCategory = CategoryType.getId('category_22');
    return woodCategory !== -1 && ObjType.get(obj).category === woodCategory;
}

/** Wood a survivor can use: their bag and the shared storage. */
export function woodFor(player: Player): number {
    let n = 0;
    for (const inv of invs(player)) for (const item of inv.items) if (item && isWood(item.id)) n += item.count;
    return n;
}

function invs(player: Player) {
    const bank = InvType.getId('bank');
    const out = [player.getInventory(InvType.INV)];
    if (bank !== -1) out.push(player.getInventory(bank));
    return out.filter(i => i !== null);
}

// take wood from the bag first, then the storage
function payWood(player: Player, n: number): boolean {
    if (woodFor(player) < n) return false;
    let left = n;
    for (const inv of invs(player)) {
        for (const item of inv.items) {
            if (left <= 0) return true;
            if (!item || !isWood(item.id)) continue;
            const take = Math.min(left, item.count);
            inv.remove(item.id, take);
            left -= take;
        }
    }
    return left <= 0;
}

function locId(kind: Kind): number {
    return LocType.getId(kind.loc);
}

// the tiles a thing covers (a bed is 1x2; turned sideways it's 2x1)
function footprint(kind: Kind, angle: number): { w: number; l: number } {
    if (kind.wall) return { w: 1, l: 1 };
    const t = LocType.get(locId(kind));
    return angle & 1 ? { w: t.length, l: t.width } : { w: t.width, l: t.length };
}

function covers(kind: Kind, x0: number, z0: number, angle: number, x: number, z: number): boolean {
    const f = footprint(kind, angle);
    return x >= x0 && x < x0 + f.w && z >= z0 && z < z0 + f.l;
}

function makeLoc(kind: Kind, x: number, z: number, level: number, angle: number): Loc {
    const type = LocType.get(locId(kind));
    return new Loc(level, x, z, type.width, type.length, EntityLifeCycle.DESPAWN, type.id, kind.wall ? LocShape.WALL_STRAIGHT : LocShape.CENTREPIECE_STRAIGHT, angle & 3);
}

class BuildManager {
    plans: Plan[] = [];
    private built: Built[] = [];
    loaded = false;
    private nextId = 1;

    run(cmd: any, player: Player | null): string | null {
        if (cmd.action === 'load') {
            this.load(cmd);
            return null;
        }
        if (!this.loaded) return 'The camp is still loading.';
        if (cmd.action === 'place') {
            const kind = kindOf(cmd.kind);
            const x = Math.floor(Number(cmd.x));
            const z = Math.floor(Number(cmd.z));
            if (!kind || !Number.isFinite(x) || !Number.isFinite(z)) return 'Nothing to place.';
            return this.place(kind, x, z, player?.level ?? 0, Number(cmd.angle) & 3);
        }
        if (cmd.action === 'remove') return this.remove(Math.floor(Number(cmd.x)), Math.floor(Number(cmd.z)), player);
        if (cmd.action === 'clear') {
            for (const p of [...this.plans]) this.dropPlan(p);
            return null;
        }
        return null;
    }

    private load(cmd: any): void {
        if (this.loaded) return;
        this.loaded = true;
        const list = (v: unknown) => (Array.isArray(v) ? v : []);
        for (const b of list(cmd.built).slice(0, MAX_BUILT)) {
            const kind = kindOf(b?.kind);
            if (!kind || locId(kind) === -1) continue;
            const x = Number(b.x) | 0;
            const z = Number(b.z) | 0;
            const level = Number(b.level) | 0;
            const angle = Number(b.angle) & 3;
            const why = this.blocked(kind, x, z, level, angle);
            if (why) continue; // the island changed under it
            this.finishAt(kind, x, z, level, angle);
        }
        for (const p of list(cmd.plans).slice(0, MAX_PLANS)) {
            const kind = kindOf(p?.kind);
            if (!kind) continue;
            this.place(kind, Number(p.x) | 0, Number(p.z) | 0, Number(p.level) | 0, Number(p.angle) & 3, !!p.paid);
        }
    }

    // why nothing can go here, or null
    private blocked(kind: Kind, x: number, z: number, level: number, angle: number): string | null {
        if (locId(kind) === -1) return `There's no ${kind.name.toLowerCase()} to build.`;
        const f = footprint(kind, angle);
        for (let dx = 0; dx < f.w; dx++) {
            for (let dz = 0; dz < f.l; dz++) {
                const tx = x + dx;
                const tz = z + dz;
                if (!isZoneAllocated(tx, tz, level) || isFlagged(tx, tz, level, CollisionFlag.FLOOR)) return "You can't build on water.";
                if (isFlagged(tx, tz, level, CollisionFlag.WALK_BLOCKED)) return 'Something is in the way.';
                for (const p of this.plans) if (!p.kind.wall && !kind.wall && covers(p.kind, p.x, p.z, p.angle, tx, tz)) return "There's already a blueprint here.";
                for (const p of this.plans) if (p.kind.wall && kind.wall && p.x === tx && p.z === tz && p.angle === angle) return "There's already a blueprint here.";
                if (kind.wall) {
                    for (const loc of World.gameMap.getZone(tx, tz, level).getAllLocsSafe()) {
                        if (loc.x === tx && loc.z === tz && loc.layer === 0 && (loc.angle === angle || loc.shape !== LocShape.WALL_STRAIGHT)) return "There's a wall here already.";
                    }
                }
            }
        }
        return null;
    }

    private place(kind: Kind, x: number, z: number, level: number, angle: number, paid = false): string | null {
        if (this.plans.length >= MAX_PLANS) return 'That is a lot of blueprints. Let the survivors catch up.';
        if (this.built.length >= MAX_BUILT) return "The camp can't take any more.";
        const why = this.blocked(kind, x, z, level, angle);
        if (why) return why;
        const plan: Plan = { id: this.nextId++, kind, x, z, level, angle, work: 0, paid, by: null, site: null };
        const siteType = LocType.getId('wm_build_site');
        if (siteType !== -1) {
            plan.site = new Loc(level, x, z, 1, 1, EntityLifeCycle.DESPAWN, siteType, LocShape.CENTREPIECE_STRAIGHT, LocAngle.WEST);
            World.addLoc(plan.site, FOREVER);
        }
        this.plans.push(plan);
        return null;
    }

    private dropPlan(plan: Plan): void {
        if (plan.site) World.removeLoc(plan.site, 0);
        this.plans = this.plans.filter(p => p !== plan);
        if (plan.paid) this.refund(null, plan.kind.wood);
    }

    // take down what's on this tile: a blueprint first, else a structure (its wood goes back to the storage)
    private remove(x: number, z: number, player: Player | null): string | null {
        const plan = this.plans.find(p => covers(p.kind, p.x, p.z, p.angle, x, z));
        if (plan) {
            this.dropPlan(plan);
            return null;
        }
        const b = this.built.find(b => covers(b.kind, b.x, b.z, b.angle, x, z));
        if (!b) return 'Nothing you built is here.';
        World.removeLoc(b.loc, 0);
        this.built = this.built.filter(o => o !== b);
        this.refund(player, b.kind.wood);
        return null;
    }

    private refund(player: Player | null, wood: number): void {
        let p = player;
        if (!p) for (const o of World.players) if (o && o.isActive) p ??= o;
        const bank = InvType.getId('bank');
        const logs = ObjType.getId('logs');
        if (!p || bank === -1 || logs === -1) return;
        p.getInventory(bank)?.add(logs, wood);
    }

    private finishAt(kind: Kind, x: number, z: number, level: number, angle: number): void {
        const loc = makeLoc(kind, x, z, level, angle);
        World.addLoc(loc, FOREVER);
        this.built.push({ kind, x, z, level, angle, loc });
    }

    get(id: number): Plan | undefined {
        return this.plans.find(p => p.id === id);
    }

    /**
     * One tick of building for a survivor standing by the site. Returns 'done', 'working', or why they can't.
     */
    work(player: Player, plan: Plan): 'done' | 'working' | string {
        if (!plan.paid) {
            if (!payWood(player, plan.kind.wood)) return `needs ${plan.kind.wood} logs`;
            plan.paid = true;
        }
        plan.work++;
        if (plan.work < plan.kind.ticks) return 'working';
        // done: the site goes, the real thing goes up (if someone isn't standing in the way, they step aside)
        if (plan.site) World.removeLoc(plan.site, 0);
        this.plans = this.plans.filter(p => p !== plan);
        this.finishAt(plan.kind, plan.x, plan.z, plan.level, plan.angle);
        return 'done';
    }

    /** Beds and tables near a survivor (built ones and the island's own). */
    nearest(player: Player, locName: string, radius: number, skip: (x: number, z: number) => boolean = () => false): { x: number; z: number } | null {
        const id = LocType.getId(locName);
        if (id === -1) return null;
        let best: { x: number; z: number } | null = null;
        let bestD = Infinity;
        for (let zx = (player.x - radius) >> 3; zx <= (player.x + radius) >> 3; zx++) {
            for (let zz = (player.z - radius) >> 3; zz <= (player.z + radius) >> 3; zz++) {
                for (const loc of World.gameMap.getZone(zx << 3, zz << 3, player.level).getAllLocsSafe()) {
                    if (loc.type !== id || skip(loc.x, loc.z)) continue;
                    const d = Math.max(Math.abs(loc.x - player.x), Math.abs(loc.z - player.z));
                    if (d <= radius && d < bestD) {
                        bestD = d;
                        best = { x: loc.x, z: loc.z };
                    }
                }
            }
        }
        return best;
    }

    /** For the page: what can be built, the blueprints, and what stands (saved by the page). */
    state() {
        return {
            loaded: this.loaded,
            kinds: KINDS.map(k => {
                const f = footprint(k, 0);
                return { id: k.id, name: k.name, wood: k.wood, note: k.note, wall: k.wall, w: f.w, l: f.l };
            }),
            plans: this.plans.map(p => ({ id: p.id, kind: p.kind.id, x: p.x, z: p.z, level: p.level, angle: p.angle, paid: p.paid, progress: Math.round((p.work / p.kind.ticks) * 100), by: p.by })),
            built: this.built.map(b => ({ kind: b.kind.id, x: b.x, z: b.z, level: b.level, angle: b.angle }))
        };
    }
}

export default new BuildManager();
