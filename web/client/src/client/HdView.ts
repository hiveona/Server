// [hd] Off-screen render target for the 3D view.
// The world is drawn here (optionally at 2x, with a depth buffer); a 1x copy goes back into the
// normal viewport so every 2D overlay still works, and the page's WebGL presenter composites
// the high-res picture, depth-based fog and lights over it.
import { Hd } from '#/client/Hd.js';
import Model from '#/dash3d/Model.js';
import Pix3D from '#/dash3d/Pix3D.js';
import Pix2D from '#/graphics/Pix2D.js';

export default class HdView {
    static readonly VIEW_W: number = 512;
    static readonly VIEW_H: number = 334;

    readonly scale: number = Hd.scale;
    readonly w: number = HdView.VIEW_W * Hd.scale;
    readonly h: number = HdView.VIEW_H * Hd.scale;
    readonly data: Int32Array = new Int32Array(this.w * this.h);
    readonly depth: Int32Array | null = Hd.depth ? new Int32Array(this.w * this.h) : null;
    // the 1x picture as it was before any 2D overlays were drawn on top
    readonly base: Int32Array = new Int32Array(HdView.VIEW_W * HdView.VIEW_H);
    frame: number = 0;
    underground: boolean = false;
    far: number = 3500;
    time: number = 0;
    // screen-space light sources found this frame: x, y, depth, kind (in hi-res pixels)
    readonly lights: Float32Array = new Float32Array(64 * 4);
    lightCount: number = 0;
    private lowDetail: boolean = true;

    constructor() {
        (globalThis as { __hdView?: HdView }).__hdView = this;

        // light sources come from the page: { locId: kind }
        const kinds = (globalThis as { __hd?: { lights?: Record<string, number> } }).__hd?.lights;
        if (kinds && this.depth) {
            const table = new Uint8Array(32768);
            for (const id in kinds) {
                table[Number(id) & 0x7fff] = kinds[id];
            }
            Model.hdLightKinds = table;
            Model.hdLightSink = (x, y, z, kind) => this.addLight(x, y, z, kind);
        }
    }

    begin(): void {
        Pix2D.setPixels(this.data, this.w, this.h);
        Pix3D.setRenderClipping();
        Pix3D.zoom = 8 + this.scale;
        if (this.depth) {
            this.depth.fill(0);
            Pix3D.depthBuf = this.depth;
        }
        this.lowDetail = Pix3D.lowDetail;
        Pix3D.lowDetail = false; // smooth shading instead of 4-pixel steps
        this.lightCount = 0;
    }

    // record a light source at a view-space position (called while the world is drawn)
    addLight(x: number, y: number, z: number, kind: number): void {
        if (z < 50 || this.lightCount >= 64) {
            return;
        }
        const i = this.lightCount++ * 4;
        this.lights[i] = Pix3D.originX + ((x << Pix3D.zoom) / z);
        this.lights[i + 1] = Pix3D.originY + ((y << Pix3D.zoom) / z);
        this.lights[i + 2] = z;
        this.lights[i + 3] = kind;
    }

    end(target: Int32Array): void {
        Pix3D.depthBuf = null;
        Pix3D.zoom = 9;
        Pix3D.lowDetail = this.lowDetail;

        const W = HdView.VIEW_W, H = HdView.VIEW_H;
        if (this.scale === 1) {
            target.set(this.data);
        } else {
            const src = this.data, w = this.w;
            for (let y = 0; y < H; y++) {
                let s = y * 2 * w;
                let d = y * W;
                for (let x = 0; x < W; x++, s += 2, d++) {
                    const a = src[s], b = src[s + 1], c = src[s + w], e = src[s + w + 1];
                    const rb = (((a & 0xff00ff) + (b & 0xff00ff) + (c & 0xff00ff) + (e & 0xff00ff)) >> 2) & 0xff00ff;
                    const g = (((a & 0xff00) + (b & 0xff00) + (c & 0xff00) + (e & 0xff00)) >> 2) & 0xff00;
                    target[d] = rb | g;
                }
            }
        }
        this.base.set(target);
        this.frame++;
        this.time = performance.now();
    }
}
