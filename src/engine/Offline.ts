// Offline progress: a character that was running a bot script when the game was closed (or the phone put the
// tab to sleep) gets what it would have gathered or made in the meantime when the game comes back.
//
// How fast a script goes is learned while it runs (AutoPlay keeps a ledger per character: ticks run, xp per skill,
// the net change of every item in the bag, and health). That already counts the walks to the bank, the respawn waits
// and this character's levels, tools and spot. Time away is paid out from that ledger:
//   - at most MAX_AWAY_MS, at RATE of the live speed, so keeping the game open still pays a bit more
//   - only while the materials last: anything the script uses up (raw fish, ore, bait, runestones) comes out of
//     the bank and the bag, and the run ends when one runs out
//   - fights (and anything else that loses health) end when health would have dropped to the point the script stops at
//   - what was made goes into the bank (the shared one for a party); what doesn't fit is lost, like a full bank live
// The ledger and the time of the last save are kept in the save (Player.offline), so it works after the tab was closed.
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat, PlayerStatCut, PlayerStatMirrors } from '#/engine/entity/PlayerStat.js';
import { awayBonusMs } from '#/engine/Island.js';

export const MAX_AWAY_MS = 12 * 60 * 60 * 1000;
export const RATE = 0.7;
export const MIN_AWAY_MS = 60 * 1000; // shorter gaps are just a slow tick or a quick app switch
export const MIN_LEDGER_TICKS = 100; // a minute of running before the pace means anything
export const LEDGER_WINDOW = 6000; // the pace is the last hour or so of running
const TICK_MS = 600;
// the script stops a fight at 30% health (AutoPlay.checkStops); anything else at 50%
const FIGHT_STOP = 0.3;

// what a character's running script did, per tick of running (see the header)
export type Ledger = {
    id: string; // script id from the Tasks list
    name: string; // its name, for the card
    ticks: number;
    xp: Record<number, number>; // stat -> xp
    items: Record<number, number>; // obj -> net change (made > 0, used up < 0)
    hp: number; // net health change
    fight: boolean;
};

// kept in the save
export type OfflineSave = { run: string | null; ledger: Ledger | null };

export type AwayReport = {
    name: string; // safe name
    display: string;
    script: string;
    awayMs: number; // how long the character was gone
    workedMs: number; // how long the script would have kept going (capped, and cut short by running out)
    capped: boolean;
    stopped: string | null; // why it stopped early
    xp: { stat: number; skill: string; gained: number; from: number; to: number }[];
    made: { name: string; count: number }[];
    used: { name: string; count: number }[];
    lost: number; // made but the bank had no room
    tooShort?: boolean; // it hadn't run long enough (or got nothing done yet) to learn its pace
};

const SKILL_NAMES: Record<number, string> = {
    [PlayerStat.ATTACK]: 'Melee',
    [PlayerStat.DEFENCE]: 'Defence',
    [PlayerStat.RANGED]: 'Ranged',
    [PlayerStat.MAGIC]: 'Magic',
    [PlayerStat.COOKING]: 'Cooking',
    [PlayerStat.WOODCUTTING]: 'Woodcutting',
    [PlayerStat.FISHING]: 'Fishing',
    [PlayerStat.CRAFTING]: 'Crafting',
    [PlayerStat.SMITHING]: 'Smithing',
    [PlayerStat.MINING]: 'Mining',
    [PlayerStat.FARMING]: 'Farming',
    [PlayerStat.CARPENTRY]: 'Carpentry'
};
// merged stats follow their skill, cut ones earn nothing: only the skills you train are counted
export const COUNTED_STAT = (stat: number) => !PlayerStatCut.has(stat) && !PlayerStatMirrors.some(m => m[1] === stat);

export function newLedger(id: string, name: string, fight: boolean): Ledger {
    return { id, name, ticks: 0, xp: {}, items: {}, hp: 0, fight };
}

// keep the ledger to about the last LEDGER_WINDOW ticks, so the pace follows levels and better tools
export function trimLedger(l: Ledger): void {
    if (l.ticks <= LEDGER_WINDOW) return;
    const k = LEDGER_WINDOW / l.ticks;
    l.ticks = LEDGER_WINDOW;
    for (const key of Object.keys(l.xp)) l.xp[+key] *= k;
    for (const key of Object.keys(l.items)) l.items[+key] *= k;
    l.hp *= k;
}

export function parseOffline(json: string): OfflineSave | null {
    try {
        const v = JSON.parse(json);
        if (!v || typeof v !== 'object') return null;
        const l = v.ledger;
        const ledger: Ledger | null = l && typeof l.id === 'string' && Number.isFinite(l.ticks) && l.xp && l.items ? { id: l.id, name: String(l.name ?? l.id), ticks: +l.ticks, xp: l.xp, items: l.items, hp: +l.hp || 0, fight: !!l.fight } : null;
        return { run: typeof v.run === 'string' ? v.run : null, ledger };
    } catch {
        return null;
    }
}

export function formatAway(ms: number): string {
    const min = Math.round(ms / 60000);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
}

function invTotal(inv: { items: ({ id: number; count: number } | null)[] } | null | undefined, obj: number): number {
    if (!inv) return 0;
    let n = 0;
    for (const item of inv.items) if (item && item.id === obj) n += item.count;
    return n;
}

function itemName(obj: number): string {
    return ObjType.get(obj).name ?? 'item';
}

// Pay out awayMs of the character's running script. Changes the player (xp, bank, bag, health) and says what happened.
// Returns null when there's nothing worth a card (a short gap, or no script was running).
export function catchUp(player: Player, awayMs: number, display: string): AwayReport | null {
    const l = player.offlineLedger;
    if (!l || !(awayMs >= MIN_AWAY_MS)) return null;
    const maxMs = MAX_AWAY_MS + awayBonusMs(player.island); // camp stores (Island.ts) keep it going longer
    const report: AwayReport = { name: player.username, display, script: l.name, awayMs, workedMs: 0, capped: awayMs > maxMs, stopped: null, xp: [], made: [], used: [], lost: 0 };
    // too new to know its pace, or nothing came of it yet (still walking over, say): nothing to pay out
    if (l.ticks < MIN_LEDGER_TICKS || !Object.values(l.xp).some(x => x > 0)) {
        report.tooShort = true;
        return report;
    }

    const creditMs = Math.min(awayMs, maxMs);
    const work = (creditMs / TICK_MS) * RATE; // ticks of running at live speed
    const r = work / l.ticks;
    let f = 1; // share of the time it could keep going

    // materials: what it uses up has to be in the bank or the bag
    const bankId = InvType.getId('bank');
    const bank = bankId === -1 ? null : player.getInventory(bankId);
    const bag = player.getInventory(InvType.INV);
    for (const [key, net] of Object.entries(l.items)) {
        if (net >= 0) continue;
        const obj = +key;
        const need = -net * r;
        const have = invTotal(bank, obj) + invTotal(bag, obj);
        if (have < need && have / need < f) {
            f = have / need;
            report.stopped = `ran out of ${itemName(obj).toLowerCase()}`;
        }
    }

    // health: losing more than it heals ends the run where the script would have stopped
    const hpMax = player.baseLevels[PlayerStat.HITPOINTS];
    const hpStop = Math.floor(hpMax * (l.fight ? FIGHT_STOP : 0.5)) + 1;
    let hpLoss = 0;
    if (l.hp < 0) {
        const perTick = -l.hp / l.ticks;
        const room = Math.max(0, player.levels[PlayerStat.HITPOINTS] - hpStop);
        const lasts = room / perTick;
        if (lasts < work * f) {
            f = lasts / work;
            report.stopped = 'health ran low';
        }
        hpLoss = Math.min(room, Math.round(perTick * work * f));
    }
    f = Math.max(0, Math.min(1, f));
    report.workedMs = creditMs * f;

    // used up: out of the bank first, then the bag
    for (const [key, net] of Object.entries(l.items)) {
        if (net >= 0) continue;
        const obj = +key;
        let n = Math.min(invTotal(bank, obj) + invTotal(bag, obj), Math.ceil(-net * r * f - 1e-9));
        if (n <= 0) continue;
        report.used.push({ name: itemName(obj), count: n });
        const fromBank = Math.min(n, invTotal(bank, obj));
        if (fromBank > 0) player.invDel(bankId, obj, fromBank);
        n -= fromBank;
        if (n > 0) player.invDel(InvType.INV, obj, n);
    }

    // made: into the bank (notes as the real item), the bag if there is no bank
    for (const [key, net] of Object.entries(l.items)) {
        if (net <= 0) continue;
        const n = Math.floor(net * r * f);
        if (n <= 0) continue;
        const type = ObjType.get(+key);
        const obj = type.certtemplate !== -1 && type.certlink !== -1 ? type.certlink : +key;
        const added = player.invAdd(bank ? bankId : InvType.INV, obj, n, false);
        report.lost += n - added;
        if (added > 0) report.made.push({ name: itemName(obj), count: added });
    }
    if (report.lost > 0 && !report.stopped) report.stopped = 'the bank filled up';

    // xp, through the normal route so levels, merged skills and combat level all follow
    for (const [key, xp] of Object.entries(l.xp)) {
        const stat = +key;
        const gain = Math.floor(xp * r * f);
        if (gain <= 0 || !COUNTED_STAT(stat)) continue;
        const from = player.baseLevels[stat];
        player.addXp(stat, gain, false);
        report.xp.push({ stat, skill: SKILL_NAMES[stat] ?? 'Skill', gained: Math.floor(gain / 10), from, to: player.baseLevels[stat] });
    }
    if (hpLoss > 0) player.levels[PlayerStat.HITPOINTS] = Math.max(1, player.levels[PlayerStat.HITPOINTS] - hpLoss);

    report.xp.sort((a, b) => b.gained - a.gained);
    report.made.sort((a, b) => b.count - a.count);
    report.used.sort((a, b) => b.count - a.count);
    return report;
}
