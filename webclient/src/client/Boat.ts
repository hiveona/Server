import Model from '#/graphics/Model.js';

// custom: the test sailing boat. The world (src/engine/Boat.ts) owns the moored boat and keeps the character on the
// tile under the boat; everything you see while sailing happens here, 50 times a second:
//
// - Tap the water to set a course. The route goes round headlands (A* over the water, then straightened where the
//   way is clear) and shows as a dotted line.
// - The boat glides: it speeds up, turns in arcs, and drifts to a stop. Shallow water slows it.
// - Wind blows from one side and slowly veers. Downwind is fastest, across is normal, and you can't sail straight
//   into it: the boat beats up in zig-zags on its own, tacking when the target swings across the bow.
// - The sail swings out on the downwind side and bellies with the wind, the boat heels a little and bobs, and the
//   GPU water draws a wake behind it.
// - Tap the shore to step off: the boat comes in bow first to the nearest spot it can land and the world moors it.
//
// Positions are absolute: x east, z north, 128 units a tile. Heading 0 is north, PI/2 east.

export const BOAT_MODEL = 3770; // model_boat (tools/models/boat-models.mjs)
const SAILCLOTH = 54; // the sail's texture (boat-textures.mjs); its faces, and the boom's, swing round the mast
const BOOM_COLOUR = 5548;
const TILLER_COLOUR = 5552; // the tiller and rudder swing as the boat turns
const RUDDER_Z = -200; // the rudder post, on the transom
// the model's measurements (boat-models.mjs, after its SCALE of 2)
const MAST_Z = 72;
const BOOM_Y = -210;
const HEAD_Y = -472;
const BOOM_LEN = 248;
export const BOAT_FLOOR = -16; // where the character stands
export const BOAT_HELM = 88; // how far aft of the middle the character stands
export const BOAT_BOW = 180; // how far the bow and stern reach from the middle
export const BOAT_STERN = 200;

const MAX_SPEED = 6; // units a cycle, downwind (walking is 4)
const CLOSE = 0.82; // how close to the wind it sails, radians (47 degrees)
const NO_GO = 0.72; // a course closer to the wind than this needs tacking
const CLEAR = 0.55; // the boat's middle stays this far (tiles) from land
const DECEL = 0.02;
export const WAKE_SPOTS = 40; // spots the stern (and the bow, at speed) passed, for the wake
const ACCEL = 0.03;

export type WaterField = { data: Float32Array; w: number; h: number; baseX: number; baseZ: number };
type Landing = { landX: number; landZ: number; dockX: number; dockZ: number; heading: number };

const TAU = Math.PI * 2;
const wrap = (a: number): number => {
    a = (a + Math.PI) % TAU;
    return (a < 0 ? a + TAU : a) - Math.PI;
};
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a: number, b: number, v: number): number => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};

export default class Boat {
    active: boolean = false;
    x: number = 0;
    z: number = 0;
    heading: number = 0;
    speed: number = 0;
    course: number[][] = []; // waypoints still to reach, absolute units
    path: number[][] = []; // the whole course as planned, for the dotted line
    landing: Landing | null = null;
    waitingToLand: boolean = false;
    tack: number = 0; // +1 / -1 while beating, 0 otherwise
    tackCycles: number = 0;
    cycle: number = 0;

    // looks
    boom: number = 0; // signed boom angle, + out to starboard
    fill: number = 0; // 0 slack .. 1 full
    heel: number = 0;
    wake: Float32Array = new Float32Array(WAKE_SPOTS * 5); // x, z (absolute tiles), birth time (s), strength, heading
    private tiller: number = 0;
    private turn: number = 0;
    wakeNext: number = 0;
    private wakeDist: number = 0;

    // the outbox: things the world must hear (the tile under the boat, stepping off)
    send: ((cmd: object) => void) | null = null;
    say: ((text: string) => void) | null = null;
    private sentX: number = -1;
    private sentZ: number = -1;

    private model: Model | null = null;
    private baseX: Int32Array = new Int32Array(0);
    private baseY: Int32Array = new Int32Array(0);
    private baseZ: Int32Array = new Int32Array(0);
    private sailVert: Uint8Array = new Uint8Array(0); // 1 = sail or boom, 2 = tiller and rudder
    private colours: Int32Array | null = null;

    // ---- wind: blows from the south-west and slowly veers (minutes), the same for everyone at the same time

    static windFrom(): number {
        const t = Date.now() / 1000;
        return wrap(3.93 + 0.7 * Math.sin(t / 600) + 0.3 * Math.sin(t / 230 + 1.3));
    }

    // how fast the boat goes, 0..1, at angle 'off' from the wind (0 = straight into it)
    static polar(off: number): number {
        const a = Math.abs(off);
        if (a < 0.6) return 0.06;
        if (a < CLOSE + 0.05) return 0.06 + ((a - 0.6) / (CLOSE + 0.05 - 0.6)) * 0.54;
        if (a < Math.PI / 2) return 0.6 + ((a - CLOSE - 0.05) / (Math.PI / 2 - CLOSE - 0.05)) * 0.22;
        return 0.82 + ((a - Math.PI / 2) / (Math.PI / 2)) * 0.18;
    }

    // what the HUD shows under the wind vane
    pointOfSail(): string {
        if (!this.active) return '';
        if (this.waitingToLand) return 'Landing';
        if (this.course.length === 0 && this.speed < 0.3) return 'Drifting';
        if (this.tack !== 0) return 'Tacking';
        const a = Math.abs(wrap(this.heading - Boat.windFrom()));
        if (a < 1.2) return 'Close to the wind';
        if (a < 2.2) return 'Reaching';
        return 'Running with the wind';
    }

    board(tileX: number, tileZ: number, angle: number): void {
        this.active = true;
        this.leadX = this.leadZ = this.tiller = this.turn = 0;
        Boat.buzz(20);
        this.x = (tileX << 7) + 64;
        this.z = (tileZ << 7) + 64;
        this.heading = (angle & 3) * (Math.PI / 2);
        this.speed = 0;
        this.course = [];
        this.path = [];
        this.landing = null;
        this.waitingToLand = false;
        this.tack = 0;
        this.fill = 0;
        this.boom = 0;
        this.sentX = tileX;
        this.sentZ = tileZ;
        this.wake.fill(0);
    }

    stop(): void {
        this.active = false;
        this.course = [];
        this.path = [];
        this.landing = null;
        this.waitingToLand = false;
        this.wake.fill(0);
    }

    // the world said no to stepping off here
    stay(): void {
        this.waitingToLand = false;
        this.landing = null;
    }

    // ---- the water: signed distance to the shore in tiles (+ at sea), smooth between tile centres

    static depth(f: WaterField, x: number, z: number): number {
        const tx = x / 128 - f.baseX - 0.5;
        const tz = z / 128 - f.baseZ - 0.5;
        const ix = Math.floor(tx);
        const iz = Math.floor(tz);
        if (ix < 0 || iz < 0 || ix >= f.w - 1 || iz >= f.h - 1) return -9;
        const fx = tx - ix;
        const fz = tz - iz;
        const d = f.data;
        const a = d[(iz * f.w + ix) * 2];
        const b = d[(iz * f.w + ix + 1) * 2];
        const c = d[((iz + 1) * f.w + ix) * 2];
        const e = d[((iz + 1) * f.w + ix + 1) * 2];
        return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + e * fx) * fz;
    }

    static surface(f: WaterField, x: number, z: number): number {
        const lx = Math.floor(x / 128) - f.baseX;
        const lz = Math.floor(z / 128) - f.baseZ;
        if (lx < 0 || lz < 0 || lx >= f.w || lz >= f.h) return 0;
        return f.data[(lz * f.w + lx) * 2 + 1];
    }

    private static tileOpen(f: WaterField, lx: number, lz: number): boolean {
        return lx >= 1 && lz >= 1 && lx < f.w - 1 && lz < f.h - 1 && f.data[(lz * f.w + lx) * 2] >= 0.5;
    }

    private static clearLine(f: WaterField, x0: number, z0: number, x1: number, z1: number): boolean {
        const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 32);
        for (let i = 1; i <= n; i++) {
            if (Boat.depth(f, x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n) < 0.55) return false;
        }
        return true;
    }

    // ---- planning: A* over open water tiles, keeping off the shore where it can

    private flood(f: WaterField, sx: number, sz: number): { dist: Float32Array; from: Int32Array } {
        const n = f.w * f.h;
        const dist = new Float32Array(n).fill(Infinity);
        const from = new Int32Array(n).fill(-1);
        const done = new Uint8Array(n);
        const start = sz * f.w + sx;
        dist[start] = 0;
        // a plain binary heap of [cost, index]
        const heap: number[] = [0, start];
        const push = (c: number, i: number): void => {
            heap.push(c, i);
            let k = heap.length / 2 - 1;
            while (k > 0) {
                const p = (k - 1) >> 1;
                if (heap[p * 2] <= heap[k * 2]) break;
                [heap[p * 2], heap[k * 2]] = [heap[k * 2], heap[p * 2]];
                [heap[p * 2 + 1], heap[k * 2 + 1]] = [heap[k * 2 + 1], heap[p * 2 + 1]];
                k = p;
            }
        };
        const pop = (): number => {
            const top = heap[1];
            const lc = heap.pop()!;
            const lcost = heap.pop()!;
            void lc;
            if (heap.length > 0) {
                heap[0] = lcost;
                heap[1] = lc;
                let k = 0;
                const m = heap.length / 2;
                for (;;) {
                    const l = k * 2 + 1;
                    const r = l + 1;
                    let s = k;
                    if (l < m && heap[l * 2] < heap[s * 2]) s = l;
                    if (r < m && heap[r * 2] < heap[s * 2]) s = r;
                    if (s === k) break;
                    [heap[s * 2], heap[k * 2]] = [heap[k * 2], heap[s * 2]];
                    [heap[s * 2 + 1], heap[k * 2 + 1]] = [heap[k * 2 + 1], heap[s * 2 + 1]];
                    k = s;
                }
            }
            return top;
        };
        while (heap.length > 0) {
            const i = pop();
            if (done[i]) continue;
            done[i] = 1;
            const x = i % f.w;
            const z = (i / f.w) | 0;
            for (let dx = -1; dx <= 1; dx++) {
                for (let dz = -1; dz <= 1; dz++) {
                    if (dx === 0 && dz === 0) continue;
                    const nx = x + dx;
                    const nz = z + dz;
                    if (!Boat.tileOpen(f, nx, nz)) continue;
                    if (dx !== 0 && dz !== 0 && (!Boat.tileOpen(f, x + dx, z) || !Boat.tileOpen(f, x, z + dz))) continue;
                    const j = nz * f.w + nx;
                    const d = f.data[j * 2];
                    const c = dist[i] + (dx !== 0 && dz !== 0 ? Math.SQRT2 : 1) + Math.max(0, 2 - d) * 1.5;
                    if (c < dist[j]) {
                        dist[j] = c;
                        from[j] = i;
                        push(c, j);
                    }
                }
            }
        }
        return { dist, from };
    }

    // the nearest open water tile to the boat (it may sit right at the shore)
    private startTile(f: WaterField): number[] | null {
        const bx = Math.floor(this.x / 128) - f.baseX;
        const bz = Math.floor(this.z / 128) - f.baseZ;
        for (let r = 0; r < 4; r++) {
            let best: number[] | null = null;
            let bestD = Infinity;
            for (let dx = -r; dx <= r; dx++) {
                for (let dz = -r; dz <= r; dz++) {
                    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r || !Boat.tileOpen(f, bx + dx, bz + dz)) continue;
                    const d = Math.hypot(((bx + dx + f.baseX) << 7) + 64 - this.x, ((bz + dz + f.baseZ) << 7) + 64 - this.z);
                    if (d < bestD) {
                        bestD = d;
                        best = [bx + dx, bz + dz];
                    }
                }
            }
            if (best) return best;
        }
        return null;
    }

    // A tap on scene tile (lx, lz). walkable(lx, lz) says whether a character can stand there.
    tap(f: WaterField, lx: number, lz: number, walkable: (lx: number, lz: number) => boolean): boolean {
        if (!this.active || this.waitingToLand) return false;
        // a tap on the boat itself: drop the sail and drift
        if (Math.hypot(((lx + f.baseX) << 7) + 64 - this.x, ((lz + f.baseZ) << 7) + 64 - this.z) < 150) {
            this.course = [];
            this.path = [];
            this.landing = null;
            return true;
        }
        const start = this.startTile(f);
        if (!start) return false;
        const { dist, from } = this.flood(f, start[0], start[1]);
        let goal = -1;
        let landing: Landing | null = null;
        if (Boat.tileOpen(f, lx, lz)) {
            goal = lz * f.w + lx;
            if (dist[goal] === Infinity) goal = -1;
        } else {
            // land (or a sliver of shore): step off at the nearest spot the boat can reach, bow first
            let best = Infinity;
            for (let dx = -6; dx <= 6; dx++) {
                for (let dz = -6; dz <= 6; dz++) {
                    const tx = lx + dx;
                    const tz = lz + dz;
                    if (tx < 1 || tz < 1 || tx >= f.w - 1 || tz >= f.h - 1 || Boat.tileOpen(f, tx, tz) || !walkable(tx, tz)) continue;
                    for (const [ox, oz] of [
                        [0, -1],
                        [0, 1],
                        [-1, 0],
                        [1, 0]
                    ]) {
                        const wx = tx + ox;
                        const wz = tz + oz;
                        if (!Boat.tileOpen(f, wx, wz) || dist[wz * f.w + wx] === Infinity) continue;
                        const score = Math.hypot(dx, dz) * 4 + dist[wz * f.w + wx] * 0.05;
                        if (score < best) {
                            best = score;
                            goal = wz * f.w + wx;
                            landing = {
                                landX: tx + f.baseX,
                                landZ: tz + f.baseZ,
                                dockX: ((wx + f.baseX) << 7) + 64,
                                dockZ: ((wz + f.baseZ) << 7) + 64,
                                heading: Math.atan2(-ox, -oz)
                            };
                        }
                    }
                }
            }
        }
        if (goal === -1) {
            this.say?.(Boat.tileOpen(f, lx, lz) ? "The boat can't get there from here." : "There's nowhere to land the boat there.");
            return false;
        }
        // the tiles back to the start, then pulled straight wherever the water is clear
        const tiles: number[][] = [];
        for (let i = goal; i !== -1; i = from[i]) tiles.push([((i % f.w) + f.baseX) * 128 + 64, (((i / f.w) | 0) + f.baseZ) * 128 + 64]);
        tiles.reverse();
        if (landing) {
            // come in straight for the last two tiles if there's room
            const back = [landing.dockX - Math.sin(landing.heading) * 384, landing.dockZ - Math.cos(landing.heading) * 384];
            if (Boat.depth(f, back[0], back[1]) > 1 && Boat.clearLine(f, back[0], back[1], landing.dockX, landing.dockZ)) {
                tiles.splice(tiles.length - 1, 0, back);
            }
        }
        const pts: number[][] = [];
        let ax = this.x;
        let az = this.z;
        let k = 0;
        while (k < tiles.length) {
            let far = k;
            for (let j = tiles.length - 1; j > k; j--) {
                if (Boat.clearLine(f, ax, az, tiles[j][0], tiles[j][1])) {
                    far = j;
                    break;
                }
            }
            pts.push(tiles[far]);
            ax = tiles[far][0];
            az = tiles[far][1];
            k = far + 1;
        }
        if (landing) pts[pts.length - 1] = [landing.dockX, landing.dockZ];
        this.course = pts;
        this.path = pts.map(p => [p[0], p[1]]);
        this.landing = landing;
        this.tack = 0;
        return true;
    }

    // ---- one client cycle (20 ms)

    step(f: WaterField): void {
        if (!this.active) return;
        this.cycle++;
        this.tackCycles++;
        const wind = Boat.windFrom();
        let wantHeading = this.heading;
        let wantSpeed = 0;
        let sailing = false;

        const target = this.course[0];
        if (this.waitingToLand) {
            // nosed in at the shore: settle onto the spot while the world moors the boat
            if (this.landing) {
                this.x += (this.landing.dockX - this.x) * 0.1;
                this.z += (this.landing.dockZ - this.z) * 0.1;
                this.heading += wrap(this.landing.heading - this.heading) * 0.1;
            }
            this.speed = 0;
        } else if (target) {
            const dx = target[0] - this.x;
            const dz = target[1] - this.z;
            const dist = Math.hypot(dx, dz);
            const last = this.course.length === 1;
            if (!last && dist < 150) {
                this.course.shift();
                this.step2(f, wind, this.heading, this.speed > 0 ? this.speed : 0, true);
                return;
            }
            const err = Math.abs(wrap(Math.atan2(dx, dz) - this.heading));
            // arrived: close enough and slow, or just past it (rather than circle back round)
            const arrived = last && ((this.landing ? dist < 72 && this.speed < 1.6 : dist < 24 && this.speed < 1) || (dist < 110 && err > 1.4));
            if (arrived) {
                this.course = [];
                this.path = [];
                if (this.landing) {
                    Boat.buzz(25);
                    this.waitingToLand = true;
                    this.send?.({ type: 'land', x: this.landing.landX, z: this.landing.landZ, bx: this.landing.dockX >> 7, bz: this.landing.dockZ >> 7, angle: Math.round(wrap(this.landing.heading) / (Math.PI / 2)) & 3 });
                }
            } else {
                sailing = true;
                const bearing = Math.atan2(dx, dz);
                const rel = wrap(bearing - wind);
                if (Math.abs(rel) < NO_GO && dist > 260) {
                    // beating: sail close-hauled on one tack until the target swings well across the bow
                    if (this.tack === 0) this.tack = rel >= 0 ? 1 : -1;
                    const lane = clamp(0.2 + 200 / dist, 0.2, 0.55);
                    const ahead = Boat.depth(f, this.x + Math.sin(this.heading) * 200, this.z + Math.cos(this.heading) * 200);
                    if (this.tackCycles > 120 && (rel * this.tack < -lane || ahead < 0.7)) {
                        this.tack = -this.tack;
                        this.tackCycles = 0;
                        Boat.buzz(15);
                    }
                    wantHeading = wind + this.tack * CLOSE;
                } else {
                    this.tack = 0;
                    wantHeading = bearing;
                }
                if (last && this.landing && dist < 300) wantHeading = bearing;
                const shallow = 0.35 + 0.65 * smooth(0.5, 3, Boat.depth(f, this.x, this.z));
                wantSpeed = MAX_SPEED * Boat.polar(wrap(this.heading - wind)) * shallow;
                if (Math.abs(wrap(wantHeading - this.heading)) > 1.6) wantSpeed = Math.min(wantSpeed, 1.2); // turn first
                // brake in time to stop at the end of the course
                let left = dist;
                for (let i = 1; i < this.course.length; i++) left += Math.hypot(this.course[i][0] - this.course[i - 1][0], this.course[i][1] - this.course[i - 1][1]);
                wantSpeed = Math.min(wantSpeed, Math.sqrt(2 * DECEL * 0.8 * Math.max(0, left - 6)));
            }
        }
        if (!sailing) this.tack = 0;
        this.step2(f, wind, wantHeading, wantSpeed, sailing);
    }

    private step2(f: WaterField, wind: number, wantHeading: number, wantSpeed: number, sailing: boolean): void {
        // steer in an arc: a boat turns faster when it's moving
        const err = wrap(wantHeading - this.heading);
        const maxTurn = 0.016 + 0.0028 * this.speed;
        const turn = clamp(err * 0.06, -maxTurn, maxTurn);
        this.heading = wrap(this.heading + turn);
        this.turn += (turn - this.turn) * 0.1;
        this.tiller += (clamp(this.turn * 25, -0.6, 0.6) - this.tiller) * 0.08; // pushed away from the turn
        // speed up gently, coast down slowly
        this.speed += wantSpeed > this.speed ? Math.min(wantSpeed - this.speed, ACCEL) : -Math.min(this.speed - wantSpeed, DECEL);
        // move, sliding along the shore rather than onto it
        this.updateLead();
        if (this.speed > 0.01) {
            const vx = Math.sin(this.heading) * this.speed;
            const vz = Math.cos(this.heading) * this.speed;
            // the middle keeps CLEAR off the shore and the bow and stern stay in the water; a move that gets further
            // out is always allowed, so a boat that's nosed in can always leave
            const sx = Math.sin(this.heading);
            const sz = Math.cos(this.heading);
            // coming in to land, the bow may run up the beach (about a tile and a half) so the boat reaches its dock
            const beach = this.landing && this.course.length === 1 ? 1.5 : 0;
            const room = (x: number, z: number): number => Math.min(Boat.depth(f, x, z) - CLEAR, Boat.depth(f, x + sx * BOAT_BOW, z + sz * BOAT_BOW) + beach, Boat.depth(f, x - sx * BOAT_STERN, z - sz * BOAT_STERN));
            const here = room(this.x, this.z);
            const ok = (x: number, z: number): boolean => {
                const r = room(x, z);
                return r >= 0 || r > here;
            };
            if (ok(this.x + vx, this.z + vz)) {
                this.x += vx;
                this.z += vz;
            } else if (ok(this.x + vx, this.z)) {
                this.x += vx;
                this.speed *= 0.97;
            } else if (ok(this.x, this.z + vz)) {
                this.z += vz;
                this.speed *= 0.97;
            } else {
                this.speed *= 0.6;
            }
            this.wakeDist += this.speed;
        }
        if (this.speed < 0.5 && Math.abs(err) > 1.2 && wantSpeed > 0) {
            // bow on the beach and the course behind: push off backwards while turning
            const bx = this.x - Math.sin(this.heading) * 0.9;
            const bz = this.z - Math.cos(this.heading) * 0.9;
            if (Boat.depth(f, bx, bz) > Boat.depth(f, this.x, this.z) || Boat.depth(f, bx, bz) >= 1) {
                this.x = bx;
                this.z = bz;
            }
        }
        if (this.speed > 1 && this.wakeDist > 28) {
            this.wakeDist = 0;
            this.addWake(-190, clamp(0.4 + this.speed / MAX_SPEED, 0.4, 1));
            if (this.speed > 3) this.addWake(170, 0.25 + (this.speed - 3) / MAX_SPEED); // spray off the bow
        }
        // the sail: out on the downwind side, further the further off the wind; full unless pointing into it
        const off = wrap(this.heading - wind); // + : the wind comes over the port side
        const side = off >= 0 ? 1 : -1;
        const out = clamp(0.18 + (Math.abs(off) - CLOSE) * 0.58, 0.14, 1.35);
        const fullness = sailing || this.speed > 0.5 ? smooth(0.55, 0.85, Math.abs(off)) : 0;
        this.boom += ((sailing || this.speed > 0.5 ? side * out : this.boom * 0.6 + side * 0.1) - this.boom) * 0.035;
        this.fill += (fullness - this.fill) * 0.03;
        this.heel += (side * this.fill * Math.sin(Math.min(Math.abs(off), Math.PI / 2)) * 0.08 * (this.speed / MAX_SPEED + 0.4) - this.heel) * 0.03;
        // tell the world which tile the character is on
        const tx = Math.floor(this.x / 128);
        const tz = Math.floor(this.z / 128);
        if (!this.waitingToLand && (tx !== this.sentX || tz !== this.sentZ)) {
            this.sentX = tx;
            this.sentZ = tz;
            this.send?.({ type: 'pos', x: tx, z: tz });
        }
    }

    // a spot for the wake, 'at' units ahead of the boat's middle
    private addWake(at: number, strength: number): void {
        const w = this.wakeNext * 5;
        this.wake[w] = (this.x + Math.sin(this.heading) * at) / 128;
        this.wake[w + 1] = (this.z + Math.cos(this.heading) * at) / 128;
        this.wake[w + 2] = performance.now() / 1000;
        this.wake[w + 3] = strength;
        this.wake[w + 4] = this.heading;
        this.wakeNext = (this.wakeNext + 1) % WAKE_SPOTS;
    }

    private static buzz(ms: number): void {
        if (typeof navigator !== 'undefined') navigator.vibrate?.(ms);
    }

    // ---- the model, posed for this frame

    // where the camera looks, ahead of the boat by how fast it's going
    leadX: number = 0;
    leadZ: number = 0;
    updateLead(): void {
        const k = this.speed * 40;
        this.leadX += (Math.sin(this.heading) * k - this.leadX) * 0.02;
        this.leadZ += (Math.cos(this.heading) * k - this.leadZ) * 0.02;
    }

    yaw(): number {
        return Math.round((this.heading / TAU) * 2048) & 2047;
    }

    posed(): Model | null {
        if (!this.model) {
            try {
                const m: Model = Model.model(BOAT_MODEL);
                this.model = m;
                this.baseX = Int32Array.from(m.vertexX.subarray(0, m.vertexCount));
                this.baseY = Int32Array.from(m.vertexY.subarray(0, m.vertexCount));
                this.baseZ = Int32Array.from(m.vertexZ.subarray(0, m.vertexCount));
                this.sailVert = new Uint8Array(m.vertexCount);
                this.colours = m.faceColor ? Int32Array.from(m.faceColor) : null;
                for (let f = 0; f < m.faceCount; f++) {
                    const colour = m.faceColor ? m.faceColor[f] : -1;
                    const info = m.faceInfo ? m.faceInfo[f] : 0;
                    const sail = ((info & 2) !== 0 && colour === SAILCLOTH) || ((info & 2) === 0 && colour === BOOM_COLOUR);
                    const tiller = (info & 2) === 0 && colour === TILLER_COLOUR;
                    if (!sail && !tiller) continue;
                    const mark = sail ? 1 : 2;
                    this.sailVert[m.faceVertexA[f]] = mark;
                    this.sailVert[m.faceVertexB[f]] = mark;
                    this.sailVert[m.faceVertexC[f]] = mark;
                    if (sail && (info & 2) !== 0) {
                        // the sailcloth's texture mapping moves with it
                        const t = info >> 2;
                        this.sailVert[m.texturedVertexA[t]] = 1;
                        this.sailVert[m.texturedVertexB[t]] = 1;
                        this.sailVert[m.texturedVertexC[t]] = 1;
                    }
                }
                m.pickable = false;
            } catch {
                return null;
            }
        }
        const m = this.model;
        const t = this.cycle / 50;
        const boom = this.boom;
        const sinB = Math.sin(Math.abs(boom));
        const cosB = Math.cos(Math.abs(boom));
        const s = boom >= 0 ? 1 : -1;
        const luff = this.fill < 0.5 ? (0.5 - this.fill) * 2 : 0;
        const pitchGround = this.groundPitch;
        const roll = this.heel + clamp(this.turn * 6, -0.05, 0.05) + Math.sin(t * 1.3) * 0.012; // and leans into turns
        const sinT = Math.sin(this.tiller);
        const cosT = Math.cos(this.tiller);
        const pitch = pitchGround + Math.sin(t * 1.7 + 0.6) * 0.018 * this.afloat;
        const sr = Math.sin(roll);
        const cr = Math.cos(roll);
        const sp = Math.sin(pitch);
        const cp = Math.cos(pitch);
        for (let v = 0; v < m.vertexCount; v++) {
            let x = this.baseX[v];
            const y = this.baseY[v];
            let z = this.baseZ[v];
            if (this.sailVert[v] === 2) {
                // the tiller and rudder turn on the rudder post
                const dz = z - RUDDER_Z;
                const nx = x * cosT - dz * sinT;
                z = RUDDER_Z + x * sinT + dz * cosT;
                x = nx;
            } else if (this.sailVert[v] === 1) {
                // round the mast: 'aft' along the boom, 'belly' out to the side
                const aft = MAST_Z - z;
                const h = clamp((BOOM_Y - y) / (BOOM_Y - HEAD_Y), 0, 1);
                const chord = Math.max(16, BOOM_LEN * (1 - h));
                const u = clamp(aft / chord, 0, 1);
                let belly = 0;
                if (y < BOOM_Y - 6) {
                    belly = s * this.fill * 40 * Math.sin(Math.PI * u) * (1 - 0.4 * h);
                    belly += luff * 8 * Math.sin(t * 9 + u * 6 + h * 3) * u; // flapping when slack
                }
                const side = x + belly;
                x = s * aft * sinB + side * cosB;
                z = MAST_Z - aft * cosB + s * side * sinB;
            }
            // heel (roll round the keel) then pitch
            const x2 = x * cr - y * sr;
            const y2 = x * sr + y * cr;
            const y3 = y2 * cp - z * sp;
            const z3 = y2 * sp + z * cp;
            m.vertexX[v] = Math.round(x2);
            m.vertexY[v] = Math.round(y3);
            m.vertexZ[v] = Math.round(z3);
        }
        if (this.colours) m.faceColor = Int32Array.from(this.colours);
        m.vertexNormal = null;
        m.calculateNormals(64, 768, -50, -10, -50, true);
        return m;
    }

    // set by the client each frame: the hull's tilt up a beach (bow up +), and 1 afloat .. 0 on the sand
    groundPitch: number = 0;
    afloat: number = 1;

    // how high the deck rides this frame (y is negative upwards)
    bob(): number {
        return Math.sin((this.cycle / 50) * 1.1) * 2.5 * this.afloat;
    }
}
