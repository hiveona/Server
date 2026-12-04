// Long walks for auto-play: a breadth-first search over the collision map, so a walk across the island
// goes around lakes, cliffs and fences instead of walking into them in a straight line.
// The game's own path finder only looks about 25 tiles ahead, so the route is then walked in short legs.
import { CollisionType } from '@2004scape/rsmod-pathfinder';

import { canTravel } from '#/engine/GameMap.js';

export type RouteTile = { x: number; z: number };
export type Route = { path: RouteTile[]; reached: boolean };

const DIRS: [number, number][] = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1]
];

// path from (sx, sz) to (dx, dz), one tile per step. If the spot can't be reached (water, a locked
// building), the path ends at the reachable tile closest to it and `reached` is false.
export function findRoute(level: number, sx: number, sz: number, dx: number, dz: number, margin = 64): Route {
    const minX = Math.min(sx, dx) - margin;
    const minZ = Math.min(sz, dz) - margin;
    const w = Math.abs(sx - dx) + margin * 2 + 1;
    const h = Math.abs(sz - dz) + margin * 2 + 1;
    const prev = new Int32Array(w * h).fill(-1);
    const queue = new Int32Array(w * h);
    const index = (x: number, z: number) => (z - minZ) * w + (x - minX);
    const start = index(sx, sz);
    prev[start] = start;
    queue[0] = start;
    let head = 0;
    let tail = 1;
    let best = start;
    let bestDist = Math.max(Math.abs(sx - dx), Math.abs(sz - dz));
    while (head < tail) {
        const i = queue[head++];
        const x = (i % w) + minX;
        const z = Math.floor(i / w) + minZ;
        if (x === dx && z === dz) {
            best = i;
            bestDist = 0;
            break;
        }
        for (const [ox, oz] of DIRS) {
            const nx = x + ox;
            const nz = z + oz;
            if (nx < minX || nz < minZ || nx >= minX + w || nz >= minZ + h) continue;
            const n = index(nx, nz);
            if (prev[n] !== -1) continue;
            if (!canTravel(level, x, z, ox, oz, 1, 0, CollisionType.NORMAL)) continue;
            prev[n] = i;
            queue[tail++] = n;
            const d = Math.max(Math.abs(nx - dx), Math.abs(nz - dz));
            if (d < bestDist) {
                bestDist = d;
                best = n;
            }
        }
    }
    const path: RouteTile[] = [];
    for (let i = best; ; i = prev[i]) {
        path.push({ x: (i % w) + minX, z: Math.floor(i / w) + minZ });
        if (i === start) break;
    }
    path.reverse();
    return { path, reached: bestDist === 0 };
}
