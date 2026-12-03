// [hd] Graphics settings for the HD build. The page sets window.__hd before the client loads.

interface HdSettings {
    scale: number; // 3D view resolution multiplier (1 or 2)
    viewDistance: number; // tiles drawn around the camera (original: 25)
    depth: boolean; // keep a depth buffer for fog and lights
}

const page = (globalThis as { __hd?: Partial<HdSettings> }).__hd ?? {};

export const Hd: HdSettings = {
    scale: page.scale === 2 ? 2 : 1,
    viewDistance: Math.max(25, Math.min(40, page.viewDistance ?? 25)),
    depth: page.depth ?? false
};

// view-space distance beyond which nothing is drawn (original: 3500 for 25 tiles)
export const HD_FAR: number = Hd.viewDistance * 128 + 300;
