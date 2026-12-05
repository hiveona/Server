import LocType from '#/cache/config/LocType.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import Loc from '#/engine/entity/Loc.js';
import World from '#/engine/World.js';

// Automatic doors. Ordinary doors have no collision (blockwalk=no and no Open/Close option on their
// configs in data/src/scripts/doors/configs/doors.loc), so the player, bots and every party character
// path straight through them. To keep the classic look, a door swings open while someone is in its
// doorway (within a tile of the door, either side of the wall) and swings shut a
// tick after they've gone. Locked doors and the island's area gates are other locs and still block.

// closed door -> its open look (the same pair the old Open/Close scripts swapped between)
const PAIRS: [string, string][] = [['inaccastledoubledoorropen', 'desertdoor_animate']];

const OPEN_TICKS = 2; // how long a door stays open after the last tick someone was in the doorway
const REACH = 1; // tiles round the doorway that count as walking through it

// one step through a straight wall at each angle: west, north, east, south
const STEP: [number, number][] = [
    [-1, 0],
    [0, 1],
    [1, 0],
    [0, -1]
];

type Door = { closed: Loc; openType: number; open: Loc | null };

let doors: Door[] | null = null;

// find every automatic door on the island once (only map squares 20-25 x 30-35 exist)
function findDoors(): Door[] {
    const found: Door[] = [];
    const types = new Map<number, number>();
    for (const [closed, open] of PAIRS) {
        const c = LocType.getId(closed);
        const o = LocType.getId(open);
        if (c !== -1 && o !== -1) types.set(c, o);
    }
    if (types.size === 0) return found;
    for (let level = 0; level < 4; level++) {
        for (let x = 20 * 64; x < 26 * 64; x += 8) {
            for (let z = 30 * 64; z < 36 * 64; z += 8) {
                for (const loc of World.gameMap.getZone(x, z, level).getAllLocsUnsafe()) {
                    const openType = types.get(loc.type);
                    // straight walls only: that's every door the island generator places
                    if (openType !== undefined && loc.shape === 0 && loc.lifecycle === EntityLifeCycle.RESPAWN) {
                        found.push({ closed: loc, openType, open: null });
                    }
                }
            }
        }
    }
    return found;
}

function someoneInDoorway(door: Door): boolean {
    // a box round the door tile and the tile past the wall, REACH tiles out, so a diagonal approach counts too
    const { x, z, level, angle } = door.closed;
    const [dx, dz] = STEP[angle];
    const x0 = Math.min(x, x + dx) - REACH;
    const x1 = Math.max(x, x + dx) + REACH;
    const z0 = Math.min(z, z + dz) - REACH;
    const z1 = Math.max(z, z + dz) + REACH;
    const seen = new Set<number>();
    for (let zx = x0 >> 3; zx <= x1 >> 3; zx++) {
        for (let zz = z0 >> 3; zz <= z1 >> 3; zz++) {
            const zone = World.gameMap.getZone(zx << 3, zz << 3, level);
            if (seen.has(zone.index)) continue;
            seen.add(zone.index);
            for (const p of zone.getAllPlayersSafe()) if (p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1) return true;
            // npcs only while walking, so a shopkeeper standing by the door doesn't hold it open
            for (const n of zone.getAllNpcsSafe()) if (n.hasWaypoints() && n.x >= x0 && n.x <= x1 && n.z >= z0 && n.z <= z1) return true;
        }
    }
    return false;
}

function swingOpen(door: Door): void {
    const { x, z, level, angle, shape, width, length } = door.closed;
    const [dx, dz] = STEP[angle];
    World.removeLoc(door.closed, OPEN_TICKS);
    // same spot and turn as the old Open script: on the tile past the wall, a quarter turn round
    const open = new Loc(level, x + dx, z + dz, width, length, EntityLifeCycle.DESPAWN, door.openType, shape, (angle + 1) & 3);
    World.addLoc(open, OPEN_TICKS);
    door.open = open;
}

/** Once a tick, after everyone has moved: open doors people are walking through, keep them open while they're there. */
export function doorsTick(): void {
    doors ??= findDoors();
    for (const door of doors) {
        if (!someoneInDoorway(door)) continue; // left alone, an open door shuts itself when its time runs out
        if (door.closed.isActive) {
            swingOpen(door);
        } else if (door.open?.isActive) {
            // still in the doorway: hold it open (the closed door comes back at the same moment the open one goes)
            door.closed.setLifeCycle(OPEN_TICKS);
            door.open.setLifeCycle(OPEN_TICKS);
        }
    }
}
