// Bot scripts (auto-play): the character repeats a task on its own (chop, mine, fish, fight, pick...),
// drops or banks when the bag is full, walks back, and keeps going until a stop rule hits.
// It drives the player through the same interactions a tap would make, so every skill script,
// level requirement and respawn works exactly as in normal play.
import InvType from '#/cache/config/InvType.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import { Interaction } from '#/engine/entity/Interaction.js';
import Loc from '#/engine/entity/Loc.js';
import Npc from '#/engine/entity/Npc.js';
import Obj from '#/engine/entity/Obj.js';
import Player, { getExpByLevel, getLevelByExp } from '#/engine/entity/Player.js';
import { PlayerStat, PlayerStatMap } from '#/engine/entity/PlayerStat.js';
import { findPath } from '#/engine/GameMap.js';
import ServerTriggerType from '#/engine/script/ServerTriggerType.js';
import World from '#/engine/World.js';

// ops that make sense to repeat
const TASK_OPS = /^(chop|mine|net|small net|big net|bait|lure|cage|harpoon|attack|pick|pickpocket|steal)/i;

const STAT_NAMES: string[] = [];
for (const [name, id] of PlayerStatMap) STAT_NAMES[id] = name.charAt(0) + name.slice(1).toLowerCase();

export type AutoTarget = { kind: 'loc' | 'npc'; name: string; op: number; label: string; level?: number; distance?: number };
export type AutoSettings = { target: AutoTarget; full: 'bank' | 'drop' | 'stop'; radius: number; stopMinutes: number; stopLevel: number; stopItems: number; breaks: boolean };
type Phase = 'working' | 'waiting' | 'to_bank' | 'banking' | 'returning' | 'break';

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
};

type Status = {
    running: boolean;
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

    private firstPlayer(): Player | null {
        for (const p of World.players) return p;
        return null;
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
            } else if (cmd.type === 'status') {
                this.sendStatus(player);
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

    // ---- start / stop
    start(player: Player, settings: AutoSettings): void {
        if (!settings?.target?.name) return;
        settings.radius = Math.max(4, Math.min(40, settings.radius || 12));
        const inv = player.getInventory(InvType.INV);
        const keep = new Set<number>();
        if (inv) for (const item of inv.items) if (item) keep.add(item.id);
        this.sessions.set(player, {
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
            breakEnd: -1
        });
        const session = this.sessions.get(player)!;
        const first = this.findTarget(player, session, 30);
        if (!first) {
            this.sessions.delete(player);
            this.onStatus?.({ running: false, reason: `no ${settings.target.name} nearby.` });
            player.messageGame(`Script stopped: no ${settings.target.name} nearby.`);
            return;
        }
        if (Math.max(Math.abs(first.x - player.x), Math.abs(first.z - player.z)) > settings.radius) {
            session.homeX = first.x;
            session.homeZ = first.z;
        }
        this.lastStopped.delete(player);
        player.messageGame(`Script started: ${settings.target.label}.`);
        this.sendStatus(player);
    }

    stop(player: Player, reason: string): void {
        if (!this.sessions.has(player)) return;
        this.sendStatus(player); // final numbers
        this.sessions.delete(player);
        this.lastStopped.set(player, reason);
        player.messageGame(`Script stopped: ${reason}`);
        this.onStatus?.({ running: false, reason });
    }

    // the person tapped to walk or picked something themselves
    takeOver(player: Player): void {
        if (this.sessions.has(player)) this.stop(player, 'you took over.');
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
        this.trackLoot(player, s);
        const reason = this.checkStops(player, s);
        if (reason) {
            this.stop(player, reason);
            return;
        }

        // level-up and other dialogues pause skilling; close them after a moment
        if (player.containsModalInterface() && s.phase !== 'banking') {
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
                break;
            case 'returning':
                if (this.walkTo(player, s, s.homeX, s.homeZ, 3)) {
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
        if (s.idleTicks < 2) return; // let the last action settle

        // judge the action that just ended
        if (s.lastTarget) {
            const xp = totalXp(player);
            if (xp > s.xpAtAction || s.gained > s.itemsAtAction) {
                s.noGainRow = 0;
            } else {
                s.noGainRow++;
                s.skip.set(s.lastTarget, World.currentTick + 50);
                if (s.noGainRow >= 6) {
                    this.stop(player, 'nothing is happening. Check your tool and level.');
                    return;
                }
            }
            s.lastTarget = null;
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
            if (!this.hasLoot(player, s)) {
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

        const target = this.findTarget(player, s);
        if (!target) {
            s.phase = 'waiting'; // everything is chopped or busy: wait for respawns
            if (s.idleTicks > 300) {
                this.stop(player, 'nothing to work on for 3 minutes.');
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
        s.xpAtAction = totalXp(player);
        s.itemsAtAction = s.gained;
        s.actions++;
        s.idleTicks = 0;
    }

    private findTarget(player: Player, s: Session, radius = s.settings.radius): Loc | Npc | null {
        const t = s.settings.target;
        let best: Loc | Npc | null = null;
        let bestDist = Infinity;
        const consider = (e: Loc | Npc, typeName: string | null, ops: (string | null)[] | null) => {
            if (typeName !== t.name || !ops || !ops[t.op - 1]) return;
            const until = s.skip.get(e);
            if (until !== undefined) {
                if (World.currentTick < until) return;
                s.skip.delete(e);
            }
            const d = CoordGrid.distanceTo(player, e);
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
                if (/^attack/i.test(t.label) && npc.target instanceof Player && npc.target !== player) continue;
                consider(npc, type.name, type.op);
            }
        }
        return best;
    }

    private interact(player: Player, target: Loc | Npc, t: AutoTarget): void {
        const mode = (target instanceof Loc ? ServerTriggerType.APLOC1 : ServerTriggerType.APNPC1) + (t.op - 1);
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

    // ---- banking
    private findBooth(player: Player): Loc | null {
        let best: Loc | null = null;
        let bestDist = Infinity;
        for (const loc of this.locsAround(player.level, player.x, player.z, 200)) {
            const type = LocType.get(loc.type);
            if (type.name !== 'Bank booth' || type.op?.[1] !== 'Use-quickly') continue;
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
            this.stop(player, 'there is no bank nearby.');
            return;
        }
        if (CoordGrid.distanceTo(player, booth) > 12) {
            this.walkTo(player, s, booth.x, booth.z, 0);
            return;
        }
        // open the bank like a tap on "Use-quickly" would
        player.clearPendingAction();
        player.setInteraction(Interaction.ENGINE, booth, ServerTriggerType.APLOC2);
        player.pathToTarget();
        s.phase = 'banking';
        s.bankWait = 0;
    }

    private bank(player: Player, s: Session): void {
        const booth = this.findBooth(player);
        if (!booth || CoordGrid.distanceTo(player, booth) > 2) {
            if (++s.bankWait > 6) {
                s.phase = 'to_bank';
                s.walkGoal = null;
            }
            return;
        }
        const bankInv = InvType.getId('bank');
        const inv = player.getInventory(InvType.INV);
        if (inv && bankInv !== -1) {
            for (let slot = 0; slot < inv.capacity; slot++) {
                const item = inv.items[slot];
                if (!item || s.keep.has(item.id)) continue;
                const type = ObjType.get(item.id);
                const id = type.certtemplate !== -1 && type.certlink !== -1 ? type.certlink : item.id; // notes go in as the real item
                const added = player.invAdd(bankInv, id, item.count, false);
                if (added <= 0) continue;
                player.invDel(InvType.INV, item.id, added, slot);
                s.banked += added;
            }
        }
        s.prevCounts = this.countAll(player);
        player.closeModal();
        if (this.hasLoot(player, s) && inv && inv.freeSlotCount === 0) {
            this.stop(player, 'the bank is full.');
            return;
        }
        s.phase = 'returning';
        s.walkGoal = null;
        s.stuck = 0;
    }

    // walk in legs (the path finder only searches about 60 tiles out); returns true on arrival
    private walkTo(player: Player, s: Session, x: number, z: number, within: number): boolean {
        const dist = Math.max(Math.abs(player.x - x), Math.abs(player.z - z));
        if (dist <= within) {
            s.walkGoal = null;
            return true;
        }
        const here = CoordGrid.packCoord(player.level, player.x, player.z);
        if (s.walkFrom === here) {
            if (++s.stuck > 8) {
                this.stop(player, "can't find the way.");
                return false;
            }
        } else {
            s.stuck = 0;
        }
        s.walkFrom = here;
        let tx = x;
        let tz = z;
        const leg = 40;
        if (dist > leg) {
            tx = player.x + Math.round(((x - player.x) * leg) / dist);
            tz = player.z + Math.round(((z - player.z) * leg) / dist);
        }
        if (s.stuck > 0) {
            // jiggle sideways to get around whatever is in the way
            tx += Math.round((Math.random() - 0.5) * 16 * s.stuck);
            tz += Math.round((Math.random() - 0.5) * 16 * s.stuck);
        }
        player.clearPendingAction();
        player.queueWaypoints(findPath(player.level, player.x, player.z, tx, tz));
        return false;
    }

    // ---- stop rules
    private checkStops(player: Player, s: Session): string | null {
        const st = s.settings;
        const minutes = ((World.currentTick - s.startTick) * 0.6) / 60;
        if (st.stopMinutes > 0 && minutes >= st.stopMinutes) return `${st.stopMinutes} minutes are up.`;
        if (st.stopItems > 0 && s.gained >= st.stopItems) return `got ${s.gained} items.`;
        if (st.stopLevel > 0) {
            const main = this.mainSkill(player, s);
            if (main !== -1 && player.baseLevels[main] >= st.stopLevel) return `${STAT_NAMES[main]} reached level ${player.baseLevels[main]}.`;
        }
        if (st.target.kind === 'npc' && /^attack/i.test(st.target.label)) {
            const hp = player.levels[PlayerStat.HITPOINTS];
            const max = player.baseLevels[PlayerStat.HITPOINTS];
            if (hp * 10 < max * 3) return 'health is low.';
        }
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

    // ---- status for the HUD
    private sendStatus(player: Player): void {
        if (!this.onStatus) return;
        const s = this.sessions.get(player);
        if (!s) {
            this.onStatus({ running: false, reason: this.lastStopped.get(player) });
            return;
        }
        const seconds = Math.max(1, (World.currentTick - s.startTick) * 0.6);
        const xp = [];
        for (let i = 0; i < player.stats.length; i++) {
            const gained = player.stats[i] - s.startXp[i];
            if (gained <= 0) continue;
            const perHour = (gained / seconds) * 3600;
            const level = getLevelByExp(player.stats[i]);
            const toLevel = level >= 99 ? 0 : getExpByLevel(level + 1) - player.stats[i];
            xp.push({ skill: STAT_NAMES[i], gained: gained / 10, perHour: perHour / 10, level, toLevel: toLevel / 10, etaSeconds: perHour > 0 ? (toLevel / perHour) * 3600 : 0 });
        }
        xp.sort((a, b) => b.gained - a.gained);
        this.onStatus({
            running: true,
            label: s.settings.target.label,
            breakSeconds: s.phase === 'break' ? Math.max(0, (s.breakEnd - World.currentTick) * 0.6) : undefined,
            phase: s.phase,
            seconds,
            xp,
            items: s.gained,
            itemsPerHour: (s.gained / seconds) * 3600,
            banked: s.banked,
            full: s.settings.full
        });
    }
}

export default new AutoPlayManager();
