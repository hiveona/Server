import CategoryType from '#/cache/config/CategoryType.js';
import LocType from '#/cache/config/LocType.js';
import VarPlayerType from '#/cache/config/VarPlayerType.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import Loc from '#/engine/entity/Loc.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

// Wenmoor campfires: standing near a lit fire warms you.
// - Warmth: 1 health back every 6 seconds (natural regen is 1 a minute).
// - Focus: +10% xp in gathering and making skills (not combat).
// - The phone HUD shows a fire chip with the minutes left, from varp wm_fire.
// Lighting and tending fires (adding logs) is RuneScript: data/src/scripts/skill_firemaking/scripts/campfire.rs2.

const RADIUS = 4; // tiles from the fire, in every direction
const CHECK_EVERY = 5; // ticks between "is there a fire near me" checks
const HEAL_EVERY = 10; // ticks between warmth heals
export const CAMPFIRE_XP_BONUS = 1.1;

const COMBAT = new Set<number>([PlayerStat.ATTACK, PlayerStat.STRENGTH, PlayerStat.DEFENCE, PlayerStat.HITPOINTS, PlayerStat.RANGED, PlayerStat.MAGIC, PlayerStat.PRAYER]);

type Warmth = { lastCheck: number; lastHeal: number; ticksLeft: number }; // ticksLeft: -1 = burns forever, 0 = no fire

const state = new WeakMap<Player, Warmth>();
let fireCategory = -2;
let fireVarp = -2;

function isFire(loc: Loc): boolean {
    if (fireCategory === -2) fireCategory = CategoryType.getId('cooking_fire');
    return fireCategory !== -1 && LocType.get(loc.type).category === fireCategory;
}

/** The fire near a tile that will burn longest: -1 = burns forever, 0 = none, otherwise ticks left. */
export function fireNear(x: number, z: number, level: number, radius: number = RADIUS): number {
    let best = 0;
    const seen = new Set<number>();
    for (let zx = (x - radius) >> 3; zx <= (x + radius) >> 3; zx++) {
        for (let zz = (z - radius) >> 3; zz <= (z + radius) >> 3; zz++) {
            const key = (zx << 16) | zz;
            if (seen.has(key)) continue;
            seen.add(key);
            const zone = World.gameMap.getZone(zx << 3, zz << 3, level);
            for (const loc of zone.getAllLocsSafe()) {
                if (Math.abs(loc.x - x) > radius || Math.abs(loc.z - z) > radius || !isFire(loc)) continue;
                const left = loc.lifecycle === EntityLifeCycle.DESPAWN && loc.lifecycleTick > 0 && loc.lifecycleTick < 100_000_000 ? loc.lifecycleTick : -1; // built fires (Build.ts) last for good
                if (left === -1) return -1;
                best = Math.max(best, left);
            }
        }
    }
    return best;
}

/** Once a tick for every player: notice fires nearby, heal, and keep the HUD chip up to date. */
export function campfireTick(player: Player): void {
    let w = state.get(player);
    if (!w) {
        w = { lastCheck: -CHECK_EVERY, lastHeal: World.currentTick, ticksLeft: 0 };
        state.set(player, w);
    }
    const now = World.currentTick;
    if (now - w.lastCheck >= CHECK_EVERY) {
        w.lastCheck = now;
        w.ticksLeft = fireNear(player.x, player.z, player.level);
        if (fireVarp === -2) fireVarp = VarPlayerType.getId('wm_fire');
        if (fireVarp !== -1) {
            const value = w.ticksLeft === 0 ? 0 : w.ticksLeft === -1 ? 1 : 1 + Math.ceil(w.ticksLeft / 100);
            if (player.vars[fireVarp] !== value) player.setVar(fireVarp, value);
        }
    }
    if (w.ticksLeft !== 0 && now - w.lastHeal >= HEAL_EVERY) {
        w.lastHeal = now;
        const hp = PlayerStat.HITPOINTS;
        if (player.levels[hp] < player.baseLevels[hp]) player.levels[hp]++;
    } else if (w.ticksLeft === 0) {
        w.lastHeal = now;
    }
}

/** xp after the campfire bonus: +10% in gathering and making skills while you are near a fire. */
export function campfireXp(player: Player, stat: number, xp: number): number {
    if (COMBAT.has(stat)) return xp;
    const w = state.get(player);
    if (!w || w.ticksLeft === 0) return xp;
    return Math.round(xp * CAMPFIRE_XP_BONUS);
}
