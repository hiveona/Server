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
    ROCK = 6
}

const enum Fx {
    CHOP = 1,
    SPARK = 2,
    SPLASH = 3,
    MINE = 4
}

const MAX = 700; // particles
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
    private static points: Float32Array[] = [new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3), new Float32Array(MAX_POINTS * 3)];
    private static pointCount: Int32Array = new Int32Array(7);
    private static lastPoints: Float32Array[] = GpuFx.points.map(p => new Float32Array(p.length));
    private static lastPointCount: Int32Array = new Int32Array(7);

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
            } else if (name === 'anvil') {
                k = LocKind.ANVIL;
            } else if (/flower|daisies|daisy/.test(name)) {
                k = LocKind.FLOWER;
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
        for (let k: number = 0; k < 7; k++) {
            this.lastPoints[k].set(this.points[k].subarray(0, this.pointCount[k] * 3));
            this.lastPointCount[k] = this.pointCount[k];
        }
        this.pointCount.fill(0);
    }

    static point(kind: LocKind, x: number, y: number, z: number): void {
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
                i--;
                continue;
            }
            this.vy[i] += this.grav[i] * dt;
            this.px[i] += this.vx[i] * dt;
            this.py[i] += this.vy[i] * dt;
            this.pz[i] += this.vz[i] * dt;
        }

        this.stepBirds(dt);
        this.stepFlies(dt);
        return dt;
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

    // ---- geometry

    private static buf: ArrayBuffer = new ArrayBuffer(28 * 6 * 1200);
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

    static data(): Uint8Array {
        return new Uint8Array(this.buf, 0, this.verts * 28);
    }
}
(globalThis as unknown as { GpuFx: typeof GpuFx }).GpuFx = GpuFx;
