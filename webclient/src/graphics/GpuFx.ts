// custom: small motion and action effects for the GPU renderer (mockup).
//
// Everything here is cheap on a phone: a few hundred flat-shaded squares and triangles a frame, built on the CPU
// into one buffer and drawn with the world's own shader (so they get the same fog, colour grade and night tint).
//  - campfires puff grey smoke and the odd ember
//  - a few gulls wheel over the sea near you; butterflies flit round flower patches
//  - chopping throws wood chips, the anvil throws sparks, fishing splashes, mining knocks off grit
// Trees swaying in the wind is done in the vertex shader (GpuWorld, u_sway).
//
// Positions are scene units like the rest of the client: x east, z north, y down, 128 units per tile.

export const enum LocKind {
    UNKNOWN = 0,
    NONE = 1,
    TREE = 2,
    FIRE = 3,
    ANVIL = 4,
    FLOWER = 5,
    ROCK = 6,
    SHROOM = 7, // great mushrooms and glowing fungus: they glow, and spores drift off them
    BRAZIER = 8
}

const enum Fx {
    CHOP = 1,
    SPARK = 2,
    SPLASH = 3,
    MINE = 4
}

const MAX = 1400; // particles
const MAX_POINTS = 256; // locs of interest seen per frame

// seq ids (data/src/pack/seq.pack) of the gathering and making animations
const SEQ_FX: Map<number, Fx> = new Map([
    // woodcutting: each axe, and bare hands (human_pickuptable, only next to a tree)
    [867, Fx.CHOP], [869, Fx.CHOP], [871, Fx.CHOP], [873, Fx.CHOP], [875, Fx.CHOP], [877, Fx.CHOP], [879, Fx.CHOP], [395, Fx.CHOP], [832, Fx.CHOP],
    // fishing: harpoon, cage, nets, rod, bare hands
    [618, Fx.SPLASH], [619, Fx.SPLASH], [620, Fx.SPLASH], [621, Fx.SPLASH], [622, Fx.SPLASH], [623, Fx.SPLASH],
    // smithing at an anvil
    [898, Fx.SPARK],
    // mining: each pickaxe and the bare-handed pound
    [624, Fx.MINE], [625, Fx.MINE], [626, Fx.MINE], [627, Fx.MINE], [628, Fx.MINE], [629, Fx.MINE], [400, Fx.MINE], [401, Fx.MINE]
]);

type Bird = { cx: number; cz: number; r: number; w: number; a: number; y: number; flap: number; phase: number; bob: number };
type Butterfly = { ax: number; ay: number; az: number; x: number; y: number; z: number; tx: number; tz: number; hop: number; phase: number; col: number; head: number };

export default class GpuFx {
    static enabled: boolean = true;
    static clock: number = -1; // seconds; set by screenshot scripts for even frames, else real time

    // name of a loc type, set by the client (keeps this file free of config imports)
    static locName: ((id: number) => string | null) | null = null;
    private static kinds: Uint8Array = new Uint8Array(32768);

    // locs of interest drawn this frame: x, y, z (scene units)
    private static points: Float32Array[] = [new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3)];
    private static pointCount: Int32Array = new Int32Array(9);
    private static treeH: Float32Array = new Float32Array(MAX_POINTS); // tree heights, for falling leaves
    private static shroomH: Float32Array = new Float32Array(MAX_POINTS); // mushroom heights, for drifting spores
    private static lastPoints: Float32Array[] = GpuFx.points.map(p => new Float32Array(p.length));
    private static lastPointCount: Int32Array = new Int32Array(9);

    // particles
    private static px: Float32Array = new Float32Array(MAX);
    private static py: Float32Array = new Float32Array(MAX);
    private static pz: Float32Array = new Float32Array(MAX);
    private static vx: Float32Array = new Float32Array(MAX);
    private static vy: Float32Array = new Float32Array(MAX);
    private static vz: Float32Array = new Float32Array(MAX);
    private static age: Float32Array = new Float32Array(MAX);
    private static life: Float32Array = new Float32Array(MAX);
    private static s0: Float32Array = new Float32Array(MAX);
    private static s1: Float32Array = new Float32Array(MAX);
    private static col: Uint32Array = new Uint32Array(MAX); // 0xBBGGRR (red in the low byte, like the GPU buffer)
    private static a0: Float32Array = new Float32Array(MAX);
    private static grav: Float32Array = new Float32Array(MAX);
    private static flut: Float32Array = new Float32Array(MAX); // side-to-side drift (leaves)
    private static count: number = 0;

    private static birds: Bird[] = [];
    private static flies: Butterfly[] = [];
    private static fires: Map<string, number> = new Map(); // next puff time per fire

    // actors doing something: key -> last seq frame
    private static lastFrame: Map<number, number> = new Map();
    private static focusX: number = -1;
    private static focusZ: number = 0;
    private static focusY: number = 0;

    private static last: number = -1;
    private static time: number = 0;

    // water (from GpuWorld.setWater): distance out to sea per tile and the sea level
    static water: Float32Array | null = null;
    static waterW: number = 0;
    static waterH: number = 0;
    static sea: number = 0;

    static kindOf(typecode: number): LocKind {
        if (((typecode >> 29) & 0x3) !== 2) {
            return LocKind.NONE;
        }
        const id: number = (typecode >> 14) & 0x7fff;
        let k: number = this.kinds[id];
        if (k === LocKind.UNKNOWN) {
            const name: string = (this.locName?.(id) ?? '').toLowerCase();
            if (/stump|charred|dead|fallen|log|sapling/.test(name)) {
                k = LocKind.NONE;
            } else if (/tree|oak|willow|maple|yew|pine|redwood|palm/.test(name)) {
                k = LocKind.TREE;
            } else if (name === 'fire') {
                k = LocKind.FIRE;
            } else if (name === 'brazier') {
                k = LocKind.BRAZIER;
            } else if (name === 'anvil') {
                k = LocKind.ANVIL;
            } else if (/flower|daisies|daisy/.test(name)) {
                k = LocKind.FLOWER;
            } else if (/mushroom|fungus/.test(name)) {
                k = LocKind.SHROOM;
            } else if (/rock/.test(name)) {
                k = LocKind.ROCK;
            } else {
                k = LocKind.NONE;
            }
            this.kinds[id] = k;
        }
        return k;
    }

    static beginFrame(): void {
        // keep last frame's points for effects that look things up between frames
        for (let k: number = 0; k < 9; k++) {
            this.lastPoints[k].set(this.points[k].subarray(0, this.pointCount[k] * 3));
            this.lastPointCount[k] = this.pointCount[k];
        }
        this.pointCount.fill(0);
    }

    static point(kind: LocKind, x: number, y: number, z: number, h: number = 0): void {
        const n: number = this.pointCount[kind];
        if (n >= MAX_POINTS) {
            return;
        }
        const p: Float32Array = this.points[kind];
        // locs made of several models (walls, decor) can come twice: skip the same spot
        for (let i: number = Math.max(0, n - 4); i < n; i++) {
            if (Math.abs(p[i * 3] - x) < 8 && Math.abs(p[i * 3 + 2] - z) < 8) {
                return;
            }
        }
        if (kind === LocKind.TREE) {
            this.treeH[n] = h;
        } else if (kind === LocKind.SHROOM) {
            this.shroomH[n] = h;
        }
        p[n * 3] = x;
        p[n * 3 + 1] = y;
        p[n * 3 + 2] = z;
        this.pointCount[kind] = n + 1;
    }

    // a player this frame (scene units), with its current animation; key -1 is you
    static actor(key: number, x: number, y: number, z: number, seq: number, frame: number, frames: number): void {
        if (key === -1) {
            this.focusX = x;
            this.focusY = y;
            this.focusZ = z;
        }
        const fx: Fx | undefined = SEQ_FX.get(seq);
        if (fx === undefined) {
            this.lastFrame.delete(key);
            return;
        }
        const prev: number | undefined = this.lastFrame.get(key);
        this.lastFrame.set(key, frame);
        // the swing lands about halfway through the animation
        const hit: number = Math.max(1, (frames * 0.5) | 0);
        const hit2: number = fx === Fx.SPARK ? Math.max(1, (frames * 0.25) | 0) : -1; // the hammer comes down twice
        if (prev === undefined || prev === frame || (frame !== hit && frame !== hit2)) {
            return;
        }
        this.impact(fx, x, y, z);
    }

    private static nearest(kind: LocKind, x: number, z: number, range: number, list?: Float32Array, count?: number): number[] | null {
        const p: Float32Array = list ?? this.lastPoints[kind];
        const n: number = count ?? this.lastPointCount[kind];
        let best: number = range * range;
        let at: number = -1;
        for (let i: number = 0; i < n; i++) {
            const dx: number = p[i * 3] - x;
            const dz: number = p[i * 3 + 2] - z;
            const d: number = dx * dx + dz * dz;
            if (d < best) {
                best = d;
                at = i;
            }
        }
        return at < 0 ? null : [p[at * 3], p[at * 3 + 1], p[at * 3 + 2]];
    }

    static spots: Float32Array | null = null; // fishing spots in tiles (GpuWorld)
    static spotCount: number = 0;

    private static impact(fx: Fx, x: number, y: number, z: number): void {
        if (fx === Fx.CHOP) {
            const t: number[] | null = this.nearest(LocKind.TREE, x, z, 230);
            if (!t) {
                return;
            }
            // chips fly off the trunk's near side, towards and past you
            const dx: number = x - t[0];
            const dz: number = z - t[2];
            const len: number = Math.hypot(dx, dz) || 1;
            const ox: number = t[0] + (dx / len) * 40;
            const oz: number = t[2] + (dz / len) * 40;
            for (let i: number = 0; i < 8; i++) {
                const sp: number = 120 + Math.random() * 140;
                const ang: number = Math.atan2(dz, dx) + (Math.random() - 0.5) * 1.8;
                const light: boolean = Math.random() < 0.5;
                this.spawn(ox, y - 100 - Math.random() * 25, oz, Math.cos(ang) * sp, -140 - Math.random() * 160, Math.sin(ang) * sp, 0.6 + Math.random() * 0.3, 7, 6, light ? 0x7ab4d8 : 0x38608a, 1, 900);
            }
        } else if (fx === Fx.SPARK) {
            const a: number[] | null = this.nearest(LocKind.ANVIL, x, z, 260);
            if (!a) {
                return;
            }
            for (let i: number = 0; i < 14; i++) {
                const ang: number = Math.random() * Math.PI * 2;
                const sp: number = 90 + Math.random() * 200;
                const hot: boolean = Math.random() < 0.5;
                this.spawn(a[0], a[1] - 75, a[2], Math.cos(ang) * sp, -120 - Math.random() * 220, Math.sin(ang) * sp, 0.35 + Math.random() * 0.35, 5.5, 3, hot ? 0x9ef4ff : 0x40b0ff, 1, 700);
            }
        } else if (fx === Fx.SPLASH) {
            const spots: Float32Array | null = this.spots;
            let best: number = 3.2 * 128;
            let sx: number = 0;
            let sz: number = 0;
            for (let i: number = 0; spots && i < this.spotCount; i++) {
                const d: number = Math.hypot(spots[i * 2] * 128 - x, spots[i * 2 + 1] * 128 - z);
                if (d < best) {
                    best = d;
                    sx = spots[i * 2] * 128;
                    sz = spots[i * 2 + 1] * 128;
                }
            }
            if (best >= 3.2 * 128) {
                return;
            }
            const sy: number = this.sea !== 0 ? this.sea : y;
            for (let i: number = 0; i < 14; i++) {
                const ang: number = Math.random() * Math.PI * 2;
                const sp: number = 40 + Math.random() * 90;
                this.spawn(sx + Math.cos(ang) * 20, sy - 4, sz + Math.sin(ang) * 20, Math.cos(ang) * sp, -170 - Math.random() * 130, Math.sin(ang) * sp, 0.5 + Math.random() * 0.25, 7, 4, Math.random() < 0.6 ? 0xfff4ea : 0xe8c890, 0.95, 800);
            }
        } else if (fx === Fx.MINE) {
            const r: number[] | null = this.nearest(LocKind.ROCK, x, z, 230);
            if (!r) {
                return;
            }
            const dx: number = x - r[0];
            const dz: number = z - r[2];
            const len: number = Math.hypot(dx, dz) || 1;
            for (let i: number = 0; i < 5; i++) {
                const ang: number = Math.atan2(dz, dx) + (Math.random() - 0.5) * 2;
                const sp: number = 80 + Math.random() * 120;
                this.spawn(r[0] + (dx / len) * 35, y - 45, r[2] + (dz / len) * 35, Math.cos(ang) * sp, -100 - Math.random() * 120, Math.sin(ang) * sp, 0.45 + Math.random() * 0.2, 4.5, 3.5, Math.random() < 0.5 ? 0x8a8a8a : 0x5c5c5c, 1, 900);
            }
        }
    }

    private static spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, col: number, a0: number, grav: number): void {
        let i: number = this.count;
        if (i >= MAX) {
            // full: replace the oldest
            let oldest: number = 0;
            for (let j: number = 1; j < MAX; j++) {
                if (this.age[j] / this.life[j] > this.age[oldest] / this.life[oldest]) {
                    oldest = j;
                }
            }
            i = oldest;
        } else {
            this.count++;
        }
        this.px[i] = x;
        this.py[i] = y;
        this.pz[i] = z;
        this.vx[i] = vx;
        this.vy[i] = vy;
        this.vz[i] = vz;
        this.age[i] = 0;
        this.life[i] = life;
        this.s0[i] = s0;
        this.s1[i] = s1;
        this.col[i] = col;
        this.a0[i] = a0;
        this.grav[i] = grav;
        this.flut[i] = 0;
    }

    static now(): number {
        return this.clock >= 0 ? this.clock : performance.now() / 1000;
    }

    // advance everything; returns seconds since the last step
    private static step(): number {
        const now: number = this.now();
        let dt: number = this.last < 0 ? 0 : now - this.last;
        this.last = now;
        if (dt < 0 || dt > 0.25) {
            dt = dt < 0 ? 0 : 0.25;
        }
        this.time += dt;
        const t: number = this.time;

        // campfire smoke
        const fires: Float32Array = this.points[LocKind.FIRE];
        for (let i: number = 0; i < this.pointCount[LocKind.FIRE]; i++) {
            const fx: number = fires[i * 3];
            const fy: number = fires[i * 3 + 1];
            const fz: number = fires[i * 3 + 2];
            const key: string = ((fx / 16) | 0) + ',' + ((fz / 16) | 0);
            const next: number = this.fires.get(key) ?? t;
            if (t >= next) {
                this.spawn(fx + (Math.random() - 0.5) * 24, fy - 55, fz + (Math.random() - 0.5) * 24, 6 + Math.random() * 6, -42 - Math.random() * 14, 3 + Math.random() * 4, 3.2 + Math.random() * 0.8, 9, 26, Math.random() < 0.5 ? 0x8c8c8c : 0x9c9a98, 0.42, -2);
                if (Math.random() < 0.25) {
                    this.spawn(fx + (Math.random() - 0.5) * 20, fy - 40, fz + (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20, -90 - Math.random() * 50, (Math.random() - 0.5) * 20, 0.7 + Math.random() * 0.5, 3, 1.5, 0x30a0ff, 1, 0);
                }
                this.fires.set(key, t + 0.32 + Math.random() * 0.12);
            }
        }
        if (this.fires.size > 64) {
            this.fires.clear();
        }

        // particles
        for (let i: number = 0; i < this.count; i++) {
            this.age[i] += dt;
            if (this.age[i] >= this.life[i]) {
                this.count--;
                this.px[i] = this.px[this.count];
                this.py[i] = this.py[this.count];
                this.pz[i] = this.pz[this.count];
                this.vx[i] = this.vx[this.count];
                this.vy[i] = this.vy[this.count];
                this.vz[i] = this.vz[this.count];
                this.age[i] = this.age[this.count];
                this.life[i] = this.life[this.count];
                this.s0[i] = this.s0[this.count];
                this.s1[i] = this.s1[this.count];
                this.col[i] = this.col[this.count];
                this.a0[i] = this.a0[this.count];
                this.grav[i] = this.grav[this.count];
                this.flut[i] = this.flut[this.count];
                i--;
                continue;
            }
            this.vy[i] += this.grav[i] * dt;
            this.px[i] += this.vx[i] * dt + (this.flut[i] !== 0 ? Math.sin(this.age[i] * 2.6 + this.flut[i]) * 45 * dt : 0);
            this.py[i] += this.vy[i] * dt;
            this.pz[i] += this.vz[i] * dt;
        }

        this.stepSpores(dt);
        this.stepBoss(dt);
        this.stepLeaves(dt);
        this.stepFish(dt);
        this.stepBirds(dt);
        this.stepFlies(dt);
        return dt;
    }

    // glowing spores drift up from under the caps of mushrooms near you; the bigger the mushroom, the more
    private static stepSpores(dt: number): void {
        const n: number = this.pointCount[LocKind.SHROOM];
        if (n === 0 || this.focusX < 0) {
            return;
        }
        const p: Float32Array = this.points[LocKind.SHROOM];
        const COLS: number[] = [0xffffc0, 0xf0c8ff, 0xc0ffd8, 0xffffff];
        let budget: number = Math.min(3, Math.floor(dt * 45 + Math.random()));
        for (let tries: number = 0; tries < 10 && budget > 0; tries++) {
            const i: number = (Math.random() * n) | 0;
            const h: number = this.shroomH[i];
            if (Math.hypot(p[i * 3] - this.focusX, p[i * 3 + 2] - this.focusZ) > 14 * 128 || Math.random() * 900 > h + 150) {
                continue;
            }
            const a: number = Math.random() * 6.283;
            const r: number = h * (0.15 + Math.random() * 0.4);
            this.spawn(p[i * 3] + Math.cos(a) * r, p[i * 3 + 1] - h * (0.25 + Math.random() * 0.35), p[i * 3 + 2] + Math.sin(a) * r, (Math.random() - 0.5) * 10, -8 - Math.random() * 14, (Math.random() - 0.5) * 10, 4 + Math.random() * 3, 3.2, 1.2, COLS[(Math.random() * COLS.length) | 0], 0.9, 0);
            this.flut[this.count - 1] = Math.random() * 6 + 0.1;
            budget--;
        }
    }

    private static stepBirds(dt: number): void {
        const fx: number = this.focusX;
        const fz: number = this.focusZ;
        const water: Float32Array | null = this.water;
        if (fx < 0 || !water) {
            this.birds.length = 0;
            return;
        }
        // drop birds whose circle drifted far from you
        this.birds = this.birds.filter(b => Math.hypot(b.cx - fx, b.cz - fz) < 16 * 128);
        if (this.birds.length < 4 && Math.random() < dt * 0.8) {
            // a circle over open sea, 3 to 10 tiles away
            for (let tries: number = 0; tries < 24; tries++) {
                const ang: number = Math.random() * Math.PI * 2;
                const dist: number = (3 + Math.random() * 7) * 128;
                const x: number = fx + Math.cos(ang) * dist;
                const z: number = fz + Math.sin(ang) * dist;
                const tx: number = (x / 128) | 0;
                const tz: number = (z / 128) | 0;
                if (tx < 0 || tz < 0 || tx >= this.waterW || tz >= this.waterH || water[(tz * this.waterW + tx) * 2] < 1.5) {
                    continue;
                }
                this.birds.push({ cx: x, cz: z, r: 220 + Math.random() * 380, w: (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.25), a: Math.random() * Math.PI * 2, y: this.sea - 330 - Math.random() * 220, flap: 0, phase: Math.random() * 10, bob: Math.random() * 6 });
                break;
            }
        }
        for (const b of this.birds) {
            b.a += b.w * dt;
            b.phase += dt;
        }
    }

    private static stepFlies(dt: number): void {
        const n: number = this.pointCount[LocKind.FLOWER];
        const p: Float32Array = this.points[LocKind.FLOWER];
        const fx: number = this.focusX;
        const fz: number = this.focusZ;
        if (n === 0 || fx < 0) {
            this.flies.length = 0;
            return;
        }
        this.flies = this.flies.filter(f => Math.hypot(f.ax - fx, f.az - fz) < 9 * 128);
        const want: number = Math.min(6, Math.ceil(n / 5));
        if (this.flies.length < want) {
            // start at a flower near you, so they're where you look
            let i: number = (Math.random() * n) | 0;
            for (let tries: number = 0; tries < 12 && Math.hypot(p[i * 3] - fx, p[i * 3 + 2] - fz) > 6 * 128; tries++) {
                i = (Math.random() * n) | 0;
            }
            const COLS: number[] = [0x40e0ff, 0xffffff, 0x2080ff, 0xff9050, 0x60f0f0];
            this.flies.push({ ax: p[i * 3], ay: p[i * 3 + 1], az: p[i * 3 + 2], x: p[i * 3], y: p[i * 3 + 1] - 60, z: p[i * 3 + 2], tx: p[i * 3], tz: p[i * 3 + 2], hop: 0, phase: Math.random() * 10, col: COLS[(Math.random() * COLS.length) | 0], head: 0 });
        }
        for (const f of this.flies) {
            f.phase += dt;
            f.hop -= dt;
            if (f.hop <= 0) {
                // pick a new spot round its patch; now and then move on to another flower
                if (Math.random() < 0.15) {
                    const i: number = (Math.random() * n) | 0;
                    if (Math.hypot(p[i * 3] - f.ax, p[i * 3 + 2] - f.az) < 6 * 128) {
                        f.ax = p[i * 3];
                        f.ay = p[i * 3 + 1];
                        f.az = p[i * 3 + 2];
                    }
                }
                f.tx = f.ax + (Math.random() - 0.5) * 220;
                f.tz = f.az + (Math.random() - 0.5) * 220;
                f.hop = 0.6 + Math.random() * 1.2;
            }
            const dx: number = f.tx - f.x;
            const dz: number = f.tz - f.z;
            const k: number = Math.min(1, dt * 1.6);
            f.x += dx * k + Math.sin(f.phase * 7.3) * 18 * dt;
            f.z += dz * k + Math.cos(f.phase * 6.1) * 18 * dt;
            f.y = f.ay - 45 - 22 * (0.5 + 0.5 * Math.sin(f.phase * 2.3)) - 8 * Math.abs(Math.sin(f.phase * 9));
            if (Math.abs(dx) + Math.abs(dz) > 4) {
                f.head = Math.atan2(dz, dx);
            }
        }
    }

    // a leaf now and then from the trees near you, drifting down and side to side
    private static stepLeaves(dt: number): void {
        const n: number = this.pointCount[LocKind.TREE];
        if (n === 0 || this.focusX < 0 || Math.random() > dt * 1.6) {
            return;
        }
        const p: Float32Array = this.points[LocKind.TREE];
        const i: number = (Math.random() * n) | 0;
        const x: number = p[i * 3];
        const ground: number = p[i * 3 + 1];
        const z: number = p[i * 3 + 2];
        const h: number = this.treeH[i];
        if (h < 150 || Math.hypot(x - this.focusX, z - this.focusZ) > 9 * 128) {
            return;
        }
        const top: number = ground - h * (0.45 + Math.random() * 0.35);
        const fall: number = 38 + Math.random() * 14;
        const COLS: number[] = [0x2a7a4a, 0x3a8c5a, 0x2c9a8a, 0x1e6aa8];
        this.spawn(x + (Math.random() - 0.5) * h * 0.5, top, z + (Math.random() - 0.5) * h * 0.5, 8 + Math.random() * 6, fall, 4, (ground - top) / fall + 0.4, 4, 4, COLS[(Math.random() * COLS.length) | 0], 1, 0);
        this.flut[this.count - 1] = Math.random() * 6 + 0.1;
    }

    // fish: now and then one leaps out of the sea or the pond near you, with a splash going in and out
    private static fish: { x: number; z: number; y: number; dx: number; dz: number; t: number }[] = [];

    private static stepFish(dt: number): void {
        const water: Float32Array | null = this.water;
        for (const f of this.fish) {
            f.t += dt;
            if (f.t >= 0.75 && f.t - dt < 0.75) {
                this.splash(f.x + f.dx * 150, f.y, f.z + f.dz * 150, 6);
            }
        }
        this.fish = this.fish.filter(f => f.t < 0.8);
        if (!water || this.focusX < 0 || Math.random() > dt * 0.6) {
            return;
        }
        for (let tries: number = 0; tries < 16; tries++) {
            const ang: number = Math.random() * Math.PI * 2;
            const dist: number = (2 + Math.random() * 4) * 128;
            const x: number = this.focusX + Math.cos(ang) * dist;
            const z: number = this.focusZ + Math.sin(ang) * dist;
            const tx: number = (x / 128) | 0;
            const tz: number = (z / 128) | 0;
            if (tx < 0 || tz < 0 || tx >= this.waterW || tz >= this.waterH || water[(tz * this.waterW + tx) * 2] < 1.2) {
                continue;
            }
            const y: number = water[(tz * this.waterW + tx) * 2 + 1];
            const dir: number = Math.random() * Math.PI * 2;
            const f = { x, z, y, dx: Math.cos(dir), dz: Math.sin(dir), t: 0 };
            this.fish.push(f);
            this.splash(x, y, z, 6);
            break;
        }
    }

    private static splash(x: number, y: number, z: number, n: number): void {
        for (let i: number = 0; i < n; i++) {
            const ang: number = Math.random() * Math.PI * 2;
            const sp: number = 30 + Math.random() * 60;
            this.spawn(x, y - 4, z, Math.cos(ang) * sp, -120 - Math.random() * 90, Math.sin(ang) * sp, 0.4 + Math.random() * 0.2, 5, 3, 0xfff4ea, 0.95, 800);
        }
    }

    // a burst of gold stars round you when a skill levels up
    static levelUp(): void {
        if (this.focusX < 0) {
            return;
        }
        for (let i: number = 0; i < 28; i++) {
            const ang: number = (i / 28) * Math.PI * 2 + Math.random() * 0.2;
            const sp: number = 110 + Math.random() * 60;
            const gold: boolean = i % 3 !== 0;
            this.spawn(this.focusX, this.focusY - 90, this.focusZ, Math.cos(ang) * sp, -60 - Math.random() * 120, Math.sin(ang) * sp, 1.1 + Math.random() * 0.5, gold ? 7 : 5, 3, gold ? 0x30d0ff : 0xe0ffff, 1, 60);
        }
        for (let i: number = 0; i < 10; i++) {
            this.spawn(this.focusX + (Math.random() - 0.5) * 60, this.focusY - 20, this.focusZ + (Math.random() - 0.5) * 60, 0, -160 - Math.random() * 80, 0, 1.2, 5, 2, 0x60e8ff, 1, 0);
        }
    }

    // where you are (scene units), for things that fall away from you
    static focus(): number[] | null {
        return this.focusX < 0 ? null : [this.focusX, this.focusY, this.focusZ];
    }

    // ---- the Capwood's folk and its boss (set each frame by Client.pushNpcs)
    static glowNpcs: Set<number> = new Set(); // npc slots that glow like the mushrooms
    static wyrmName: string = '';
    static wyrmHp: number = 1; // 0..1, as far as the client knows
    static wyrmSeen: number = -1; // GpuFx.now() when last drawn
    static wyrmShakeUntil: number = 0;
    private static wyrmSeq: number = -1;

    // the Sporewyrm this frame: x, z its middle (scene units), with its animation. Its two breath animations drive the show:
    // while 86 plays it rears and swells (motes mark how far the cloud will reach); when that ends the cloud bursts outwards.
    static wyrm(name: string, x: number, y: number, z: number, seq: number, hp: number): void {
        this.wyrmName = name;
        this.wyrmHp = hp;
        this.wyrmSeen = this.now();
        const REACH: number = 5.5 * 128;
        if (seq === 86) {
            // a ring of motes at the edge of the cloud to come, drawn in towards the wyrm
            for (let i: number = 0; i < 7; i++) {
                const a: number = Math.random() * 6.283;
                const r: number = REACH * (0.95 + Math.random() * 0.1);
                this.spawn(x + Math.cos(a) * r, y - 10 - Math.random() * 50, z + Math.sin(a) * r, -Math.cos(a) * 150, -40, -Math.sin(a) * 150, 1.3, 13, 4, Math.random() < 0.5 ? 0x60ffd0 : 0xa0ffff, 1, 0);
            }
        } else if (this.wyrmSeq === 86) {
            // the burst: a rolling wall of spores out to the edge, and the ground shakes
            for (let i: number = 0; i < 160; i++) {
                const a: number = Math.random() * 6.283;
                const v: number = REACH * (0.5 + Math.random() * 0.6);
                this.spawn(x + Math.cos(a) * 150, y - 40 - Math.random() * 200, z + Math.sin(a) * 150, Math.cos(a) * v, -20 - Math.random() * 60, Math.sin(a) * v, 1.1 + Math.random() * 0.7, 14, 42, [0x70e8c0, 0xa0ffe0, 0xd0a0e0][i % 3], 0.8, 30);
            }
            this.wyrmShakeUntil = this.now() + 0.6;
        }
        this.wyrmSeq = seq;
    }

    // dust along a trunk that just hit the ground
    static dust(x: number, y: number, z: number, dx: number, dz: number, len: number): void {
        for (let i: number = 0; i < 18; i++) {
            const k: number = Math.random() * len;
            const ang: number = Math.random() * Math.PI * 2;
            const sp: number = 20 + Math.random() * 40;
            this.spawn(x + dx * k, y - 10, z + dz * k, Math.cos(ang) * sp, -25 - Math.random() * 30, Math.sin(ang) * sp, 1.0 + Math.random() * 0.5, 8, 18, Math.random() < 0.5 ? 0x5a7a8c : 0x6c8898, 0.45, -3);
        }
        for (let i: number = 0; i < 8; i++) {
            const k: number = 0.4 + Math.random() * 0.6;
            this.spawn(x + dx * len * k, y - 20, z + dz * len * k, (Math.random() - 0.5) * 120, -150 - Math.random() * 100, (Math.random() - 0.5) * 120, 0.6, 5, 4, 0x2a7a4a, 1, 700);
        }
    }

    // ---- geometry

    private static buf: ArrayBuffer = new ArrayBuffer(28 * 6 * 2600);
    private static f32: Float32Array = new Float32Array(GpuFx.buf);
    private static u32: Uint32Array = new Uint32Array(GpuFx.buf);
    private static verts: number = 0;
    private static ex: number = 0;
    private static ey: number = 0;
    private static ez: number = 0;

    private static vert(x: number, y: number, z: number, col: number, a: number): void {
        const o: number = this.verts * 7;
        if (o + 7 > this.f32.length) {
            return;
        }
        this.f32[o] = x - this.ex;
        this.f32[o + 1] = y - this.ey;
        this.f32[o + 2] = z - this.ez;
        this.f32[o + 3] = 0;
        this.f32[o + 4] = 0;
        this.f32[o + 5] = -1;
        // colour bytes R, G, B, A in memory: col is 0xBBGGRR
        this.u32[o + 6] = ((Math.max(0, Math.min(255, a * 255)) << 24) | (col & 0xffffff)) >>> 0;
        this.verts++;
    }

    // Builds this frame's triangles, relative to the camera. Returns the vertex count; data in GpuFx.data().
    static build(eyeX: number, eyeY: number, eyeZ: number, sinYaw: number, cosYaw: number, sinPitch: number, cosPitch: number): number {
        this.verts = 0;
        if (!this.enabled) {
            return 0;
        }
        this.step();
        this.ex = eyeX;
        this.ey = eyeY;
        this.ez = eyeZ;
        // camera right and up in the scene (see GpuWorld's vertex shader)
        const rx: number = cosYaw;
        const rz: number = sinYaw;
        const ux: number = -sinPitch * sinYaw;
        const uy: number = -cosPitch;
        const uz: number = sinPitch * cosYaw;

        for (let i: number = 0; i < this.count; i++) {
            const t: number = this.age[i] / this.life[i];
            const s: number = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
            const a: number = this.a0[i] * (t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3);
            const x: number = this.px[i];
            const y: number = this.py[i];
            const z: number = this.pz[i];
            const c: number = this.col[i];
            // a square facing the camera
            const ax: number = (rx + ux) * s;
            const ay: number = uy * s;
            const az: number = (rz + uz) * s;
            const bx: number = (rx - ux) * s;
            const by: number = -uy * s;
            const bz: number = (rz - uz) * s;
            this.vert(x - ax, y - ay, z - az, c, a);
            this.vert(x + bx, y + by, z + bz, c, a);
            this.vert(x + ax, y + ay, z + az, c, a);
            this.vert(x - ax, y - ay, z - az, c, a);
            this.vert(x + ax, y + ay, z + az, c, a);
            this.vert(x - bx, y - by, z - bz, c, a);
        }

        this.drawBoss();

        // gulls: two wings in a shallow V, flapping in bursts then gliding
        for (const b of this.birds) {
            const x: number = b.cx + Math.cos(b.a) * b.r;
            const z: number = b.cz + Math.sin(b.a) * b.r;
            const y: number = b.y + Math.sin(b.phase * 0.7 + b.bob) * 30;
            const hx: number = -Math.sin(b.a) * Math.sign(b.w);
            const hz: number = Math.cos(b.a) * Math.sign(b.w);
            const flapping: boolean = Math.sin(b.phase * 0.9 + b.bob) > 0.1;
            const lift: number = flapping ? Math.sin(b.phase * 11) : 0.25;
            this.wings(x, y, z, hx, hz, 34, 9, lift * 0.7 - 0.15, 0xf4f4f0, 0x707478);
        }

        // leaping fish: a silver diamond on an arc, nose first
        for (const f of this.fish) {
            const t: number = f.t / 0.75;
            if (t >= 1) {
                continue;
            }
            const x: number = f.x + f.dx * 150 * t;
            const z: number = f.z + f.dz * 150 * t;
            const y: number = f.y - Math.sin(t * Math.PI) * 90;
            const pitch: number = Math.cos(t * Math.PI) * 0.9; // nose up, then down
            const hx: number = f.dx * Math.cos(pitch) * 20;
            const hz: number = f.dz * Math.cos(pitch) * 20;
            const hy: number = -Math.sin(pitch) * 20;
            const sx: number = -f.dz * 7;
            const sz: number = f.dx * 7;
            this.vert(x + hx, y + hy, z + hz, 0xd8d0c8, 1);
            this.vert(x + sx, y - 3, z + sz, 0xa09890, 1);
            this.vert(x - hx, y - hy, z - hz, 0x706860, 1);
            this.vert(x + hx, y + hy, z + hz, 0xd8d0c8, 1);
            this.vert(x - sx, y - 3, z - sz, 0xa09890, 1);
            this.vert(x - hx, y - hy, z - hz, 0x706860, 1);
            // tail
            this.vert(x - hx, y - hy, z - hz, 0x706860, 1);
            this.vert(x - hx * 1.5 + sx, y - hy * 1.5, z - hz * 1.5 + sz, 0x605850, 1);
            this.vert(x - hx * 1.5 - sx, y - hy * 1.5, z - hz * 1.5 - sz, 0x605850, 1);
        }

        // butterflies: tiny wings beating fast
        for (const f of this.flies) {
            const hx: number = Math.cos(f.head);
            const hz: number = Math.sin(f.head);
            const lift: number = 0.2 + 0.8 * Math.abs(Math.sin(f.phase * 16));
            this.wings(f.x, f.y, f.z, hx, hz, 12, 8, lift * 1.2, f.col, f.col);
        }
        return this.verts;
    }

    // two triangle wings off a body heading (hx, hz); lift 0 = flat, 1 = straight up
    private static wings(x: number, y: number, z: number, hx: number, hz: number, span: number, chord: number, lift: number, col: number, tip: number): void {
        const sx: number = -hz;
        const sz: number = hx;
        const up: number = Math.sin(lift * 1.3) * span;
        const out: number = Math.cos(lift * 1.3) * span;
        for (const side of [-1, 1]) {
            const tx: number = x + sx * out * side - hx * chord * 0.4;
            const tz: number = z + sz * out * side - hz * chord * 0.4;
            const ty: number = y - up;
            this.vert(x + hx * chord, y, z + hz * chord, col, 1);
            this.vert(x - hx * chord * 0.6, y, z - hz * chord * 0.6, col, 1);
            this.vert(tx, ty, tz, tip, 1);
        }
    }


    // ---------------------------------------------------------------- the Hollow King (mockup)
    // The boss's own effects: embers from the core, braziers, and the telegraphed attacks: a ground slam (dark circle
    // that fills, then a shockwave), falling rocks on marked tiles, roots that grab you, thorn volleys, fireballs and
    // spore clouds. The arena's mood (violet dusk, glowing core and fire) is GpuWorld's u_mood, eased from 'mood'.
    static mood: number = 0; // 0 none, 1 arena, 2 enraged (eased)
    static moodTarget: number = 0;
    static shake: number = 0;
    static bossAt: number[] | null = null; // x, ground y, z, yaw, phase
    private static bossSeenAt: number = -10;
    private static bossEmber: number = 0;
    static enraged: boolean = false;
    private static decals: { x: number; y: number; z: number; r: number; t: number; life: number; col: number; kind: number }[] = [];
    private static drops: { x: number; y: number; z: number; t: number; wait: number }[] = [];
    private static grabs: { x: number; y: number; z: number; t: number; life: number }[] = [];
    private static shots: { x: number; y: number; z: number; tx: number; ty: number; tz: number; t: number; dur: number; kind: number }[] = [];
    private static clouds: { x: number; y: number; z: number; t: number; life: number; next: number }[] = [];

    // seq ids of his animations (data/src/pack/seq.pack, wm_king_*) and the frame each one lands on
    private static readonly KING_SLAM: number = 1029;
    private static readonly KING_THROW: number = 1030;
    private static readonly KING_CAST: number = 1031;
    private static bossSeq: number = -1;
    private static bossTarget: number[] = []; // the tiles the attack in progress will hit: x, z pairs (tile corners)

    static bossSeen(x: number, y: number, z: number, yaw: number, phase: number, seq: number, frame: number, frames: number): void {
        this.bossAt = [x, y, z, yaw, phase];
        this.bossSeenAt = this.time;
        void frames;
        const prev: number | undefined = this.lastFrame.get(-100);
        this.lastFrame.set(-100, frame);
        const me: number[] | null = this.focus();
        if (seq !== this.bossSeq) {
            // a new attack starts: mark exactly the tiles it will hit, for exactly as long as the wind-up lasts
            this.bossSeq = seq;
            if (seq === this.KING_SLAM) {
                // where the maul's head comes down: ahead of him and off to his left hand
                const a: number = (yaw / 2048) * Math.PI * 2;
                const hx: number = x - Math.sin(a) * 434 - Math.cos(a) * 142;
                const hz: number = z - Math.cos(a) * 434 + Math.sin(a) * 142;
                this.bossTarget = this.block(hx, hz, 1);
                this.warn(this.bossTarget, y, 3); // the maul lands 3 ticks after he starts to lift it
            } else if (seq === this.KING_THROW && me) {
                // thorns: your tile and four more round it
                const t: number[] = this.block(me[0], me[2], 0);
                for (const [dx, dz] of [[-2, 1], [1, 2], [2, -1], [-1, -2]]) {
                    t.push(t[0] + dx * 128, t[1] + dz * 128);
                }
                this.bossTarget = t;
                this.warn(t, y, 2); // thrown on tick 1, lands on tick 2
            } else if (seq === this.KING_CAST && me) {
                this.bossTarget = this.block(me[0], me[2], 1);
                this.warn(this.bossTarget, y, 4, 0xe050a0); // hurled on tick 3, lands on tick 4
            }
        }
        if (prev === undefined || prev === frame) {
            return;
        }
        const t: number[] = this.bossTarget;
        if (seq === this.KING_SLAM && frame === 45) {
            this.slam(t, y);
        } else if (seq === this.KING_THROW && frame === 15) {
            this.volley(t, y);
        } else if (seq === this.KING_CAST && frame === 45) {
            this.fireball(t, y);
        }
    }

    // a point in front of the boss, n units out
    private static ahead(n: number): number[] {
        const b: number[] = this.bossAt!;
        const a: number = (b[3] / 2048) * Math.PI * 2;
        return [b[0] - Math.sin(a) * n, b[2] - Math.cos(a) * n];
    }

    // the tiles in a square round the tile under (x, z): r = 0 one tile, 1 three by three. Returns tile corners.
    static block(x: number, z: number, r: number): number[] {
        const tx: number = Math.floor(x / 128);
        const tz: number = Math.floor(z / 128);
        const out: number[] = [];
        for (let dx: number = -r; dx <= r; dx++) {
            for (let dz: number = -r; dz <= r; dz++) {
                out.push((tx + dx) * 128, (tz + dz) * 128);
            }
        }
        return out;
    }

    // warn of a hit: each tile gets a bright edge and a fill that grows until it covers the tile the moment it lands
    static readonly TICK: number = 0.6;

    static warn(tiles: number[], y: number, ticks: number, col: number = 0x2850f0): void {
        for (let i: number = 0; i < tiles.length; i += 2) {
            this.decals.push({ x: tiles[i], y, z: tiles[i + 1], r: ticks, t: 0, life: ticks * this.TICK, col, kind: 4 });
        }
    }

    // the hit itself: the tiles flash and throw up dust, nothing outside them
    private static strike(tiles: number[], y: number, col: number, dust: number): void {
        for (let i: number = 0; i < tiles.length; i += 2) {
            this.decals.push({ x: tiles[i], y, z: tiles[i + 1], r: 128, t: 0, life: 0.5, col, kind: 5 });
            for (let k: number = 0; k < dust; k++) {
                this.spawn(tiles[i] + Math.random() * 128, y - 8, tiles[i + 1] + Math.random() * 128, (Math.random() - 0.5) * 50, -70 - Math.random() * 150, (Math.random() - 0.5) * 50, 0.7 + Math.random() * 0.5, 12, 30, Math.random() < 0.5 ? 0x6c7c88 : 0x58646e, 0.5, 120);
            }
        }
    }

    private static centre(tiles: number[]): number[] {
        let x: number = 0;
        let z: number = 0;
        for (let i: number = 0; i < tiles.length; i += 2) {
            x += tiles[i] + 64;
            z += tiles[i + 1] + 64;
        }
        return [x / (tiles.length / 2), z / (tiles.length / 2)];
    }

    static slam(tiles: number[], y: number): void {
        this.strike(tiles, y, 0xa0d0ff, 5);
        this.shake = Math.max(this.shake, 1);
        const [x, z] = this.centre(tiles);
        for (let i: number = 0; i < 26; i++) {
            const a: number = Math.random() * Math.PI * 2;
            const sp: number = 60 + Math.random() * 150;
            this.spawn(x, y - 20, z, Math.cos(a) * sp, -380 - Math.random() * 320, Math.sin(a) * sp, 1.1, 9 + Math.random() * 7, 7, Math.random() < 0.5 ? 0x4a4550 : 0x5e5a64, 1, 1100);
        }
    }

    // a rock falls on the tile under (x, z)
    static rockfall(x: number, y: number, z: number, ticks: number = 3): void {
        const t: number[] = this.block(x, z, 0);
        this.warn(t, y, ticks);
        this.drops.push({ x: t[0] + 64, y, z: t[1] + 64, t: 0, wait: ticks * this.TICK - 0.45 });
    }

    // roots burst up through the tile under (x, z)
    static rootGrab(x: number, y: number, z: number, ticks: number = 2, life: number = 3): void {
        const t: number[] = this.block(x, z, 0);
        this.warn(t, y, ticks, 0x50c878);
        this.pending.push({ t: ticks * this.TICK, tiles: t, y, kind: 2 });
        void life;
    }

    static volley(tiles: number[], y: number): void {
        const [sx, sz] = this.ahead(140);
        const sy: number = (this.bossAt ? this.bossAt[1] : y) - 330;
        for (let i: number = 0; i < tiles.length; i += 2) {
            for (let k: number = 0; k < 2; k++) {
                this.shots.push({ x: sx + (Math.random() - 0.5) * 80, y: sy, z: sz, tx: tiles[i] + 34 + k * 60, ty: y - 10, tz: tiles[i + 1] + 34 + k * 60, t: -k * 0.08, dur: this.TICK - 0.1, kind: 0 });
            }
        }
        this.pending.push({ t: this.TICK, tiles, y, kind: 0 });
    }

    static fireball(tiles: number[], y: number): void {
        const [sx, sz] = this.ahead(160);
        const sy: number = (this.bossAt ? this.bossAt[1] : y) - 420;
        const [tx, tz] = this.centre(tiles);
        this.shots.push({ x: sx, y: sy, z: sz, tx, ty: y - 40, tz, t: 0, dur: this.TICK, kind: 1 });
        this.pending.push({ t: this.TICK, tiles, y, kind: 1 });
    }

    // spores hang over exactly these tiles for a while
    static sporeCloud(tiles: number[], y: number, life: number = 5): void {
        for (let i: number = 0; i < tiles.length; i += 2) {
            this.decals.push({ x: tiles[i], y, z: tiles[i + 1], r: 128, t: 0, life, col: 0x7a3c6e, kind: 3 });
            this.clouds.push({ x: tiles[i] + 64, y, z: tiles[i + 1] + 64, t: 0, life, next: Math.random() * 0.3 });
        }
    }

    private static pending: { t: number; tiles: number[]; y: number; kind: number }[] = [];

    private static stepBoss(dt: number): void {
        const t: number = this.time;
        const seen: boolean = t - this.bossSeenAt < 1;
        this.moodTarget = seen ? (this.enraged ? 2 : 1) : 0;
        this.mood += (this.moodTarget - this.mood) * Math.min(1, dt * 1.5);
        this.shake = Math.max(0, this.shake - dt * 2.2);

        // braziers: tall flickering flames, the odd violet spark
        const br: Float32Array = this.points[LocKind.BRAZIER];
        for (let i: number = 0; i < this.pointCount[LocKind.BRAZIER]; i++) {
            const x: number = br[i * 3];
            const y: number = br[i * 3 + 1];
            const z: number = br[i * 3 + 2];
            for (let k: number = 0; k < 2; k++) {
                if (Math.random() < dt * 22) {
                    this.spawn(x + (Math.random() - 0.5) * 50, y - 150, z + (Math.random() - 0.5) * 50, (Math.random() - 0.5) * 20, -140 - Math.random() * 90, (Math.random() - 0.5) * 20, 0.45 + Math.random() * 0.25, 15, 3, Math.random() < 0.5 ? 0x1e8cff : 0x46c8ff, 1, -40);
                }
            }
            if (Math.random() < dt * 3) {
                this.spawn(x, y - 170, z, (Math.random() - 0.5) * 60, -200 - Math.random() * 120, (Math.random() - 0.5) * 60, 1.2, 4, 1.5, Math.random() < 0.4 ? 0xff70c0 : 0x30b0ff, 1, 20);
            }
        }

        // the boss: embers off the burning core, more as he weakens
        const b: number[] | null = this.bossAt;
        if (b && seen) {
            const phase: number = b[4];
            const rate: number = phase === 1 ? 8 : phase === 2 ? 16 : 40;
            this.bossEmber += dt * rate * (this.enraged ? 2 : 1);
            const [cx, cz] = this.ahead(80);
            while (this.bossEmber >= 1) {
                this.bossEmber--;
                const violet: boolean = phase === 3 && Math.random() < 0.35;
                this.spawn(cx + (Math.random() - 0.5) * 60, b[1] - 460 + (Math.random() - 0.5) * 60, cz + (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, -70 - Math.random() * 110, (Math.random() - 0.5) * 60, 1.2 + Math.random() * 0.9, phase === 3 ? 7 : 5, 1.5, violet ? 0xff70c0 : Math.random() < 0.5 ? 0x1e8cff : 0x46c8ff, 1, -15);
            }
            if (phase === 3 || this.enraged) {
                // spores drifting through the whole arena
                if (Math.random() < dt * 10) {
                    const a: number = Math.random() * Math.PI * 2;
                    const r: number = Math.random() * 900;
                    this.spawn(b[0] + Math.cos(a) * r, b[1] - 40 - Math.random() * 200, b[2] + Math.sin(a) * r, (Math.random() - 0.5) * 20, -20 - Math.random() * 20, (Math.random() - 0.5) * 20, 3 + Math.random() * 2, 5, 3, Math.random() < 0.5 ? 0x9ce07a : 0xe07ad2, 0.8, -2);
                }
            }
        }

        for (let i: number = this.pending.length - 1; i >= 0; i--) {
            const q = this.pending[i];
            q.t -= dt;
            if (q.t <= 0) {
                if (q.kind === 1) {
                    this.shake = Math.max(this.shake, 0.6);
                    this.strike(q.tiles, q.y, 0x46c8ff, 2);
                    const [cx, cz] = this.centre(q.tiles);
                    for (let k: number = 0; k < 40; k++) {
                        this.spawn(cx + (Math.random() - 0.5) * 300, q.y - 20, cz + (Math.random() - 0.5) * 300, (Math.random() - 0.5) * 80, -120 - Math.random() * 260, (Math.random() - 0.5) * 80, 0.6 + Math.random() * 0.4, 14, 3, k % 3 ? 0x1e8cff : 0x46c8ff, 1, 300);
                    }
                    this.sporeCloud(q.tiles, q.y, 4);
                } else if (q.kind === 2) {
                    this.grabs.push({ x: q.tiles[0] + 64, y: q.y, z: q.tiles[1] + 64, t: 0, life: 3 });
                    this.strike(q.tiles, q.y, 0x5aa078, 6);
                } else {
                    this.strike(q.tiles, q.y, 0x6a9ab4, 3);
                }
                this.pending.splice(i, 1);
            }
        }
        for (let i: number = this.decals.length - 1; i >= 0; i--) {
            const d = this.decals[i];
            d.t += dt;
            if (d.t >= d.life) {
                this.decals.splice(i, 1);
            }
        }
        for (let i: number = this.drops.length - 1; i >= 0; i--) {
            const d = this.drops[i];
            d.t += dt;
            if (d.t >= d.wait + 0.45) {
                // the rock lands: its tile flashes, dust and chips, a little shake
                this.shake = Math.max(this.shake, 0.55);
                this.strike([d.x - 64, d.z - 64], d.y, 0xa0d0ff, 6);
                for (let k: number = 0; k < 10; k++) {
                    const a: number = Math.random() * Math.PI * 2;
                    const sp: number = 60 + Math.random() * 120;
                    this.spawn(d.x, d.y - 20, d.z, Math.cos(a) * sp, -150 - Math.random() * 300, Math.sin(a) * sp, 0.8, 12, 8, 0x55505a, 1, 1000);
                }
                this.drops.splice(i, 1);
            }
        }
        for (let i: number = this.grabs.length - 1; i >= 0; i--) {
            this.grabs[i].t += dt;
            if (this.grabs[i].t >= this.grabs[i].life) {
                this.grabs.splice(i, 1);
            }
        }
        for (let i: number = this.shots.length - 1; i >= 0; i--) {
            const s = this.shots[i];
            s.t += dt;
            if (s.t < 0) {
                continue;
            }
            const k: number = s.t / s.dur;
            const x: number = s.x + (s.tx - s.x) * k;
            const z: number = s.z + (s.tz - s.z) * k;
            const y: number = s.y + (s.ty - s.y) * k - Math.sin(k * Math.PI) * (s.kind ? 160 : 90);
            if (s.kind === 1) {
                // fireball trail
                for (let q: number = 0; q < 3; q++) {
                    this.spawn(x + (Math.random() - 0.5) * 30, y + (Math.random() - 0.5) * 30, z + (Math.random() - 0.5) * 30, 0, -30, 0, 0.35 + Math.random() * 0.2, 22, 4, Math.random() < 0.5 ? 0x1e8cff : 0x46c8ff, 1, 0);
                }
                if (Math.random() < 0.5) {
                    this.spawn(x, y, z, 0, -20, 0, 0.5, 14, 3, 0xff70c0, 1, 0);
                }
            }
            if (k >= 1) {
                this.shots.splice(i, 1);
            }
        }
        for (let i: number = this.clouds.length - 1; i >= 0; i--) {
            const c = this.clouds[i];
            c.t += dt;
            if (c.t >= c.life) {
                this.clouds.splice(i, 1);
                continue;
            }
            if (c.t >= c.next) {
                c.next = c.t + 0.3;
                const a: number = Math.random() * Math.PI * 2;
                const r: number = Math.random() * 60;
                this.spawn(c.x + Math.cos(a) * r, c.y - 10, c.z + Math.sin(a) * r, 0, -40 - Math.random() * 30, 0, 1.2, 12, 24, Math.random() < 0.5 ? 0x8a4a96 : 0x5a9a6a, 0.45, -5);
            }
        }
    }

    // flat on the ground: a filled disc (fraction f of radius r) or a ring from r0 to r1
    private static disc(x: number, y: number, z: number, r0: number, r1: number, col: number, a: number): void {
        const n: number = 28;
        for (let k: number = 0; k < n; k++) {
            const a0: number = (k / n) * Math.PI * 2;
            const a1: number = ((k + 1) / n) * Math.PI * 2;
            const c0: number = Math.cos(a0);
            const s0: number = Math.sin(a0);
            const c1: number = Math.cos(a1);
            const s1: number = Math.sin(a1);
            if (r0 <= 0) {
                this.vert(x, y, z, col, a);
                this.vert(x + c0 * r1, y, z + s0 * r1, col, a);
                this.vert(x + c1 * r1, y, z + s1 * r1, col, a);
            } else {
                this.vert(x + c0 * r0, y, z + s0 * r0, col, a);
                this.vert(x + c0 * r1, y, z + s0 * r1, col, a);
                this.vert(x + c1 * r1, y, z + s1 * r1, col, a);
                this.vert(x + c0 * r0, y, z + s0 * r0, col, a);
                this.vert(x + c1 * r1, y, z + s1 * r1, col, a);
                this.vert(x + c1 * r0, y, z + s1 * r0, col, a);
            }
        }
    }

    // a flat rectangle on the ground
    private static quad(x0: number, y: number, z0: number, x1: number, z1: number, col: number, a: number): void {
        this.vert(x0, y, z0, col, a);
        this.vert(x1, y, z0, col, a);
        this.vert(x1, y, z1, col, a);
        this.vert(x0, y, z0, col, a);
        this.vert(x1, y, z1, col, a);
        this.vert(x0, y, z1, col, a);
    }

    private static drawBoss(): void {
        for (const d of this.decals) {
            const k: number = d.t / d.life;
            const y: number = d.y - 4;
            if (d.kind === 0) {
                // telegraph: a rim that pulses, and a dark fill growing to meet it
                const pulse: number = 0.55 + 0.45 * Math.sin(d.t * 14);
                this.disc(d.x, y, d.z, d.r - 14, d.r, d.col, 0.9 * pulse);
                this.disc(d.x, y, d.z, 0, d.r * Math.min(1, k), 0x10101c, 0.55);
            } else if (d.kind === 1) {
                // shockwave ring
                const r: number = d.r * (0.15 + 0.85 * Math.sqrt(k));
                this.disc(d.x, y - 2, d.z, r * 0.82, r, d.col, 0.85 * (1 - k));
            } else if (d.kind === 2) {
                this.disc(d.x, y, d.z, 0, d.r, d.col, 0.6 * (1 - k));
            } else if (d.kind === 3) {
                const f: number = Math.min(1, d.t * 3) * Math.min(1, (d.life - d.t) * 2);
                this.quad(d.x + 2, y, d.z + 2, d.x + 126, d.z + 126, d.col, 0.4 * f);
            } else if (d.kind === 4) {
                // tile warning: a crisp edge exactly on the tile, a fill that grows from the middle and covers the
                // tile at the moment of the hit; the edge beats faster as it gets close
                // (d.r = how many ticks it lasts). The fill grows one step per game tick, so it counts the ticks down:
                // a fully lit tile means the hit lands at the end of this tick. The edge flashes on every tick.
                const tick: number = d.t / this.TICK;
                const step: number = Math.floor(tick);
                const into: number = tick - step;
                const beat: number = 1 - 0.45 * Math.min(1, into * 2.5);
                const grown: number = Math.min(1, (step + Math.min(1, into * 6)) / d.r);
                const e: number = 9;
                this.quad(d.x, y, d.z, d.x + 128, d.z + e, d.col, beat);
                this.quad(d.x, y, d.z + 128 - e, d.x + 128, d.z + 128, d.col, beat);
                this.quad(d.x, y, d.z + e, d.x + e, d.z + 128 - e, d.col, beat);
                this.quad(d.x + 128 - e, y, d.z + e, d.x + 128, d.z + 128 - e, d.col, beat);
                const h: number = (64 - e) * grown;
                this.quad(d.x + 64 - h, y, d.z + 64 - h, d.x + 64 + h, d.z + 64 + h, d.col, 0.3 + 0.35 * grown);
            } else {
                // the hit: the whole tile flashes and fades
                this.quad(d.x, y - 1, d.z, d.x + 128, d.z + 128, d.col, 0.9 * (1 - k) * (1 - k));
            }
        }
        // falling rocks: a jagged lump dropping in after the warning
        for (const d of this.drops) {
            if (d.t < d.wait) {
                continue;
            }
            const k: number = Math.min(1, (d.t - d.wait) / 0.45);
            const y: number = d.y - 1400 * (1 - k * k) - 60;
            const s: number = 85;
            const cols: number[] = [0x5e5866, 0x4a4552, 0x3a3640, 0x6c6674];
            const P: number[][] = [[0, -s, 0], [s, 0, 0], [0, 0, s], [-s, 0, 0], [0, 0, -s], [0, s * 0.8, 0]];
            const F: number[][] = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]];
            for (const [i, f] of F.entries()) {
                for (const v of f) {
                    this.vert(d.x + P[v][0], y + P[v][1], d.z + P[v][2], cols[i % 4], 1);
                }
            }
        }
        // grabbing roots: spikes bursting up in a ring, curling in
        for (const g of this.grabs) {
            const up: number = Math.min(1, g.t / 0.25) * Math.min(1, (g.life - g.t) / 0.3);
            for (let i: number = 0; i < 9; i++) {
                const a: number = (i / 9) * Math.PI * 2 + 0.3;
                const r: number = 70 + (i % 3) * 18;
                const bx: number = g.x + Math.cos(a) * r;
                const bz: number = g.z + Math.sin(a) * r;
                const h: number = (150 + (i % 4) * 30) * up;
                const tx: number = g.x + Math.cos(a) * r * 0.25 + Math.sin(g.t * 3 + i) * 10;
                const tz: number = g.z + Math.sin(a) * r * 0.25;
                const w: number = 16;
                const col: number = i % 2 ? 0x2a4a72 : 0x24425e;
                this.vert(bx - Math.sin(a) * w, g.y, bz + Math.cos(a) * w, col, 1);
                this.vert(bx + Math.sin(a) * w, g.y, bz - Math.cos(a) * w, col, 1);
                this.vert(tx, g.y - h, tz, 0x3e7a5e, 1);
                this.vert(bx - Math.cos(a) * w, g.y, bz - Math.sin(a) * w, col, 1);
                this.vert(bx + Math.cos(a) * w, g.y, bz + Math.sin(a) * w, col, 1);
                this.vert(tx, g.y - h, tz, 0x3e7a5e, 1);
            }
        }
        // thorns in flight: long thin darts
        for (const s of this.shots) {
            if (s.t < 0 || s.kind !== 0) {
                continue;
            }
            const k: number = s.t / s.dur;
            const x: number = s.x + (s.tx - s.x) * k;
            const z: number = s.z + (s.tz - s.z) * k;
            const y: number = s.y + (s.ty - s.y) * k - Math.sin(k * Math.PI) * 90;
            const dx: number = s.tx - s.x;
            const dz: number = s.tz - s.z;
            const dl: number = Math.hypot(dx, dz) || 1;
            const hx: number = (dx / dl) * 80;
            const hz: number = (dz / dl) * 80;
            const dy: number = Math.cos(k * Math.PI) * -25;
            this.vert(x + hx, y - dy, z + hz, 0x6a9ab4, 1);
            this.vert(x - hx - hz * 0.2, y + dy, z - hz + hx * 0.2, 0x284a6a, 1);
            this.vert(x - hx + hz * 0.2, y + dy, z - hz - hx * 0.2, 0x284a6a, 1);
            this.vert(x + hx, y - dy, z + hz, 0x6a9ab4, 1);
            this.vert(x - hx, y + dy - 16, z - hz, 0x284a6a, 1);
            this.vert(x - hx, y + dy + 16, z - hz, 0x284a6a, 1);
        }
    }

    static data(): Uint8Array {
        return new Uint8Array(this.buf, 0, this.verts * 28);
    }
}
(globalThis as unknown as { GpuFx: typeof GpuFx }).GpuFx = GpuFx;
