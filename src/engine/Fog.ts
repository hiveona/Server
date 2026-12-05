import { isClientConnected } from '#/engine/entity/NetworkPlayer.js';
import Island from '#/engine/Island.js';
import { AREA_GRID, AREAS, FOOTBRIDGE } from '#/engine/IslandData.js';
import World from '#/engine/World.js';
import { toDisplayName } from '#/util/JString.js';

// Locked areas on the maps (single-player web build). (This was a fog of war once; that was taken out
// in December 2026, and the whole island shows on the maps now.)
// Places behind an island project (the areas past Driftwood Cove, Saltwind islet until the footbridge is built)
// show greyed out on the maps with what it takes to open them, so you can see what you're working towards.
// Nobody can send a bot there until they open. This also tells the page where your characters are.
//
// The island's size comes from the page (web/worldmap/island.json, written by tools/worldgen), so it sends that
// when the game opens. Until then nothing is locked here: known() is true everywhere (Island.ts still blocks the gates).
//
// Page commands (worker message { type: 'fog', cmd }):
//   { type: 'load', originX, originZ, size }
// Replies (posted as { type: 'fog', reply }):
//   { kind: 'fog-all', locked, locks }  after a load and when a place opens
//       locked: per 2x2 cell (row 0 = south), the locked area's index in base 36 ('.' = open or sea);
//       locks: [{ i, name, label, x, z, next }] the locked areas (label: the project that opens it, next: it can be built now)
//   { kind: 'fog', party }  where everyone is, when that changes

export const FOG_CELL = 2; // tiles per cell, each way

// the island's areas (tools/worldgen: AREAS): all but the cove are locked until the project that opens them is
// built. Saltwind islet (the footbridge) is one more. Labels go at each area's heart (the islet's a little
// south, so it doesn't hide the islet).
const LOCKS: { area: number; name: string; label: string; at: number[] }[] = [
    ...AREAS.map((a, area) => ({ area, name: a.name, label: a.project ?? '', at: a.at })),
    { area: AREA_GRID.islet, name: 'Saltwind islet', label: 'Footbridge', at: [FOOTBRIDGE.islet[0], FOOTBRIDGE.islet[1] - 24] }
];

class FogManager {
    private originX = 0;
    private originZ = 0;
    private size = 0;
    private w = 0; // cells per row
    private lockOf: Int8Array | null = null; // area (LOCKS index) per cell, -1 for the sea
    private opened = ''; // which LOCKS are open, as last told to the page
    private lastParty = '';
    private commands: any[] = [];
    onReply: ((data: any) => void) | null = null;

    command(cmd: any): void {
        this.commands.push(cmd);
    }

    get loaded(): boolean {
        return this.lockOf !== null;
    }

    // can bots go to this tile? (false only inside an area that isn't open yet)
    known(x: number, z: number): boolean {
        const i = this.cellAt(x, z);
        return i === -1 || !this.locked(i);
    }

    // is this cell behind a project that isn't built yet?
    private locked(i: number): boolean {
        const l = this.lockOf?.[i] ?? -1;
        return l !== -1 && !Island.areaOpen(LOCKS[l].area);
    }

    private openKey(): string {
        return LOCKS.map(l => (Island.areaOpen(l.area) ? 1 : 0)).join('');
    }

    private cellAt(x: number, z: number): number {
        if (!this.lockOf) return -1;
        const lx = x - this.originX;
        const lz = z - this.originZ;
        if (lx < 0 || lz < 0 || lx >= this.size || lz >= this.size) return -1; // dungeons, other islands
        return Math.floor(lz / FOG_CELL) * this.w + Math.floor(lx / FOG_CELL);
    }

    tick(): void {
        for (const cmd of this.commands.splice(0)) {
            try {
                if (cmd?.type === 'load') this.load(cmd);
            } catch (err) {
                console.error(err);
            }
        }
        if (World.currentTick % 2 !== 0) return;
        // a project was built: its place isn't greyed out any more
        if (this.lockOf && this.openKey() !== this.opened) this.postAll();
        this.post();
    }

    private load(cmd: any): void {
        const size = Math.floor(Number(cmd.size));
        if (!(size > 0 && size <= 4096)) return;
        this.originX = Math.floor(Number(cmd.originX));
        this.originZ = Math.floor(Number(cmd.originZ));
        this.size = size;
        this.w = Math.ceil(size / FOG_CELL);
        this.buildLocks();
        this.postAll();
    }

    private postAll(): void {
        this.opened = this.openKey();
        // each cell's locked area as a base-36 character, '.' where it's open or sea
        let locked = '';
        for (let i = 0; i < this.lockOf!.length; i++) locked += this.locked(i) ? this.lockOf![i].toString(36) : '.';
        const locks = LOCKS.map((l, i) => ({ i, name: l.name, label: l.label, x: l.at[0], z: l.at[1], open: Island.areaOpen(l.area), next: !Island.areaOpen(l.area) && Island.areaOpen(AREAS[l.area]?.from ?? 1) }));
        this.onReply?.({ kind: 'fog-all', locked, locks: locks.filter(l => !l.open) });
    }

    // which area each cell is in (the island's own area grid, written by tools/worldgen)
    private buildLocks(): void {
        const lockOf = new Int8Array(this.w * this.w).fill(-1);
        const gw = AREA_GRID.size / AREA_GRID.cell;
        for (let cz = 0; cz < this.w; cz++)
            for (let cx = 0; cx < this.w; cx++) {
                const x = this.originX + cx * FOG_CELL - AREA_GRID.originX;
                const z = this.originZ + cz * FOG_CELL - AREA_GRID.originZ;
                if (x < 0 || z < 0 || x >= AREA_GRID.size || z >= AREA_GRID.size) continue;
                const c = AREA_GRID.cells[Math.floor(z / AREA_GRID.cell) * gw + Math.floor(x / AREA_GRID.cell)];
                if (c && c !== '.') lockOf[cz * this.w + cx] = parseInt(c, 36);
            }
        this.lockOf = lockOf;
    }

    // where everyone is, when that changed
    private post(): void {
        const party: { name: string; display: string; x: number; z: number; level: number; me: boolean }[] = [];
        for (const p of World.players) {
            if (p.isActive) party.push({ name: p.username, display: toDisplayName(p.username), x: p.x, z: p.z, level: p.level, me: isClientConnected(p) });
        }
        const key = JSON.stringify(party);
        if (key === this.lastParty) return;
        this.lastParty = key;
        this.onReply?.({ kind: 'fog', party });
    }
}

export default new FogManager();
