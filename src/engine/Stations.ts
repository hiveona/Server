import DbRowType from '#/cache/config/DbRowType.js';
import DbTableType from '#/cache/config/DbTableType.js';
import InvType from '#/cache/config/InvType.js';
import LocType from '#/cache/config/LocType.js';
import ObjType from '#/cache/config/ObjType.js';
import { ParamHelper } from '#/cache/config/ParamHelper.js';
import ParamType from '#/cache/config/ParamType.js';
import StructType from '#/cache/config/StructType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import Loc from '#/engine/entity/Loc.js';
import { isClientConnected } from '#/engine/entity/NetworkPlayer.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import { allActivities } from '#/engine/AutoPlayKnowledge.js';
import { allRecipes, isStation } from '#/engine/AutoPlayRecipes.js';
import ScriptProvider from '#/engine/script/ScriptProvider.js';
import ScriptRunner from '#/engine/script/ScriptRunner.js';
import ServerTriggerType from '#/engine/script/ServerTriggerType.js';
import World from '#/engine/World.js';

// Crafting stations on tap (single-player web build). Tapping a furnace, anvil, spinning wheel, potter's wheel,
// clay kiln or fire walks there (the loc's op1) and, with no script for that op, Player.defaultOp hands it here:
// the page gets a menu of everything the station makes, greyed out where a level, a tool or materials are missing.
// Picking a row makes 1 or as many as the bag allows by running the skill's own script each time (the same one
// "use item on station" runs), so levels, xp and messages stay the game's. Walking away or tapping something else
// stops it.
//
// Page commands (worker message { type: 'station', cmd }):
//   { type: 'make', id, count }   count: a number, or 0 for as many as you can
//   { type: 'close' }
// Replies: { kind: 'menu', title, rows: Row[] } while a menu is open, { kind: 'close' } when it goes away.

type Kind = 'furnace' | 'anvil' | 'spinning' | 'wheel' | 'kiln' | 'fire';
type Input = { obj: number; count: number };
type Def = {
    id: string;
    group?: string; // a heading over the rows (the anvil's metals)
    name: string;
    product: number; // the icon
    amount?: number; // made per action, when more than one
    skill: string;
    stat: number; // the stat the script checks
    level: number;
    inputs: Input[]; // used up by one action
    tool: number; // kept in the bag, or -1
    run: (player: Player, loc: Loc) => boolean; // one action; false when there's no script for it
    once?: boolean; // not repeated (tending a fire)
};
type Job = { player: Player; loc: Loc; def: Def; left: number; before: number; idle: number };

const obj = (name: string) => ObjType.getId(name);
const param = (name: string) => ParamType.getId(name);
const structOf = (o: number, p: string): StructType | null => {
    const id = o === -1 || param(p) === -1 ? -1 : ParamHelper.getIntParam(param(p), ObjType.get(o), -1);
    return id === -1 ? null : StructType.get(id);
};
const sInt = (st: StructType | null, p: string, fallback: number) => (st && param(p) !== -1 ? ParamHelper.getIntParam(param(p), st, fallback) : fallback);
const name = (o: number) => ObjType.get(o).name ?? 'item';
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function kindOf(type: LocType): Kind | null {
    if (isStation('furnace', type)) return 'furnace';
    if (isStation('anvil', type)) return 'anvil';
    if (type.debugname === 'spinning_wheel') return 'spinning';
    if (type.debugname === 'potters_wheel') return 'wheel';
    if (type.debugname === 'pottery_oven') return 'kiln';
    if (isStation('range', type)) return 'fire';
    return null;
}

const TITLE: Record<Kind, string> = { furnace: 'Furnace', anvil: 'Anvil', spinning: 'Spinning wheel', wheel: "Potter's wheel", kiln: 'Clay kiln', fire: 'Campfire' };

function total(player: Player, o: number): number {
    const inv = player.getInventory(InvType.INV);
    let n = 0;
    for (const item of inv?.items ?? []) if (item?.id === o) n += item.count;
    return n;
}

function slotOf(player: Player, o: number): number {
    return player.getInventory(InvType.INV)?.items.findIndex(i => i?.id === o) ?? -1;
}

// "use the item on the station", the way a tap with the item selected would
function useOn(use: number) {
    return (player: Player, loc: Loc): boolean => {
        const type = LocType.get(loc.type);
        const script = ScriptProvider.getByTrigger(ServerTriggerType.OPLOCU, type.id, type.category);
        if (!script) return false;
        player.lastUseItem = use;
        player.lastUseSlot = slotOf(player, use);
        player.executeScript(ScriptRunner.init(script, player, loc), true);
        return true;
    };
}

// jump straight to a skill script's label, past its own "what would you like to make?"
function label(script: string, ...args: number[]) {
    return (player: Player, loc: Loc): boolean => {
        const s = ScriptProvider.getByName(`[label,${script}]`);
        if (!s) return false;
        player.executeScript(ScriptRunner.init(s, player, loc, args), true);
        return true;
    };
}

let defs: Record<Kind, Def[]> | null = null;

function allDefs(): Record<Kind, Def[]> {
    if (defs) return defs;
    const out: Record<Kind, Def[]> = { furnace: [], anvil: [], spinning: [], wheel: [], kiln: [], fire: [] };
    // the same list (and cache) auto-play uses: cooking, smelting, ember runestones
    const fish = allActivities()
        .filter(a => a.skill === 'Fishing')
        .flatMap(a => a.products);
    const coal = obj('coal');
    for (const r of allRecipes(fish)) {
        if (r.station !== 'range' && r.station !== 'furnace') continue;
        // iron with 2 coal in the bag comes out as steel; coal on the furnace always means steel
        const use = r.id === 'Smelt:steel_bar' && coal !== -1 ? coal : r.use;
        out[r.station === 'range' ? 'fire' : 'furnace'].push({
            id: r.id,
            name: r.name.replace(/^Cook /, '').replace(/^Smelt (.*) bars$/, (_, m) => `${m[0].toUpperCase()}${m.slice(1)} bar`),
            product: r.products[0],
            skill: r.skill,
            stat: r.stat,
            level: r.level,
            inputs: r.inputs,
            tool: r.tool,
            run: useOn(use)
        });
    }
    for (const d of out.fire) d.name = cap(d.name);
    out.furnace.sort((a, b) => (a.skill === b.skill ? 0 : a.skill === 'Smithing' ? -1 : 1) || a.level - b.level);
    out.fire.sort((a, b) => a.level - b.level);

    // the anvil: every piece, by metal, one at a time (the script's count; we repeat it)
    const smithing = DbTableType.getId('smithing');
    const hammer = obj('hammer');
    if (smithing !== -1) {
        const t = DbTableType.get(smithing);
        const col = (n: string) => t.columnNames.indexOf(n);
        const f = (row: DbRowType, c: number) => (c === -1 ? undefined : row.columnValues[c]?.[0]) as number | undefined;
        const [cIf, cProduct, cAmount, cLevel, cBar, cBars] = ['ifproduct', 'product', 'product_amount', 'levelrequired', 'bar', 'bar_amount'].map(col);
        for (const row of DbRowType.getInTable(smithing)) {
            const ifproduct = f(row, cIf);
            const bar = f(row, cBar);
            if (ifproduct === undefined || bar === undefined) continue;
            if (/dart|wire|nail|stud|bowl/i.test(ObjType.get(ifproduct).debugname ?? '')) continue;
            const product = f(row, cProduct) ?? ifproduct;
            const bars = f(row, cBars) ?? 1;
            out.anvil.push({
                id: `Smith:${ObjType.get(ifproduct).debugname}`,
                group: name(bar).replace(/ bar$/i, ''),
                name: cap(name(product).replace(/^(bronze|iron|steel|mithril|adamant|rune) /i, '')),
                product,
                amount: f(row, cAmount) ?? 1,
                skill: 'Smithing',
                stat: PlayerStat.SMITHING,
                level: f(row, cLevel) ?? 1,
                inputs: [{ obj: bar, count: bars }],
                tool: hammer,
                run: label('attempt_smithing', ifproduct, 1)
            });
        }
    }

    // the spinning wheel: wool and flax
    for (const raw of ['wool', 'flax']) {
        const o = obj(raw);
        const st = structOf(o, 'crafting_spinning_struct');
        const product = sInt(st, 'product', -1);
        if (product === -1) continue;
        out.spinning.push({ id: `Spin:${raw}`, name: name(product), product, skill: 'Crafting', stat: PlayerStat.CRAFTING, level: sInt(st, 'levelrequire', 1), inputs: [{ obj: o, count: 1 }], tool: -1, run: useOn(o) });
    }

    // the potter's wheel shapes soft clay; the kiln fires what it made
    const soft = obj('softclay');
    for (const raw of ['pot_unfired', 'piedish_unfired', 'bowl_unfired']) {
        const o = obj(raw);
        const st = structOf(o, 'crafting_pottery_struct');
        if (!st || soft === -1) continue;
        const fired = sInt(st, 'product', -1);
        out.wheel.push({ id: `Shape:${raw}`, name: name(o), product: o, skill: 'Crafting', stat: PlayerStat.CRAFTING, level: sInt(st, 'levelrequire', 1), inputs: [{ obj: soft, count: 1 }], tool: -1, run: label('craft_pottery', o) });
        if (fired !== -1) out.kiln.push({ id: `Fire:${raw}`, name: name(fired), product: fired, skill: 'Crafting', stat: PlayerStat.CRAFTING, level: 1, inputs: [{ obj: o, count: 1 }], tool: -1, run: useOn(o) });
    }

    // the fire: tending it heads the list (it's the fire's other op)
    out.fire.unshift({
        id: 'Tend',
        name: 'Tend the fire',
        product: obj('logs'),
        skill: 'Burns the logs you carry',
        stat: -1,
        level: 1,
        inputs: [],
        tool: -1,
        once: true,
        run: (player, loc) => {
            const type = LocType.get(loc.type);
            const script = ScriptProvider.getByTrigger(ServerTriggerType.OPLOC2, type.id, type.category);
            if (!script) return false;
            player.executeScript(ScriptRunner.init(script, player, loc), true);
            return true;
        }
    });

    defs = out;
    return out;
}

class StationsManager {
    onReply: ((data: any) => void) | null = null;
    private commands: any[] = [];
    private open: { player: Player; loc: Loc; kind: Kind; sent: string } | null = null;
    private job: Job | null = null;

    command(cmd: any): void {
        this.commands.push(cmd);
    }

    // Player.defaultOp: op1 on a loc with no script. True when it was a station (the menu opens).
    tap(player: Player, loc: Loc): boolean {
        // a building plot at the hearth camp: show the camp builds (Island > Camp)
        if (LocType.get(loc.type).debugname?.startsWith('wm_plot_')) {
            if (isClientConnected(player)) this.onReply?.({ kind: 'build', id: LocType.get(loc.type).debugname!.slice(8) });
            return true;
        }
        const kind = kindOf(LocType.get(loc.type));
        if (!kind) return false;
        if (!isClientConnected(player)) return true; // a party member on its own: nothing to show
        this.stopJob();
        this.open = { player, loc, kind, sent: '' };
        player.faceSquare(loc.x + (loc.width >> 1), loc.z + (loc.length >> 1));
        this.send();
        return true;
    }

    tick(): void {
        const cmds = this.commands;
        this.commands = [];
        for (const cmd of cmds) this.run(cmd);
        const o = this.open;
        if (o) {
            // the menu goes away when you walk off, or the character changes
            if (!isClientConnected(o.player) || !o.loc.isValid() || CoordGrid.distanceTo(o.player, o.loc) > 2 || o.player.hasWaypoints()) this.close();
            else if (World.currentTick % 2 === 0) this.send(); // keep the counts fresh
        }
        this.work();
    }

    private run(cmd: any): void {
        if (!cmd || typeof cmd !== 'object') return;
        if (cmd.type === 'close') this.close();
        if (cmd.type === 'make' && this.open) {
            const { player, loc, kind } = this.open;
            const def = allDefs()[kind].find(d => d.id === cmd.id);
            if (!def) return;
            this.close();
            const count = Number(cmd.count) > 0 ? Number(cmd.count) : Infinity;
            this.job = { player, loc, def, left: def.once ? 1 : count, before: -1, idle: 0 };
        }
    }

    // one action whenever the character is free, until done, out of materials, or doing something else
    private work(): void {
        const j = this.job;
        if (!j) return;
        const p = j.player;
        if (!World.getPlayerByUsername(p.username) || !j.loc.isValid() || p.target || p.hasWaypoints() || CoordGrid.distanceTo(p, j.loc) > 2) {
            this.stopJob();
            return;
        }
        if (p.activeScript || p.delayed || p.containsModalInterface() || p.protect) return; // still working, or a level-up to read
        if (j.before !== -1) {
            // the last try changed nothing ("you need a hammer", a level message): stop rather than loop
            const now = j.def.inputs.length ? total(p, j.def.inputs[0].obj) : 0;
            if (now >= j.before) {
                this.stopJob();
                return;
            }
        }
        if (j.left <= 0 || !this.can(p, j.def).ok) {
            if (j.left > 0 && j.before !== -1) p.messageGame(`You have no more ${this.missing(p, j.def)}.`);
            this.stopJob();
            return;
        }
        j.before = j.def.inputs.length ? total(p, j.def.inputs[0].obj) : -1;
        j.left--;
        if (!j.def.run(p, j.loc)) {
            p.messageGame('Nothing interesting happens.');
            this.stopJob();
            return;
        }
        if (j.def.once) this.job = null;
    }

    private stopJob(): void {
        this.job = null;
    }

    private close(): void {
        if (!this.open) return;
        this.open = null;
        this.onReply?.({ kind: 'close' });
    }

    private missing(p: Player, d: Def): string {
        const short = d.inputs.find(i => total(p, i.obj) < i.count);
        return short ? name(short.obj).toLowerCase() : 'materials';
    }

    private can(p: Player, d: Def): { ok: boolean; why: string; max: number } {
        if (d.stat !== -1 && p.levels[d.stat] < d.level) return { ok: false, why: `Needs ${d.skill} ${d.level}`, max: 0 };
        if (d.tool !== -1 && total(p, d.tool) < 1) return { ok: false, why: `Needs a ${name(d.tool).toLowerCase()}`, max: 0 };
        let max = d.inputs.length ? Infinity : 1;
        for (const i of d.inputs) max = Math.min(max, Math.floor(total(p, i.obj) / i.count));
        if (max < 1) return { ok: false, why: `Needs ${this.missing(p, d)}`, max: 0 };
        return { ok: true, why: '', max };
    }

    private send(): void {
        const o = this.open;
        if (!o) return;
        const p = o.player;
        // a camp hearth burns for ever: nothing to tend
        const forever = !(o.loc.lifecycle === EntityLifeCycle.DESPAWN && o.loc.lifecycleTick > 0);
        const defs = allDefs()[o.kind].filter(d => !(d.id === 'Tend' && forever));
        const rows = defs.map(d => {
            const c = this.can(p, d);
            return {
                id: d.id,
                group: d.group ?? '',
                name: d.name,
                obj: d.product,
                amount: d.amount ?? 1,
                skill: d.skill,
                level: d.stat === -1 ? 0 : d.level,
                ok: c.ok,
                why: c.why,
                max: d.once ? 0 : c.max,
                inputs: d.inputs.map(i => ({ obj: i.obj, name: name(i.obj), count: i.count, have: total(p, i.obj) }))
            };
        });
        const reply = { kind: 'menu', title: TITLE[o.kind], rows };
        const key = JSON.stringify(reply);
        if (key === o.sent) return;
        o.sent = key;
        this.onReply?.(reply);
    }
}

const Stations = new StationsManager();
Player.onStationTap = (player, loc) => Stations.tap(player, loc);
export default Stations;
