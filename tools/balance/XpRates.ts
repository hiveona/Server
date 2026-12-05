// Measures XP per hour for each skill by running the built-in auto-play scripts in a headless world.
// Usage: npx tsx tools/balance/XpRates.ts [filter] [minutes]
// Each case starts a fresh character at the given levels with the tools and supplies it needs
// (raw food, ore, logs in the bank), starts the one-tap script and runs the world as fast as it can.
import fs from 'fs';

import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import InvType from '#/cache/config/InvType.js';
import World from '#/engine/World.js';
import { isFlagged } from '#/engine/GameMap.js';
import { CollisionFlag } from '@2004scape/rsmod-pathfinder';
import AutoPlay from '#/engine/AutoPlay.js';
import Party from '#/engine/Party.js';
import { getExpByLevel } from '#/engine/entity/Player.js';
import { PlayerStatMap, PlayerStatMirrors, HITPOINTS_HEAD_START } from '#/engine/entity/PlayerStat.js';

void Party;
const w = World as any;
const filter = process.argv[2] && process.argv[2] !== 'all' ? new RegExp(process.argv[2], 'i') : null;
const minutes = Number(process.argv[3] ?? 60);
// 'bank' = the scripts walk to the bank as in the game; anything else = instant banking, to compare the skills themselves
const SHORTCUT_BANK = (process.argv[4] ?? 'instant') !== 'bank';

type Case = { name: string; script: string; stat: number; levels: Record<string, number>; worn?: string[]; inv?: [string, number][]; bank?: [string, number][]; near?: string; startAt?: [number, number] };

const S: Record<string, number> = Object.fromEntries(PlayerStatMap);
const cases: Case[] = [
    // gathering
    { name: 'Woodcutting 1, trees', script: 'Woodcutting:Tree:1', stat: S.WOODCUTTING, levels: { WOODCUTTING: 1 }, inv: [['bronze_axe', 1]] },
    { name: 'Woodcutting 30, willows', script: 'Woodcutting:Willow:1', stat: S.WOODCUTTING, levels: { WOODCUTTING: 30 }, inv: [['mithril_axe', 1]] },
    { name: 'Woodcutting 60, yews', script: 'Woodcutting:Yew:1', stat: S.WOODCUTTING, levels: { WOODCUTTING: 60, ATTACK: 50, DEFENCE: 50 }, inv: [['rune_axe', 1]] },
    { name: 'Woodcutting 1, trees by hand', script: 'Woodcutting:Tree:1', stat: S.WOODCUTTING, levels: { WOODCUTTING: 1 } },
    { name: 'Mining 1, copper', script: 'Mining:Copper rocks:1', stat: S.MINING, levels: { MINING: 1 }, inv: [['bronze_pickaxe', 1]] },
    { name: 'Mining 1, copper by hand', script: 'Mining:Copper rocks:1', stat: S.MINING, levels: { MINING: 1 } },
    { name: 'Mining 30, iron', script: 'Mining:Iron rocks:1', stat: S.MINING, levels: { MINING: 30 }, inv: [['mithril_pickaxe', 1]] },
    { name: 'Mining 30, coal', script: 'Mining:Coal rocks:1', stat: S.MINING, levels: { MINING: 30, ATTACK: 40, DEFENCE: 40 }, inv: [['mithril_pickaxe', 1]] },
    { name: 'Mining 60, mithril', script: 'Mining:Mithril rocks:1', stat: S.MINING, levels: { MINING: 60, ATTACK: 50, DEFENCE: 50 }, inv: [['rune_pickaxe', 1]] },
    { name: 'Mining 60, mithril at Stonering', script: 'Mining:Mithril rocks:1', stat: S.MINING, levels: { MINING: 60, ATTACK: 50, DEFENCE: 50 }, inv: [['rune_pickaxe', 1]], startAt: [1428, 2144] },
    { name: 'Mining 30, coal at Stonering', script: 'Mining:Coal rocks:1', stat: S.MINING, levels: { MINING: 30, ATTACK: 40, DEFENCE: 40 }, inv: [['mithril_pickaxe', 1]], startAt: [1428, 2144] },
    { name: 'Fishing 1, net', script: 'Fishing:Fishing spot (Net):1', stat: S.FISHING, levels: { FISHING: 1 }, inv: [['net', 1]] },
    { name: 'Fishing 1, net by hand', script: 'Fishing:Fishing spot (Net):1', stat: S.FISHING, levels: { FISHING: 1 }, startAt: [1464, 2017] },
    {
        name: 'Fishing 30, lure',
        script: 'Fishing:Fishing spot (Lure):1',
        stat: S.FISHING,
        levels: { FISHING: 30 },
        inv: [
            ['fly_fishing_rod', 1],
            ['feather', 5000]
        ]
    },
    { name: 'Fishing 40, cage', script: 'Fishing:Fishing spot (Cage):1', stat: S.FISHING, levels: { FISHING: 40 }, inv: [['lobster_pot', 1]] },
    { name: 'Fishing 60, harpoon', script: 'Fishing:Fishing spot (Harpoon):3', stat: S.FISHING, levels: { FISHING: 60, ATTACK: 50, DEFENCE: 50 }, inv: [['harpoon', 1]] },
    // processing
    { name: 'Cooking 1, shrimps', script: 'Cooking:raw_shrimp', stat: S.COOKING, levels: { COOKING: 1 }, bank: [['raw_shrimp', 5000]], near: 'range' },
    { name: 'Cooking 20, trout', script: 'Cooking:raw_trout', stat: S.COOKING, levels: { COOKING: 20 }, bank: [['raw_trout', 5000]], near: 'range' },
    { name: 'Cooking 40, lobster', script: 'Cooking:raw_lobster', stat: S.COOKING, levels: { COOKING: 40 }, bank: [['raw_lobster', 5000]], near: 'range' },
    { name: 'Cooking 60, swordfish', script: 'Cooking:raw_swordfish', stat: S.COOKING, levels: { COOKING: 60 }, bank: [['raw_swordfish', 5000]], near: 'range' },
    {
        name: 'Smithing 1, smelt bronze',
        script: 'Smelt:bronze_bar',
        stat: S.SMITHING,
        levels: { SMITHING: 1 },
        bank: [
            ['copper_ore', 5000],
            ['tin_ore', 5000]
        ],
        near: 'furnace'
    },
    {
        name: 'Smithing 30, smelt steel',
        script: 'Smelt:steel_bar',
        stat: S.SMITHING,
        levels: { SMITHING: 30 },
        bank: [
            ['iron_ore', 5000],
            ['coal', 10000]
        ],
        near: 'furnace'
    },
    { name: 'Smithing 30, smith iron', script: 'Smith:iron_bar', stat: S.SMITHING, levels: { SMITHING: 30 }, inv: [['hammer', 1]], bank: [['iron_bar', 5000]], near: 'anvil' },
    { name: 'Smithing 60, smith mithril', script: 'Smith:mithril_bar', stat: S.SMITHING, levels: { SMITHING: 60 }, inv: [['hammer', 1]], bank: [['mithril_bar', 5000]], near: 'anvil' },
    { name: 'Crafting 1, fletch logs', script: 'Fletch:logs', stat: S.CRAFTING, levels: { CRAFTING: 1 }, inv: [['knife', 1]], bank: [['logs', 5000]] },
    { name: 'Crafting 35, fletch willow', script: 'Fletch:willow_logs', stat: S.CRAFTING, levels: { CRAFTING: 35 }, inv: [['knife', 1]], bank: [['willow_logs', 5000]] },
    { name: 'Crafting 65, fletch yew', script: 'Fletch:yew_logs', stat: S.CRAFTING, levels: { CRAFTING: 65 }, inv: [['knife', 1]], bank: [['yew_logs', 5000]] },
    { name: 'Magic 30, bolt cows', script: 'Magic:Cow', stat: S.MAGIC, levels: { MAGIC: 30, DEFENCE: 30 }, inv: [['wm_rune_plain', 5000]] },
    {
        name: 'Magic 40, fireball goblins',
        script: 'Magic:Goblin',
        stat: S.MAGIC,
        levels: { MAGIC: 40, DEFENCE: 40 },
        inv: [
            ['wm_rune_ember', 5000],
            ['wm_rune_plain', 5000]
        ]
    },
    // combat
    { name: 'Melee 30, cows', script: 'Fight:Cow', stat: S.ATTACK, levels: { ATTACK: 30, DEFENCE: 30 }, worn: ['mithril_scimitar'] },
    { name: 'Melee 60, hill giants', script: 'Fight:Hill Giant', stat: S.ATTACK, levels: { ATTACK: 60, DEFENCE: 60 }, worn: ['rune_scimitar'] },
    { name: 'Melee 30, goblins', script: 'Fight:Goblin', stat: S.ATTACK, levels: { ATTACK: 30, DEFENCE: 30 }, worn: ['mithril_scimitar'] }
];

function setLevel(p: any, stat: number, level: number) {
    p.stats[stat] = getExpByLevel(level);
    p.baseLevels[stat] = level;
    p.levels[stat] = level;
}

function resetPlayer(p: any, c: Case, home: { x: number; z: number; level: number }) {
    for (let s = 0; s < p.stats.length; s++) setLevel(p, s, 1);
    for (const [k, v] of Object.entries(c.levels)) setLevel(p, S[k], v);
    for (const [trained, mirror, head] of PlayerStatMirrors) {
        const xp = p.stats[trained] + head;
        p.stats[mirror] = xp;
        let lvl = 1;
        while (lvl < 99 && getExpByLevel(lvl + 1) <= xp) lvl++;
        p.baseLevels[mirror] = lvl;
        p.levels[mirror] = lvl;
    }
    void HITPOINTS_HEAD_START;
    for (const inv of [InvType.INV, InvType.WORN, InvType.getId('bank')]) p.invClear(inv);
    for (const [o, n] of c.inv ?? []) p.invAdd(InvType.INV, ObjType.getId(o), n);
    for (const [o, n] of c.bank ?? []) p.invAdd(InvType.getId('bank'), ObjType.getId(o), n);
    for (const o of c.worn ?? []) {
        const id = ObjType.getId(o);
        p.invSet(InvType.WORN, id, 1, ObjType.get(id).wearpos);
    }
    p.teleJump(home.x, home.z, home.level);
}

function findFree(x: number, z: number, level: number): [number, number] | null {
    for (let r = 1; r <= 4; r++)
        for (let dx = -r; dx <= r; dx++)
            for (let dz = -r; dz <= r; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
                if (!isFlagged(x + dx, z + dz, level, CollisionFlag.WALK_BLOCKED)) return [x + dx, z + dz];
            }
    return null;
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
World.loginHeadless('xpsim');
let p: any = null;
for (let i = 0; i < 400 && !p; i++) {
    await new Promise(r => setTimeout(r, 50));
    p = w.getPlayerByUsername('xpsim');
}
if (!p) throw new Error('no player');
await ticks(10);
const home = { x: p.x, z: p.z, level: p.level };

const results: any[] = [];
for (const c of cases) {
    if (filter && !filter.test(c.name)) continue;
    AutoPlay.stop(p, 'next case');
    await ticks(2);
    resetPlayer(p, c, home);
    await ticks(3);
    const before = [...p.stats];
    const startTick = World.currentTick;
    if (c.near) {
        // the scripts sometimes can't find a way to a far station; start beside it, as a player standing there would
        const loc = (AutoPlay as any).findStation(p, c.near);
        if (loc) {
            const free = findFree(loc.x, loc.z, p.level);
            if (free) p.teleJump(free[0], free[1], p.level);
            await ticks(3);
        }
    }
    if (c.startAt) {
        const free = findFree(c.startAt[0], c.startAt[1], p.level);
        if (free) p.teleJump(free[0], free[1], p.level);
        await ticks(3);
    }
    const fight = /^(Fight|Magic):(.+)$/.exec(c.script);
    if (fight) {
        // start among the monsters, so the test measures fighting rather than the walk there
        let best: any = null;
        for (const npc of World.npcs) {
            if (!npc.isActive || npc.level !== p.level || NpcType.get(npc.type).name !== fight[2]) continue;
            const d = Math.abs(npc.x - home.x) + Math.abs(npc.z - home.z);
            if (!best || d < best.d) best = { npc, d };
        }
        const free = best ? findFree(best.npc.x, best.npc.z, p.level) : null;
        if (free) p.teleJump(free[0], free[1], p.level);
        await ticks(3);
    }
    const ok = AutoPlay.startScript(p, c.script);
    if (ok && !fight && !c.near) {
        // gathering: start at the spot the script picked, so the test measures the skill rather than the walk there
        await ticks(2);
        const sess = (AutoPlay as any).sessions.get(p);
        if (sess && Math.max(Math.abs(sess.homeX - p.x), Math.abs(sess.homeZ - p.z)) > 15) {
            const free = findFree(sess.homeX, sess.homeZ, p.level);
            if (free) p.teleJump(free[0], free[1], p.level);
        }
    }
    const n = Math.round((minutes * 60) / 0.6);
    let stoppedAt = -1;
    const inv = p.getInventory(InvType.INV);
    const keepIds = new Set((c.inv ?? []).map(([o]) => ObjType.getId(o)));
    const inputs = (c.bank ?? []).map(([o]) => ObjType.getId(o));
    let restarts = 0;
    while (World.currentTick < startTick + n) {
        await ticks(1);
        // keep health topped up so a passing monster doesn't end a skilling test
        if (c.stat !== S.ATTACK) p.levels[S.HITPOINTS] = p.baseLevels[S.HITPOINTS];
        if (SHORTCUT_BANK && inv) {
            // the bank is "next door": products leave the bag and supplies come back the moment they run low
            if (inputs.length) {
                if (inputs.some(id => p.invTotal(InvType.INV, id) === 0)) {
                    for (let i = 0; i < inv.capacity; i++) {
                        const it = inv.get(i);
                        if (it && !keepIds.has(it.id)) inv.delete(i);
                    }
                    // fill the bag in the ratio the bank stock has (steel: 1 iron ore to 2 coal)
                    const room = inv.capacity - keepIds.size;
                    const total = (c.bank ?? []).reduce((a, [, n]) => a + n, 0);
                    for (const [o, n] of c.bank ?? []) p.invAdd(InvType.INV, ObjType.getId(o), Math.max(1, Math.floor((room * n) / total)));
                }
            } else if (inv.freeSlotCount < 4) {
                for (let i = 0; i < inv.capacity; i++) {
                    const it = inv.get(i);
                    if (it && !keepIds.has(it.id)) inv.delete(i);
                }
            }
        }
        if (process.env.SIM_TRACE && World.currentTick % 25 === 0) console.log('TRACE', p.x, p.z, JSON.stringify(AutoPlay.summary(p)), (AutoPlay as any).sessions.get(p)?.note);
        if (!AutoPlay.isRunning(p)) {
            if (stoppedAt < 0) stoppedAt = World.currentTick - startTick;
            if (++restarts > 5 || !AutoPlay.startScript(p, c.script)) break;
        }
    }
    const elapsed = World.currentTick - startTick;
    const hours = (elapsed * 0.6) / 3600;
    const gained: Record<string, number> = {};
    for (let s = 0; s < p.stats.length; s++) {
        const g = (p.stats[s] - before[s]) / 10;
        if (g > 0) gained[Object.keys(S).find(k => S[k] === s) ?? String(s)] = g;
    }
    const main = (p.stats[c.stat] - before[c.stat]) / 10;
    const r = { case: c.name, started: ok, minutes: Math.round((elapsed * 0.6) / 6) / 10, stoppedEarly: stoppedAt >= 0 ? AutoPlay.lastReason(p) : null, restarts, xpPerHour: Math.round(main / hours), endLevel: p.baseLevels[c.stat], gained };
    results.push(r);
    console.log('RESULT ' + JSON.stringify(r));
}
fs.writeFileSync('tools/balance/xp-rates.json', JSON.stringify(results, null, 2));
process.exit(0);
