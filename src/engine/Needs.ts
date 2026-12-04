// Survivor needs (RimWorld style): food, rest and mood, plus the island's day and night.
//
// - Day: 20 real minutes, from the real clock, so it keeps turning while the game is closed. Night is 21:00 to 05:00.
// - Food falls over about 12 minutes. Below 35 a survivor eats one cooked thing from their bag, or else from the
//   shared storage. At 0 they starve: a point of health every minute (never below 1) and a bad mood.
// - Rest falls over about 10 minutes awake. At night a tired survivor (rest under 80) walks to the nearest
//   campfire and sleeps until morning; one who's exhausted (under 10) sleeps wherever they are. Sleeping
//   by a fire is warm and quick; on the cold ground it's slower and they wake up grumpy.
// - Mood drifts toward what their life is like: fed, rested, warm, slept well. Under 15 they have a break and
//   sulk for 2 minutes, which clears their head a little.
// Colony.ts runs this once a tick per survivor and does what it asks (stop work, walk to the fire).
import CategoryType from '#/cache/config/CategoryType.js';
import InvType from '#/cache/config/InvType.js';
import LocType from '#/cache/config/LocType.js';
import ObjType from '#/cache/config/ObjType.js';
import VarPlayerType from '#/cache/config/VarPlayerType.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';
import Build from '#/engine/Build.js';

export const DAY_SECONDS = 20 * 60;
const FOOD_PER_TICK = 100 / 1200; // empty in 12 minutes
const REST_PER_TICK = 100 / 1000; // tired out in 10 minutes awake
const SLEEP_PER_TICK = 100 / 400; // fully rested in 4 minutes by a fire
const COLD_SLEEP = 0.6; // sleeping on the cold ground restores this much as fast
const MEAL = 45; // food from one cooked thing
const BREAK_TICKS = 200;

export type NeedState = 'awake' | 'to_bed' | 'sleeping' | 'break';
export type Needs = {
    food: number;
    rest: number;
    mood: number;
    state: NeedState;
    until: number; // break: tick it ends
    sleptCold: number; // tick they woke from a night on the ground (mood penalty for a day)
    sleptWarm: number;
    starveTick: number;
    ate: string | null; // what they ate last, for the card
    nightSleep: boolean; // went to bed at night: sleeps until morning
    inBed: boolean; // sleeping in a bed (Build.ts): as quick as by the fire, and a better night
    sleptBed: number;
    ateTable: number; // tick they last ate with a table nearby
};
export type MoodBit = { text: string; value: number };

/** The hour of the island day, 0 to 24 (fractional). */
let clockShift = 0; // ms added to the real clock (testing: the page's colony command { type: 'clock', hours })
export function shiftClock(hours: number): void {
    if (Number.isFinite(hours)) clockShift = hours * (DAY_SECONDS / 24) * 1000;
}
export function hourOfDay(now: number = Date.now() + clockShift): number {
    return (((now / 1000) % DAY_SECONDS) / DAY_SECONDS) * 24;
}
export function isNight(hour: number = hourOfDay()): boolean {
    return hour >= 21 || hour < 5;
}

let fireVarp = -2;
function warm(player: Player): boolean {
    if (fireVarp === -2) fireVarp = VarPlayerType.getId('wm_fire');
    return fireVarp !== -1 && player.vars[fireVarp] !== 0;
}

let fireCategory = -2;
/** The nearest campfire within reach, or null. */
export function nearestFire(player: Player, radius = 48): { x: number; z: number } | null {
    if (fireCategory === -2) fireCategory = CategoryType.getId('cooking_fire');
    if (fireCategory === -1) return null;
    let best: { x: number; z: number } | null = null;
    let bestD = Infinity;
    for (let zx = (player.x - radius) >> 3; zx <= (player.x + radius) >> 3; zx++) {
        for (let zz = (player.z - radius) >> 3; zz <= (player.z + radius) >> 3; zz++) {
            const zone = World.gameMap.getZone(zx << 3, zz << 3, player.level);
            for (const loc of zone.getAllLocsSafe()) {
                if (LocType.get(loc.type).category !== fireCategory) continue;
                const d = Math.max(Math.abs(loc.x - player.x), Math.abs(loc.z - player.z));
                if (d < bestD) {
                    bestD = d;
                    best = { x: loc.x, z: loc.z };
                }
            }
        }
    }
    return best;
}

export function freshNeeds(): Needs {
    return { food: 80, rest: 90, mood: 60, state: 'awake', until: 0, sleptCold: -1e9, sleptWarm: -1e9, starveTick: 0, ate: null, nightSleep: false, inBed: false, sleptBed: -1e9, ateTable: -1e9 };
}

/** Why they feel the way they do: the parts their mood drifts toward. */
export function moodBits(player: Player, n: Needs): MoodBit[] {
    const bits: MoodBit[] = [];
    if (n.food <= 0) bits.push({ text: 'Starving', value: -30 });
    else if (n.food < 25) bits.push({ text: 'Hungry', value: -12 });
    else if (n.food > 60) bits.push({ text: 'Well fed', value: 6 });
    if (n.rest < 10) bits.push({ text: 'Exhausted', value: -20 });
    else if (n.rest < 30) bits.push({ text: 'Tired', value: -8 });
    if (warm(player)) bits.push({ text: 'Warm by the fire', value: 10 });
    const now = World.currentTick;
    if (now - n.ateTable < 2000) bits.push({ text: 'Ate at a table', value: 4 });
    if (now - n.sleptBed < 2000) bits.push({ text: 'Slept in a bed', value: 10 });
    else if (now - n.sleptCold < 2000) bits.push({ text: 'Slept on the cold ground', value: -10 });
    else if (now - n.sleptWarm < 2000) bits.push({ text: 'Slept by the fire', value: 5 });
    const hp = player.levels[PlayerStat.HITPOINTS];
    const max = player.baseLevels[PlayerStat.HITPOINTS];
    if (max > 0 && hp * 2 < max) bits.push({ text: 'In pain', value: -10 });
    return bits;
}

export function moodWord(mood: number): string {
    return mood < 15 ? 'Breaking' : mood < 30 ? 'Stressed' : mood < 50 ? 'Uneasy' : mood < 70 ? 'Content' : 'Happy';
}

// eat one cooked thing: from the bag first, then the shared storage
function eat(player: Player, n: Needs): boolean {
    const bank = InvType.getId('bank');
    for (const inv of [player.getInventory(InvType.INV), bank === -1 ? null : player.getInventory(bank)]) {
        if (!inv) continue;
        for (const item of inv.items) {
            if (!item) continue;
            const type = ObjType.get(item.id);
            if (!type.iop?.some(op => op?.toLowerCase() === 'eat')) continue;
            inv.remove(item.id, 1);
            n.food = Math.min(100, n.food + MEAL);
            if (Build.nearest(player, 'table', 4)) n.ateTable = World.currentTick;
            n.ate = type.name ?? 'something';
            return true;
        }
    }
    return false;
}

/**
 * One tick of a survivor's needs. Returns what they should do now: 'sleep' (stop and go to bed), 'break'
 * (stop and sulk) or null (carry on).
 */
export function needsTick(player: Player, n: Needs, auto: boolean): 'sleep' | 'break' | null {
    const now = World.currentTick;
    const night = isNight();
    // food
    n.food = Math.max(0, n.food - FOOD_PER_TICK);
    if (n.food < 35 && now % 10 === 0) eat(player, n);
    if (n.food <= 0 && now - n.starveTick >= 100) {
        n.starveTick = now;
        const hp = PlayerStat.HITPOINTS;
        if (player.levels[hp] > 1) player.levels[hp]--;
    }
    // rest
    if (n.state === 'sleeping') {
        const isWarm = warm(player) || n.inBed;
        n.rest = Math.min(100, n.rest + SLEEP_PER_TICK * (isWarm ? 1 : COLD_SLEEP));
        if (n.nightSleep ? !night && n.rest > 60 : n.rest >= 100) {
            n.state = 'awake';
            if (n.inBed) n.sleptBed = now;
            else if (isWarm) n.sleptWarm = now;
            else n.sleptCold = now;
            player.messageGame(n.inBed ? 'You wake up in bed, well rested.' : isWarm ? 'You wake up by the fire, rested.' : 'You wake up stiff and cold.');
            n.inBed = false;
        }
    } else {
        n.rest = Math.max(0, n.rest - REST_PER_TICK);
    }
    // mood drifts toward what life is like
    if (now % 10 === 0) {
        const target = Math.max(0, Math.min(100, 55 + moodBits(player, n).reduce((a, b) => a + b.value, 0)));
        n.mood += Math.sign(target - n.mood) * Math.min(1, Math.abs(target - n.mood));
    }
    if (n.state === 'break') {
        if (now >= n.until) {
            n.state = 'awake';
            n.mood = Math.min(100, n.mood + 15);
        }
        return 'break';
    }
    if (!auto) return null; // in your control: no breaks, no bedtime (eating and tiredness still go on)
    if (n.mood < 15 && n.state === 'awake') {
        n.state = 'break';
        n.until = now + BREAK_TICKS;
        player.messageGame("You've had enough. You sit down and sulk for a while.");
        return 'break';
    }
    if (n.state === 'sleeping' || n.state === 'to_bed') return 'sleep';
    if (n.rest < 10 || (night && n.rest < 80)) {
        n.state = 'to_bed';
        n.nightSleep = night;
        return 'sleep';
    }
    return null;
}
