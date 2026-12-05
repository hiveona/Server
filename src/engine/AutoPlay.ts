// Bot scripts (auto-play): the character repeats a task on its own (chop, mine, fish, fight, pick...),
// drops or banks when the bag is full, walks back, and keeps going until a stop rule hits.
// It drives the player through the same interactions a tap would make, so every skill script,
// level requirement and respawn works exactly as in normal play.
import CategoryType from '#/cache/config/CategoryType.js';
import Component from '#/cache/config/Component.js';
import DbRowType from '#/cache/config/DbRowType.js';
import DbTableType from '#/cache/config/DbTableType.js';
import InvType from '#/cache/config/InvType.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { ParamHelper } from '#/cache/config/ParamHelper.js';
import ParamType from '#/cache/config/ParamType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import { Interaction } from '#/engine/entity/Interaction.js';
import Loc from '#/engine/entity/Loc.js';
import Npc from '#/engine/entity/Npc.js';
import Obj from '#/engine/entity/Obj.js';
import Player, { getExpByLevel, getLevelByExp } from '#/engine/entity/Player.js';
import { NpcStat } from '#/engine/entity/NpcStat.js';
import { PlayerStat, PlayerStatCut, PlayerStatMap, PlayerStatMirrors } from '#/engine/entity/PlayerStat.js';
import { findPath } from '#/engine/GameMap.js';
import ScriptProvider from '#/engine/script/ScriptProvider.js';
import ScriptRunner from '#/engine/script/ScriptRunner.js';
import ScriptState from '#/engine/script/ScriptState.js';
import ServerTriggerType from '#/engine/script/ServerTriggerType.js';
import World from '#/engine/World.js';
import Island from '#/engine/Island.js';
import { isClientConnected } from '#/engine/entity/NetworkPlayer.js';
import { Activity, allActivities, collectables, GoalSkill, SKILL_STAT } from '#/engine/AutoPlayKnowledge.js';
import { allRecipes, Choice, isStation, plural, Recipe, Station, stationName } from '#/engine/AutoPlayRecipes.js';
import { findRoute, RouteTile } from '#/engine/AutoPlayRoute.js';
import Fog from '#/engine/Fog.js';
import { COUNTED_STAT, newLedger, trimLedger } from '#/engine/Offline.js';

// ops that make sense to repeat
const TASK_OPS = /^(chop|mine|net|small net|big net|bait|lure|cage|harpoon|attack|pick)/i;

const STAT_NAMES: string[] = [];
for (const [name, id] of PlayerStatMap) STAT_NAMES[id] = name.charAt(0) + name.slice(1).toLowerCase();
STAT_NAMES[PlayerStat.ATTACK] = 'Melee';
// merged stats copy the skill that absorbed them, and cut skills earn nothing: neither shows in the xp rows
const HIDDEN_STATS = new Set([...PlayerStatMirrors.map(m => m[1]), ...PlayerStatCut]);

export type AutoTarget = { kind: 'loc' | 'npc'; name: string; op: number; label: string; level?: number; distance?: number; types?: number[]; spell?: boolean };
// a goal: train a skill to a level, or collect a number of one item; auto-play picks what to do
export type Goal = { skill: GoalSkill; level?: number; item?: number; count?: number; activity?: string }; // activity: stick to one tree, rock or spot
export type AutoSettings = {
    target: AutoTarget;
    goal?: Goal;
    script?: string;
    full: 'bank' | 'drop' | 'stop';
    radius: number;
    stopMinutes: number;
    stopLevel: number;
    stopItems: number;
    breaks: boolean;
    walk?: WalkTo;
    loot?: boolean;
    food?: FoodMode;
    eatAt?: number;
    then?: string;
};
// auto: take food only when the monster can really hurt you; always: take it for any fight; none: never take any
export type FoodMode = 'auto' | 'always' | 'none';
// a spot picked on the world map
export type WalkTo = { x: number; z: number; name?: string };
type Phase = 'working' | 'waiting' | 'to_bank' | 'banking' | 'returning' | 'break' | 'walking';

type Session = {
    settings: AutoSettings;
    homeX: number;
    homeZ: number;
    level: number;
    startTick: number;
    startXp: Int32Array;
    keep: Set<number>; // obj ids in the bag at the start (tools, bait, food) stay, unless the script gains more of them
    prevCounts: Map<number, number>;
    gained: number;
    gainedByName: Map<string, number>;
    banked: number;
    phase: Phase;
    idleTicks: number;
    modalTicks: number;
    actions: number;
    noGainRow: number;
    xpAtAction: number;
    itemsAtAction: number;
    lastTarget: Loc | Npc | null;
    skip: Map<Loc | Npc, number>; // targets that gave nothing, skipped until a tick
    walkGoal: { x: number; z: number } | null;
    walkFrom: number;
    stuck: number;
    bankWait: number;
    nextBreak: number; // tick a short break starts (breaks on)
    breakEnd: number;
    // goals
    activity: Activity | null;
    gainedById: Map<number, number>;
    skillLevel: number; // level the plan was made for
    bankCheckedAt: number; // level we last went to the bank for a better tool
    note: string;
    lastX: number;
    lastZ: number;
    bad: Set<Loc | Npc>; // can't be reached (e.g. a fishing spot too far out in the water)
    actionTick: number;
    // walking to a spot from the map
    route: RouteTile[];
    routeI: number;
    routeReached: boolean;
    // making things (cooking, smelting, smithing, fletching)
    recipe: Recipe | null;
    makeCheck: { inputs: number; xp: number } | null;
    choice: Choice;
    doors: Map<Loc, number>; // doors opened on the way to a station, and how often
    // fights: drops tried and given up on
    lootTries: Map<Obj, number>;
    killTick: number; // when the last monster died, to give its drop a moment to land
    bankTries: number; // booth taps that didn't open the bank (a shut door on the way)
    // offline progress: what the bag, xp and health were last tick, to learn the script's pace (Offline.ts)
    pace: { bag: Map<number, number>; xp: Int32Array; hp: number } | null;
    // food: eating, restocking, and walking away when health is low with nothing to eat
    eatTick: number;
    eaten: number;
    retreat: boolean;
    foodWarned: boolean;
    foodTrip: number; // tick of the last bank trip for food, so a failed one doesn't repeat at once
    finished: boolean; // stopped by its own stop rule or ran out of things to make: the "then" script may follow
};

// a combat spell from the game's spell table
type Spell = { com: number; name: string; level: number; runes: [number, number][] };

// one entry in the script list: a tree, rock or fishing spot to work, or a monster to fight
type ScriptDef = { id: string; name: string; skill: string; stat: number; level: number; activity?: Activity; npc?: { name: string; op: number }; spell?: boolean; recipe?: Recipe };
export type ScriptInfo = { id: string; name: string; skill: string; stat: number; level: number; locked: boolean; ready: boolean; note: string; fight?: boolean; food?: boolean; then?: { id: string; name: string }[]; products?: number[] };

type Status = {
    running: boolean;
    script?: string;
    reason?: string;
    label?: string;
    phase?: Phase;
    seconds?: number;
    xp?: { skill: string; gained: number; perHour: number; level: number; toLevel: number; etaSeconds: number }[];
    items?: number;
    itemsPerHour?: number;
    banked?: number;
    full?: string;
    breakSeconds?: number;
    goal?: { text: string; progress: number; detail: string };
    note?: string;
    walk?: boolean;
    eaten?: number;
    next?: string; // the "then" script starting next
};

// all ore rocks are just called "Rocks" in game; tell them apart by their config name
const ORES = /(copper|tin|iron|coal|silver|gold|mithril|adamant|rune|clay|blurite|granite|sandstone)/;
function locName(type: LocType): string | null {
    if (type.name === 'Rocks' && type.debugname) {
        const ore = ORES.exec(type.debugname);
        if (ore) return `${ore[1].charAt(0).toUpperCase()}${ore[1].slice(1)} rocks`;
    }
    return type.name;
}

function totalXp(player: Player): number {
    let t = 0;
    for (let i = 0; i < player.stats.length; i++) t += player.stats[i];
    return t;
}

class AutoPlayManager {
    private sessions = new Map<Player, Session>();
    private commands: { cmd: any; reply?: (data: any) => void }[] = [];
    private lastStopped = new Map<Player, string>();
    onStatus: ((status: Status) => void) | null = null;
    onReply: ((data: any) => void) | null = null;

    isRunning(player: Player): boolean {
        return this.sessions.has(player);
    }

    // commands come from the page (worker message) and are applied at the next tick
    command(cmd: any): void {
        this.commands.push({ cmd });
    }

    // commands from the page are for the character the game client plays (others may be in the world too)
    private firstPlayer(): Player | null {
        for (const p of World.players) if (isClientConnected(p)) return p;
        for (const p of World.players) return p;
        return null;
    }

    // what a character is doing, for the party bar
    summary(player: Player): { script: string; phase: Phase; stat: number } | null {
        const s = this.sessions.get(player);
        return s ? { script: s.settings.script ?? s.settings.target.label, phase: s.phase, stat: this.trainingStat(player, s) } : null;
    }

    // the skill a script trains, for the HUD: the one that gained the most xp so far, else the script's own
    private trainingStat(player: Player, s: Session): number {
        let best = -1;
        let most = 0;
        for (let i = 0; i < player.stats.length; i++) {
            const gained = player.stats[i] - s.startXp[i];
            if (gained > most && !HIDDEN_STATS.has(i)) {
                most = gained;
                best = i;
            }
        }
        if (best !== -1) return best;
        const id = (s.settings as AutoSettings & { id?: string }).id;
        return this.scripts?.find(d => d.id === id)?.stat ?? -1;
    }

    // the script a character runs, as the page can start it again after the game is reopened
    resumeId(player: Player): string | null {
        const s = this.sessions.get(player);
        const id = (s?.settings as (AutoSettings & { id?: string }) | undefined)?.id;
        return s && s.phase !== 'walking' && typeof id === 'string' ? id : null;
    }

    // start a script from the list for a character that may not be the one you play
    startScript(player: Player, id: string): boolean {
        this.start(player, { id } as AutoSettings & { id: string });
        return this.sessions.has(player);
    }

    // say why a script isn't running without having started it (offline progress found it would have stopped)
    noteStopped(player: Player, reason: string): void {
        this.lastStopped.set(player, reason);
    }

    // the bag or stats were changed from outside the script (offline progress paid out): start counting from here
    resync(player: Player): void {
        const s = this.sessions.get(player);
        if (!s) return;
        s.prevCounts = this.countAll(player);
        s.pace = null;
    }

    lastReason(player: Player): string | null {
        return this.lastStopped.get(player) ?? null;
    }

    // the overlay only shows the character you are playing
    private emit(player: Player, status: Status): void {
        if (isClientConnected(player) || !this.anyConnected()) this.onStatus?.(status);
    }

    private anyConnected(): boolean {
        for (const p of World.players) if (isClientConnected(p)) return true;
        return false;
    }

    private runCommands(): void {
        const list = this.commands.splice(0);
        for (const { cmd } of list) {
            const player = this.firstPlayer();
            if (!player) {
                this.onReply?.({ kind: 'error', message: 'Log in first.' });
                continue;
            }
            if (cmd.type === 'scan') {
                this.onReply?.({ kind: 'targets', targets: this.scan(player, cmd.radius ?? 15) });
            } else if (cmd.type === 'start') {
                this.start(player, cmd.settings);
            } else if (cmd.type === 'stop') {
                this.stop(player, 'Stopped.');
            } else if (cmd.type === 'scripts') {
                this.onReply?.({ kind: 'scripts', scripts: this.scriptList(player) });
            } else if (cmd.type === 'goals') {
                this.onReply?.({ kind: 'goals', goals: this.goalOptions(player) });
            } else if (cmd.type === 'status') {
                this.sendStatus(player);
            } else if (cmd.type === 'find') {
                this.onReply?.({ kind: 'found', key: cmd.key, spot: this.findSpot(player, cmd.find ?? {}) });
            }
        }
    }

    // ---- what can be automated near the player
    scan(player: Player, radius: number): AutoTarget[] {
        const found = new Map<string, AutoTarget>();
        const add = (t: AutoTarget) => {
            const key = `${t.kind}|${t.name}|${t.op}`;
            const old = found.get(key);
            if (!old || (t.distance ?? 0) < (old.distance ?? 0)) found.set(key, t);
        };
        for (const loc of this.locsAround(player.level, player.x, player.z, radius)) {
            const type = LocType.get(loc.type);
            const name = locName(type);
            if (!name || !type.op) continue;
            for (let i = 0; i < type.op.length; i++) {
                const op = type.op[i];
                if (!op || !TASK_OPS.test(op)) continue;
                add({ kind: 'loc', name, op: i + 1, label: `${op} ${name}`, distance: CoordGrid.distanceTo(player, loc) });
            }
        }
        for (const npc of this.npcsAround(player.level, player.x, player.z, radius)) {
            const type = NpcType.get(npc.type);
            if (!type.name || !type.op) continue;
            for (let i = 0; i < type.op.length; i++) {
                const op = type.op[i];
                if (!op || !TASK_OPS.test(op)) continue;
                const level = type.vislevel > 0 ? type.vislevel : undefined;
                add({ kind: 'npc', name: type.name, op: i + 1, label: `${op} ${type.name}${level ? ` (level ${level})` : ''}`, level, distance: CoordGrid.distanceTo(player, npc) });
            }
        }
        return [...found.values()].sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
    }

    private *locsAround(level: number, x: number, z: number, radius: number): IterableIterator<Loc> {
        for (let zx = (x - radius) & ~7; zx <= x + radius; zx += 8) {
            for (let zz = (z - radius) & ~7; zz <= z + radius; zz += 8) {
                if (zx < 0 || zz < 0) continue;
                for (const loc of World.gameMap.getZone(zx, zz, level).getAllLocsSafe()) {
                    if (loc.isActive && Math.abs(loc.x - x) <= radius && Math.abs(loc.z - z) <= radius) yield loc;
                }
            }
        }
    }

    private *npcsAround(level: number, x: number, z: number, radius: number): IterableIterator<Npc> {
        for (const npc of World.npcs) {
            if (npc.isActive && npc.level === level && Math.abs(npc.x - x) <= radius && Math.abs(npc.z - z) <= radius) yield npc;
        }
    }

    // ---- the skill guide's Find button: the nearest place someone has been where a guide row can be done.
    // find: { loc: [loc names] } | { npc: npc category } | { npcName } | { station } | { locName }
    findSpot(player: Player, find: { loc?: string[]; npc?: string; npcName?: string; station?: Station; locName?: string }): { x: number; z: number; name: string } | { none: string } {
        let best: { x: number; z: number; name: string; d: number } | null = null;
        let unknown = false; // there is one, but only in an area that isn't open yet
        const consider = (x: number, z: number, name: string) => {
            if (!Fog.known(x, z)) {
                unknown = true;
                return;
            }
            const d = Math.max(Math.abs(x - player.x), Math.abs(z - player.z));
            if (!best || d < best.d) best = { x, z, name, d };
        };
        if (find.loc || find.station || find.locName) {
            const types = new Set((find.loc ?? []).map(n => LocType.getId(n)).filter(id => id !== -1));
            for (const loc of this.locsAround(player.level, player.x, player.z, 260)) {
                const type = LocType.get(loc.type);
                const hit = types.has(loc.type) || (find.station ? isStation(find.station, type) : false) || (find.locName ? type.name === find.locName : false);
                if (hit) consider(loc.x, loc.z, locName(type) ?? 'the spot');
            }
        } else if (find.npc || find.npcName) {
            const category = find.npc ? CategoryType.getId(find.npc) : -1;
            for (const npc of World.npcs) {
                if (!npc.isActive || npc.level !== player.level) continue;
                const type = NpcType.get(npc.type);
                if ((category !== -1 && type.category === category) || (find.npcName && type.name === find.npcName)) consider(npc.x, npc.z, type.name ?? 'the spot');
            }
        }
        const spot = best as { x: number; z: number; name: string } | null; // set inside consider()
        if (spot) return { x: spot.x, z: spot.z, name: spot.name };
        return { none: unknown ? "Only in areas you haven't opened yet." : 'Not found on the island.' };
    }

    // ---- start / stop
    start(player: Player, settings: AutoSettings & { id?: string }): void {
        if (settings?.walk) {
            this.startWalk(player, settings.walk);
            return;
        }
        if (settings) {
            // options from the script's card; anything missing or odd falls back to the defaults
            const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
            settings.food = settings.food === 'always' || settings.food === 'none' ? settings.food : 'auto';
            settings.eatAt = Math.max(20, Math.min(80, num(settings.eatAt) || 50));
            settings.stopMinutes = Math.max(0, num(settings.stopMinutes));
            settings.stopItems = Math.max(0, num(settings.stopItems));
            settings.stopLevel = num(settings.stopLevel) === -1 ? -1 : Math.max(0, num(settings.stopLevel));
            settings.then = typeof settings.then === 'string' && settings.then ? settings.then : undefined;
        }
        if (settings?.id) {
            // a script from the list: fill in what it does
            const def = this.catalog(player).find(d => d.id === settings.id);
            if (!def) return;
            settings.script = def.name;
            settings.radius = settings.radius || 12;
            settings.full = settings.full || 'bank';
            if (def.recipe) {
                this.startMake(player, def.recipe, settings);
                return;
            }
            if (def.activity) {
                settings.goal = { skill: def.activity.skill, activity: def.activity.name };
            } else if (def.npc && def.spell) {
                settings.target = { kind: 'npc', name: def.npc.name, op: def.npc.op, label: `Cast spells at ${def.npc.name}`, spell: true };
                if (!this.spellFor(player, false) && !this.spellFor(player, true)) {
                    this.refuse(player, "you don't have runestones for Bolt or Fireball in your bag or your bank.");
                    return;
                }
            } else if (def.npc) {
                settings.target = { kind: 'npc', name: def.npc.name, op: def.npc.op, label: `Attack ${def.npc.name}` };
            }
        }
        if (settings?.goal) {
            const g = settings.goal;
            if (!(g.skill in SKILL_STAT)) return;
            settings.target = { kind: 'loc', name: '', op: 1, label: '' }; // the plan fills this in
            if (g.item !== undefined && !(g.count && g.count > 0)) g.count = 100;
        }
        if (!settings?.goal && !settings?.target?.name) return;
        settings.radius = Math.max(4, Math.min(40, settings.radius || 12));
        const inv = player.getInventory(InvType.INV);
        const keep = new Set<number>();
        if (inv) for (const item of inv.items) if (item) keep.add(item.id);
        this.sessions.set(player, this.newSession(player, settings, keep));
        const session = this.sessions.get(player)!;
        if (settings.goal) {
            this.lastStopped.delete(player);
            const done = this.checkStops(player, session);
            if (done) {
                this.stop(player, done.replace('goal reached', 'already there'));
                return;
            }
            if (!this.plan(player, session)) return;
            player.messageGame(`Auto: ${settings.script ?? this.goalText(settings.goal)}.`);
            this.sendStatus(player);
            return;
        }
        const first = this.findTarget(player, session, 200);
        if (!first) {
            this.sessions.delete(player);
            this.emit(player, { running: false, reason: `no ${settings.target.name} nearby.` });
            player.messageGame(`Script stopped: no ${settings.target.name} nearby.`);
            return;
        }
        if (Math.max(Math.abs(first.x - player.x), Math.abs(first.z - player.z)) > settings.radius) {
            session.homeX = first.x;
            session.homeZ = first.z;
        }
        this.lastStopped.delete(player);
        player.messageGame(`Auto: ${settings.script ?? settings.target.label}.`);
        if (this.isFight(settings.target) && this.wantsFood(player, session) && this.foodCount(player.getInventory(InvType.INV)) + this.foodCount(this.bankInv(player)) === 0) {
            session.foodWarned = true;
            player.messageGame("Auto: there's no food in your bag or bank. If your health gets low it walks to the bank and stops.");
        }
        this.sendStatus(player);
    }

    private newSession(player: Player, settings: AutoSettings, keep: Set<number>): Session {
        return {
            settings,
            homeX: player.x,
            homeZ: player.z,
            level: player.level,
            startTick: World.currentTick,
            startXp: Int32Array.from(player.stats),
            keep,
            prevCounts: this.countAll(player),
            gained: 0,
            gainedByName: new Map(),
            banked: 0,
            phase: 'working',
            idleTicks: 0,
            modalTicks: 0,
            actions: 0,
            noGainRow: 0,
            xpAtAction: totalXp(player),
            itemsAtAction: 0,
            lastTarget: null,
            skip: new Map(),
            walkGoal: null,
            walkFrom: -1,
            stuck: 0,
            bankWait: 0,
            nextBreak: World.currentTick + this.breakGap(),
            breakEnd: -1,
            activity: null,
            gainedById: new Map(),
            skillLevel: -1,
            bankCheckedAt: -1,
            note: '',
            lastX: -1,
            lastZ: -1,
            bad: new Set(),
            actionTick: 0,
            route: [],
            routeI: 0,
            routeReached: true,
            recipe: null,
            makeCheck: null,
            choice: null,
            doors: new Map(),
            lootTries: new Map(),
            killTick: -1,
            bankTries: 0,
            pace: null,
            eatTick: -1,
            eaten: 0,
            retreat: false,
            foodWarned: false,
            foodTrip: -1000,
            finished: false
        };
    }

    // a script that can't start: say why without starting it
    private refuse(player: Player, reason: string): void {
        this.lastStopped.set(player, reason);
        player.messageGame(`Auto stopped: ${reason}`);
        this.onStatus?.({ running: false, reason });
    }

    // ---- making things: get the ingredients from the bag or bank, use them at the station, bank what was made
    private startMake(player: Player, r: Recipe, settings: AutoSettings): void {
        if (player.baseLevels[r.stat] < r.level) {
            this.refuse(player, `you need ${r.skill} level ${r.level} for that.`);
            return;
        }
        if (r.tool !== -1 && !this.owned(player, r.tool)) {
            this.refuse(player, `you don't have ${this.article(r.tool)} in your bag or your bank.`);
            return;
        }
        if (this.sets(player, r, true) === 0) {
            this.refuse(player, `you don't have ${r.what} in your bag or your bank.`);
            return;
        }
        if (r.station && !this.findStation(player, r.station)) {
            const need = r.station === 'furnace' ? 'smelter' : r.station === 'anvil' ? 'anvil' : null;
            const camp = need && !Island.built(need) ? need : null;
            this.refuse(player, camp ? `there's no ${stationName(r.station)} yet. Build the ${camp} at the camp first (Island).` : `there's no ${stationName(r.station)} nearby.`);
            return;
        }
        settings.target = { kind: 'loc', name: '', op: 1, label: r.name };
        if (this.sessions.has(player)) this.stop(player, 'Stopped.');
        const s = this.newSession(player, settings, new Set(r.tool !== -1 ? [r.tool] : []));
        s.recipe = r;
        this.sessions.set(player, s);
        this.lastStopped.delete(player);
        player.messageGame(`Auto: ${r.name}.`);
        this.sendStatus(player);
    }

    private article(obj: number): string {
        const n = (ObjType.get(obj).name ?? 'tool').toLowerCase();
        return /^[aeiou]/.test(n) ? `an ${n}` : `a ${n}`;
    }

    // how many times the ingredients for one action are in the bag (or bag and bank)
    private sets(player: Player, r: Recipe, withBank: boolean): number {
        const inv = player.getInventory(InvType.INV);
        const bank = withBank ? this.bankInv(player) : null;
        let n = Infinity;
        for (const i of r.inputs) n = Math.min(n, Math.floor((this.total(inv, i.obj) + this.total(bank, i.obj)) / i.count));
        return n === Infinity ? 0 : n;
    }

    private findStation(player: Player, station: Station): Loc | null {
        let best: Loc | null = null;
        let bestDist = Infinity;
        for (const loc of this.locsAround(player.level, player.x, player.z, 200)) {
            if (!Fog.known(loc.x, loc.z)) continue;
            if (!isStation(station, LocType.get(loc.type))) continue;
            const d = CoordGrid.distanceTo(player, loc);
            if (d < bestDist) {
                best = loc;
                bestDist = d;
            }
        }
        return best;
    }

    private makeWork(player: Player, s: Session): void {
        if (s.idleTicks < 2) return; // let the last action settle
        const r = s.recipe!;
        // judge the action that just ended: something got used up, or there was xp
        if (s.makeCheck) {
            if (this.total(player.getInventory(InvType.INV), r.inputs[0].obj) < s.makeCheck.inputs || totalXp(player) > s.makeCheck.xp) {
                s.noGainRow = 0;
            } else if (r.station && s.noGainRow < 3 && this.openDoor(player, s, r.station)) {
                // "I can't reach that!": the station is behind a closed door
                s.noGainRow++;
                s.makeCheck = null;
                s.idleTicks = 0;
                return;
            } else if (++s.noGainRow >= 4) {
                this.stop(player, `nothing happened the last 4 times it tried to ${r.name.toLowerCase()}. Check the chat for what the game said.`);
                return;
            }
            s.makeCheck = null;
        }
        const level = player.baseLevels[r.stat];
        if (level < r.level) {
            this.stop(player, `you need ${r.skill} level ${r.level} for that.`);
            return;
        }
        const inv = player.getInventory(InvType.INV);
        const toolOk = r.tool === -1 || this.carried(player, r.tool);
        if (!toolOk || this.sets(player, r, false) === 0) {
            s.note = `Getting ${r.what} from the bank`;
            s.phase = 'to_bank';
            s.walkGoal = null;
            s.stuck = 0;
            this.toBank(player, s);
            return;
        }
        const choice = r.choose ? r.choose(level, o => this.total(inv, o)) : null;
        if (r.choose && !choice) {
            this.stop(player, `you can't make anything with ${r.what} at your level.`);
            return;
        }
        const slotOf = (obj: number) => inv?.items.findIndex(i => i?.id === obj) ?? -1;
        if (r.station) {
            const loc = this.findStation(player, r.station);
            if (!loc) {
                this.stop(player, `there's no ${stationName(r.station)} nearby.`);
                return;
            }
            if (CoordGrid.distanceTo(player, loc) > 12) {
                s.note = `Walking to the ${stationName(r.station)}`;
                this.walkTo(player, s, loc.x, loc.z, 3, `the ${stationName(r.station)}`);
                return;
            }
            // use the item on the station, like a tap with the item selected
            player.clearPendingAction();
            player.lastUseItem = r.use;
            player.lastUseSlot = slotOf(r.use);
            player.setInteraction(Interaction.ENGINE, loc, ServerTriggerType.APLOCU);
            player.pathToTarget();
        } else if (!this.useOnItem(player, r.use, slotOf(r.use), r.on, slotOf(r.on))) {
            this.stop(player, `the game has nothing for ${r.what}.`);
            return;
        }
        s.choice = choice;
        s.makeCheck = { inputs: this.total(inv, r.inputs[0].obj), xp: totalXp(player) };
        s.note = '';
        s.phase = 'working';
        s.actions++;
        s.idleTicks = 0;
    }

    // open the closed door or gate nearest the station that hasn't been tried twice; true when it tried one
    private openDoor(player: Player, s: Session, station: Station): boolean {
        const loc = this.findStation(player, station);
        if (!loc || CoordGrid.distanceTo(player, loc) <= 1) return false;
        return this.openDoorNear(player, s, loc);
    }

    // open the closed door or gate nearest a loc (a station or a bank booth); true when it tried one
    private openDoorNear(player: Player, s: Session, loc: Loc): boolean {
        let best: Loc | null = null;
        let bestDist = Infinity;
        let op = -1;
        for (const door of this.locsAround(player.level, loc.x, loc.z, 10)) {
            const type = LocType.get(door.type);
            const i = type.op?.findIndex(o => o === 'Open') ?? -1;
            if (i === -1 || !/door|gate/i.test(type.name ?? '') || (s.doors.get(door) ?? 0) >= 2) continue;
            const d = CoordGrid.distanceTo(loc, door);
            if (d < bestDist) {
                best = door;
                bestDist = d;
                op = i;
            }
        }
        if (!best) return false;
        s.doors.set(best, (s.doors.get(best) ?? 0) + 1);
        player.clearPendingAction();
        player.setInteraction(Interaction.ENGINE, best, ServerTriggerType.APLOC1 + op);
        player.pathToTarget();
        s.note = 'Opening the door';
        return true;
    }

    // one item on another in the bag (knife on logs), found the same way a tap would find it
    private useOnItem(player: Player, use: number, useSlot: number, on: number, onSlot: number): boolean {
        const tries: [number, number, boolean][] = [
            [use, -1, true],
            [on, -1, false],
            [-1, ObjType.get(on).category, false],
            [-1, ObjType.get(use).category, true]
        ];
        for (const [type, category, useFirst] of tries) {
            if (type === -1 && category === -1) continue;
            const script = ScriptProvider.getByTriggerSpecific(ServerTriggerType.OPHELDU, type, category);
            if (!script) continue;
            player.clearPendingAction();
            player.lastItem = useFirst ? use : on;
            player.lastSlot = useFirst ? useSlot : onSlot;
            player.lastUseItem = useFirst ? on : use;
            player.lastUseSlot = useFirst ? onSlot : useSlot;
            player.executeScript(ScriptRunner.init(script, player), true);
            return true;
        }
        return false;
    }

    // answer "What would you like to make?" or the smithing window for the script; true when it did
    private answer(player: Player, s: Session): boolean {
        const c = s.choice;
        if (!c) return false;
        if (c.resume !== undefined && player.activeScript && player.activeScript.execution === ScriptState.PAUSEBUTTON) {
            const com = player.resumeButtons[c.resume];
            s.choice = null;
            if (com === undefined || com === -1) return false;
            player.lastCom = com;
            player.executeScript(player.activeScript, true, true);
            return true;
        }
        if (c.smith !== undefined && player.containsModalInterface() && !player.delayed) {
            s.choice = null;
            const com = Component.getId('smithing:column1');
            const script = com === -1 ? null : ScriptProvider.getByTrigger(ServerTriggerType.INV_BUTTON3, com, -1);
            if (!script) return false;
            player.lastItem = c.smith;
            player.executeScript(ScriptRunner.init(script, player), true);
            return true;
        }
        return false;
    }

    // at the bank: keep the tool, put everything else away (coins and runestones too, so a bag holds 14 copper and 14 tin), take as many sets of ingredients as fit
    private bankForRecipe(player: Player, s: Session): boolean {
        const r = s.recipe!;
        const inv = player.getInventory(InvType.INV);
        const bank = this.bankInv(player);
        const bankId = InvType.getId('bank');
        if (!inv || !bank) return false;
        let keptTool = r.tool === -1 || this.total(player.getInventory(InvType.WORN), r.tool) > 0;
        for (let slot = 0; slot < inv.capacity; slot++) {
            const item = inv.items[slot];
            if (!item) continue;
            if (item.id === r.tool && !keptTool) {
                keptTool = true;
                continue;
            }
            const added = this.deposit(player, item.id, item.count, slot);
            if (s.gainedById.has(item.id)) s.banked += added;
        }
        if (!keptTool) {
            if (this.total(bank, r.tool) === 0) {
                this.stop(player, `you don't have ${this.article(r.tool)} in your bag or your bank.`);
                return false;
            }
            player.invDel(bankId, r.tool, 1);
            player.invAdd(InvType.INV, r.tool, 1);
        }
        const per = r.inputs.reduce((n, i) => n + (ObjType.get(i.obj).stackable ? 0 : i.count), 0) || 1;
        let n = Math.floor(inv.freeSlotCount / per);
        for (const i of r.inputs) n = Math.min(n, Math.floor(this.total(bank, i.obj) / i.count));
        if (n <= 0) {
            const made = [...s.gainedById.entries()].filter(([id]) => r.products.includes(id)).reduce((t, [, c]) => t + c, 0);
            const short = r.inputs.filter(i => this.total(bank, i.obj) < i.count).map(i => (ObjType.get(i.obj).name ?? 'item').toLowerCase());
            const what = short.length ? short.join(' and ') : r.what;
            s.finished = made > 0; // used everything up: the "then" script may follow
            this.stop(player, made > 0 ? `out of ${what}. Made ${made} this run.` : `you don't have ${r.what} in your bag or your bank.`);
            return false;
        }
        for (const i of r.inputs) {
            player.invDel(bankId, i.obj, n * i.count);
            player.invAdd(InvType.INV, i.obj, n * i.count);
        }
        s.keep = new Set(r.tool !== -1 ? [r.tool] : []);
        s.note = '';
        return true;
    }

    // ---- spells: the best attack spell there are runestones for (Fireball, else Bolt). Freeze only roots, and the
    // old spells still in the table are cast by monsters only, so both are left out.
    private spells: Spell[] | null = null;

    private allSpells(): Spell[] {
        if (this.spells) return this.spells;
        const list: Spell[] = [];
        const table = DbTableType.getId('magic_spell_table');
        const col = (name: string) => DbTableType.get(table)?.columnNames.indexOf(name) ?? -1;
        if (table !== -1) {
            const cCom = col('spellcom');
            const cName = col('name');
            const cLevel = col('levelrequired');
            const cRunes = col('runesrequired');
            const cHit = col('maxhit');
            const cFreeze = col('freeze_time');
            for (const row of DbRowType.getInTable(table)) {
                const com = row.columnValues[cCom]?.[0] as number | undefined;
                const hit = row.columnValues[cHit]?.[0] as number | undefined;
                if (com === undefined || !hit || ((row.columnValues[cFreeze]?.[0] as number | undefined) ?? 0) > 0) continue;
                const values = (row.columnValues[cRunes] ?? []) as number[];
                const runes: [number, number][] = [];
                for (let i = 0; i + 1 < values.length; i += 2) if (values[i] !== undefined && values[i] !== -1 && values[i] !== null) runes.push([values[i], values[i + 1]]);
                if (!runes.length || !runes.every(([rune]) => (ObjType.get(rune).debugname ?? '').startsWith('wm_rune_'))) continue;
                list.push({ com, name: String(row.columnValues[cName]?.[0] ?? 'Spell'), level: (row.columnValues[cLevel]?.[0] as number) ?? 1, runes });
            }
        }
        list.sort((a, b) => b.level - a.level);
        this.spells = list;
        return list;
    }

    private spellFor(player: Player, withBank: boolean): Spell | null {
        const inv = player.getInventory(InvType.INV);
        const bank = withBank ? this.bankInv(player) : null;
        const level = player.baseLevels[PlayerStat.MAGIC];
        return this.allSpells().find(sp => sp.level <= level && sp.runes.every(([rune, n]) => this.total(inv, rune) + this.total(bank, rune) >= n)) ?? null;
    }

    private takeRunes(player: Player, s: Session): void {
        const bank = this.bankInv(player);
        const bankId = InvType.getId('bank');
        if (!bank) return;
        const runes = new Set<number>();
        for (const sp of this.allSpells()) for (const [rune] of sp.runes) runes.add(rune);
        for (const rune of runes) {
            const n = this.total(bank, rune);
            if (n <= 0) continue;
            player.invDel(bankId, rune, n);
            player.invAdd(InvType.INV, rune, n);
            s.keep.add(rune);
        }
    }

    // ---- food: what heals, how hard a monster hits, eating when health is low
    private foods: Map<number, { constant: number; percent: number }> | null = null;

    // everything the game's consume table says heals hitpoints and that has an Eat script
    private foodTable(): Map<number, { constant: number; percent: number }> {
        if (this.foods) return this.foods;
        const map = new Map<number, { constant: number; percent: number }>();
        const table = DbTableType.getId('consume_table');
        const cols = table === -1 ? [] : (DbTableType.get(table)?.columnNames ?? []);
        const cObj = cols.indexOf('consumable');
        const cHeal = cols.indexOf('stat_heal');
        const cChange = cols.indexOf('stat_change');
        if (table !== -1 && cObj !== -1 && cHeal !== -1) {
            for (const row of DbRowType.getInTable(table)) {
                // drinks that lower a stat (ale, wine) aren't food for a fight
                const change = (cChange === -1 ? [] : (row.columnValues[cChange] ?? [])) as number[];
                let lowers = false;
                for (let i = 0; i + 2 < change.length; i += 3) if ((change[i + 1] ?? 0) < 0 || (change[i + 2] ?? 0) < 0) lowers = true;
                if (lowers) continue;
                const heal = (row.columnValues[cHeal] ?? []) as number[];
                let constant = 0;
                let percent = 0;
                for (let i = 0; i + 2 < heal.length; i += 3) {
                    if (heal[i] !== PlayerStat.HITPOINTS) continue;
                    constant += heal[i + 1] ?? 0;
                    percent += heal[i + 2] ?? 0;
                }
                if (constant <= 0 && percent <= 0) continue;
                for (const obj of (row.columnValues[cObj] ?? []) as number[]) {
                    if (typeof obj !== 'number' || obj < 0) continue;
                    if (!ScriptProvider.getByTrigger(ServerTriggerType.OPHELD1, obj, ObjType.get(obj).category)) continue;
                    map.set(obj, { constant, percent });
                }
            }
        }
        this.foods = map;
        return map;
    }

    private healOf(player: Player, obj: number): number {
        const f = this.foodTable().get(obj);
        return f ? f.constant + Math.floor((f.percent * player.baseLevels[PlayerStat.HITPOINTS]) / 100) : 0;
    }

    private foodCount(inv: { items: ({ id: number; count: number } | null)[] } | null): number {
        if (!inv) return 0;
        const table = this.foodTable();
        let n = 0;
        for (const item of inv.items) if (item && table.has(item.id)) n += item.count;
        return n;
    }

    // the hardest a monster can hit in melee, worked out the same way the game's combat script does
    private maxHit(name: string): number {
        const bonus = ParamType.getId('strengthbonus');
        for (const npc of World.npcs) {
            const type = NpcType.get(npc.type);
            if (type.name !== name) continue;
            const str = type.stats[NpcStat.STRENGTH] + 9;
            const b = bonus === -1 ? 0 : ParamHelper.getIntParam(bonus, type, 0);
            return Math.floor((str * (b + 64) + 320) / 640);
        }
        return 0;
    }

    // should this fight take food along? Weak monsters (a chicken hits 1) don't need any
    private wantsFood(player: Player, s: Session): boolean {
        const mode = s.settings.food ?? 'auto';
        if (mode === 'none' || !this.isFight(s.settings.target)) return false;
        if (mode === 'always') return true;
        return this.monsterNeedsFood(player, s.settings.target.name);
    }

    private monsterNeedsFood(player: Player, name: string): boolean {
        const hit = this.maxHit(name);
        return hit >= 2 && hit * 4 >= player.baseLevels[PlayerStat.HITPOINTS];
    }

    // eat when health is under the script's line; the food that heals closest to what's missing goes first
    private eat(player: Player, s: Session): boolean {
        const hp = player.levels[PlayerStat.HITPOINTS];
        const max = player.baseLevels[PlayerStat.HITPOINTS];
        if (hp * 100 >= max * (s.settings.eatAt ?? 50) || player.delayed || player.containsModalInterface()) return false;
        if (World.currentTick - s.eatTick < 3) return false;
        const inv = player.getInventory(InvType.INV);
        if (!inv) return false;
        const missing = max - hp;
        let slot = -1;
        let best = -Infinity;
        for (let i = 0; i < inv.capacity; i++) {
            const item = inv.items[i];
            if (!item) continue;
            const heal = this.healOf(player, item.id);
            if (heal <= 0) continue;
            // no wasted healing is best; among overheals the smallest
            const score = heal <= missing ? heal : missing - heal;
            if (score > best) {
                best = score;
                slot = i;
            }
        }
        if (slot === -1) return false;
        const id = inv.items[slot]!.id;
        const script = ScriptProvider.getByTrigger(ServerTriggerType.OPHELD1, id, ObjType.get(id).category);
        if (!script) return false;
        player.clearPendingAction();
        player.lastItem = id;
        player.lastSlot = slot;
        player.executeScript(ScriptRunner.init(script, player), true);
        s.eatTick = World.currentTick;
        s.eaten++;
        s.lastTarget = null; // eating isn't a failed attack
        s.idleTicks = 0;
        s.note = `Eating ${(ObjType.get(id).name ?? 'food').toLowerCase()}`;
        return true;
    }

    // a fight that needs food and has none left (or only a little at the start) heads to the bank for more,
    // even mid-fight once health is under the eating line
    private needFoodTrip(player: Player, s: Session): boolean {
        if (!this.wantsFood(player, s)) return false;
        const inBag = this.foodCount(player.getInventory(InvType.INV));
        if (inBag > 0 && !(s.actions === 0 && inBag < 5)) return false;
        if (inBag === 0 && !s.foodWarned && this.foodCount(this.bankInv(player)) === 0) {
            s.foodWarned = true;
            player.messageGame("Auto: you're out of food. If your health gets low it walks to the bank and stops.");
        }
        if (this.foodCount(this.bankInv(player)) === 0 || World.currentTick - s.foodTrip < 200) return false;
        const hp = player.levels[PlayerStat.HITPOINTS];
        const max = player.baseLevels[PlayerStat.HITPOINTS];
        if (player.target !== null && hp * 100 >= max * (s.settings.eatAt ?? 50)) return false; // finish this fight first
        s.foodTrip = World.currentTick;
        s.note = 'Getting food from the bank';
        s.phase = 'to_bank';
        s.walkGoal = null;
        s.stuck = 0;
        s.lastTarget = null;
        player.clearPendingAction();
        return true;
    }

    // at the bank: bring up to 10 food for the fight, best healing first, and leave room for loot
    private takeFood(player: Player, s: Session): void {
        const inv = player.getInventory(InvType.INV);
        const bank = this.bankInv(player);
        const bankId = InvType.getId('bank');
        if (!inv || !bank || bankId === -1) return;
        let want = Math.min(10 - this.foodCount(inv), inv.freeSlotCount - 4);
        if (want <= 0) return;
        const kinds = [...new Set(bank.items.filter(i => i && this.foodTable().has(i.id)).map(i => i!.id))].sort((a, b) => this.healOf(player, b) - this.healOf(player, a));
        let took = 0;
        for (const id of kinds) {
            const n = Math.min(want, this.total(bank, id));
            if (n <= 0) continue;
            const moved = player.invDel(bankId, id, n);
            if (moved <= 0) continue;
            player.invAdd(InvType.INV, id, moved);
            s.keep.add(id);
            want -= moved;
            took += moved;
            if (want <= 0) break;
        }
        if (took) player.messageGame(`Auto: took ${took} food from the bank.`);
    }

    // ---- fights: pick up what the monster dropped for you
    private findLoot(player: Player, s: Session): Obj | null {
        const inv = player.getInventory(InvType.INV);
        let best: Obj | null = null;
        let bestDist = Infinity;
        const r = 8;
        for (let zx = (player.x - r) & ~7; zx <= player.x + r; zx += 8) {
            for (let zz = (player.z - r) & ~7; zz <= player.z + r; zz += 8) {
                for (const obj of World.gameMap.getZone(zx, zz, player.level).getAllObjsSafe()) {
                    if (!obj.isActive || obj.receiver64 !== player.hash64) continue;
                    if ((s.lootTries.get(obj) ?? 0) >= 3) continue;
                    const type = ObjType.get(obj.type);
                    if (/bones/i.test(type.name ?? '')) continue; // bones are on their way out of the game
                    if (inv && inv.freeSlotCount === 0 && !(type.stackable && this.total(inv, obj.type) > 0)) continue;
                    const d = CoordGrid.distanceTo(player, obj);
                    if (d <= r && d < bestDist) {
                        best = obj;
                        bestDist = d;
                    }
                }
            }
        }
        return best;
    }

    stop(player: Player, reason: string): void {
        const s = this.sessions.get(player);
        if (!s) return;
        this.sendStatus(player); // final numbers
        this.sessions.delete(player);
        // "then": a finished script hands over to the next one, with the same food and loot choices
        const then = s.finished && s.phase !== 'walking' && s.settings.then ? this.catalog(player).find(d => d.id === s.settings.then) : undefined;
        if (then) reason = `${reason} Next: ${then.name}.`;
        this.lastStopped.set(player, reason);
        player.offlineRun = null; // nothing to catch up on: it isn't running any more
        const walk = s.phase === 'walking';
        player.messageGame(walk ? reason : `Auto ${then ? 'finished' : 'stopped'}: ${reason}`);
        this.emit(player, { running: false, reason, walk, next: then?.name });
        if (then) {
            const st = s.settings;
            this.start(player, { id: then.id, loot: st.loot, food: st.food, eatAt: st.eatAt } as AutoSettings & { id: string });
        }
    }

    // ---- walk to a spot picked on the world map, however far, going around water and walls
    private startWalk(player: Player, to: WalkTo): void {
        const x = Math.floor(Number(to.x));
        const z = Math.floor(Number(to.z));
        if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        const name = String(to.name || 'the marked spot').slice(0, 40);
        if (this.sessions.has(player)) this.stop(player, 'Stopped.');
        if (!Fog.known(x, z)) {
            const reason = "That area isn't open yet. Build its project on the Island sheet first.";
            this.lastStopped.set(player, reason);
            player.messageGame(reason);
            this.emit(player, { running: false, reason, walk: true });
            return;
        }
        const route = findRoute(player.level, player.x, player.z, x, z);
        const end = route.path[route.path.length - 1];
        const left = Math.max(Math.abs(end.x - x), Math.abs(end.z - z));
        if (route.path.length < 2 || (!route.reached && left > 3 && Math.max(Math.abs(end.x - player.x), Math.abs(end.z - player.z)) <= 2)) {
            const reason = route.reached || left <= 3 ? `You're already at ${name}.` : `You can't walk to ${name} from here.`;
            this.lastStopped.set(player, reason);
            player.messageGame(reason);
            this.emit(player, { running: false, reason, walk: true });
            return;
        }
        const s = this.newSession(player, { target: { kind: 'loc', name, op: 1, label: name }, script: `Walk to ${name}`, full: 'stop', radius: 12, stopMinutes: 0, stopLevel: 0, stopItems: 0, breaks: false }, new Set());
        this.sessions.set(player, s);
        this.lastStopped.delete(player);
        s.phase = 'walking';
        s.route = route.path;
        s.routeI = 0;
        s.routeReached = route.reached || left <= 3;
        s.note = s.routeReached ? '' : "Can't get all the way there; going as close as you can.";
        player.messageGame(s.routeReached ? `Walking to ${name}.` : `Walking as close as you can get to ${name}.`);
        this.sendStatus(player);
    }

    // where on the route the player is now (a leg may cut a corner)
    private routeProgress(player: Player, s: Session): void {
        const route = s.route;
        let nearest = s.routeI;
        let nearestDist = Infinity;
        for (let i = s.routeI; i <= Math.min(route.length - 1, s.routeI + 60); i++) {
            const d = Math.max(Math.abs(route[i].x - player.x), Math.abs(route[i].z - player.z));
            if (d < nearestDist) {
                nearestDist = d;
                nearest = i;
            }
        }
        s.routeI = nearest;
    }

    private walkRoute(player: Player, s: Session): void {
        const route = s.route;
        const last = route.length - 1;
        this.routeProgress(player, s);
        const end = route[last];
        if (Math.max(Math.abs(end.x - player.x), Math.abs(end.z - player.z)) <= 1) {
            this.stop(player, s.routeReached ? `You arrived at ${s.settings.target.name}.` : `This is as close as you can walk to ${s.settings.target.name}.`);
            return;
        }
        const here = CoordGrid.packCoord(player.level, player.x, player.z);
        if (s.walkFrom === here) {
            if (++s.stuck > 6) {
                this.stop(player, `Walk stopped: something is in the way to ${s.settings.target.name}.`);
                return;
            }
        } else {
            s.stuck = 0;
        }
        s.walkFrom = here;
        // a leg of up to 20 tiles along the route; shorter when stuck, to step around whatever blocks it
        const next = route[Math.min(last, s.routeI + Math.max(2, 20 >> s.stuck))];
        player.clearPendingAction();
        player.queueWaypoints(findPath(player.level, player.x, player.z, next.x, next.z));
    }

    // the person tapped to walk or picked something themselves
    takeOver(player: Player): void {
        const s = this.sessions.get(player);
        if (s) this.stop(player, s.phase === 'walking' ? 'Walk stopped: you took over.' : 'you took over.');
    }

    // ---- main loop, once per tick after client input
    tick(): void {
        if (this.commands.length) this.runCommands();
        for (const [player, s] of this.sessions) {
            if (!player.isActive || player.loggingOut) {
                this.sessions.delete(player);
                continue;
            }
            try {
                this.step(player, s);
            } catch (err) {
                console.error(err);
                this.stop(player, 'something went wrong.');
            }
        }
        if (World.currentTick % 3 === 0) {
            for (const player of this.sessions.keys()) this.sendStatus(player);
        }
    }

    private step(player: Player, s: Session): void {
        this.learnPace(player, s);
        this.trackLoot(player, s);
        if (s.phase !== 'walking' && this.eat(player, s)) return;
        if ((s.phase === 'working' || s.phase === 'waiting' || s.phase === 'returning') && this.needFoodTrip(player, s)) return;
        const reason = this.checkStops(player, s);
        if (reason) {
            this.stop(player, reason);
            return;
        }

        // "What would you like to make?" and the smithing window: answer for the script
        if (s.recipe && this.answer(player, s)) return;

        // level-up and other dialogues pause skilling; close them after a moment
        if (player.containsModalInterface() && s.phase !== 'banking' && s.phase !== 'walking') {
            if (++s.modalTicks >= 3) {
                player.closeModal();
                s.modalTicks = 0;
            }
            return;
        }
        s.modalTicks = 0;

        const busy = player.delayed || player.target !== null || player.hasWaypoints() || player.activeScript !== null;
        if (busy) {
            s.idleTicks = 0;
            return;
        }
        s.idleTicks++;

        // optional short breaks between actions, like a person stretching their legs
        if (s.settings.breaks) {
            if (s.phase === 'break') {
                if (World.currentTick < s.breakEnd) return;
                s.phase = 'working';
                s.nextBreak = World.currentTick + this.breakGap();
                s.idleTicks = 0;
                return;
            }
            if ((s.phase === 'working' || s.phase === 'waiting') && World.currentTick >= s.nextBreak) {
                s.phase = 'break';
                s.breakEnd = World.currentTick + 50 + Math.floor(Math.random() * 250); // 30 s to 3 min
                return;
            }
        }

        switch (s.phase) {
            case 'working':
            case 'waiting':
                this.work(player, s);
                break;
            case 'to_bank':
                this.toBank(player, s);
                break;
            case 'banking':
                this.bank(player, s);
                // what moved between the bag and the bank isn't made or used up
                if (s.pace) s.pace.bag = this.bagCounts(player);
                break;
            case 'walking':
                this.walkRoute(player, s);
                break;
            case 'returning':
                if (this.walkTo(player, s, s.homeX, s.homeZ, 3, s.activity ? s.activity.name.toLowerCase() : 'the work spot')) {
                    s.phase = 'working';
                    s.idleTicks = 0;
                }
                break;
        }
    }

    // 10 to 25 minutes of work between breaks
    private breakGap(): number {
        return 1000 + Math.floor(Math.random() * 1500);
    }

    private work(player: Player, s: Session): void {
        if (s.recipe) {
            this.makeWork(player, s);
            return;
        }
        if (s.idleTicks < 2) return; // let the last action settle

        // judge the action that just ended
        if (s.lastTarget instanceof Npc && !s.lastTarget.isActive) s.killTick = World.currentTick;
        if (s.lastTarget) {
            const xp = totalXp(player);
            if (xp > s.xpAtAction || s.gained > s.itemsAtAction) {
                s.noGainRow = 0;
            } else {
                s.noGainRow++;
                s.skip.set(s.lastTarget, World.currentTick + 50);
                // gave up almost at once: most likely "I can't reach that!", so never try it again
                if (World.currentTick - s.actionTick <= 6) s.bad.add(s.lastTarget);
                if (s.noGainRow >= 6) {
                    this.stop(player, `nothing happened the last 6 times it tried to ${s.settings.target.label.toLowerCase()}. Check the chat for what the game said.`);
                    return;
                }
            }
            s.lastTarget = null;
        }

        if (s.settings.goal) {
            // a new level can open up a better tree, rock or spot
            const level = player.baseLevels[SKILL_STAT[s.settings.goal.skill]];
            if (level !== s.skillLevel && !this.plan(player, s)) return;
            if (s.phase !== 'working' && s.phase !== 'waiting') return; // plan sent us walking
            if (!this.ready(player, s)) return;
        }

        const inv = player.getInventory(InvType.INV);
        if (inv && inv.freeSlotCount === 0) {
            if (s.settings.full === 'drop') {
                if (this.dropLoot(player, s) === 0) this.stop(player, 'the bag is full of things you started with.');
                return;
            }
            if (s.settings.full === 'stop') {
                this.stop(player, 'the bag is full.');
                return;
            }
            if (!s.settings.goal && !this.hasLoot(player, s)) {
                this.stop(player, 'the bag is full of things you started with.');
                return;
            }
            s.phase = 'to_bank';
            s.walkGoal = null;
            s.stuck = 0;
            this.toBank(player, s);
            return;
        }

        // drifted away (chasing a monster, a moving fishing spot...): head back first
        if (Math.max(Math.abs(player.x - s.homeX), Math.abs(player.z - s.homeZ)) > s.settings.radius + 6) {
            s.phase = 'returning';
            s.walkGoal = null;
            return;
        }

        const t = s.settings.target;
        if (t.spell && !this.spellFor(player, false)) {
            if (!this.spellFor(player, true)) {
                this.stop(player, "you're out of runestones for Bolt and Fireball.");
                return;
            }
            s.note = 'Getting runestones from the bank';
            s.phase = 'to_bank';
            s.walkGoal = null;
            s.stuck = 0;
            this.toBank(player, s);
            return;
        }
        if (s.settings.loot && t.kind === 'npc' && this.isFight(t)) {
            if (World.currentTick - s.killTick < 3) return; // the drop lands a moment after the kill
            const drop = this.findLoot(player, s);
            if (drop) {
                s.lootTries.set(drop, (s.lootTries.get(drop) ?? 0) + 1);
                player.clearPendingAction();
                player.setInteraction(Interaction.ENGINE, drop, ServerTriggerType.APOBJ3);
                player.pathToTarget();
                s.note = `Picking up ${(ObjType.get(drop.type).name ?? 'loot').toLowerCase()}`;
                s.idleTicks = 0;
                return;
            }
        }
        s.note = '';

        const target = this.findTarget(player, s);
        if (!target && s.settings.goal && s.idleTicks > 8 && [...s.bad].some(e => Math.max(Math.abs(e.x - s.homeX), Math.abs(e.z - s.homeZ)) <= s.settings.radius)) {
            // the ones here can't be reached: try somewhere else
            s.activity = null;
            if (!this.plan(player, s)) return;
            s.idleTicks = 0;
            return;
        }
        if (!target) {
            s.phase = 'waiting'; // everything is chopped or busy: wait for respawns
            if (s.idleTicks > 300) {
                this.stop(player, `no ${s.settings.target.name || 'target'} free nearby for 3 minutes.`);
                return;
            }
            if (Math.max(Math.abs(player.x - s.homeX), Math.abs(player.z - s.homeZ)) > 4 && s.idleTicks === 10) {
                s.walkGoal = null;
                s.phase = 'returning';
            }
            return;
        }
        if (Math.max(Math.abs(player.x - target.x), Math.abs(player.z - target.z)) > 40) {
            s.phase = 'returning'; // far away (just started): walk over in legs first
            s.walkGoal = null;
            return;
        }
        s.phase = 'working';
        this.interact(player, target, s.settings.target);
        s.lastTarget = target;
        s.actionTick = World.currentTick;
        s.xpAtAction = totalXp(player);
        s.itemsAtAction = s.gained;
        s.actions++;
        s.idleTicks = 0;
    }

    private findTarget(player: Player, s: Session, radius = s.settings.radius): Loc | Npc | null {
        const t = s.settings.target;
        // a monster that is attacking you always comes first: you can't fight another one until it's dealt with
        // ("I'm already under attack!"), and after eating the fight has to be picked up again
        if (this.isFight(t)) {
            for (const npc of this.npcsAround(player.level, player.x, player.z, 10)) {
                if (npc.target === player && (NpcType.get(npc.type).op ?? []).some(o => o === 'Attack')) return npc;
            }
        }
        let best: Loc | Npc | null = null;
        let bestDist = Infinity;
        const consider = (e: Loc | Npc, typeName: string | null, ops: (string | null)[] | null) => {
            if (!ops || !ops[t.op - 1]) return;
            if (t.types ? !t.types.includes(e.type) : typeName !== t.name) return;
            if (s.bad.has(e)) return;
            if (!Fog.known(e.x, e.z)) return; // not in areas that aren't open yet
            const until = s.skip.get(e);
            if (until !== undefined) {
                if (World.currentTick < until) return;
                s.skip.delete(e);
            }
            // a monster already fighting you comes first, so it isn't left hitting your back
            const d = CoordGrid.distanceTo(player, e) - (e instanceof Npc && e.target === player ? 100 : 0);
            if (d < bestDist) {
                best = e;
                bestDist = d;
            }
        };
        if (t.kind === 'loc') {
            for (const loc of this.locsAround(s.level, s.homeX, s.homeZ, radius)) {
                const type = LocType.get(loc.type);
                consider(loc, locName(type), type.op);
            }
        } else {
            for (const npc of this.npcsAround(s.level, s.homeX, s.homeZ, radius)) {
                if (npc.delayed) continue;
                const type = NpcType.get(npc.type);
                if (this.isFight(t) && npc.target instanceof Player && npc.target !== player) continue;
                consider(npc, type.name, type.op);
            }
        }
        return best;
    }

    private isFight(t: AutoTarget): boolean {
        return t.kind === 'npc' && (t.spell === true || /^attack/i.test(t.label));
    }

    private interact(player: Player, target: Loc | Npc, t: AutoTarget): void {
        if (t.spell && target instanceof Npc) {
            const spell = this.spellFor(player, false);
            if (spell) {
                player.clearPendingAction();
                player.setInteraction(Interaction.ENGINE, target, ServerTriggerType.APNPCT, spell.com);
                player.pathToTarget();
                return;
            }
        }
        let op = t.op - 1;
        if (target instanceof Npc && this.isFight(t)) {
            const attack = NpcType.get(target.type).op?.findIndex(o => o === 'Attack') ?? -1;
            if (attack !== -1) op = attack; // a different monster that joined the fight
        }
        const mode = (target instanceof Loc ? ServerTriggerType.APLOC1 : ServerTriggerType.APNPC1) + op;
        player.clearPendingAction();
        player.setInteraction(Interaction.ENGINE, target, mode);
        player.pathToTarget();
    }

    // ---- loot bookkeeping (anything not in the bag at the start counts as loot)
    private countLoot(player: Player, keep: Set<number>): Map<number, number> {
        const counts = new Map<number, number>();
        const inv = player.getInventory(InvType.INV);
        if (!inv) return counts;
        for (const item of inv.items) {
            if (item && !keep.has(item.id)) counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
        }
        return counts;
    }

    private countAll(player: Player): Map<number, number> {
        return this.countLoot(player, new Set());
    }

    // anything that goes up while the script runs is loot, even if some was in the bag at the start
    private trackLoot(player: Player, s: Session): void {
        const now = this.countAll(player);
        for (const [id, count] of now) {
            const diff = count - (s.prevCounts.get(id) ?? 0);
            if (diff > 0) {
                s.keep.delete(id);
                s.gained += diff;
                s.gainedById.set(id, (s.gainedById.get(id) ?? 0) + diff);
                const name = ObjType.get(id).name ?? 'item';
                s.gainedByName.set(name, (s.gainedByName.get(name) ?? 0) + diff);
            }
        }
        s.prevCounts = now;
    }

    private hasLoot(player: Player, s: Session): boolean {
        return this.countLoot(player, s.keep).size > 0;
    }

    private dropLoot(player: Player, s: Session): number {
        const inv = player.getInventory(InvType.INV);
        if (!inv) return 0;
        let dropped = 0;
        for (let slot = 0; slot < inv.capacity; slot++) {
            const item = inv.items[slot];
            if (!item || s.keep.has(item.id)) continue;
            player.invDelSlot(InvType.INV, slot);
            World.addObj(new Obj(player.level, player.x, player.z, EntityLifeCycle.DESPAWN, item.id, item.count), player.hash64, 100);
            dropped++;
        }
        s.prevCounts = this.countAll(player);
        return dropped;
    }

    // ---- offline progress: learn how fast this script goes (Offline.ts pays out time away from it)
    private bagCounts(player: Player): Map<number, number> {
        const counts = new Map<number, number>();
        for (const inv of [player.getInventory(InvType.INV), player.getInventory(InvType.WORN)]) {
            if (!inv) continue;
            for (const item of inv.items) if (item) counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
        }
        return counts;
    }

    private learnPace(player: Player, s: Session): void {
        const id = (s.settings as AutoSettings & { id?: string }).id;
        if (typeof id !== 'string' || s.phase === 'walking') return;
        player.offlineRun = id;
        let l = player.offlineLedger;
        if (!l || l.id !== id) l = player.offlineLedger = newLedger(id, s.settings.script ?? id, s.settings.target.kind === 'npc' && this.isFight(s.settings.target));
        l.name = s.settings.script ?? l.name;
        const hp = player.levels[PlayerStat.HITPOINTS];
        const bag = this.bagCounts(player);
        const p = s.pace;
        s.pace = { bag, xp: Int32Array.from(player.stats), hp };
        if (!p) return; // first tick: just look
        l.ticks++;
        for (let i = 0; i < player.stats.length; i++) {
            const d = player.stats[i] - p.xp[i];
            if (d > 0 && COUNTED_STAT(i)) l.xp[i] = (l.xp[i] ?? 0) + d;
        }
        for (const obj of new Set([...bag.keys(), ...p.bag.keys()])) {
            const d = (bag.get(obj) ?? 0) - (p.bag.get(obj) ?? 0);
            if (d !== 0) l.items[obj] = (l.items[obj] ?? 0) + d;
        }
        l.hp += hp - p.hp;
        trimLedger(l);
    }

    // ---- banking
    // the op that opens the bank on a booth or a camp storage chest; -1 when the loc isn't one
    private bankOp(type: LocType): number {
        const name = type.name ?? '';
        const ops = type.op ?? [];
        if (name === 'Bank booth') return ops.findIndex(o => o === 'Use-quickly');
        if (!/chest/i.test(name) || !/bank|storage|camp|shared/i.test(name + ' ' + (type.debugname ?? ''))) return -1;
        for (const want of ['Use-quickly', 'Bank', 'Use', 'Open']) {
            const i = ops.findIndex(o => o === want);
            if (i !== -1) return i;
        }
        return -1;
    }

    private findBooth(player: Player): Loc | null {
        let best: Loc | null = null;
        let bestDist = Infinity;
        for (const loc of this.locsAround(player.level, player.x, player.z, 200)) {
            if (!Fog.known(loc.x, loc.z)) continue;
            const type = LocType.get(loc.type);
            if (this.bankOp(type) === -1) continue;
            const d = CoordGrid.distanceTo(player, loc);
            if (d < bestDist) {
                best = loc;
                bestDist = d;
            }
        }
        return best;
    }

    private toBank(player: Player, s: Session): void {
        const booth = this.findBooth(player);
        if (!booth) {
            this.stop(player, 'there is no storage chest nearby.');
            return;
        }
        if (CoordGrid.distanceTo(player, booth) > 12) {
            this.walkTo(player, s, booth.x, booth.z, 0, 'the storage chest');
            return;
        }
        // open the bank like a tap on "Use-quickly" (or the chest's own op) would
        player.clearPendingAction();
        player.setInteraction(Interaction.ENGINE, booth, ServerTriggerType.APLOC1 + this.bankOp(LocType.get(booth.type)));
        player.pathToTarget();
        s.phase = 'banking';
        s.bankWait = 0;
    }

    private bank(player: Player, s: Session): void {
        // bank only once the booth has really opened the bank window, like a player has to;
        // standing next to the booth on the wrong side of a wall doesn't count
        if (!player.containsModalInterface()) {
            if (++s.bankWait < 3) return;
            s.bankWait = 0;
            const booth = this.findBooth(player);
            if (booth && CoordGrid.distanceTo(player, booth) <= 12 && ++s.bankTries <= 4 && this.openDoorNear(player, s, booth)) {
                // most likely "I can't reach that!": open the way in, then try the booth again
                s.phase = 'to_bank';
                s.walkGoal = null;
                return;
            }
            if (s.bankTries > 4 || (booth && CoordGrid.distanceTo(player, booth) <= 12)) {
                this.stop(player, "can't get to the storage chest. Something is in the way.");
                return;
            }
            s.phase = 'to_bank';
            s.walkGoal = null;
            return;
        }
        s.bankTries = 0;
        s.bankWait = 0;
        s.note = '';
        const bankInv = InvType.getId('bank');
        const inv = player.getInventory(InvType.INV);
        if (s.recipe) {
            const ok = this.bankForRecipe(player, s);
            s.prevCounts = this.countAll(player);
            player.closeModal();
            if (ok) {
                s.phase = 'working';
                s.idleTicks = 0;
            }
            return;
        } else if (s.activity) {
            this.bankForGoal(player, s);
        } else if (inv && bankInv !== -1) {
            for (let slot = 0; slot < inv.capacity; slot++) {
                const item = inv.items[slot];
                if (!item || s.keep.has(item.id)) continue;
                const added = this.deposit(player, item.id, item.count, slot);
                s.banked += added;
            }
            if (s.settings.target.spell) this.takeRunes(player, s);
            if (this.wantsFood(player, s) || s.retreat) this.takeFood(player, s);
        }
        s.prevCounts = this.countAll(player);
        player.closeModal();
        if (s.retreat) {
            const hp = player.levels[PlayerStat.HITPOINTS];
            const max = player.baseLevels[PlayerStat.HITPOINTS];
            if (this.foodCount(inv) === 0) {
                this.stop(player, `health is low (${hp}/${max}) and there's no food in your bag or bank. Stopped at the bank to be safe.`);
                return;
            }
            s.retreat = false; // food from the bank: eat up and go back
        }
        if (inv && inv.freeSlotCount === 0 && (s.activity || this.hasLoot(player, s))) {
            this.stop(player, 'the bank is full.');
            return;
        }
        if (s.settings.goal && !this.plan(player, s)) return;
        s.phase = 'returning';
        s.walkGoal = null;
        s.stuck = 0;
    }

    // walk in legs (the path finder only searches about 60 tiles out); returns true on arrival
    private walkTo(player: Player, s: Session, x: number, z: number, within: number, what: string): boolean {
        const dist = Math.max(Math.abs(player.x - x), Math.abs(player.z - z));
        if (dist <= within) {
            s.walkGoal = null;
            return true;
        }
        // a route around water, cliffs and walls, worked out once per trip (straight lines got stuck at rivers)
        if (!s.walkGoal || s.walkGoal.x !== x || s.walkGoal.z !== z || !s.route.length) {
            const r = findRoute(player.level, player.x, player.z, x, z);
            s.route = r.path;
            s.routeI = 0;
            s.walkGoal = { x, z };
            s.walkFrom = -1;
            s.stuck = 0;
        }
        this.routeProgress(player, s);
        const last = s.route.length - 1;
        const end = s.route[last];
        const here = CoordGrid.packCoord(player.level, player.x, player.z);
        if (Math.max(Math.abs(end.x - player.x), Math.abs(end.z - player.z)) <= 1) {
            // as close as the route goes: near enough for the next step to open a door or gate on the way in
            if (dist <= 12) {
                s.walkGoal = null;
                return true;
            }
            if (++s.stuck > 8) this.stop(player, `can't find a way to ${what}.`);
            return false;
        }
        if (s.walkFrom === here) {
            if (++s.stuck > 8) {
                this.stop(player, `got stuck on the way to ${what}.`);
                return false;
            }
        } else {
            s.stuck = 0;
        }
        s.walkFrom = here;
        // a leg of up to 20 tiles along the route; shorter when stuck, to step around whatever blocks it
        const next = s.route[Math.min(last, s.routeI + Math.max(2, 20 >> s.stuck))];
        player.clearPendingAction();
        player.queueWaypoints(findPath(player.level, player.x, player.z, next.x, next.z));
        return false;
    }

    // ---- stop rules
    private checkStops(player: Player, s: Session): string | null {
        const st = s.settings;
        if (s.phase === 'walking') {
            const moved = s.lastX !== -1 && Math.max(Math.abs(player.x - s.lastX), Math.abs(player.z - s.lastZ)) > 12;
            s.lastX = player.x;
            s.lastZ = player.z;
            return moved ? 'Walk stopped: you were moved (teleported or died).' : null;
        }
        s.finished = true; // the stop rules below are the script finishing what it was asked to do
        if (st.goal) {
            const g = st.goal;
            const level = player.baseLevels[SKILL_STAT[g.skill]];
            if (g.level && level >= g.level) return `goal reached: ${g.skill} level ${level}.`;
            if (g.item !== undefined && g.count && (s.gainedById.get(g.item) ?? 0) >= g.count) return `goal reached: ${g.count} ${(ObjType.get(g.item).name ?? 'items').toLowerCase()}.`;
        }
        const minutes = ((World.currentTick - s.startTick) * 0.6) / 60;
        if (st.stopMinutes > 0 && minutes >= st.stopMinutes) return `${st.stopMinutes >= 60 && st.stopMinutes % 60 === 0 ? `${st.stopMinutes / 60} hour${st.stopMinutes > 60 ? 's are' : ' is'}` : `${st.stopMinutes} minutes are`} up.`;
        if (st.stopItems > 0 && s.gained >= st.stopItems) return `got ${s.gained} items.`;
        if (st.stopLevel !== 0) {
            const main = this.mainSkill(player, s);
            if (st.stopLevel === -1 && main !== -1) st.stopLevel = player.baseLevels[main] + 1; // "next level": the skill it trains
            if (st.stopLevel > 0 && main !== -1 && player.baseLevels[main] >= st.stopLevel) return `${STAT_NAMES[main]} reached level ${player.baseLevels[main]}.`;
        }
        s.finished = false;
        // safety: with food in the bag it eats (see eat); without, a fight walks away to the bank, anything else stops
        const hp = player.levels[PlayerStat.HITPOINTS];
        const max = player.baseLevels[PlayerStat.HITPOINTS];
        const fighting = this.isFight(st.target);
        if (!s.retreat && hp * 10 < max * (fighting ? 3 : 5) && this.foodCount(player.getInventory(InvType.INV)) === 0) {
            if (!fighting) return `health is low (${hp}/${max}). Eat or get to safety.`;
            s.retreat = true;
            s.phase = 'to_bank';
            s.walkGoal = null;
            s.stuck = 0;
            s.lastTarget = null;
            s.note = 'Health is low and no food in the bag: walking to the bank';
            player.clearPendingAction();
            player.messageGame('Auto: health is low and there is no food in your bag. Walking away to the bank.');
        }
        // a sudden jump means a teleport or a death
        if (s.lastX !== -1 && Math.max(Math.abs(player.x - s.lastX), Math.abs(player.z - s.lastZ)) > 12) return 'you were moved (teleported or died).';
        s.lastX = player.x;
        s.lastZ = player.z;
        return null;
    }

    private mainSkill(player: Player, s: Session): number {
        let best = -1;
        let bestGain = 0;
        for (let i = 0; i < player.stats.length; i++) {
            const g = player.stats[i] - s.startXp[i];
            if (i !== PlayerStat.HITPOINTS && g > bestGain) {
                best = i;
                bestGain = g;
            }
        }
        if (best === -1 && player.stats[PlayerStat.HITPOINTS] > s.startXp[PlayerStat.HITPOINTS]) best = PlayerStat.HITPOINTS;
        return best;
    }

    // ---- goals: plan what to do, make sure the tool is there, use the bank

    private goalText(g: Goal): string {
        if (g.item !== undefined) return `collect ${g.count} ${(ObjType.get(g.item).name ?? 'items').toLowerCase()}`;
        return `${g.skill} to level ${g.level}`;
    }

    private goalStatus(player: Player, s: Session): { text: string; progress: number; detail: string } {
        const g = s.settings.goal!;
        const stat = SKILL_STAT[g.skill];
        if (g.item !== undefined) {
            const have = s.gainedById.get(g.item) ?? 0;
            return { text: this.goalText(g), progress: Math.min(1, have / (g.count || 1)), detail: `${have} / ${g.count}` };
        }
        const from = s.startXp[stat];
        const to = getExpByLevel(g.level ?? 2);
        const progress = to > from ? Math.min(1, Math.max(0, (player.stats[stat] - from) / (to - from))) : 1;
        return { text: this.goalText(g), progress, detail: `level ${player.baseLevels[stat]} / ${g.level}` };
    }

    private bankInv(player: Player) {
        const id = InvType.getId('bank');
        return id === -1 ? null : player.getInventory(id);
    }

    private total(inv: { items: ({ id: number; count: number } | null)[] } | null, obj: number): number {
        if (!inv) return 0;
        let n = 0;
        for (const item of inv.items) if (item && item.id === obj) n += item.count;
        return n;
    }

    private carried(player: Player, obj: number): boolean {
        return this.total(player.getInventory(InvType.INV), obj) > 0 || this.total(player.getInventory(InvType.WORN), obj) > 0;
    }

    private owned(player: Player, obj: number): boolean {
        return this.carried(player, obj) || this.total(this.bankInv(player), obj) > 0;
    }

    // usable tools for this activity at the player's level, best first
    private usableTools(player: Player, a: Activity): number[] {
        const level = player.baseLevels[SKILL_STAT[a.skill]];
        return a.tool.options.filter(o => o.level <= level).map(o => o.obj);
    }

    // pick the best tree, rock or spot for the goal that you have the level and the tool for
    private plan(player: Player, s: Session): boolean {
        const g = s.settings.goal!;
        const level = player.baseLevels[SKILL_STAT[g.skill]];
        s.skillLevel = level;
        const fits = allActivities()
            .filter(a => a.skill === g.skill && (g.item === undefined || a.products.includes(g.item)) && (g.activity === undefined || a.name === g.activity))
            .sort((a, b) => b.level - a.level);
        const levelOk = fits.filter(a => a.level <= level);
        if (!levelOk.length) {
            const need = fits.length ? fits[fits.length - 1].level : 0;
            this.stop(player, need ? `you need ${g.skill} level ${need} for that.` : `there's nothing to train ${g.skill} on.`);
            return false;
        }
        const equipped = levelOk.filter(a => a.tool.bare || this.usableTools(player, a).some(t => this.owned(player, t)));
        if (!equipped.length) {
            this.stop(player, `you don't have ${levelOk[0].tool.name} in your bag or your bank.`);
            return false;
        }
        const baited = equipped.filter(a => a.bait === -1 || this.owned(player, a.bait));
        if (!baited.length) {
            this.stop(player, `you're out of ${(ObjType.get(equipped[0].bait).name ?? 'bait').toLowerCase()} and there's none in the bank.`);
            return false;
        }

        // monsters clearly stronger than you make a spot unsafe
        const myLevel = player.getCombatLevel();
        const danger: { x: number; z: number }[] = [];
        for (const npc of World.npcs) {
            if (!npc.isActive || npc.level !== player.level) continue;
            const type = NpcType.get(npc.type);
            if (type.vislevel > myLevel + 4 && type.op?.some(o => o === 'Attack')) danger.push({ x: npc.x, z: npc.z });
        }
        const unsafe = (x: number, z: number) => danger.some(n => Math.max(Math.abs(n.x - x), Math.abs(n.z - z)) <= 12);

        // nearest safe place for each candidate
        const range = 200; // most of the island; fishing spots are out on the coast
        const nearest = new Map<Activity, { x: number; z: number; d: number }>();
        let unexplored = false;
        const consider = (a: Activity, e: Loc | Npc) => {
            const x = e.x;
            const z = e.z;
            if (s.bad.has(e) || unsafe(x, z)) return;
            if (!Fog.known(x, z)) {
                unexplored = true; // in an area that isn't open yet
                return;
            }
            const d = Math.max(Math.abs(x - player.x), Math.abs(z - player.z));
            const old = nearest.get(a);
            if (!old || d < old.d) nearest.set(a, { x, z, d });
        };
        const locActs = baited.filter(a => a.kind === 'loc');
        if (locActs.length) {
            for (const loc of this.locsAround(player.level, player.x, player.z, range)) {
                for (const a of locActs) if (a.types.includes(loc.type)) consider(a, loc);
            }
        }
        for (const npc of this.npcsAround(player.level, player.x, player.z, 400)) {
            for (const a of baited) if (a.kind === 'npc' && a.types.includes(npc.type)) consider(a, npc);
        }
        const pick = baited.find(a => nearest.has(a));
        if (!pick && unexplored) {
            this.stop(player, `the only ${baited[0].name.toLowerCase()} are in areas you haven't opened yet. Open more of the island and try again.`);
            return false;
        }
        if (!pick) {
            this.stop(player, `there's no ${baited[0].name.toLowerCase()} you can safely reach. The ones nearby are out of reach or have strong monsters around them.`);
            return false;
        }
        const spot = nearest.get(pick)!;
        if (s.activity !== pick) {
            if (s.activity) player.messageGame(`Auto: you can now use ${pick.name.toLowerCase()}, moving on.`);
            s.activity = pick;
            s.settings.target = { kind: pick.kind, name: pick.name, op: pick.op, label: `${pick.opName} ${pick.kind === 'npc' ? pick.name.replace(/ \(.*\)$/, '').toLowerCase() : pick.name}`, types: pick.types };
            s.homeX = spot.x;
            s.homeZ = spot.z;
            s.skip.clear();
        }
        s.note = '';
        if (Math.max(Math.abs(player.x - s.homeX), Math.abs(player.z - s.homeZ)) > s.settings.radius) {
            s.phase = 'returning';
            s.walkGoal = null;
            s.stuck = 0;
        } else {
            s.phase = 'working';
        }
        return true;
    }

    // tool (and bait) in hand? if not, the bank; if the bank has nothing, stop and say why
    private ready(player: Player, s: Session): boolean {
        const a = s.activity!;
        const tools = this.usableTools(player, a);
        const bank = this.bankInv(player);
        const carriedIdx = tools.findIndex(t => this.carried(player, t));
        const bankIdx = tools.findIndex(t => this.total(bank, t) > 0);
        const needBait = a.bait !== -1 && this.total(player.getInventory(InvType.INV), a.bait) === 0;
        const level = player.baseLevels[SKILL_STAT[a.skill]];

        if (carriedIdx === -1 && bankIdx === -1 && !a.tool.bare) {
            this.stop(player, `you don't have ${a.tool.name} in your bag or your bank.`);
            return false;
        }
        if (needBait && this.total(bank, a.bait) === 0) {
            this.stop(player, `you're out of ${(ObjType.get(a.bait).name ?? 'bait').toLowerCase()} and there's none in the bank.`);
            return false;
        }
        const upgrade = carriedIdx !== -1 && bankIdx !== -1 && bankIdx < carriedIdx && s.bankCheckedAt !== level;
        const noTool = carriedIdx === -1 && bankIdx !== -1; // working by hand is fine, but a tool in the bank is better
        if (noTool || needBait || upgrade) {
            s.bankCheckedAt = level;
            if (carriedIdx === -1) s.note = `Getting ${a.tool.name} from the bank`;
            else if (needBait) s.note = `Getting ${(ObjType.get(a.bait).name ?? 'bait').toLowerCase()} from the bank`;
            else s.note = `Swapping to a better ${ObjType.get(tools[bankIdx]).name?.toLowerCase() ?? 'tool'}`;
            s.phase = 'to_bank';
            s.walkGoal = null;
            s.stuck = 0;
            this.toBank(player, s);
            return false;
        }
        return true;
    }

    // at the bank: keep the best tool and the bait, put everything else away
    private bankForGoal(player: Player, s: Session): void {
        const a = s.activity!;
        const inv = player.getInventory(InvType.INV);
        const bank = this.bankInv(player);
        if (!inv || !bank) return;
        const tools = this.usableTools(player, a);
        const best = tools.find(t => this.owned(player, t)) ?? -1;
        const wornBest = best !== -1 && this.total(player.getInventory(InvType.WORN), best) > 0;
        const keep = new Set<number>();
        if (best !== -1 && !wornBest) keep.add(best);
        if (a.bait !== -1) keep.add(a.bait);

        // put away what was gathered and spare or worse tools of this kind; the rest of the bag
        // (food, coins, other gear) stays unless space is tight
        const toolKinds = new Set(a.tool.options.map(o => o.obj));
        let keptTool = false;
        for (let pass = 0; pass < 2; pass++) {
            if (pass === 1 && inv.freeSlotCount >= 6) break;
            for (let slot = 0; slot < inv.capacity; slot++) {
                const item = inv.items[slot];
                if (!item) continue;
                if (item.id === best && !wornBest && !keptTool) {
                    keptTool = true; // one is enough
                    continue;
                }
                if (keep.has(item.id) && item.id !== best) continue;
                const gathered = a.products.includes(item.id) || s.gainedById.has(item.id);
                if (pass === 0 && !gathered && !toolKinds.has(item.id)) continue;
                const added = this.deposit(player, item.id, item.count, slot);
                if (gathered) s.banked += added;
            }
        }
        if (best !== -1 && !wornBest && !keptTool && this.total(bank, best) > 0) {
            player.invDel(InvType.getId('bank'), best, 1);
            player.invAdd(InvType.INV, best, 1);
            player.messageGame(`Auto: took ${ObjType.get(best).name?.toLowerCase() ?? 'a tool'} from the bank.`);
        }
        if (a.bait !== -1) {
            const n = this.total(bank, a.bait);
            if (n > 0) {
                player.invDel(InvType.getId('bank'), a.bait, n);
                player.invAdd(InvType.INV, a.bait, n);
            }
        }
        s.keep = keep;
        s.note = '';
    }

    private deposit(player: Player, id: number, count: number, slot: number): number {
        const bankInv = InvType.getId('bank');
        if (bankInv === -1) return 0;
        const type = ObjType.get(id);
        const real = type.certtemplate !== -1 && type.certlink !== -1 ? type.certlink : id; // notes go in as the real item
        const added = player.invAdd(bankInv, real, count, false);
        if (added > 0) player.invDel(InvType.INV, id, added, slot);
        return added;
    }

    // what the panel offers: skills with goals and the items each can collect
    goalOptions(player: Player) {
        return (['Woodcutting', 'Mining', 'Fishing'] as GoalSkill[]).map(skill => ({
            skill,
            level: player.baseLevels[SKILL_STAT[skill]],
            items: collectables(skill).map(c => ({ obj: c.obj, name: c.name, level: c.level }))
        }));
    }

    // ---- the script list: every tree, rock and fishing spot type on the map, plus monsters to fight
    private scripts: ScriptDef[] | null = null;

    private catalog(player: Player): ScriptDef[] {
        if (this.scripts) return this.scripts;
        const present = new Set<Activity>();
        const acts = allActivities();
        for (const loc of this.locsAround(player.level, player.x, player.z, 260)) {
            for (const a of acts) if (a.kind === 'loc' && !present.has(a) && a.types.includes(loc.type)) present.add(a);
        }
        const monsters = new Map<string, { level: number; op: number }>();
        for (const npc of World.npcs) {
            if (!npc.isActive) continue;
            for (const a of acts) if (a.kind === 'npc' && !present.has(a) && a.types.includes(npc.type)) present.add(a);
            const type = NpcType.get(npc.type);
            const op = type.op?.findIndex(o => o === 'Attack') ?? -1;
            if (!type.name || op === -1 || type.vislevel <= 0 || monsters.has(type.name)) continue;
            monsters.set(type.name, { level: type.vislevel, op: op + 1 });
        }
        const lower = (n: string) => n.toLowerCase();
        const defs: ScriptDef[] = [];
        for (const a of acts) {
            if (!present.has(a)) continue;
            let name: string;
            if (a.skill === 'Woodcutting') name = a.name === 'Tree' ? 'Chop trees' : `Chop ${plural(a.name.replace(/ tree$/i, ''))}`;
            else if (a.skill === 'Mining') name = `Mine ${lower(a.name.replace(/ rocks$/i, ''))}`;
            else name = `${a.opName} ${plural((ObjType.get(a.products[0]).name ?? 'fish').replace(/^Raw /i, ''))}`;
            defs.push({ id: `${a.skill}:${a.name}:${a.op}`, name, skill: a.skill, stat: SKILL_STAT[a.skill], level: a.level, activity: a });
        }
        // making things: only where the range, furnace, anvil or Frost spring is on the map
        const stations = new Set<Station>();
        for (const loc of this.locsAround(player.level, player.x, player.z, 260)) {
            const type = LocType.get(loc.type);
            for (const st of ['range', 'furnace', 'anvil', 'spring'] as Station[]) if (isStation(st, type)) stations.add(st);
            if (type.debugname === 'wm_plot_smelter') stations.add('furnace'); // not built yet: the script says so
            if (type.debugname === 'wm_plot_anvil') stations.add('anvil');
        }
        const fish = acts.filter(a => a.skill === 'Fishing').flatMap(a => a.products);
        for (const r of allRecipes(fish)) {
            if (r.station && !stations.has(r.station)) continue;
            defs.push({ id: r.id, name: r.name, skill: r.skill, stat: r.hudStat, level: r.level, recipe: r });
        }
        for (const [n, m] of monsters) defs.push({ id: `Fight:${n}`, name: `Fight ${plural(n)}`, skill: 'Combat', stat: PlayerStat.ATTACK, level: m.level, npc: { name: n, op: m.op } });
        for (const [n, m] of monsters) defs.push({ id: `Magic:${n}`, name: `Cast spells at ${plural(n)}`, skill: 'Magic', stat: PlayerStat.MAGIC, level: m.level, npc: { name: n, op: m.op }, spell: true });
        const order = ['Woodcutting', 'Mining', 'Fishing', 'Cooking', 'Smithing', 'Crafting', 'Combat', 'Magic'];
        // within a skill, making things comes before fights (the runestone tasks head the Magic list)
        defs.sort((a, b) => order.indexOf(a.skill) - order.indexOf(b.skill) || (a.recipe ? 0 : 1) - (b.recipe ? 0 : 1) || a.level - b.level || a.name.localeCompare(b.name));
        this.scripts = defs;
        return defs;
    }

    // the list with your levels and tools: what you can start right now, and why not
    scriptList(player: Player): ScriptInfo[] {
        const combat = player.getCombatLevel();
        const defs = this.catalog(player);
        // what can follow a script: making something from what it gathers or makes (fish then cook, ore then bars)
        const thenFor = (products: number[]) => defs.filter(d => d.recipe && player.baseLevels[d.recipe.stat] >= d.recipe.level && d.recipe.inputs.some(i => products.includes(i.obj))).map(d => ({ id: d.id, name: d.name }));
        return defs.map(d => this.scriptInfo(player, d, combat, thenFor));
    }

    private scriptInfo(player: Player, d: ScriptDef, combat: number, thenFor: (products: number[]) => { id: string; name: string }[]): ScriptInfo {
        const info = this.scriptInfoBase(player, d, combat);
        // what it gathers or makes, so the skill guide can offer the script on the matching row
        const products = d.activity?.products ?? d.recipe?.products;
        if (products) info.products = products;
        if (d.activity) info.then = thenFor(d.activity.products);
        else if (d.recipe) info.then = thenFor(d.recipe.products).filter(t => t.id !== d.id);
        else if (d.npc) {
            info.fight = true;
            info.food = this.monsterNeedsFood(player, d.npc.name);
            if (!info.locked) info.note += info.food ? ` · hits up to ${this.maxHit(d.npc.name)}, takes food` : ' · no food needed';
        }
        return info;
    }

    private scriptInfoBase(player: Player, d: ScriptDef, combat: number): ScriptInfo {
        if (d.activity) {
            const a = d.activity;
            const have = player.baseLevels[d.stat];
            if (have < a.level) return { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: a.level, locked: true, ready: false, note: `Needs ${a.skill} ${a.level}` };
            const tool = this.usableTools(player, a).some(t => this.owned(player, t));
            if (!tool && !a.tool.bare) return { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: a.level, locked: false, ready: false, note: `No ${a.tool.name.replace(/^an? /, '')} in bag or bank` };
            if (a.bait !== -1 && !this.owned(player, a.bait))
                return { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: a.level, locked: false, ready: false, note: `No ${(ObjType.get(a.bait).name ?? 'bait').toLowerCase()} in bag or bank` };
            return { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: a.level, locked: false, ready: true, note: `${a.skill} ${a.level}+` };
        }
        if (d.recipe) {
            const r = d.recipe;
            const base = { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: r.level };
            if (player.baseLevels[r.stat] < r.level) return { ...base, locked: true, ready: false, note: `Needs ${r.skill} ${r.level}` };
            if (r.tool !== -1 && !this.owned(player, r.tool)) return { ...base, locked: false, ready: false, note: `No ${(ObjType.get(r.tool).name ?? 'tool').toLowerCase()} in bag or bank` };
            const n = this.sets(player, r, true);
            if (n === 0) return { ...base, locked: false, ready: false, note: `No ${r.what} in bag or bank` };
            return { ...base, locked: false, ready: true, note: `${n} to use · ${r.skill} ${r.level}+` };
        }
        const strong = d.level > combat + 4;
        if (d.spell) {
            const spell = this.spellFor(player, true);
            if (strong) return { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: d.level, locked: true, ready: false, note: `Level ${d.level}, too strong for you` };
            if (!spell) return { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: d.level, locked: false, ready: false, note: 'No runestones for Bolt or Fireball in bag or bank' };
            return { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: d.level, locked: false, ready: true, note: `Level ${d.level} monster · ${spell.name}` };
        }
        return { id: d.id, name: d.name, skill: d.skill, stat: d.stat, level: d.level, locked: strong, ready: !strong, note: strong ? `Level ${d.level}, too strong for you` : `Level ${d.level} monster` };
    }

    // ---- status for the HUD
    private sendStatus(player: Player): void {
        if (!this.onStatus) return;
        const s = this.sessions.get(player);
        if (!s) {
            this.emit(player, { running: false, reason: this.lastStopped.get(player) });
            return;
        }
        const seconds = Math.max(1, (World.currentTick - s.startTick) * 0.6);
        const xp = [];
        for (let i = 0; i < player.stats.length; i++) {
            const gained = player.stats[i] - s.startXp[i];
            if (gained <= 0 || HIDDEN_STATS.has(i)) continue;
            const perHour = (gained / seconds) * 3600;
            const level = getLevelByExp(player.stats[i]);
            const toLevel = level >= 99 ? 0 : getExpByLevel(level + 1) - player.stats[i];
            xp.push({ skill: STAT_NAMES[i], gained: gained / 10, perHour: perHour / 10, level, toLevel: toLevel / 10, etaSeconds: perHour > 0 ? (toLevel / perHour) * 3600 : 0 });
        }
        xp.sort((a, b) => b.gained - a.gained);
        if (s.phase === 'walking') this.routeProgress(player, s);
        this.emit(player, {
            running: true,
            label: s.settings.target.label,
            goal: s.settings.goal && !s.settings.goal.activity ? this.goalStatus(player, s) : undefined,
            script: s.settings.script,
            note: s.phase === 'walking' ? s.note || `${Math.max(0, s.route.length - 1 - s.routeI)} tiles to go` : s.note || undefined,
            walk: s.phase === 'walking' || undefined,
            breakSeconds: s.phase === 'break' ? Math.max(0, (s.breakEnd - World.currentTick) * 0.6) : undefined,
            phase: s.phase,
            seconds,
            xp,
            items: s.gained,
            itemsPerHour: (s.gained / seconds) * 3600,
            banked: s.banked,
            eaten: s.eaten || undefined,
            full: s.settings.full
        });
    }
}

export default new AutoPlayManager();
