// Checks offline progress (src/engine/Offline.ts) in a headless world: runs a few one-tap scripts for some minutes,
// checks the pace survives a save and load, then pays out time away and prints what the "While you were away" card says.
// Usage: NODE_PROFILE=offline NODE_IDLE_LOGOUT=false NODE_PRODUCTION=true npx tsx tools/offline/OfflineCheck.ts [minutes]
// World first: the engine's classes must load before AutoPlay and Party
import World from '#/engine/World.js';
import InvType from '#/cache/config/InvType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import AutoPlay from '#/engine/AutoPlay.js';
import { catchUp, formatAway } from '#/engine/Offline.js';
import Party from '#/engine/Party.js';
import { getExpByLevel } from '#/engine/entity/Player.js';
import { PlayerLoading } from '#/engine/entity/PlayerLoading.js';
import { PlayerStatMap, PlayerStatMirrors } from '#/engine/entity/PlayerStat.js';
import Packet from '#/io/Packet.js';

void Party;
const w = World as any;
const minutes = Number(process.argv[2] ?? 6);
const S: Record<string, number> = Object.fromEntries(PlayerStatMap);

type Case = { name: string; script: string; levels: Record<string, number>; inv?: [string, number][]; bank?: [string, number][]; worn?: string[]; away: number; near?: string; fight?: string };
const H = 3600_000;
const cases: Case[] = [
    { name: 'Chop trees, away 3h', script: 'Woodcutting:Tree:1', levels: { WOODCUTTING: 1 }, inv: [['bronze_axe', 1]], away: 3 * H },
    { name: 'Chop trees, away 20h (capped)', script: 'Woodcutting:Tree:1', levels: { WOODCUTTING: 1 }, inv: [['bronze_axe', 1]], away: 20 * H },
    { name: 'Cook shrimps, 300 in the bank, away 3h', script: 'Cooking:raw_shrimp', levels: { COOKING: 1 }, bank: [['raw_shrimp', 300]], away: 3 * H },
    { name: 'Fight goblins at low level, away 3h', script: 'Fight:Goblin', levels: { ATTACK: 5, DEFENCE: 1 }, away: 3 * H, fight: 'Goblin' }
];

function setLevel(p: any, stat: number, level: number) {
    p.stats[stat] = getExpByLevel(level);
    p.baseLevels[stat] = level;
    p.levels[stat] = level;
}

function reset(p: any, c: Case, home: { x: number; z: number; level: number }) {
    for (let s = 0; s < p.stats.length; s++) setLevel(p, s, 1);
    for (const [k, v] of Object.entries(c.levels)) setLevel(p, S[k], v);
    p.syncMergedStats(true);
    for (const [, mirror] of PlayerStatMirrors) p.levels[mirror] = p.baseLevels[mirror];
    for (const inv of [InvType.INV, InvType.WORN, InvType.getId('bank')]) p.invClear(inv);
    for (const [o, n] of c.inv ?? []) p.invAdd(InvType.INV, ObjType.getId(o), n);
    for (const [o, n] of c.bank ?? []) p.invAdd(InvType.getId('bank'), ObjType.getId(o), n);
    p.offlineLedger = null;
    p.offlineRun = null;
    p.teleJump(home.x, home.z, home.level);
}

async function ticks(n: number) {
    const end = World.currentTick + n;
    while (World.currentTick < end) await new Promise(r => setTimeout(r, 20));
}

await World.start(false, false);
w.tickRate = 0;
w.nextTick = Date.now();
w.cycle();
await new Promise(r => setTimeout(r, 2500));
World.loginHeadless('offsim');
let p: any = null;
for (let i = 0; i < 400 && !p; i++) {
    await new Promise(r => setTimeout(r, 50));
    p = w.getPlayerByUsername('offsim');
}
if (!p) throw new Error('no player');
await ticks(10);
const home = { x: p.x, z: p.z, level: p.level };
let failed = 0;

for (const c of cases) {
    AutoPlay.stop(p, 'next case');
    await ticks(2);
    reset(p, c, home);
    await ticks(3);
    if (c.near) {
        const loc = (AutoPlay as any).findStation(p, c.near);
        if (loc) p.teleJump(loc.x + 1, loc.z + 1, p.level);
        await ticks(3);
    }
    if (c.fight) {
        let best: any = null;
        for (const npc of World.npcs) {
            if (!npc.isActive || npc.level !== p.level || NpcType.get(npc.type).name !== c.fight) continue;
            const d = Math.abs(npc.x - home.x) + Math.abs(npc.z - home.z);
            if (!best || d < best.d) best = { npc, d };
        }
        if (best) p.teleJump(best.npc.x + 1, best.npc.z, p.level);
        await ticks(3);
    }
    if (!AutoPlay.startScript(p, c.script)) {
        console.log(`FAIL ${c.name}: script didn't start (${AutoPlay.lastReason(p)})`);
        failed++;
        continue;
    }
    for (let t = 0; t < Math.round((minutes * 60) / 0.6); t += 50) {
        await ticks(50);
        if (process.env.TRACE) console.log('TRACE', p.x, p.z, JSON.stringify(AutoPlay.summary(p)), (AutoPlay as any).sessions.get(p)?.note);
    }
    if (!AutoPlay.isRunning(p)) console.log(`  (stopped live: ${AutoPlay.lastReason(p)})`);

    // the pace survives a save and load
    const saved = p.save();
    const loaded = PlayerLoading.load('offsim', new Packet(Uint8Array.from(saved)), null);
    const l = p.offlineLedger;
    const ok = loaded.offlineLedger?.id === l?.id && Math.abs((loaded.offlineLedger?.ticks ?? 0) - (l?.ticks ?? 0)) < 1 && loaded.offlineSavedAt > Date.now() - 60_000;
    if (!ok) failed++;
    console.log(`\n${c.name}\n  save round trip: ${ok ? 'ok' : 'FAILED'} (${saved.length} bytes, run=${loaded.offlineRun}, ledger ${l?.ticks} ticks)`);
    console.log(
        `  pace per hour live: ${Object.entries(l?.xp ?? {})
            .map(([s, x]) => `stat${s} ${Math.round(((x as number) / 10 / l.ticks) * 6000)} xp`)
            .join(', ')} | items ${Object.entries(l?.items ?? {})
            .map(([o, n]) => `${ObjType.get(+o).name} ${Math.round(((n as number) / l.ticks) * 6000)}`)
            .join(', ')} | hp ${Math.round(((l?.hp ?? 0) / (l?.ticks || 1)) * 6000)}`
    );

    AutoPlay.stop(p, 'checking');
    p.offlineRun = l?.id ?? null;
    const bankBefore = (o: string) => p.invTotal(InvType.getId('bank'), ObjType.getId(o));
    const report = catchUp(p, c.away, 'Offsim');
    if (!report) {
        console.log('  no report');
        failed++;
        continue;
    }
    console.log(`  away ${formatAway(report.awayMs)}, worked ${formatAway(report.workedMs)}${report.capped ? ' (capped at 12h)' : ''}${report.stopped ? `, stopped: ${report.stopped}` : ''}${report.tooShort ? ' (too short to learn)' : ''}`);
    for (const x of report.xp) console.log(`  +${x.gained} ${x.skill} xp (level ${x.from} -> ${x.to})`);
    for (const m of report.made) console.log(`  made ${m.count} ${m.name}`);
    for (const u of report.used) console.log(`  used ${u.count} ${u.name}`);
    if (c.bank) for (const [o] of c.bank) console.log(`  ${o} left in bank: ${bankBefore(o)}`);
    console.log('  card json: ' + JSON.stringify(report));
}
// the tab was asleep: the world skips the missed ticks and pays out the time instead of racing through them
{
    const c = cases[0];
    AutoPlay.stop(p, 'next case');
    await ticks(2);
    reset(p, c, home);
    await ticks(3);
    AutoPlay.startScript(p, c.script);
    await ticks(Math.round((minutes * 60) / 0.6));
    const replies: any[] = [];
    Party.onReply = r => replies.push(r);
    const before = World.currentTick;
    w.tickRate = 600;
    w.nextTick = Date.now() - 2 * H;
    await new Promise(r => setTimeout(r, 3000)); // a few normal ticks after the jump
    w.tickRate = 0;
    w.nextTick = Date.now();
    const ran = World.currentTick - before;
    const away = replies.find(r => r.kind === 'away');
    const ok = !!away && ran < 50 && AutoPlay.isRunning(p);
    if (!ok) failed++;
    console.log(`\nAsleep 2h while chopping: ${ok ? 'ok' : 'FAILED'} (${ran} ticks ran, not ~12,000; still running: ${AutoPlay.isRunning(p)})`);
    if (away) console.log('  card json: ' + JSON.stringify(away.report));
}
console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
