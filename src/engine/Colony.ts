// Colony work (RimWorld-style work priorities): each survivor has a priority from 1 (first) to 4 (last), or 0
// (never), for every kind of work. A survivor with nothing to do picks the most important work that has something
// to do right now: the highest priority first, then work nobody else is on, then the order of the columns. Inside a
// kind of work it picks the best task its levels, tools and the shared storage allow (AutoPlay's script list), and
// AutoPlay does the walking, gathering, making and storing.
//
// "Keep in storage" targets: when the storage (and everyone's bags) holds the target amount of an item, nobody
// works on tasks that only make that item. A survivor on such a task stops and picks something else.
//
// Taking control (tapping to walk or act) pauses a survivor's own work until you release them, or until you leave
// them alone for 2 minutes. A script you
// start yourself (Tasks, a skill guide's "Do this") runs as you asked; when it ends, the survivor goes back to work.
//
// The page keeps the settings (localStorage) and sends them whenever they change:
//   { type: 'state', prio: { name: { work: 0..4 } }, targets: { obj: count }, auto: { name: boolean } }
//   { type: 'release', name }   hand a survivor back to their own work
//   { type: 'list' }            replies now
// Replies: { kind: 'colony', members, work, stock, targets }, also every few seconds.
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import Player from '#/engine/entity/Player.js';
import { isClientConnected } from '#/engine/entity/NetworkPlayer.js';
import World from '#/engine/World.js';
import AutoPlay, { ScriptInfo } from '#/engine/AutoPlay.js';
import Party from '#/engine/Party.js';
import Build, { Plan, woodFor } from '#/engine/Build.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import SeqType from '#/cache/config/SeqType.js';
import { freshNeeds, hourOfDay, shiftClock, isNight, moodBits, moodWord, nearestFire, Needs, needsTick } from '#/engine/Needs.js';
import { toDisplayName, toSafeName } from '#/util/JString.js';

// the kinds of work, in column order (the skills AutoPlay has scripts for; fights come later, with raids)
export const WORK = ['Building', 'Woodcutting', 'Mining', 'Fishing', 'Cooking', 'Smithing', 'Crafting', 'Magic'] as const;
const DEFAULT_PRIORITY = 3;
const CHECK_TICKS = 25; // how often a working survivor looks for more important work (15 s)
const PICK_TICKS = 5; // how soon an idle survivor picks something (3 s)
const COOLDOWN_TICKS = 500; // a task that stopped at once is left alone for 5 minutes
const RELEASE_TICKS = 200; // in your control with no taps for 2 minutes: they go back to work

type Member = {
    job: string | null; // script id the colony started
    jobName: string;
    jobWork: string;
    jobPriority: number;
    jobStart: number;
    nextCheck: number;
    manual: boolean; // you took control
    lastInput: number; // tick of your last tap while in control
    needs: Needs;
    toBed: boolean; // walking to the campfire to sleep
    build: number | null; // the blueprint they're putting up (Build.ts)
    buildWalks: number;
    bed: { x: number; z: number } | null; // the bed they sleep in
    idle: string; // why there's nothing to do
    cooldown: Map<string, number>;
    failed: Map<string, string>; // kind of work -> why its last task couldn't start
};

export type ColonyMember = {
    name: string;
    display: string;
    auto: boolean;
    manual: boolean;
    controlled: boolean;
    doing: string | null; // what they're doing now (their own pick or a script you started)
    own: boolean; // they picked it from their priorities
    work: string | null;
    idle: string | null;
    prio: Record<string, number>;
    food: number;
    rest: number;
    mood: number;
    moodWord: string;
    moodBits: { text: string; value: number }[];
    state: string; // awake, to_bed, sleeping, break
    inBed: boolean;
    ate: string | null;
};

// "you haven't found any fishing spot (net) yet. Explore more..." -> "hasn't found any fishing spot (net) yet"
function shortReason(r: string): string {
    const first = r.split(/(?<=[.!?])\s/)[0].replace(/[.!]$/, '');
    return first.replace(/^you haven't/i, "hasn't").replace(/^you have/i, 'has').replace(/^you /i, '').replace(/^no /i, 'no ');
}

class ColonyManager {
    private prio = new Map<string, Record<string, number>>();
    private auto = new Map<string, boolean>();
    private targets = new Map<number, number>();
    private members = new Map<string, Member>();
    private commands: any[] = [];
    private got = false; // settings arrived from the page: until then nobody is moved
    onReply: ((data: any) => void) | null = null;

    command(cmd: any): void {
        this.commands.push(cmd);
    }

    // you tapped to walk or act with this survivor: they stop their own work until released
    takeOver(player: Player): void {
        const m = this.member(player.username);
        if (!m.manual) this.list();
        if (m.needs.state !== 'awake') m.needs.state = 'awake'; // you woke them, or got them up from their sulk
        m.toBed = false;
        this.dropBuild(m);
        m.manual = true;
        m.job = null;
        m.lastInput = World.currentTick;
    }

    private member(name: string): Member {
        let m = this.members.get(name);
        if (!m) {
            m = { job: null, jobName: '', jobWork: '', jobPriority: 0, jobStart: 0, nextCheck: 0, manual: false, idle: '', cooldown: new Map(), failed: new Map(), lastInput: 0, needs: freshNeeds(), toBed: false, build: null, buildWalks: 0, bed: null };
            this.members.set(name, m);
        }
        return m;
    }

    private survivors(): Player[] {
        const out: Player[] = [];
        if (Party.names.length) {
            for (const name of Party.names) {
                const p = World.getPlayerByUsername(name);
                if (p && p.isActive && !p.loggingOut) out.push(p);
            }
        } else {
            for (const p of World.players) if (p.isActive && !p.loggingOut) out.push(p);
        }
        return out;
    }

    private priorityOf(name: string, work: string): number {
        const v = this.prio.get(name)?.[work];
        return typeof v === 'number' && v >= 0 && v <= 4 ? v : DEFAULT_PRIORITY;
    }

    tick(): void {
        for (const cmd of this.commands.splice(0)) {
            try {
                this.run(cmd);
            } catch (err) {
                console.error(err);
            }
        }
        if (!this.got) return;
        const players = this.survivors();
        for (const p of players) {
            try {
                this.think(p, players);
            } catch (err) {
                console.error(err);
            }
        }
        if (World.currentTick % 8 === 0) this.list();
    }

    private run(cmd: any): void {
        if (cmd?.type === 'state') {
            this.got = true;
            this.prio.clear();
            for (const [raw, row] of Object.entries((cmd.prio ?? {}) as Record<string, Record<string, unknown>>)) {
                const clean: Record<string, number> = {};
                for (const w of WORK) {
                    const v = Number(row?.[w]);
                    if (Number.isInteger(v) && v >= 0 && v <= 4) clean[w] = v;
                }
                this.prio.set(toSafeName(raw), clean);
            }
            this.auto.clear();
            for (const [raw, on] of Object.entries((cmd.auto ?? {}) as Record<string, unknown>)) this.auto.set(toSafeName(raw), on !== false);
            this.targets.clear();
            for (const [obj, count] of Object.entries((cmd.targets ?? {}) as Record<string, unknown>)) {
                const id = Number(obj);
                const n = Number(count);
                if (Number.isInteger(id) && id >= 0 && id < ObjType.count && Number.isFinite(n) && n > 0) this.targets.set(id, Math.min(1_000_000, Math.floor(n)));
            }
            // needs saved by the page, for survivors this world hasn't seen yet (the game was reopened)
            for (const [raw, v] of Object.entries((cmd.needs ?? {}) as Record<string, Record<string, unknown>>)) {
                const name = toSafeName(raw);
                if (this.members.has(name)) continue;
                const n = this.member(name).needs;
                const num = (x: unknown, d: number) => (Number.isFinite(Number(x)) ? Math.max(0, Math.min(100, Number(x))) : d);
                n.food = num(v?.food, n.food);
                n.rest = num(v?.rest, n.rest);
                n.mood = num(v?.mood, n.mood);
            }
            // settings changed: everyone looks again soon
            for (const m of this.members.values()) m.nextCheck = 0;
            this.list();
        } else if (cmd?.type === 'release') {
            const m = this.member(toSafeName(String(cmd.name ?? '')));
            m.manual = false;
            m.nextCheck = 0;
            this.list();
        } else if (cmd?.type === 'build') {
            const me = this.survivors().find(p => isClientConnected(p)) ?? null;
            const error = Build.run(cmd, me);
            if (error) this.onReply?.({ kind: 'build', error });
            this.list();
        } else if (cmd?.type === 'clock') {
            shiftClock(Number(cmd.hours)); // testing: move the island clock
            this.list();
        } else if (cmd?.type === 'list') {
            this.list();
        }
    }

    // ---- one survivor's turn
    private think(player: Player, everyone: Player[]): void {
        const name = player.username;
        const m = this.member(name);
        const own = this.auto.get(name) !== false;
        const need = needsTick(player, m.needs, own && !m.manual);
        if (need) {
            this.tend(player, m, need);
            return;
        }
        m.toBed = false;
        // in your control and left alone for 2 minutes: back to their own work
        if (m.manual && World.currentTick - m.lastInput > RELEASE_TICKS && !AutoPlay.isRunning(player) && !player.hasWaypoints() && player.target === null) {
            m.manual = false;
            m.nextCheck = 0;
        }
        if (this.auto.get(name) === false || m.manual) {
            m.job = null;
            this.dropBuild(m);
            return;
        }
        if (m.build !== null) {
            this.building(player, m);
            return;
        }
        const running = AutoPlay.isRunning(player);
        const current = running ? AutoPlay.resumeId(player) : null;
        if (running && current !== m.job) {
            // a script you started (or a walk): let it run, pick up work after
            m.job = null;
            m.nextCheck = World.currentTick + PICK_TICKS;
            return;
        }
        if (!running && m.job) {
            // our task ended on its own (ran out of things to make, bag full with no chest, stuck...)
            const quick = World.currentTick - m.jobStart < 50;
            if (quick) m.cooldown.set(m.job, World.currentTick + COOLDOWN_TICKS);
            m.job = null;
            m.nextCheck = World.currentTick + PICK_TICKS;
        }
        if (World.currentTick < m.nextCheck) return;
        m.nextCheck = World.currentTick + (running ? CHECK_TICKS : PICK_TICKS);

        const stock = this.stock(everyone);
        if (running && m.job) {
            // enough of what it makes: stop and pick something else
            const enough = this.enoughOf(this.productsOf(player, m.job), stock);
            m.jobPriority = this.priorityOf(name, m.jobWork);
            if (m.jobPriority === 0) {
                AutoPlay.stop(player, `${m.jobWork} is set to never.`);
                m.job = null;
            } else if (enough) {
                AutoPlay.stop(player, `enough ${enough} in storage.`);
                m.job = null;
            } else {
                const best = this.pick(player, everyone, stock, m.jobWork);
                if (!best || best.priority >= m.jobPriority) return;
                AutoPlay.stop(player, `${best.plan ? 'building' : best.info?.name} matters more.`);
                m.job = null;
            }
        }
        const best = this.pick(player, everyone, stock, null);
        if (!best) return;
        m.idle = '';
        if (best.plan) {
            if (running) AutoPlay.stop(player, 'there is building to do.');
            m.job = null;
            m.build = best.plan.id;
            m.buildWalks = 0;
            best.plan.by = name;
            m.jobWork = best.work;
            m.jobPriority = best.priority;
            m.jobStart = World.currentTick;
            this.building(player, m);
            return;
        }
        if (!best.info) return;
        AutoPlay.startScript(player, best.info.id);
        if (!AutoPlay.isRunning(player)) {
            m.cooldown.set(best.info.id, World.currentTick + COOLDOWN_TICKS);
            m.failed.set(best.work, shortReason(AutoPlay.lastReason(player) ?? "couldn't start"));
            m.idle = `${best.work}: ${m.failed.get(best.work)}`;
            return;
        }
        m.failed.delete(best.work);
        m.job = best.info.id;
        m.jobName = best.info.name;
        m.jobWork = best.work;
        m.jobPriority = best.priority;
        m.jobStart = World.currentTick;
    }

    // give a blueprint back for someone else to build
    private dropBuild(m: Member): void {
        if (m.build === null) return;
        const plan = Build.get(m.build);
        if (plan && plan.by !== null) plan.by = null;
        m.build = null;
    }

    // putting up a blueprint: walk there, pay the wood, work on it
    private building(player: Player, m: Member): void {
        const plan = Build.get(m.build ?? -1);
        const give = (why: string | null) => {
            if (plan) {
                plan.by = null;
                if (why) m.cooldown.set(`plan:${plan.id}`, World.currentTick + COOLDOWN_TICKS);
            }
            if (why) {
                m.failed.set('Building', why);
                m.idle = `Building: ${why}`;
            }
            m.build = null;
            m.nextCheck = World.currentTick + PICK_TICKS;
        };
        if (!plan || this.priorityOf(player.username, 'Building') === 0) return give(null);
        if (AutoPlay.isRunning(player)) return; // still walking there
        const d = Math.max(Math.abs(plan.x - player.x), Math.abs(plan.z - player.z));
        if (d > 2) {
            if (m.buildWalks >= 2) return give("can't reach a building site");
            m.buildWalks++;
            AutoPlay.start(player, { walk: { x: plan.x, z: plan.z, name: `the ${plan.kind.name.toLowerCase()} site` } } as never);
            if (!AutoPlay.isRunning(player)) return give("can't reach a building site");
            return;
        }
        const r = Build.work(player, plan);
        if (r === 'working') {
            player.focus(plan.x * 2 + 1, plan.z * 2 + 1, false);
            if (plan.work % 4 === 1) {
                const seq = SeqType.getId('human_smithing');
                if (seq !== -1) player.playAnimation(seq, 0);
            }
            return;
        }
        if (r === 'done') {
            player.addXp(PlayerStat.CRAFTING, plan.kind.wood * 50);
            player.messageGame(`You finish the ${plan.kind.name.toLowerCase()}.`);
            m.failed.delete('Building');
            m.build = null;
            m.nextCheck = World.currentTick + PICK_TICKS;
            this.list();
            return;
        }
        give(r);
    }

    // stop work to sleep or sulk; walk to the nearest campfire first to sleep by it
    private tend(player: Player, m: Member, need: 'sleep' | 'break'): void {
        this.dropBuild(m);
        const running = AutoPlay.isRunning(player);
        if (running && (m.job || need === 'break' || !m.toBed)) {
            AutoPlay.stop(player, need === 'break' ? 'needs a break.' : 'too tired to work.');
            m.job = null;
        }
        m.nextCheck = World.currentTick + PICK_TICKS;
        if (need === 'break' || m.needs.state === 'sleeping') return;
        // to bed: a free bed if there is one, else the campfire
        if (m.toBed && running) return; // still walking
        const dist = (p: { x: number; z: number } | null) => (p ? Math.max(Math.abs(p.x - player.x), Math.abs(p.z - player.z)) : Infinity);
        if (!m.bed || dist(m.bed) > 48) m.bed = Build.nearest(player, 'bed', 48, (x, z) => [...this.members.values()].some(o => o !== m && o.bed?.x === x && o.bed?.z === z));
        const fire = m.bed ? null : nearestFire(player);
        const spot = m.bed ?? fire;
        if (!m.toBed && spot && dist(spot) > (m.bed ? 2 : 3)) {
            m.toBed = true;
            AutoPlay.start(player, { walk: { x: spot.x, z: spot.z, name: m.bed ? 'a bed' : 'the campfire' } } as never);
            if (AutoPlay.isRunning(player)) return;
        }
        // there, or nowhere to go, or the walk ended: sleep here
        m.toBed = false;
        m.needs.state = 'sleeping';
        m.needs.inBed = !!m.bed && dist(m.bed) <= 2;
        if (m.needs.inBed) {
            player.messageGame('You get into bed.');
            return;
        }
        m.bed = null;
        player.messageGame(fire && dist(fire) <= 4 ? 'You lie down by the fire.' : 'You lie down on the cold ground.');
    }

    // the most important task with something to do, or null (and the reason in member.idle)
    private pick(player: Player, everyone: Player[], stock: Map<number, number>, ignoreWork: string | null): { info?: ScriptInfo; plan?: Plan; work: string; priority: number } | null {
        const m = this.member(player.username);
        const list = AutoPlay.scriptList(player).filter(s => !s.fight && (WORK as readonly string[]).includes(s.skill));
        // how many others are on each kind of work: spread out when priorities tie
        const busy = new Map<string, number>();
        for (const p of everyone) {
            if (p === player) continue;
            const o = this.members.get(p.username);
            if (o?.job || o?.build != null) busy.set(o.jobWork, (busy.get(o.jobWork) ?? 0) + 1);
        }
        const order = WORK.map((w, i) => ({ w, i, pr: this.priorityOf(player.username, w) }))
            .filter(x => x.pr > 0)
            .sort((a, b) => a.pr - b.pr || (busy.get(a.w) ?? 0) - (busy.get(b.w) ?? 0) || a.i - b.i);
        if (!order.length) {
            m.idle = 'Every kind of work is set to never.';
            return null;
        }
        const why: string[] = [];
        for (const { w, pr } of order) {
            if (w === ignoreWork) continue;
            if (w === 'Building') {
                // the nearest blueprint nobody is on, that they have the wood for
                const open = Build.plans.filter(p => p.by === null && p.level === player.level && (m.cooldown.get(`plan:${p.id}`) ?? 0) <= World.currentTick);
                if (!open.length) continue;
                const wood = woodFor(player);
                const can = open.filter(p => p.paid || p.kind.wood <= wood);
                if (!can.length) {
                    why.push(`Building: needs ${Math.min(...open.map(p => p.kind.wood))} logs in storage`);
                    continue;
                }
                can.sort((a, b) => Math.max(Math.abs(a.x - player.x), Math.abs(a.z - player.z)) - Math.max(Math.abs(b.x - player.x), Math.abs(b.z - player.z)));
                return { plan: can[0], work: w, priority: pr };
            }
            const tasks = list.filter(s => s.skill === w);
            const ready = tasks.filter(s => s.ready && (m.cooldown.get(s.id) ?? 0) <= World.currentTick);
            const wanted = ready.filter(s => !this.enoughOf(s.products ?? [], stock));
            if (wanted.length) {
                // the best one: the highest level they can do (better items, more xp)
                wanted.sort((a, b) => b.level - a.level);
                return { info: wanted[0], work: w, priority: pr };
            }
            if (ready.length && ready.length > wanted.length) why.push(`${w}: storage targets met`);
            else if (tasks.some(t => t.ready)) why.push(`${w}: ${m.failed.get(w) ?? 'trying again soon'}`);
            else if (tasks.length) why.push(`${w}: ${tasks.find(t => !t.locked)?.note.toLowerCase() ?? 'level too low'}`);
        }
        if (ignoreWork === null) m.idle = why.length ? why.slice(0, 3).join(' · ') : 'Nothing to do.';
        return null;
    }

    private productsOf(player: Player, id: string): number[] {
        return AutoPlay.scriptList(player).find(s => s.id === id)?.products ?? [];
    }

    // the name of the item a task makes if every item it makes is at its target; tasks with no targeted item go on
    private enoughOf(products: number[], stock: Map<number, number>): string | null {
        if (!products.length) return null;
        let name: string | null = null;
        for (const obj of products) {
            const want = this.targets.get(obj);
            if (want === undefined || (stock.get(obj) ?? 0) < want) return null;
            name ??= (ObjType.get(obj).name ?? 'items').toLowerCase();
        }
        return name;
    }

    // everything in the shared storage and everyone's bags
    private stock(everyone: Player[]): Map<number, number> {
        const out = new Map<number, number>();
        const add = (inv: { items: ({ id: number; count: number } | null)[] } | null) => {
            if (!inv) return;
            for (const item of inv.items) if (item) out.set(item.id, (out.get(item.id) ?? 0) + item.count);
        };
        const bank = InvType.getId('bank');
        const seen = new Set<unknown>();
        for (const p of everyone) {
            add(p.getInventory(InvType.INV));
            const b = bank === -1 ? null : p.getInventory(bank);
            if (b && !seen.has(b)) {
                seen.add(b); // the party shares one bank: count it once
                add(b);
            }
        }
        // noted items count as the item
        for (const [id, n] of [...out]) {
            const type = ObjType.get(id);
            if (type.certtemplate !== -1 && type.certlink !== -1) {
                out.delete(id);
                out.set(type.certlink, (out.get(type.certlink) ?? 0) + n);
            }
        }
        return out;
    }

    list(): void {
        if (!this.onReply) return;
        const everyone = this.survivors();
        const members: ColonyMember[] = everyone.map(p => {
            const m = this.member(p.username);
            const run = AutoPlay.summary(p);
            const plan = m.build !== null ? Build.get(m.build) : undefined;
            const own = (!!m.job && AutoPlay.resumeId(p) === m.job) || !!plan;
            const prio: Record<string, number> = {};
            for (const w of WORK) prio[w] = this.priorityOf(p.username, w);
            return {
                name: p.username,
                display: toDisplayName(p.username),
                auto: this.auto.get(p.username) !== false,
                manual: m.manual,
                controlled: isClientConnected(p),
                doing: plan ? `Building a ${plan.kind.name.toLowerCase()} (${Math.round((plan.work / plan.kind.ticks) * 100)}%)` : (run?.script ?? null),
                own,
                work: own ? m.jobWork : null,
                idle: run || plan || m.manual ? null : m.idle || shortReason(AutoPlay.lastReason(p) ?? '') || null,
                prio,
                food: Math.round(m.needs.food),
                rest: Math.round(m.needs.rest),
                mood: Math.round(m.needs.mood),
                moodWord: moodWord(m.needs.mood),
                moodBits: moodBits(p, m.needs),
                state: m.needs.state,
                inBed: m.needs.inBed,
                ate: m.needs.ate
            };
        });
        const stock = this.stock(everyone);
        const items: { id: number; name: string; count: number }[] = [];
        for (const [id, count] of stock) {
            const type = ObjType.get(id);
            if (!type.name) continue;
            items.push({ id, name: type.name, count });
        }
        items.sort((a, b) => a.name.localeCompare(b.name));
        this.onReply({ kind: 'colony', members, work: WORK, stock: items, targets: Object.fromEntries(this.targets), hour: hourOfDay(), night: isNight(), build: Build.state() });
    }
}

export default new ColonyManager();
