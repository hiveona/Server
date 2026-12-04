import LocType from '#/cache/config/LocType.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import Loc from '#/engine/entity/Loc.js';
import World from '#/engine/World.js';
import { RARE_SPOTS } from '#/engine/RareSpotsData.js';

// Rare spots on the wild island: a golden tree, an ancient oak and a gem rock each turn up at one of a
// handful of places (picked by tools/worldgen/Generate.ts, see RareSpotsData.ts), stay for a few minutes
// and then move on. Chopping or mining one out also ends it early. Every player hears when one appears.

const TICKS_PER_MINUTE = 100; // a tick is 0.6 s
const SPOTS: { kind: string; loc: string; size: number; stay: number; gap: number; news: string }[] = [
    { kind: 'golden_tree', loc: 'wm_golden_tree', size: 3, stay: 6, gap: 4, news: 'A golden tree has sprouted somewhere in the woods.' },
    { kind: 'ancient_oak', loc: 'wm_ancient_oak', size: 3, stay: 8, gap: 3, news: 'An ancient oak has appeared in the meadows.' },
    { kind: 'gem_rock', loc: 'gemrock', size: 1, stay: 6, gap: 4, news: 'A gem rock has broken through the ground in the hills.' }
];

class RareSpotsManager {
    private current: Map<string, Loc> = new Map();
    private nextAt: Map<string, number> = new Map();

    tick(): void {
        if (World.currentTick % 10 !== 0) return;
        for (const s of SPOTS) {
            const places = RARE_SPOTS[s.kind];
            if (!places?.length) continue;
            const loc = this.current.get(s.kind);
            if (loc && loc.isActive) continue; // still standing (or still a stump)
            if (loc) {
                // it went: chopped out, mined out or timed out. Wait a while before the next one.
                this.current.delete(s.kind);
                this.nextAt.set(s.kind, World.currentTick + s.gap * TICKS_PER_MINUTE);
            }
            if (World.currentTick < (this.nextAt.get(s.kind) ?? 2 * TICKS_PER_MINUTE)) continue;
            this.spawn(s, places);
        }
    }

    private spawn(s: (typeof SPOTS)[number], places: [number, number][]): void {
        const type = LocType.getId(s.loc);
        if (type === -1) return;
        const [x, z] = places[Math.floor(Math.random() * places.length)];
        const loc = new Loc(0, x, z, s.size, s.size, EntityLifeCycle.DESPAWN, type, 10, Math.floor(Math.random() * 4));
        World.addLoc(loc, s.stay * TICKS_PER_MINUTE);
        this.current.set(s.kind, loc);
        for (const p of World.players) p.messageGame(s.news);
    }
}

export default new RareSpotsManager();
