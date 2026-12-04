import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import { isClientConnected } from '#/engine/entity/NetworkPlayer.js';
import Player from '#/engine/entity/Player.js';
import Island from '#/engine/Island.js';
import { FOOTBRIDGE } from '#/engine/IslandData.js';
import World from '#/engine/World.js';
import { toDisplayName } from '#/util/JString.js';

// Fog of war over the island (single-player web build).
// The map starts dark and clears in a circle around each of your characters as they walk; what one
// character has seen, all of them know. High ground shows more. Bot scripts only go to places that
// have been seen, so exploring opens up new spots for them. Uncovering most of a named region pays a
// small bonus.
//
// The island's shape comes from the page (web/worldmap/island.json, written by tools/worldgen), and the
// page keeps the revealed cells in localStorage, so it sends both when the game opens.
// Until then nothing is fogged: known() is true everywhere.
//
// Places behind an island project (Saltwind islet, until the footbridge is built) are not fogged like the rest:
// the page shows them greyed out with what it takes to open them, so you can see what you're working towards.
// Nobody can see into them (or send a bot there) until they open; then they're ordinary fog to explore.
//
// Page commands (worker message { type: 'fog', cmd }):
//   { type: 'load', originX, originZ, size, cell, areas, places, data, done, start }
//       data: base64 bit-packed revealed cells (row 0 = south), done: names of regions already charted,
//       start: { x, z, r } the camp to show on a brand new map
// Replies (posted as { type: 'fog', reply }):
//   { kind: 'fog-all', data, regions, locked, locks }  everything, after a load or when a place opens
//       locked: base64 bit-packed cells still behind a project, locks: [{ id, name, label, x, z }] those places
//   { kind: 'fog', cells, party, regions? }  newly revealed cell indices since the last one, where everyone is
//   { kind: 'fog-region', region, name, by, coins } a region was charted (region: its name in island.json)

export const FOG_CELL = 2; // tiles per fog cell, each way

const RADIUS = 18; // tiles cleared around a character
const HILL_RADIUS = 28; // ... standing on hills
const PEAK_RADIUS = 36; // ... standing on the mountains
const CHARTED = 0.9; // share of a region's land that counts as all of it
const REGION_COINS = 250;

type Region = { name: string; total: number; seen: number; done: boolean; lock: number };

// places that open with an island project (src/engine/Island.ts): the land round `at` that the sea cuts off, and the
// project's own tiles (the footbridge's planks)
// (its label on the map goes a little south of `at`, so it doesn't hide the place)
const LOCKS: { id: string; name: string; label: string; at: number[]; tiles: number[][] }[] = [
    { id: 'footbridge', name: 'Saltwind islet', label: 'Build the footbridge', at: FOOTBRIDGE.islet, tiles: FOOTBRIDGE.tiles }
];

class FogManager {
    private originX = 0;
    private originZ = 0;
    private size = 0;
    private w = 0; // cells per row
    private revealed: Uint8Array | null = null;
    private areaCell = 8;
    private areas = '';
    private regionOf: Int16Array | null = null; // region index per cell, -1 for sea
    private lockOf: Int8Array | null = null; // LOCKS index per cell, -1 for none
    private opened = ''; // which LOCKS are open, as last told to the page
    private regions: Region[] = [];
    private fresh: number[] = [];
    private regionsDirty = false;
    private regionsSent = 0; // tick
    private lastParty = '';
    private commands: any[] = [];
    onReply: ((data: any) => void) | null = null;

    command(cmd: any): void {
        this.commands.push(cmd);
    }

    get loaded(): boolean {
        return this.revealed !== null;
    }

    // has anyone seen this tile? (true everywhere until the page has sent the island)
    known(x: number, z: number): boolean {
        const i = this.cellAt(x, z);
        return i === -1 || (this.revealed![i] === 1 && !this.locked(i));
    }

    // is this cell behind a project that isn't built yet?
    private locked(i: number): boolean {
        const l = this.lockOf?.[i] ?? -1;
        return l !== -1 && !Island.built(LOCKS[l].id);
    }

    private openKey(): string {
        return LOCKS.map(l => (Island.built(l.id) ? 1 : 0)).join('');
    }

    private cellAt(x: number, z: number): number {
        if (!this.revealed) return -1;
        const lx = x - this.originX;
        const lz = z - this.originZ;
        if (lx < 0 || lz < 0 || lx >= this.size || lz >= this.size) return -1; // dungeons, other islands
        return Math.floor(lz / FOG_CELL) * this.w + Math.floor(lx / FOG_CELL);
    }

    // island area code (g meadows, f forest, h hills, m mountains, s sea...) for a tile
    private areaAt(x: number, z: number): string {
        const lx = x - this.originX;
        const lz = z - this.originZ;
        const cols = this.size / this.areaCell;
        return this.areas[Math.floor(lz / this.areaCell) * cols + Math.floor(lx / this.areaCell)] ?? 's';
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
        // a project was built: its place is ordinary fog now
        if (this.revealed && this.openKey() !== this.opened) this.postAll();
        if (this.revealed) for (const p of World.players) if (p.isActive) this.revealAround(p);
        this.post();
    }

    private load(cmd: any): void {
        const size = Math.floor(Number(cmd.size));
        if (!(size > 0 && size <= 4096)) return;
        const keep = this.revealed && this.size === size ? this.revealed : null;
        this.originX = Math.floor(Number(cmd.originX));
        this.originZ = Math.floor(Number(cmd.originZ));
        this.size = size;
        this.w = Math.ceil(size / FOG_CELL);
        this.areaCell = Math.max(1, Math.floor(Number(cmd.cell)) || 8);
        this.areas = typeof cmd.areas === 'string' ? cmd.areas : '';
        const cells = this.w * this.w;
        const revealed = new Uint8Array(cells);
        if (typeof cmd.data === 'string' && cmd.data) {
            try {
                const bytes = Uint8Array.from(atob(cmd.data), c => c.charCodeAt(0));
                for (let i = 0; i < cells; i++) revealed[i] = (bytes[i >> 3] >> (i & 7)) & 1;
            } catch {
                /* a broken save: start dark */
            }
        }
        if (keep) for (let i = 0; i < cells; i++) revealed[i] |= keep[i];
        this.revealed = revealed;
        this.buildLocks();
        // a brand new map: the camp you start at is known, so there is a storage chest to go back to
        const start = cmd.start;
        if (!cmd.data && start && Number.isFinite(start.x) && Number.isFinite(start.z)) this.revealCircle(Number(start.x), Number(start.z), Math.min(64, Number(start.r) || 30), null);
        this.buildRegions(Array.isArray(cmd.places) ? cmd.places : [], new Set(Array.isArray(cmd.done) ? cmd.done.map(String) : []));
        this.fresh = [];
        for (const p of World.players) if (p.isActive) this.revealAround(p);
        this.fresh = [];
        this.postAll();
    }

    private postAll(): void {
        this.opened = this.openKey();
        const locked = new Uint8Array(this.revealed!.length);
        for (let i = 0; i < locked.length; i++) if (this.locked(i)) locked[i] = 1;
        const locks = LOCKS.filter(l => !Island.built(l.id)).map(l => ({ id: l.id, name: l.name, label: l.label, x: l.at[0], z: l.at[1] - 24 }));
        this.onReply?.({ kind: 'fog-all', data: this.pack(this.revealed!), regions: this.regionList(), locked: this.pack(locked), locks });
        this.regionsDirty = false;
    }

    // which cells each locked place covers: its land (in the island's 8-tile area cells, joined to `at` and
    // one area cell of shore round it) and the project's own tiles
    private buildLocks(): void {
        const lockOf = new Int8Array(this.w * this.w).fill(-1);
        const cols = Math.floor(this.size / this.areaCell);
        const mark = (x: number, z: number, l: number) => {
            const i = this.cellAt(x, z);
            if (i !== -1 && lockOf[i] === -1) lockOf[i] = l;
        };
        LOCKS.forEach((lock, l) => {
            const ax = Math.floor((lock.at[0] - this.originX) / this.areaCell);
            const az = Math.floor((lock.at[1] - this.originZ) / this.areaCell);
            if (ax < 0 || az < 0 || ax >= cols || az >= cols) return;
            const land = new Set<number>([az * cols + ax]);
            const todo = [az * cols + ax];
            while (todo.length) {
                const a = todo.pop()!;
                const x = a % cols;
                const z = Math.floor(a / cols);
                for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
                    const n = nz * cols + nx;
                    if (nx < 0 || nz < 0 || nx >= cols || nz >= cols || land.has(n) || this.areas[n] === 's' || !this.areas[n]) continue;
                    land.add(n);
                    todo.push(n);
                }
            }
            // its land and a rounded band of shore round it
            const SHORE = 7;
            for (const a of land) {
                const x0 = this.originX + (a % cols) * this.areaCell;
                const z0 = this.originZ + Math.floor(a / cols) * this.areaCell;
                for (let z = z0 - SHORE; z < z0 + this.areaCell + SHORE; z += FOG_CELL) {
                    for (let x = x0 - SHORE; x < x0 + this.areaCell + SHORE; x += FOG_CELL) {
                        const dx = Math.max(0, x0 - x - 1, x + 1 - (x0 + this.areaCell));
                        const dz = Math.max(0, z0 - z - 1, z + 1 - (z0 + this.areaCell));
                        if (dx * dx + dz * dz <= SHORE * SHORE) mark(x, z, l);
                    }
                }
            }
            for (const [x, z] of lock.tiles) mark(x, z, l);
        });
        this.lockOf = lockOf;
    }

    // every land cell belongs to the nearest named place
    private buildRegions(places: any[], done: Set<string>): void {
        const list = places.filter(p => p && typeof p.name === 'string' && Number.isFinite(p.x) && Number.isFinite(p.z));
        this.regions = list.map(p => ({ name: String(p.name), total: 0, seen: 0, done: done.has(String(p.name)), lock: -1 }));
        // a locked place is a region of its own, listed once it opens
        const lockRegion = LOCKS.map(l => this.regions.push({ name: l.name, total: 0, seen: 0, done: done.has(l.name), lock: LOCKS.indexOf(l) }) - 1);
        const regionOf = new Int16Array(this.w * this.w).fill(-1);
        for (let cz = 0; cz < this.w; cz++) {
            for (let cx = 0; cx < this.w; cx++) {
                const x = this.originX + cx * FOG_CELL + 1;
                const z = this.originZ + cz * FOG_CELL + 1;
                if (!list.length || this.areaAt(x, z) === 's') continue;
                const i = cz * this.w + cx;
                const l = this.lockOf?.[i] ?? -1;
                if (l !== -1) {
                    regionOf[i] = lockRegion[l];
                    this.regions[lockRegion[l]].total++;
                    if (this.revealed![i]) this.regions[lockRegion[l]].seen++;
                    continue;
                }
                let best = 0;
                let bestD = Infinity;
                for (let r = 0; r < list.length; r++) {
                    const d = (list[r].x - x) ** 2 + (list[r].z - z) ** 2;
                    if (d < bestD) {
                        bestD = d;
                        best = r;
                    }
                }
                regionOf[i] = best;
                this.regions[best].total++;
                if (this.revealed![i]) this.regions[best].seen++;
            }
        }
        this.regionOf = regionOf;
        // regions that are nearly all sea (a bay) can't be charted on foot
        for (const r of this.regions) if (r.total < 40) r.done = true;
    }

    private revealAround(p: Player): void {
        const area = this.areaAt(p.x, p.z);
        this.revealCircle(p.x, p.z, area === 'm' ? PEAK_RADIUS : area === 'h' ? HILL_RADIUS : RADIUS, p);
    }

    // clear a circle of `radius` tiles; `by` charts any region this finishes
    private revealCircle(x: number, z: number, radius: number, by: Player | null): void {
        const r = Math.ceil(radius / FOG_CELL);
        const pcx = (x - this.originX) / FOG_CELL;
        const pcz = (z - this.originZ) / FOG_CELL;
        const cx0 = Math.floor(pcx);
        const cz0 = Math.floor(pcz);
        if (cx0 < -r || cz0 < -r || cx0 >= this.w + r || cz0 >= this.w + r) return;
        const rr = (radius / FOG_CELL) ** 2;
        const revealed = this.revealed!;
        for (let cz = Math.max(0, cz0 - r); cz <= Math.min(this.w - 1, cz0 + r); cz++) {
            for (let cx = Math.max(0, cx0 - r); cx <= Math.min(this.w - 1, cx0 + r); cx++) {
                if ((cx + 0.5 - pcx) ** 2 + (cz + 0.5 - pcz) ** 2 > rr) continue;
                const i = cz * this.w + cx;
                if (revealed[i] || this.locked(i)) continue;
                revealed[i] = 1;
                this.fresh.push(i);
                const reg = this.regionOf?.[i] ?? -1;
                if (reg >= 0) {
                    const region = this.regions[reg];
                    region.seen++;
                    this.regionsDirty = true;
                    if (!region.done && by && region.seen >= region.total * CHARTED) this.charted(region, by);
                }
            }
        }
    }

    private charted(region: Region, by: Player): void {
        region.done = true;
        const coins = ObjType.getId('coins');
        let paid = 0;
        if (coins !== -1) paid = by.invAdd(InvType.INV, coins, REGION_COINS, false) > 0 ? REGION_COINS : 0;
        const name = region.name.replace(/^the /, 'The ');
        for (const p of World.players) {
            if (!p.isActive) continue;
            if (p === by) p.messageGame(paid ? `You've charted ${region.name}! The map pays ${REGION_COINS} coins.` : `You've charted ${region.name}!`);
            else p.messageGame(`${by.displayName} has charted ${region.name}.`);
        }
        this.onReply?.({ kind: 'fog-region', region: region.name, name, by: by.displayName, coins: paid });
    }

    private regionList() {
        return this.regions.filter(r => r.total >= 40 && (r.lock === -1 || Island.built(LOCKS[r.lock].id))).map(r => ({ name: r.name, pct: Math.min(100, Math.floor((100 * r.seen) / Math.max(1, r.total))), done: r.done }));
    }

    // new cells and where everyone is, when either changed
    private post(): void {
        const party: { name: string; display: string; x: number; z: number; level: number; me: boolean }[] = [];
        for (const p of World.players) {
            if (p.isActive) party.push({ name: p.username, display: toDisplayName(p.username), x: p.x, z: p.z, level: p.level, me: isClientConnected(p) });
        }
        const key = JSON.stringify(party);
        const regions = this.regionsDirty && World.currentTick - this.regionsSent >= 10; // the list at most every 6 seconds
        if (!this.fresh.length && key === this.lastParty && !regions) return;
        this.lastParty = key;
        const msg: any = { kind: 'fog', cells: this.fresh, party };
        this.fresh = [];
        if (regions) {
            msg.regions = this.regionList();
            this.regionsDirty = false;
            this.regionsSent = World.currentTick;
        }
        this.onReply?.(msg);
    }

    private pack(revealed: Uint8Array): string {
        const bytes = new Uint8Array(Math.ceil(revealed.length / 8));
        for (let i = 0; i < revealed.length; i++) if (revealed[i]) bytes[i >> 3] |= 1 << (i & 7);
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }
}

export default new FogManager();
