import FloType from '#/config/FloType.js';

import GpuFx, { LocKind } from '#/graphics/GpuFx.js';
import Pix3D from '#/graphics/Pix3D.js';

import type Model from '#/graphics/Model.js';
import type TileUnderlay from '#/dash3d/type/TileUnderlay.js';
import type TileOverlay from '#/dash3d/type/TileOverlay.js';

// custom: GPU renderer (beta).
//
// The software renderer still walks the scene every frame: it decides what is visible (draw
// distance, hidden roofs, occlusion) and works out what is under the finger or mouse. While
// GPU mode is on it stops filling pixels, and every tile and model it would have painted is
// recorded here instead. The page's WebGL2 canvas (web/fx.js) then draws that list at the
// screen's real resolution, with a depth buffer and distance fog, and lays the client's own
// 2D bits (names, hitsplats, the tile marker) on top.
//
// Coordinates follow the client: x east, z north, y down, 128 units per tile. Everything is
// stored relative to the camera so float precision stays good.

const enum Layout {
    STRIDE = 28, // bytes per vertex: position (3 floats), texture u, v, layer (3 floats), colour (4 bytes)
    WORDS = 7
}

const TEX = 128; // texture size in the GPU texture array

type Entry = {
    vao: WebGLVertexArrayObject;
    buf: WebGLBuffer;
    opaque: number; // vertex counts
    alpha: number;
    sum: number;
    frame: number;
    dead: boolean; // its GPU buffers were freed; the model must be uploaded again
};

type TreeSnap = { e: Entry; sin: number; cos: number; x: number; y: number; z: number; h: number; frame: number };
type Fall = TreeSnap & { ax: number; az: number; start: number; landed: boolean };

type Draw = { e: Entry; sin: number; cos: number; x: number; y: number; z: number; sway: number; phase: number };

const WATER = 1; // the water texture (texture.pack); tiles drawn with it get the animated water below
const SPOTS = 16; // fishing spots the water shader can show at once
const WAKE = 80; // wake dots behind the sailing boat (client/Boat.ts, WAKE_SPOTS): two per spot the boat passed
const NEAR = 50;
const DETAIL_TILES = 4; // the ground detail texture repeats every 4 tiles
const GROUND = -2; // texture layer marking smooth ground, which gets the detail texture
const FAR = 48000; // covers the far land (FAR_LAND_END) as well as the software far plane (Pix3D.farZ)
const FAR_LAND_END = 300 * 128; // custom: how far the far land reaches before it is all haze (scene units)
const SHADOW = 2048; // sun shadow map size (modern look)

// custom: terrain look. 2 (default) = modern: a sky with clouds, sun shadows, haze into the horizon, and bare rock
// on steep ground. 1 = the same without the rock, 0 = the classic look. localStorage singleplayer.terrainLook picks it.
export const TERRAIN_LOOK: number = (() => {
    try {
        const v: string | null = globalThis.localStorage?.getItem('singleplayer.terrainLook') ?? null;
        return v === null ? 2 : Math.max(0, Math.min(2, Number(v) | 0));
    } catch {
        return 2;
    }
})();

// the sky, shared by the sky pass and the haze on the scene. 'dir' is a view direction (x east, y down, z north).
const SKY = `
uniform vec3 u_sun;     // towards the sun
uniform float u_skyTime;
uniform float u_skyNight;
uniform float u_skyDusk;
uniform float u_edgeUp; // how far below level the sea at the edge of the drawn area is seen (negative)
uniform vec4 u_moodHaze; // the area's haze colour, and how much of it
float skyHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float skyNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x), mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 skyNightDusk(vec3 c, float up) {
    c = mix(c, c * vec3(0.22, 0.28, 0.48), u_skyNight);
    return c + u_skyDusk * vec3(0.25, 0.08, -0.08) * (1.0 - smoothstep(0.0, 0.5, up));
}
// far-off islands and mountains on the horizon: soft blue-grey shapes in some directions, so the sea doesn't end in nothing
float farLand(vec3 dir) {
    float az = atan(dir.z, dir.x);
    float m = smoothstep(0.4, 0.58, skyNoise(vec2(az * 3.2 + 7.0, 1.3)));
    float peak = skyNoise(vec2(az * 14.0, 4.0)) * 0.6 + skyNoise(vec2(az * 40.0, 9.0)) * 0.4;
    return m * (0.012 + 0.07 * peak * peak);
}
// the hazy horizon in this direction, with the sun's glow: what far-off ground fades into
vec3 skyHaze(vec3 dir) {
    float up = clamp(-dir.y, 0.0, 0.12);
    vec3 col = mix(vec3(0.80, 0.86, 0.91), vec3(0.62, 0.75, 0.9), up / 0.12);
    float s = max(dot(normalize(vec3(dir.x, -up, dir.z)), u_sun), 0.0);
    col += vec3(0.16, 0.11, 0.03) * pow(s, 6.0);
    col = mix(col, u_moodHaze.rgb, u_moodHaze.a);
    // the camera never looks above level, so far islands stand on the sea just past the edge of the drawn area
    float d = -dir.y - u_edgeUp;
    float land = farLand(dir);
    if (d > 0.0 && d < land) col = mix(col, vec3(0.52, 0.6, 0.68), 0.4 + 0.2 * smoothstep(0.0, 0.05, land));
    return skyNightDusk(col, up);
}
vec3 sky(vec3 dir) {
    float up = -dir.y;
    if (up <= 0.0) return skyHaze(dir);
    vec3 col = mix(vec3(0.80, 0.86, 0.91), vec3(0.32, 0.55, 0.86), pow(min(up, 1.0), 0.55));
    col = mix(col, u_moodHaze.rgb, u_moodHaze.a * (1.0 - 0.6 * smoothstep(0.0, 0.5, up)));
    float s = max(dot(dir, u_sun), 0.0);
    col += vec3(0.16, 0.11, 0.03) * pow(s, 6.0) + vec3(1.0, 0.92, 0.75) * (pow(s, 900.0) * 2.0 + pow(s, 60.0) * 0.25);
    // big soft clouds drifting slowly
    vec2 q = dir.xz / (up + 0.12) * 0.9 + vec2(u_skyTime * 0.006, u_skyTime * 0.002);
    float n = skyNoise(q) * 0.55 + skyNoise(q * 2.1) * 0.3 + skyNoise(q * 4.3) * 0.15;
    float cl = smoothstep(0.52, 0.78, n) * smoothstep(0.02, 0.22, up);
    vec3 cloud = mix(vec3(0.97, 0.97, 0.98), vec3(0.78, 0.8, 0.86), smoothstep(0.62, 0.9, n));
    col = mix(col, cloud, cl * 0.85);
    return skyNightDusk(col, up);
}
`;

const SKY_VERT = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_ndc;
void main() {
    v_ndc = a_pos;
    gl_Position = vec4(a_pos, 0.9999, 1.0);
}`;

const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 v_ndc;
uniform vec4 u_cam;
uniform vec2 u_proj;
${SKY}
out vec4 o_col;
void main() {
    // undo the camera turn (see VERT) to get the view direction
    float xv = v_ndc.x / u_proj.x;
    float yv = -v_ndc.y / u_proj.y;
    float zz = 1.0;
    float py = yv * u_cam.w + zz * u_cam.z;
    float zv = -yv * u_cam.z + zz * u_cam.w;
    float px = xv * u_cam.y - zv * u_cam.x;
    float pz = xv * u_cam.x + zv * u_cam.y;
    o_col = vec4(sky(normalize(vec3(px, py, pz))), 1.0);
}`;

const VERT = `#version 300 es
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec4 a_col;
layout(location = 2) in vec3 a_uvt;
uniform vec2 u_yaw;   // model yaw: sin, cos
uniform vec3 u_off;   // model position relative to the camera
uniform vec4 u_cam;   // camera: sin yaw, cos yaw, sin pitch, cos pitch
uniform vec2 u_proj;  // focal length over half the view size
uniform vec3 u_eye;   // camera position in the scene (terrain only, for the water)
uniform float u_pass; // 1 while drawing the sun's shadow map
uniform vec3 u_lx;    // sun view: right, up, towards the sun
uniform vec3 u_ly;
uniform vec3 u_lz;
uniform vec3 u_lc;    // sun view centre, relative to the camera
uniform vec2 u_lr;    // sun view half width, half depth
uniform vec2 u_sway;  // trees: how much they bend in the wind, and their own phase
uniform vec3 u_tilt;  // a falling tree: axis (x, z) and angle
uniform float u_time;
out vec4 v_col;
out vec3 v_light; // position in the shadow map (0..1)
out vec3 v_rel;   // position relative to the camera
out vec3 v_uvt;
out float v_dist;
out vec2 v_tile; // position in tiles from the scene's corner
out float v_y;   // height (y down)
void main() {
    vec3 p = vec3(a_pos.z * u_yaw.x + a_pos.x * u_yaw.y, a_pos.y, a_pos.z * u_yaw.y - a_pos.x * u_yaw.x);
    if (u_tilt.z != 0.0) {
        vec3 ax = vec3(u_tilt.x, 0.0, u_tilt.y);
        float c = cos(u_tilt.z);
        p = p * c + cross(ax, p) * sin(u_tilt.z) + ax * dot(ax, p) * (1.0 - c);
    }
    p += u_off;
    if (u_sway.x > 0.0) {
        // the higher up the tree, the more it leans with the wind: slow swell plus a little flutter, all one way
        float h = max(0.0, -a_pos.y - 60.0);
        float gust = 0.65 + 0.35 * sin(u_time * 0.31 + u_sway.y * 0.13);
        float lean = (sin(u_time * 1.1 + u_sway.y) * 0.8 + sin(u_time * 2.7 + u_sway.y * 1.9) * 0.2) * gust;
        p.xz += vec2(0.8, 0.45) * lean * u_sway.x * h * h * 0.00001;
    }
    vec3 q = p - u_lc;
    vec3 l = vec3(dot(q, u_lx) / u_lr.x, dot(q, u_ly) / u_lr.x, -dot(q, u_lz) / u_lr.y);
    v_uvt = a_uvt;
    v_col = a_col;
    if (u_pass > 0.5) {
        gl_Position = vec4(l, 1.0);
        return;
    }
    v_light = l * 0.5 + 0.5;
    v_rel = p;
    float xv = p.z * u_cam.x + p.x * u_cam.y;
    float zv = p.z * u_cam.y - p.x * u_cam.x;
    float yv = p.y * u_cam.w - zv * u_cam.z;
    float zz = p.y * u_cam.z + zv * u_cam.w;
    const float n = ${NEAR}.0;
    const float f = ${FAR}.0;
    gl_Position = vec4(xv * u_proj.x, -yv * u_proj.y, zz * (f + n) / (f - n) - 2.0 * f * n / (f - n), zz);
    v_dist = length(p.xz); // the software draw distance is counted from the camera's tile, along the ground
    v_tile = (p.xz + u_eye.xz) / 128.0;
    v_y = p.y + u_eye.y;
}`;

const FRAG = `#version 300 es
precision highp float;
precision mediump sampler2DArray;
precision highp sampler2D;
precision highp sampler2DShadow;
in vec4 v_col;
in vec3 v_light;
in vec3 v_rel;
in vec3 v_uvt;
in float v_dist;
in vec2 v_tile;
in float v_y;
uniform sampler2DArray u_tex;
uniform sampler2D u_water; // per tile: signed distance to the shoreline in tiles (+ out at sea), water height
uniform float u_terrain;   // 1 while drawing the ground
uniform float u_time;      // seconds
uniform float u_sea;       // sea level (rivers and lakes sit higher)
uniform vec2 u_spots[${SPOTS}]; // fishing spots, in tiles
uniform int u_spotCount;
uniform vec3 u_wake[${WAKE}]; // the boat's wake: dot centre (tiles), strength
uniform sampler2D u_detail;
uniform vec3 u_fog;
uniform vec2 u_fogRange;
uniform float u_night;
uniform float u_dusk;
uniform float u_grade;
uniform float u_pass;
uniform float u_look;      // 0 classic, 1 modern light, 2 modern terrain
uniform sampler2DShadow u_shadow;
uniform float u_haze;      // distance where far ground is mostly haze
uniform vec3 u_moodTint;   // the area's light colour
uniform vec4 u_far;        // far land: on, where the loaded ground takes over (distance), loaded area size in tiles
uniform vec2 u_sway;       // x < 0: this model glows (mushrooms), y its own phase
uniform vec4 u_mood; // custom (mockup): the boss arena's light: tint rgb, strength
uniform vec3 u_moodFog;
${SKY}
out vec4 o_col;

// 0 = in the sun, 1 = in shadow, softened over a few texels
float sunShadow() {
    if (v_light.x <= 0.0 || v_light.x >= 1.0 || v_light.y <= 0.0 || v_light.y >= 1.0 || v_light.z >= 1.0) return 0.0;
    float lit = 0.0;
    float d = 1.0 / ${SHADOW}.0;
    for (int i = -1; i <= 1; i++) {
        for (int j = -1; j <= 1; j++) {
            lit += texture(u_shadow, vec3(v_light.xy + vec2(float(i), float(j)) * d * 1.5, v_light.z - 0.0006));
        }
    }
    return 1.0 - lit / 9.0;
}

vec3 grade(vec3 c, float k) {
    c = mix(c, (c - 0.5) * 1.1 + 0.5, k);
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(c, mix(vec3(l), c, 1.2), k);
    return c * mix(vec3(1.0), vec3(1.03, 1.0, 0.95), k);
}

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

// distance to the shore (tiles, smooth between tile centres) and the water height there
vec2 waterAt(vec2 t) {
    ivec2 m = textureSize(u_water, 0) - 1;
    vec2 q = t - 0.5;
    ivec2 i = ivec2(floor(q));
    vec2 f = fract(q);
    vec2 a = texelFetch(u_water, clamp(i, ivec2(0), m), 0).rg;
    vec2 b = texelFetch(u_water, clamp(i + ivec2(1, 0), ivec2(0), m), 0).rg;
    vec2 c = texelFetch(u_water, clamp(i + ivec2(0, 1), ivec2(0), m), 0).rg;
    vec2 d = texelFetch(u_water, clamp(i + ivec2(1, 1), ivec2(0), m), 0).rg;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// the 2004 water texture, one repeat per tile, drifting slowly
vec3 classicTexture(vec2 p, float t) {
    return texture(u_tex, vec3(p + vec2(t * 0.06, t * 0.025), ${WATER}.0)).rgb;
}

// fishing spots: plain white rings spreading out
float fishingSpots(vec2 p, float t) {
    float f = 0.0;
    for (int i = 0; i < ${SPOTS}; i++) {
        if (i >= u_spotCount) break;
        float r = length(p - u_spots[i]);
        if (r > 1.2) continue;
        float ring = step(0.82, 0.5 + 0.5 * cos((r * 2.5 - t * 0.7) * 6.2832)) * step(0.15, r) * (1.0 - smoothstep(0.7, 1.15, r));
        f = max(f, ring);
    }
    return f;
}

// the boat's wake: two lines of small white dots spreading out behind the stern in a V, fading as they go
float boatWake(vec2 p) {
    float f = 0.0;
    for (int i = 0; i < ${WAKE}; i++) {
        vec3 w = u_wake[i];
        if (w.z <= 0.0) continue;
        float r = length(p - w.xy);
        if (r > 0.2) continue;
        f = max(f, (1.0 - smoothstep(0.05, 0.11, r)) * w.z);
    }
    return step(0.35, f);
}

// Water in the classic style: two layers of the old texture drifting across each other so it shimmers,
// tinted a little bluer, lighter green-blue in the shallows, and a soft white line at the shore.
// 'd' is the distance out from the shore, 'edge' the same with the waterline's wobble.
vec3 water(float d, float edge, float fresh) {
    vec2 p = v_tile;
    float t = u_time;
    vec3 tex = (classicTexture(p, t) + classicTexture(p * 0.8 + vec2(0.37, 0.61), -t * 0.8)) * 0.5;
    float lum = dot(tex, vec3(0.299, 0.587, 0.114));
    float shallow = 1.0 - smoothstep(0.3, 3.0, d);
    vec3 lagoon = mix(vec3(0.22, 0.38, 0.62), vec3(0.36, 0.62, 0.7), shallow) * (0.7 + 0.6 * lum);
    vec3 col = mix(tex * mix(0.85, 1.05, shallow), lagoon, 0.6);
    col *= mix(vec3(1.0), vec3(0.92, 1.0, 0.95), fresh);
    float foam = max(max(1.0 - smoothstep(0.0, 0.14, edge), fishingSpots(p, t)), boatWake(p) * 0.6);
    return mix(col, vec3(0.9, 0.94, 0.96), foam * 0.85);
}

void main() {
    if (u_pass > 0.5) {
        // shadow map: only depth; see-through texels (leaves) let the sun through
        if (v_uvt.z >= 0.0 && texture(u_tex, v_uvt).a < 0.5) discard;
        if (v_col.a < 0.5) discard;
        o_col = vec4(0.0);
        return;
    }
    // far land: hidden where the loaded ground is drawn, so the two meet at the edge of the drawn area
    if (u_far.x > 0.5 && v_dist < u_far.y && v_tile.x > 1.0 && v_tile.y > 1.0 && v_tile.x < u_far.z - 1.0 && v_tile.y < u_far.w - 1.0) discard;
    // a low camera can end up inside a bush or tree: dither away scenery right in front of the lens
    if (u_terrain < 0.5) {
        float nearK = smoothstep(170.0, 300.0, length(v_rel));
        if (nearK < 1.0 && fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) > nearK) discard;
    }
    vec3 c = v_col.rgb;
    bool wet = false; // drawn as water or shore ground here, not with its texture
    if (u_terrain > 0.5) {
        bool isWater = abs(v_uvt.z - ${WATER}.0) < 0.5;
        vec2 w = waterAt(v_tile);
        // the waterline sits a little up the bank, wobbles, and laps in and out
        float lap = ((noise(v_tile * 1.7 + u_time * 0.05) - 0.5) * 0.3 + sin(u_time * 1.2 + noise(v_tile * 0.6) * 6.28) * 0.07) * 0.4;
        float rise = max(w.y - v_y, 0.0);
        float edge = w.x + 0.3 + lap - rise / 150.0;
        // water that knows the ground under it (u = 2) is drawn as ground landward of the waterline
        bool ground = !isWater || v_uvt.x > 1.5;
        if (edge > 0.0 || !ground) {
            // foam along the waterline (or right at the water's edge, for water that can't move it)
            float foamAt = ground ? edge : min(edge, w.x + 0.1 + lap * 0.5);
            c = water(max(w.x, 0.0), foamAt, smoothstep(20.0, 36.0, u_sea - w.y));
        } else {
            c *= mix(1.0, 0.8, smoothstep(-0.5, 0.0, edge)); // wet ground just above the waterline
        }
        wet = isWater || edge > 0.0;
    }
    if (!wet && v_uvt.z >= 0.0) {
        vec4 t = texture(u_tex, v_uvt);
        if (t.a < 0.5) discard; // see-through texels (fences, leaves)
        c *= t.rgb;
    } else if (!wet && v_uvt.z < -1.5) {
        // ground: an original grass/soil detail texture over the smooth colour, fading out with distance
        vec2 d = texture(u_detail, v_uvt.xy).rg;
        float k = 1.0 - smoothstep(1400.0, 3600.0, v_dist);
        float steep = u_look > 1.5 ? 1.0 - v_col.a : 0.0;
        c *= mix(vec3(1.0), vec3(0.8 + 0.4 * d.r) * vec3(1.0 + 0.12 * (d.g - 0.5), 1.0, 1.0 - 0.2 * (d.g - 0.5)), k * (1.0 - steep));
        if (steep > 0.0) {
            // modern terrain: steep ground turns to bare rock, in broad layers, keeping the ground's light
            float l = dot(v_col.rgb, vec3(0.299, 0.587, 0.114));
            float band = 0.8 + 0.4 * skyNoise(vec2((v_tile.x + v_tile.y) * 0.25, v_y / 40.0));
            vec3 rock = vec3(0.4, 0.37, 0.33) * band * clamp(l / 0.4, 0.6, 1.25);
            // a crisp, slightly ragged edge where grass gives way to rock (a soft blend looked like a smear)
            float edge = steep + (skyNoise(v_tile * 2.3) - 0.5) * 0.3;
            c = mix(c, rock, smoothstep(0.3, 0.42, edge));
        }
    }
    vec3 self = c;
    if (u_look > 0.5) {
        // sun shadows, a little blue from the sky; lit ground a touch warmer
        float sh = sunShadow();
        c *= mix(vec3(1.04, 1.02, 0.97), vec3(0.6, 0.66, 0.8), sh) * u_moodTint;
    }
    c = grade(c, u_grade);
    float lum = dot(c, vec3(0.299, 0.587, 0.114));
    float glow = smoothstep(0.65, 0.95, lum);
    c = mix(c, c * vec3(0.5, 0.6, 0.9) * 0.75 + c * glow * 0.6, u_night);
    c *= 1.0 + u_dusk * vec3(0.12, 0.02, -0.1);
    // the boss arena: everything sinks into a violet dusk, but fire, embers and the burning core keep glowing
    float hot = smoothstep(0.45, 0.7, c.r - c.b) * smoothstep(0.7, 0.9, c.r);
    c = mix(c, mix(c * u_mood.rgb, min(c * 1.4 + 0.08, vec3(1.0)), hot), u_mood.a);
    if (u_sway.x < 0.0) {
        // glowing things keep their own colour in shade and at night, brighter than daylight would make them
        float pulse = 1.12 + 0.1 * sin(u_time * 1.3 + u_sway.y);
        c = mix(c, grade(self, u_grade) * pulse, -u_sway.x * (1.0 + 0.6 * u_night));
    }
    float alpha = u_terrain > 0.5 ? 1.0 : v_col.a;
    if (u_look > 0.5) {
        // aerial haze: far ground fades into the horizon in its direction, so the drawn area ends in sky
        float k = v_dist / u_haze;
        float fog = max(0.55 * (1.0 - exp(-0.9 * k * k * k)), smoothstep(u_fogRange.x, u_fogRange.y, v_dist));
        o_col = vec4(mix(clamp(c, 0.0, 1.0), mix(skyHaze(normalize(v_rel)), u_moodFog, u_mood.a), fog), alpha);
        return;
    }
    float fog = smoothstep(u_fogRange.x, u_fogRange.y, v_dist);
    o_col = vec4(mix(clamp(c, 0.0, 1.0), u_fog, fog), alpha);
}`;

export default class GpuWorld {
    // set by the page (web/fx.js) when it can draw for us
    static gl: WebGL2RenderingContext | null = null;
    static enabled: boolean = false;

    // the client fills its 3D view with this colour; the page shows the GPU picture wherever it remains
    static readonly KEY: number = 0xff00ff;

    // true between begin() and end(): the software renderer records instead of painting
    static recording: boolean = false;

    static textureHsl: Int32Array | null = null; // World3D.TEXTURE_HSL, set by World3D

    private static frame: number = 0;
    private static hasFrame: boolean = false;
    private static sinYaw: number = 0;
    private static cosYaw: number = 1;
    private static sinPitch: number = 0;
    private static cosPitch: number = 1;
    private static eyeX: number = 0;
    private static eyeY: number = 0;
    private static eyeZ: number = 0;

    // terrain: rebuilt every frame from the tiles the software renderer visits
    private static terrain: ArrayBuffer = new ArrayBuffer(Layout.STRIDE * 65536);
    private static terrainF: Float32Array = new Float32Array(GpuWorld.terrain);
    private static terrainU: Uint32Array = new Uint32Array(GpuWorld.terrain);
    private static terrainCount: number = 0;
    // custom: far land, a coarse copy of the whole island (worldmap/far.bin from tools/worldgen/far-land.mjs) drawn past
    // the loaded area, so the view reaches far beyond the old 25-50 tiles
    static sceneBaseX: number = 0; // world tile of the loaded area's corner (set by the client each frame)
    static sceneBaseZ: number = 0;
    private static far: { vao: WebGLVertexArrayObject; count: number; originX: number; originZ: number } | null = null;
    private static farState: number = 0; // 0 not asked, 1 loading, 2 ready or failed
    private static farData: ArrayBuffer | null = null;
    private static terrainEntry: Entry | null = null;
    private static fxEntry: Entry | null = null;
    private static trees: Map<number, TreeSnap> = new Map(); // typecode -> where it was last drawn
    private static falls: Fall[] = [];

    // custom: a tree was cut down (Client.addLoc): draw its old model toppling over, then sinking away
    static treeFell(typecode: number): void {
        const snap: TreeSnap | undefined = this.trees.get(typecode);
        if (!snap || this.frame - snap.frame > 30 || !GpuFx.enabled) {
            return;
        }
        const me: number[] | null = GpuFx.focus();
        let dx: number = me ? snap.x - me[0] : 1;
        let dz: number = me ? snap.z - me[2] : 0;
        const len: number = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
        // fall sideways to you (so it doesn't land on you and stays in view), left or right at random
        if (Math.random() < 0.5) {
            [dx, dz] = [-dz, dx];
        } else {
            [dx, dz] = [dz, -dx];
        }
        this.falls.push({ ...snap, ax: -dz, az: dx, start: GpuFx.now(), landed: false });
    }

    // models: one GPU buffer per model, reused while its vertices don't change
    private static cache: WeakMap<Model, Entry> = new WeakMap();
    private static live: Set<Entry> = new Set();
    private static draws: Draw[] = [];
    private static drawCount: number = 0;

    private static prog: WebGLProgram | null = null;
    private static u: Record<string, WebGLUniformLocation | null> = {};

    static begin(eyeX: number, eyeY: number, eyeZ: number, eyeYaw: number, eyePitch: number): void {
        if (!this.enabled || !this.gl) {
            this.recording = false;
            Pix3D.skipRaster = false;
            return;
        }
        this.frame++;
        this.recording = true;
        Pix3D.skipRaster = true;
        this.eyeX = eyeX;
        this.eyeY = eyeY;
        this.eyeZ = eyeZ;
        this.sinYaw = Pix3D.sin[eyeYaw] / 65536;
        this.cosYaw = Pix3D.cos[eyeYaw] / 65536;
        this.sinPitch = Pix3D.sin[eyePitch] / 65536;
        this.cosPitch = Pix3D.cos[eyePitch] / 65536;
        this.terrainCount = 0;
        this.drawCount = 0;
        GpuFx.beginFrame();
    }

    static end(): void {
        if (!this.recording) {
            return;
        }
        this.recording = false;
        Pix3D.skipRaster = false;
        this.hasFrame = true;

        // free buffers of models not seen for a while (animation frames, despawned things)
        if ((this.frame & 63) === 0) {
            for (const [k, t] of this.trees) {
                if (this.frame - t.frame > 120) {
                    this.trees.delete(k);
                }
            }
            for (const e of this.live) {
                if (this.frame - e.frame > 120) {
                    this.free(e);
                }
            }
        }
    }

    // ---- recording

    private static rgb(hsl: number): number {
        const rgb: number = Pix3D.hslPal[hsl & 0xffff];
        // little-endian RGBA bytes
        return 0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff);
    }

    private static averages: Int32Array = new Int32Array(Pix3D.TEXTURE_LIMIT);

    // the texture's mean colour, weighted by how often each colour appears in it
    private static textureAverage(id: number): number {
        if (id < 0 || id >= Pix3D.TEXTURE_LIMIT) {
            return 0;
        }
        if (this.averages[id] !== 0) {
            return this.averages[id];
        }
        const tex = Pix3D.textures[id];
        const pal: Int32Array | null = Pix3D.texPal[id];
        if (!tex || !pal) {
            return Pix3D.getAverageTextureRGB(id);
        }
        let r: number = 0;
        let g: number = 0;
        let b: number = 0;
        const px: Int8Array = tex.pixels;
        for (let i: number = 0; i < px.length; i++) {
            const c: number = pal[px[i] & 0xff];
            r += (c >> 16) & 0xff;
            g += (c >> 8) & 0xff;
            b += c & 0xff;
        }
        const n: number = px.length || 1;
        const rgb: number = (((r / n) | 0) << 16) | (((g / n) | 0) << 8) | ((b / n) | 0) || 1;
        this.averages[id] = rgb;
        return rgb;
    }

    // Textured faces: the software renderer picks one of four darker copies of the texture by
    // shade (0 = full light, 127 = darkest, each step about an eighth darker). Until real textures
    // land, the texture's average colour stands in, darkened the same way.
    // true when the texture can be drawn for real (the colour is then only its light level)
    private static hasTexture(texture: number): boolean {
        return texture >= 0 && texture < Pix3D.TEXTURE_LIMIT && !!Pix3D.textures[texture] && !!Pix3D.texPal[texture];
    }

    private static textured(texture: number, shade: number): number {
        if (this.hasTexture(texture)) {
            const k: number = Math.round(255 * (1 - (shade < 0 ? 0 : shade > 127 ? 127 : shade) / 256));
            return 0xff000000 | (k << 16) | (k << 8) | k;
        }
        let rgb: number = this.textureAverage(texture);
        if (rgb === 0 && this.textureHsl) {
            rgb = Pix3D.hslPal[this.textureHsl[texture]];
        }
        const k: number = 1 - (shade < 0 ? 0 : shade > 127 ? 127 : shade) / 256;
        const r: number = (((rgb >> 16) & 0xff) * k) | 0;
        const g: number = (((rgb >> 8) & 0xff) * k) | 0;
        const b: number = ((rgb & 0xff) * k) | 0;
        return 0xff000000 | (b << 16) | (g << 8) | r;
    }

    private static growTerrain(): void {
        const next: ArrayBuffer = new ArrayBuffer(this.terrain.byteLength * 2);
        new Uint8Array(next).set(new Uint8Array(this.terrain));
        this.terrain = next;
        this.terrainF = new Float32Array(next);
        this.terrainU = new Uint32Array(next);
    }

    private static vertex(x: number, y: number, z: number, color: number, u: number = 0, v: number = 0, tex: number = -1): void {
        if ((this.terrainCount + 1) * Layout.STRIDE > this.terrain.byteLength) {
            this.growTerrain();
        }
        const o: number = this.terrainCount * Layout.WORDS;
        this.terrainF[o] = x - this.eyeX;
        this.terrainF[o + 1] = y - this.eyeY;
        this.terrainF[o + 2] = z - this.eyeZ;
        this.terrainF[o + 3] = u;
        this.terrainF[o + 4] = v;
        this.terrainF[o + 5] = tex;
        this.terrainU[o + 6] = color;
        this.terrainCount++;
    }

    // custom: smooth ground. Hue, saturation, lightness (0..1) to the client's colours, as Pix3D.setBrightness
    // builds its palette, but without rounding to the palette's steps.
    private static hsl(h: number, s: number, l: number): number {
        let r: number = l;
        let g: number = l;
        let b: number = l;
        if (s !== 0) {
            const q: number = l < 0.5 ? l * (s + 1) : l + s - l * s;
            const p: number = l * 2 - q;
            const ch = (t: number): number => {
                if (t < 0) t += 1;
                if (t > 1) t -= 1;
                if (t * 6 < 1) return p + (q - p) * 6 * t;
                if (t * 2 < 1) return q;
                if (t * 3 < 2) return p + (q - p) * (2 / 3 - t) * 6;
                return p;
            };
            r = ch(h + 1 / 3);
            g = ch(h);
            b = ch(h - 1 / 3);
        }
        const gamma: number = Pix3D.gamma;
        const k = (c: number): number => Math.min(255, (Math.pow(c, gamma) * 256) | 0);
        return 0xff000000 | (k(b) << 16) | (k(g) << 8) | k(r);
    }

    // the four corner colours (SW, SE, NE, NW) of a smooth tile, cached until the brightness changes
    private static smoothCache: WeakMap<Float32Array, { gamma: number; rgb: Uint32Array }> = new WeakMap();

    private static smoothCorners(smooth: Float32Array): Uint32Array {
        let c = this.smoothCache.get(smooth);
        if (!c || c.gamma !== Pix3D.gamma) {
            const rgb: Uint32Array = new Uint32Array(4);
            for (let i: number = 0; i < 4; i++) {
                rgb[i] = this.hsl(smooth[i * 3], smooth[i * 3 + 1], smooth[i * 3 + 2]);
            }
            c = { gamma: Pix3D.gamma, rgb };
            this.smoothCache.set(smooth, c);
        }
        return c.rgb;
    }

    // blends the four corner colours at a point in the tile (fx, fz from 0 to 1, west to east, south to north)
    private static bilerp(rgb: Uint32Array, fx: number, fz: number): number {
        let out: number = 0xff000000;
        for (let shift: number = 0; shift < 24; shift += 8) {
            const sw: number = (rgb[0] >>> shift) & 0xff;
            const se: number = (rgb[1] >>> shift) & 0xff;
            const ne: number = (rgb[2] >>> shift) & 0xff;
            const nw: number = (rgb[3] >>> shift) & 0xff;
            const s: number = sw + (se - sw) * fx;
            const n: number = nw + (ne - nw) * fx;
            out |= Math.round(s + (n - s) * fz) << shift;
        }
        return out >>> 0;
    }

    static addUnderlay(underlay: TileUnderlay, heights: Int32Array[], tileX: number, tileZ: number): void {
        const x0: number = tileX << 7;
        const z0: number = tileZ << 7;
        const x1: number = x0 + 128;
        const z1: number = z0 + 128;
        const ySW: number = heights[tileX][tileZ];
        const ySE: number = heights[tileX + 1][tileZ];
        const yNE: number = heights[tileX + 1][tileZ + 1];
        const yNW: number = heights[tileX][tileZ + 1];
        const tex: number = underlay.textureId;
        const col = (c: number): number => (tex === -1 ? this.rgb(c) : this.textured(tex, c));
        const layer: number = this.hasTexture(tex) ? tex : -1;

        // Water carries the ground colour under it instead (u = 2 says so), so the shader can draw
        // ground wherever its smooth waterline says the shore is.
        const ground: Int32Array | null = underlay.ground;
        if (tex === WATER && ground) {
            const [sw, se, ne, nw] = [this.rgb(ground[0]), this.rgb(ground[1]), this.rgb(ground[2]), this.rgb(ground[3])];
            this.vertex(x1, yNE, z1, ne, 2, 0, layer);
            this.vertex(x0, yNW, z1, nw, 2, 0, layer);
            this.vertex(x1, ySE, z0, se, 2, 0, layer);
            this.vertex(x0, ySW, z0, sw, 2, 0, layer);
            this.vertex(x1, ySE, z0, se, 2, 0, layer);
            this.vertex(x0, yNW, z1, nw, 2, 0, layer);
            return;
        }

        if (tex === -1 && underlay.smooth && underlay.northeastColor !== 12345678) {
            let c: Uint32Array = this.smoothCorners(underlay.smooth);
            if (TERRAIN_LOOK >= 2) {
                // modern terrain: how steep each corner is goes in the colour's alpha (255 = flat), for cliffs
                const k: Uint32Array = this.steepScratch;
                k[0] = this.steep(c[0], heights, tileX, tileZ);
                k[1] = this.steep(c[1], heights, tileX + 1, tileZ);
                k[2] = this.steep(c[2], heights, tileX + 1, tileZ + 1);
                k[3] = this.steep(c[3], heights, tileX, tileZ + 1);
                c = k;
            }
            // detail texture coordinates: one repeat every DETAIL_TILES tiles
            const u0: number = (tileX % DETAIL_TILES) / DETAIL_TILES;
            const v0: number = (tileZ % DETAIL_TILES) / DETAIL_TILES;
            const u1: number = u0 + 1 / DETAIL_TILES;
            const v1: number = v0 + 1 / DETAIL_TILES;
            // split the square along whichever diagonal has the closer colours, so it doesn't show as a diamond
            const d1: number = this.diff(c[0], c[2]);
            const d2: number = this.diff(c[1], c[3]);
            if (d1 <= d2) {
                this.vertex(x0, ySW, z0, c[0], u0, v0, GROUND);
                this.vertex(x1, ySE, z0, c[1], u1, v0, GROUND);
                this.vertex(x1, yNE, z1, c[2], u1, v1, GROUND);
                this.vertex(x0, ySW, z0, c[0], u0, v0, GROUND);
                this.vertex(x1, yNE, z1, c[2], u1, v1, GROUND);
                this.vertex(x0, yNW, z1, c[3], u0, v1, GROUND);
            } else {
                this.vertex(x1, yNE, z1, c[2], u1, v1, GROUND);
                this.vertex(x0, yNW, z1, c[3], u0, v1, GROUND);
                this.vertex(x1, ySE, z0, c[1], u1, v0, GROUND);
                this.vertex(x0, ySW, z0, c[0], u0, v0, GROUND);
                this.vertex(x1, ySE, z0, c[1], u1, v0, GROUND);
                this.vertex(x0, yNW, z1, c[3], u0, v1, GROUND);
            }
            return;
        }

        // one texture repeat per tile
        if (tex !== -1 || underlay.northeastColor !== 12345678) {
            this.vertex(x1, yNE, z1, col(underlay.northeastColor), 1, 0, layer);
            this.vertex(x0, yNW, z1, col(underlay.northwestColor), 0, 0, layer);
            this.vertex(x1, ySE, z0, col(underlay.southeastColor), 1, 1, layer);
        }
        if (tex !== -1 || underlay.southwestColor !== 12345678) {
            this.vertex(x0, ySW, z0, col(underlay.southwestColor), 0, 1, layer);
            this.vertex(x1, ySE, z0, col(underlay.southeastColor), 1, 1, layer);
            this.vertex(x0, yNW, z1, col(underlay.northwestColor), 0, 0, layer);
        }
    }

    private static steepScratch: Uint32Array = new Uint32Array(4);

    private static steep(color: number, heights: Int32Array[], x: number, z: number): number {
        const w: number = heights.length - 1;
        const h: number = heights[0].length - 1;
        const at = (a: number, b: number): number => heights[Math.max(0, Math.min(w, a))][Math.max(0, Math.min(h, b))];
        const dx: number = at(x + 1, z) - at(x - 1, z);
        const dz: number = at(x, z + 1) - at(x, z - 1);
        const g: number = Math.sqrt(dx * dx + dz * dz) / 256; // rise over run
        const s: number = Math.max(0, Math.min(1, (g - 0.6) / 0.35));
        return ((color & 0xffffff) | (Math.round(255 * (1 - s)) << 24)) >>> 0;
    }

    static addOverlay(overlay: TileOverlay): void {
        const ids: Int32Array | null = overlay.triangleTextureIds;
        const count: number = overlay.triangleVertexA.length;
        // the tile this overlay sits on, for texture coordinates
        let minX: number = overlay.vertexX[0];
        let maxZ: number = overlay.vertexZ[0];
        for (let i: number = 1; i < overlay.vertexX.length; i++) {
            minX = Math.min(minX, overlay.vertexX[i]);
            maxZ = Math.max(maxZ, overlay.vertexZ[i]);
        }
        const baseX: number = minX & ~127;
        const topZ: number = ((maxZ - 1) & ~127) + 128;
        for (let t: number = 0; t < count; t++) {
            const tex: number = ids ? ids[t] : -1;
            let ca: number, cb: number, cc: number;
            if (tex === -1 && overlay.smooth && overlay.triangleUnderlay[t] && overlay.triangleColorA[t] !== 12345678) {
                // the ground showing around the overlay: blend it like the plain tiles next to it
                const c: Uint32Array = this.smoothCorners(overlay.smooth);
                const at = (v: number): number => this.bilerp(c, (overlay.vertexX[v] - overlay.sceneX) / 128, (overlay.vertexZ[v] - overlay.sceneZ) / 128);
                const du: number = ((overlay.sceneX >> 7) % DETAIL_TILES) / DETAIL_TILES;
                const dv: number = ((overlay.sceneZ >> 7) % DETAIL_TILES) / DETAIL_TILES;
                for (const v of [overlay.triangleVertexA[t], overlay.triangleVertexB[t], overlay.triangleVertexC[t]]) {
                    const fx: number = (overlay.vertexX[v] - overlay.sceneX) / 128;
                    const fz: number = (overlay.vertexZ[v] - overlay.sceneZ) / 128;
                    this.vertex(overlay.vertexX[v], overlay.vertexY[v], overlay.vertexZ[v], at(v), du + fx / DETAIL_TILES, dv + fz / DETAIL_TILES, GROUND);
                }
                continue;
            } else if (tex === -1) {
                if (overlay.triangleColorA[t] === 12345678) {
                    continue;
                }
                ca = this.rgb(overlay.triangleColorA[t]);
                cb = this.rgb(overlay.triangleColorB[t]);
                cc = this.rgb(overlay.triangleColorC[t]);
            } else {
                ca = this.textured(tex, overlay.triangleColorA[t]);
                cb = this.textured(tex, overlay.triangleColorB[t]);
                cc = this.textured(tex, overlay.triangleColorC[t]);
            }
            const layer: number = this.hasTexture(tex) ? tex : -1;
            // Water on a shore tile carries the ground colour under it instead (u = 2 says so), so the
            // shader can draw ground where its smooth waterline says the shore is, not the tile's jagged shape.
            const ground: Int32Array = overlay.vertexUnderlayColor;
            const shore: boolean = tex === WATER && ground[overlay.triangleVertexA[t]] !== 12345678 && ground[overlay.triangleVertexB[t]] !== 12345678 && ground[overlay.triangleVertexC[t]] !== 12345678;
            for (const v of [overlay.triangleVertexA[t], overlay.triangleVertexB[t], overlay.triangleVertexC[t]]) {
                const vx: number = overlay.vertexX[v];
                const vz: number = overlay.vertexZ[v];
                if (shore) {
                    this.vertex(vx, overlay.vertexY[v], vz, this.rgb(ground[v]), 2, 0, layer);
                    continue;
                }
                const color: number = v === overlay.triangleVertexA[t] ? ca : v === overlay.triangleVertexB[t] ? cb : cc;
                this.vertex(vx, overlay.vertexY[v], vz, color, (vx - baseX) / 128, (topZ - vz) / 128, layer);
            }
        }
    }

    private static diff(a: number, b: number): number {
        return Math.abs((a & 0xff) - (b & 0xff)) + Math.abs(((a >> 8) & 0xff) - ((b >> 8) & 0xff)) + Math.abs(((a >> 16) & 0xff) - ((b >> 16) & 0xff));
    }

    private static checksum(model: Model): number {
        let s: number = (model.vertexCount * 7919 + model.faceCount) | 0;
        const vx: Int32Array = model.vertexX;
        const vy: Int32Array = model.vertexY;
        const vz: Int32Array = model.vertexZ;
        for (let v: number = 0; v < model.vertexCount; v++) {
            s = (Math.imul(s, 31) + vx[v]) | 0;
            s = (Math.imul(s, 31) + vy[v]) | 0;
            s = (Math.imul(s, 31) + vz[v]) | 0;
        }
        const ca: Int32Array | null = model.faceColorA;
        if (ca) {
            for (let f: number = 0; f < model.faceCount; f += 7) {
                s = (Math.imul(s, 31) + ca[f]) | 0;
            }
        }
        return s;
    }

    static addModel(model: Model, yaw: number, relX: number, relY: number, relZ: number, typecode: number = 0): void {
        const gl: WebGL2RenderingContext | null = this.gl;
        if (!gl || model.faceCount === 0) {
            return;
        }

        const sum: number = this.checksum(model);
        let e: Entry | undefined = this.cache.get(model);
        if (e && e.dead) {
            // freed while out of view (e.g. behind the camera): upload it again
            e = undefined;
        }
        if (!e || e.sum !== sum) {
            if (e && e.frame === this.frame) {
                // the same model object was reshaped for another entity this frame:
                // give this pose its own buffer instead of overwriting the earlier one
                e = this.newEntry(gl);
            } else if (!e) {
                e = this.newEntry(gl);
            }
            this.upload(gl, e, model);
            e.sum = sum;
            this.cache.set(model, e);
        }
        e.frame = this.frame;

        let d: Draw | undefined = this.draws[this.drawCount];
        if (!d) {
            d = { e, sin: 0, cos: 1, x: 0, y: 0, z: 0, sway: 0, phase: 0 };
            this.draws[this.drawCount] = d;
        }
        this.drawCount++;
        d.e = e;
        d.sin = yaw === 0 ? 0 : Pix3D.sin[yaw] / 65536;
        d.cos = yaw === 0 ? 1 : Pix3D.cos[yaw] / 65536;
        d.x = relX;
        d.y = relY;
        d.z = relZ;
        d.sway = 0;
        // custom: the Capwood's mushroom folk glow like the mushrooms they came from (GpuFx.glowNpcs, by npc slot)
        if (((typecode >> 29) & 0x3) === 1 && GpuFx.glowNpcs.has((typecode >> 14) & 0x7fff)) {
            d.sway = -0.35;
            d.phase = 0;
        }
        // custom: motion. Trees sway; fires, anvils, flowers and rocks are remembered for the effects (GpuFx)
        if (typecode !== 0 && GpuFx.enabled) {
            const kind: LocKind = GpuFx.kindOf(typecode);
            if (kind === LocKind.TREE) {
                d.sway = 1.4;
                d.phase = (relX + this.eyeX) * 0.0021 + (relZ + this.eyeZ) * 0.0017;
                // remember it, so it can be drawn toppling over when it's cut down
                let snap: TreeSnap | undefined = this.trees.get(typecode);
                if (!snap) {
                    snap = { e, sin: 0, cos: 1, x: 0, y: 0, z: 0, h: 0, frame: 0 };
                    this.trees.set(typecode, snap);
                }
                snap.e = e;
                snap.sin = d.sin;
                snap.cos = d.cos;
                snap.x = relX + this.eyeX;
                snap.y = relY + this.eyeY;
                snap.z = relZ + this.eyeZ;
                snap.h = model.maxY;
                snap.frame = this.frame;
            }
            if (kind === LocKind.SHROOM) {
                // a negative sway means glow: lit from within, pulsing slowly, each to its own beat
                d.sway = -0.5;
                d.phase = (relX + this.eyeX) * 0.0031 + (relZ + this.eyeZ) * 0.0023;
            }
            if (kind !== LocKind.NONE) {
                GpuFx.point(kind, relX + this.eyeX, relY + this.eyeY, relZ + this.eyeZ, kind === LocKind.TREE || kind === LocKind.SHROOM ? model.maxY : 0);
            }
        }
    }

    private static loadFar(gl: WebGL2RenderingContext): void {
        if (this.farState === 0) {
            this.farState = 1;
            fetch('worldmap/far.bin')
                .then(r => (r.ok ? r.arrayBuffer() : null))
                .then(b => {
                    this.farData = b;
                    if (!b) this.farState = 2;
                })
                .catch(() => (this.farState = 2));
            return;
        }
        if (this.farState !== 1 || !this.farData) {
            return;
        }
        const d: DataView = new DataView(this.farData);
        const originX: number = d.getInt32(0, true);
        const originZ: number = d.getInt32(4, true);
        const n: number = d.getInt16(8, true);
        const step: number = d.getInt16(10, true) * 128;
        // the island's points, then a ring of open sea round it out past the far end, so the sea meets the sky
        const ring: number = n + 2;
        const verts: ArrayBuffer = new ArrayBuffer((n * n + ring * 4) * Layout.STRIDE);
        const f: Float32Array = new Float32Array(verts);
        const c: Uint32Array = new Uint32Array(verts);
        let v: number = 0;
        const put = (x: number, y: number, z: number, rgb: number): void => {
            const o: number = v * Layout.WORDS;
            f[o] = x;
            f[o + 1] = y;
            f[o + 2] = z;
            f[o + 3] = 0;
            f[o + 4] = 0;
            f[o + 5] = -1;
            c[o + 6] = rgb;
            v++;
        };
        let seaY: number = 0;
        let seaRgb: number = 0;
        for (let gx: number = 0; gx < n; gx++) {
            for (let gz: number = 0; gz < n; gz++) {
                const o: number = 12 + (gx * n + gz) * 5;
                const rgb: number = 0xff000000 | (d.getUint8(o + 4) << 16) | (d.getUint8(o + 3) << 8) | d.getUint8(o + 2);
                put(gx * step, d.getInt16(o, true), gz * step, rgb);
                if (gx === 0 && gz === 0) {
                    seaY = d.getInt16(o, true);
                    seaRgb = rgb;
                }
            }
        }
        const idx: number[] = [];
        for (let gx: number = 0; gx < n - 1; gx++) {
            for (let gz: number = 0; gz < n - 1; gz++) {
                const a: number = gx * n + gz;
                idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
            }
        }
        // the sea ring: four big quads round the square
        const size: number = (n - 1) * step;
        const out: number = FAR_LAND_END * 1.5;
        const base: number = v;
        for (const [x, z] of [[0, 0], [size, 0], [size, size], [0, size], [-out, -out], [size + out, -out], [size + out, size + out], [-out, size + out]]) {
            put(x, seaY, z, seaRgb);
        }
        for (let k: number = 0; k < 4; k++) {
            const i0: number = base + k, i1: number = base + ((k + 1) % 4), o0: number = base + 4 + k, o1: number = base + 4 + ((k + 1) % 4);
            idx.push(i0, o0, i1, i1, o0, o1);
        }
        const e: Entry = this.newEntry(gl);
        this.live.delete(e); // never expires
        gl.bindVertexArray(e.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, e.buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(verts, 0, v * Layout.STRIDE), gl.STATIC_DRAW);
        const ib: WebGLBuffer = gl.createBuffer()!;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        this.far = { vao: e.vao, count: idx.length, originX, originZ };
        this.farData = null;
        this.farState = 2;
    }

    private static newEntry(gl: WebGL2RenderingContext): Entry {
        const vao: WebGLVertexArrayObject = gl.createVertexArray()!;
        const buf: WebGLBuffer = gl.createBuffer()!;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, Layout.STRIDE, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, Layout.STRIDE, 24);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 3, gl.FLOAT, false, Layout.STRIDE, 12);
        gl.bindVertexArray(null);
        const e: Entry = { vao, buf, opaque: 0, alpha: 0, sum: 0, frame: this.frame, dead: false };
        this.live.add(e);
        return e;
    }

    private static free(e: Entry): void {
        const gl: WebGL2RenderingContext | null = this.gl;
        this.live.delete(e);
        e.dead = true;
        e.opaque = e.alpha = 0;
        if (gl) {
            gl.deleteVertexArray(e.vao);
            gl.deleteBuffer(e.buf);
        }
    }

    private static scratch: ArrayBuffer = new ArrayBuffer(Layout.STRIDE * 3 * 4096);

    private static upload(gl: WebGL2RenderingContext, e: Entry, model: Model): void {
        const faces: number = model.faceCount;
        if (this.scratch.byteLength < faces * 3 * Layout.STRIDE) {
            this.scratch = new ArrayBuffer(faces * 3 * Layout.STRIDE * 2);
        }
        const f32: Float32Array = new Float32Array(this.scratch);
        const u32: Uint32Array = new Uint32Array(this.scratch);
        const info: Int32Array | null = model.faceInfo;
        const alphas: Int32Array | null = model.faceAlpha;
        const ca: Int32Array | null = model.faceColorA;
        const cb: Int32Array | null = model.faceColorB;
        const cc: Int32Array | null = model.faceColorC;
        const texIds: Int32Array | null = model.faceColor;
        if (!ca || !cb || !cc) {
            e.opaque = e.alpha = 0;
            return;
        }
        const vx: Int32Array = model.vertexX;
        const vy: Int32Array = model.vertexY;
        const vz: Int32Array = model.vertexZ;

        const put = (slot: number, v: number, color: number, u: number, t: number, layer: number): void => {
            const o: number = slot * Layout.WORDS;
            f32[o] = vx[v];
            f32[o + 1] = vy[v];
            f32[o + 2] = vz[v];
            f32[o + 3] = u;
            f32[o + 4] = t;
            f32[o + 5] = layer;
            u32[o + 6] = color >>> 0;
        };

        // opaque faces fill from the front, see-through faces from the back
        let front: number = 0;
        let back: number = faces * 3;
        const uv: Float32Array = this.uv;
        for (let f: number = 0; f < faces; f++) {
            const type: number = info ? info[f] & 0x3 : 0;
            let a: number, b: number, c: number;
            let layer: number = -1;
            if (type === 0) {
                a = this.rgb(ca[f]);
                b = this.rgb(cb[f]);
                c = this.rgb(cc[f]);
            } else if (type === 1) {
                a = b = c = this.rgb(ca[f]);
            } else {
                const id: number = texIds ? texIds[f] : -1;
                a = this.textured(id, ca[f]);
                if (type === 3) {
                    b = c = a;
                } else {
                    b = this.textured(id, cb[f]);
                    c = this.textured(id, cc[f]);
                }
                if (this.hasTexture(id) && info) {
                    layer = id;
                    this.faceUv(model, f, info[f] >> 2, uv);
                }
            }
            const alpha: number = alphas ? alphas[f] : 0;
            let slot: number;
            if (alpha === 0) {
                slot = front;
                front += 3;
            } else {
                back -= 3;
                slot = back;
                const keep: number = (255 - alpha) << 24;
                a = (a & 0xffffff) | keep;
                b = (b & 0xffffff) | keep;
                c = (c & 0xffffff) | keep;
            }
            if (layer >= 0) {
                put(slot, model.faceVertexA[f], a, uv[0], uv[1], layer);
                put(slot + 1, model.faceVertexB[f], b, uv[2], uv[3], layer);
                put(slot + 2, model.faceVertexC[f], c, uv[4], uv[5], layer);
            } else {
                put(slot, model.faceVertexA[f], a, 0, 0, -1);
                put(slot + 1, model.faceVertexB[f], b, 0, 0, -1);
                put(slot + 2, model.faceVertexC[f], c, 0, 0, -1);
            }
        }

        // close the gap so the buffer is [opaque..., see-through...]
        const alphaVerts: number = faces * 3 - back;
        if (back !== front) {
            new Uint8Array(this.scratch).copyWithin(front * Layout.STRIDE, back * Layout.STRIDE, faces * 3 * Layout.STRIDE);
        }
        e.opaque = front;
        e.alpha = alphaVerts;
        gl.bindBuffer(gl.ARRAY_BUFFER, e.buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(this.scratch, 0, (front + alphaVerts) * Layout.STRIDE), gl.DYNAMIC_DRAW);
    }

    private static uv: Float32Array = new Float32Array(6);

    // Texture coordinates for a textured face. The model gives three points P, M, N per texture
    // mapping: P is the texture's corner, P->M runs along u and P->N along v. Each face corner is
    // projected onto those two axes.
    private static faceUv(model: Model, face: number, mapping: number, out: Float32Array): void {
        const p: number = model.texturedVertexA[mapping];
        const m: number = model.texturedVertexB[mapping];
        const n: number = model.texturedVertexC[mapping];
        const vx: Int32Array = model.vertexX;
        const vy: Int32Array = model.vertexY;
        const vz: Int32Array = model.vertexZ;
        const ax: number = vx[m] - vx[p], ay: number = vy[m] - vy[p], az: number = vz[m] - vz[p];
        const bx: number = vx[n] - vx[p], by: number = vy[n] - vy[p], bz: number = vz[n] - vz[p];
        const aa: number = ax * ax + ay * ay + az * az;
        const bb: number = bx * bx + by * by + bz * bz;
        const ab: number = ax * bx + ay * by + az * bz;
        const det: number = aa * bb - ab * ab;
        const corners: number[] = [model.faceVertexA[face], model.faceVertexB[face], model.faceVertexC[face]];
        for (let i: number = 0; i < 3; i++) {
            const v: number = corners[i];
            const dx: number = vx[v] - vx[p], dy: number = vy[v] - vy[p], dz: number = vz[v] - vz[p];
            const da: number = dx * ax + dy * ay + dz * az;
            const db: number = dx * bx + dy * by + dz * bz;
            if (det === 0) {
                out[i * 2] = aa ? da / aa : 0;
                out[i * 2 + 1] = bb ? db / bb : 0;
            } else {
                out[i * 2] = (da * bb - db * ab) / det;
                out[i * 2 + 1] = (db * aa - da * ab) / det;
            }
        }
    }

    // ---- textures

    private static texArray: WebGLTexture | null = null;

    private static uploadTextures(gl: WebGL2RenderingContext): void {
        const data: Uint8Array = new Uint8Array(TEX * TEX * 4 * Pix3D.TEXTURE_LIMIT);
        for (let id: number = 0; id < Pix3D.TEXTURE_LIMIT; id++) {
            const tex = Pix3D.textures[id];
            const pal: Int32Array | null = Pix3D.texPal[id];
            if (!tex || !pal) {
                continue;
            }
            // Like the client (Pix3D.getTexels), a texture is see-through when any of its texels is
            // black after the 0xf8f8ff mask, and those texels are skipped. Work that out here rather
            // than reading the client's flag, which is only set once the software renderer has used
            // the texture (with the GPU renderer on it never is).
            const w: number = tex.width2d;
            const h: number = tex.height2d;
            const base: number = id * TEX * TEX * 4;
            let o: number = base;
            let r: number = 0;
            let g: number = 0;
            let b: number = 0;
            let solid: number = 0;
            let holes: boolean = false;
            for (let y: number = 0; y < TEX; y++) {
                const row: number = ((y * h) / TEX) | 0;
                for (let x: number = 0; x < TEX; x++) {
                    const i: number = tex.pixels[row * w + (((x * w) / TEX) | 0)] & 0xff;
                    const rgb: number = pal[i];
                    const clear: boolean = (rgb & 0xf8f8ff) === 0;
                    data[o++] = (rgb >> 16) & 0xff;
                    data[o++] = (rgb >> 8) & 0xff;
                    data[o++] = rgb & 0xff;
                    data[o++] = clear ? 0 : 255;
                    if (clear) {
                        holes = true;
                    } else {
                        r += (rgb >> 16) & 0xff;
                        g += (rgb >> 8) & 0xff;
                        b += rgb & 0xff;
                        solid++;
                    }
                }
            }
            if (holes && solid > 0) {
                // Give the see-through texels the texture's average colour. Filtering and mipmaps
                // blend neighbouring texels, and black there showed up as dark outlines on leaves.
                const ar: number = (r / solid) | 0;
                const ag: number = (g / solid) | 0;
                const ab: number = (b / solid) | 0;
                for (let k: number = base; k < base + TEX * TEX * 4; k += 4) {
                    if (data[k + 3] === 0) {
                        data[k] = ar;
                        data[k + 1] = ag;
                        data[k + 2] = ab;
                    }
                }
            }
        }
        const t: WebGLTexture = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, TEX, TEX, Pix3D.TEXTURE_LIMIT, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        this.texArray = t;
    }

    // ---- water

    // per tile, two floats: signed distance from the shoreline in tiles (+ in the water) and the water's height
    private static water: Float32Array = new Float32Array([-99, 0]);
    private static waterW: number = 1;
    private static waterH: number = 1;
    private static waterTex: WebGLTexture | null = null;
    private static waterDirty: boolean = true;
    private static seaLevel: number = 0;
    private static spots: Float32Array = new Float32Array(SPOTS * 2);
    private static spotCount: number = 0;

    private static wake: Float32Array = new Float32Array(WAKE * 3);

    // the sailing boat's wake (client/Boat.ts): per spot the stern passed, x, z (absolute tiles), when (s), strength
    // and the boat's heading then. Each spot leaves a dot either side that drifts outwards. base = the scene's corner
    static setWake(points: Float32Array | null, baseX: number, baseZ: number): void {
        const now: number = performance.now() / 1000;
        this.wake.fill(0);
        if (!points) {
            return;
        }
        for (let i: number = 0; i < WAKE / 2; i++) {
            const k: number = i * 5;
            const age: number = now - points[k + 2];
            if (points[k + 3] <= 0 || age > 3) {
                continue;
            }
            const spread: number = 0.1 + age * 0.3;
            const px: number = Math.cos(points[k + 4]) * spread;
            const pz: number = -Math.sin(points[k + 4]) * spread;
            const a: number = points[k + 3] * (1 - age / 3);
            for (const [o, s] of [[i * 6, 1], [i * 6 + 3, -1]]) {
                this.wake[o] = points[k] - baseX + px * s;
                this.wake[o + 1] = points[k + 1] - baseZ + pz * s;
                this.wake[o + 2] = a;
            }
        }
    }

    // the water as the boat sees it: per tile, distance to the shore in tiles (+ at sea) and the water's height
    static waterField(): { data: Float32Array; w: number; h: number } {
        return { data: this.water, w: this.waterW, h: this.waterH };
    }

    // fishing spots (Client.pushNpcs, each frame), in scene units
    static clearSpots(): void {
        this.spotCount = 0;
    }

    static addSpot(x: number, z: number): void {
        if (this.spotCount < SPOTS) {
            this.spots[this.spotCount * 2] = x / 128;
            this.spots[this.spotCount * 2 + 1] = z / 128;
            this.spotCount++;
        }
        GpuFx.spots = this.spots;
        GpuFx.spotCount = this.spotCount;
    }

    // Called when the scene is built (World.build) with level 0's overlays and heights.
    static setWater(overlayIds: Uint8Array[], shapes: Uint8Array[], heights: Int32Array[], w: number, h: number): void {
        // 2 = open water, 1 = a tile only partly water (a shaped shore tile), 0 = land
        const kind: Uint8Array = new Uint8Array(w * h);
        let any: boolean = false;
        for (let x: number = 0; x < w; x++) {
            for (let z: number = 0; z < h; z++) {
                const id: number = overlayIds[x][z] & 0xff;
                if (id > 0 && FloType.instances[id - 1]?.overlayTexture === WATER) {
                    kind[z * w + x] = shapes[x][z] === 0 ? 2 : 1;
                    any = true;
                }
            }
        }
        const data: Float32Array = new Float32Array(w * h * 2);
        if (!any) {
            data.fill(-99);
        } else {
            // two chamfer passes: distance to the nearest tile of the other side, and the height of the nearest water
            const BIG: number = 1e6;
            const dWater: Float32Array = new Float32Array(w * h); // land: how far to water
            const dLand: Float32Array = new Float32Array(w * h); // water: how far to land
            const level: Float32Array = new Float32Array(w * h);
            for (let x: number = 0; x < w; x++) {
                for (let z: number = 0; z < h; z++) {
                    const i: number = z * w + x;
                    dWater[i] = kind[i] > 0 ? 0 : BIG;
                    dLand[i] = kind[i] === 2 ? BIG : 0;
                    // the water's surface: the lowest corner (y grows downwards)
                    level[i] = Math.max(heights[x][z], heights[x + 1]?.[z] ?? heights[x][z], heights[x][z + 1] ?? heights[x][z], heights[x + 1]?.[z + 1] ?? heights[x][z]);
                }
            }
            const steps: [number, number, number][] = [
                [-1, 0, 1],
                [0, -1, 1],
                [-1, -1, Math.SQRT2],
                [1, -1, Math.SQRT2]
            ];
            for (const pass of [1, -1]) {
                const x0: number = pass > 0 ? 0 : w - 1;
                const z0: number = pass > 0 ? 0 : h - 1;
                for (let z: number = z0; z >= 0 && z < h; z += pass) {
                    for (let x: number = x0; x >= 0 && x < w; x += pass) {
                        const i: number = z * w + x;
                        for (const [dx, dz, cost] of steps) {
                            const nx: number = x + dx * pass;
                            const nz: number = z + dz * pass;
                            if (nx < 0 || nz < 0 || nx >= w || nz >= h) {
                                continue;
                            }
                            const j: number = nz * w + nx;
                            if (dWater[j] + cost < dWater[i]) {
                                dWater[i] = dWater[j] + cost;
                                level[i] = level[j];
                            }
                            dLand[i] = Math.min(dLand[i], dLand[j] + cost);
                        }
                    }
                }
            }
            for (let i: number = 0; i < w * h; i++) {
                const d: number = kind[i] === 2 ? dLand[i] - 0.5 : kind[i] === 1 ? 0 : -(dWater[i] - 0.5);
                data[i * 2] = Math.max(-20, Math.min(20, d));
                data[i * 2 + 1] = level[i];
            }
        }
        // the sea is the lowest water there is (heights grow downwards)
        let sea: number = -1e9;
        for (let i: number = 0; i < w * h; i++) {
            if (kind[i] === 2) {
                sea = Math.max(sea, data[i * 2 + 1]);
            }
        }
        this.seaLevel = sea;
        GpuFx.water = data;
        GpuFx.waterW = w;
        GpuFx.waterH = h;
        GpuFx.sea = sea;
        this.water = data;
        this.waterW = w;
        this.waterH = h;
        this.waterDirty = true;
    }

    private static uploadWater(gl: WebGL2RenderingContext): void {
        if (!this.waterTex) {
            this.waterTex = gl.createTexture()!;
        }
        gl.bindTexture(gl.TEXTURE_2D, this.waterTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, this.waterW, this.waterH, 0, gl.RG, gl.FLOAT, this.water);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        this.waterDirty = false;
    }

    private static detailTex: WebGLTexture | null = null;

    // custom: the ground detail texture, made here so it's our own art. One repeat covers DETAIL_TILES
    // tiles. Kept coarse (16 texels a tile) and faint to suit the low-poly models.
    // Red is brightness (0.5 = unchanged): soft patches, a few short blades and specks.
    // Green tints a little warmer or cooler. It tiles seamlessly.
    private static makeDetail(gl: WebGL2RenderingContext): WebGLTexture {
        const N: number = 64;
        let seed: number = 2009;
        const rand = (): number => {
            seed = (Math.imul(seed, 1103515245) + 12345) | 0;
            return ((seed >>> 8) & 0xffff) / 0x10000;
        };
        // seamless value noise with the given number of cells across the texture
        const noise = (cells: number): Float32Array => {
            const g: Float32Array = new Float32Array(cells * cells);
            for (let i: number = 0; i < g.length; i++) {
                g[i] = rand();
            }
            const out: Float32Array = new Float32Array(N * N);
            for (let y: number = 0; y < N; y++) {
                for (let x: number = 0; x < N; x++) {
                    const fx: number = (x * cells) / N;
                    const fy: number = (y * cells) / N;
                    const x0: number = fx | 0;
                    const y0: number = fy | 0;
                    let tx: number = fx - x0;
                    let ty: number = fy - y0;
                    tx = tx * tx * (3 - 2 * tx);
                    ty = ty * ty * (3 - 2 * ty);
                    const x1: number = (x0 + 1) % cells;
                    const y1: number = (y0 + 1) % cells;
                    const a: number = g[y0 * cells + x0] + (g[y0 * cells + x1] - g[y0 * cells + x0]) * tx;
                    const b: number = g[y1 * cells + x0] + (g[y1 * cells + x1] - g[y1 * cells + x0]) * tx;
                    out[y * N + x] = a + (b - a) * ty;
                }
            }
            return out;
        };
        const lum: Float32Array = new Float32Array(N * N);
        const clumps: Float32Array = noise(4);
        const mid: Float32Array = noise(16);
        const tint: Float32Array = noise(4);
        for (let i: number = 0; i < N * N; i++) {
            lum[i] = 0.5 + (clumps[i] - 0.5) * 0.45 + (mid[i] - 0.5) * 0.3;
        }
        // blades: short strokes leaning one way or another, a bright tip and a dark base
        for (let n: number = 0; n < 220; n++) {
            const x: number = rand() * N;
            const y: number = rand() * N;
            const len: number = 1 + rand() * 1.5;
            const lean: number = (rand() - 0.5) * 1.2;
            const light: boolean = rand() < 0.55;
            const amount: number = 0.08 + rand() * 0.08;
            for (let t: number = 0; t <= len; t += 0.5) {
                const px: number = Math.round(x + lean * t) & (N - 1);
                const py: number = Math.round(y - t) & (N - 1);
                const f: number = t / len;
                lum[py * N + px] += light ? amount * f : -amount * (1 - f);
            }
        }
        // specks: little pebbles and dark soil
        for (let n: number = 0; n < 40; n++) {
            const px: number = (rand() * N) | 0;
            const py: number = (rand() * N) | 0;
            lum[py * N + px] += rand() < 0.5 ? -0.14 : 0.1;
        }
        const data: Uint8Array = new Uint8Array(N * N * 4);
        for (let i: number = 0; i < N * N; i++) {
            data[i * 4] = Math.max(0, Math.min(255, Math.round(lum[i] * 255)));
            data[i * 4 + 1] = Math.round(tint[i] * 255);
            data[i * 4 + 2] = 0;
            data[i * 4 + 3] = 255;
        }
        const t: WebGLTexture = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.bindTexture(gl.TEXTURE_2D, null);
        return t;
    }

    // ---- drawing (called by the page)

    private static compile(gl: WebGL2RenderingContext): void {
        const shader = (kind: number, src: string): WebGLShader => {
            const s: WebGLShader = gl.createShader(kind)!;
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
            }
            return s;
        };
        const p: WebGLProgram = gl.createProgram()!;
        gl.attachShader(p, shader(gl.VERTEX_SHADER, VERT));
        gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(p) ?? 'link');
        }
        this.prog = p;
        for (const name of ['u_yaw', 'u_off', 'u_cam', 'u_proj', 'u_fog', 'u_fogRange', 'u_night', 'u_dusk', 'u_grade', 'u_tex', 'u_detail', 'u_eye', 'u_water', 'u_terrain', 'u_time', 'u_sea', 'u_spots', 'u_spotCount', 'u_pass', 'u_lx', 'u_ly', 'u_lz', 'u_lc', 'u_lr', 'u_look', 'u_shadow', 'u_haze', 'u_sun', 'u_skyTime', 'u_skyNight', 'u_skyDusk', 'u_sway', 'u_tilt', 'u_edgeUp', 'u_moodHaze', 'u_moodTint', 'u_wake', 'u_far', 'u_mood', 'u_moodFog']) {
            this.u[name] = gl.getUniformLocation(p, name);
        }
        if (TERRAIN_LOOK > 0) {
            const sp: WebGLProgram = gl.createProgram()!;
            gl.attachShader(sp, shader(gl.VERTEX_SHADER, SKY_VERT));
            gl.attachShader(sp, shader(gl.FRAGMENT_SHADER, SKY_FRAG));
            gl.linkProgram(sp);
            if (!gl.getProgramParameter(sp, gl.LINK_STATUS)) {
                throw new Error(gl.getProgramInfoLog(sp) ?? 'link');
            }
            this.skyProg = sp;
            for (const name of ['u_cam', 'u_proj', 'u_sun', 'u_skyTime', 'u_skyNight', 'u_skyDusk', 'u_edgeUp', 'u_moodHaze']) {
                this.skyU[name] = gl.getUniformLocation(sp, name);
            }
            this.skyVao = gl.createVertexArray()!;
            const buf: WebGLBuffer = gl.createBuffer()!;
            gl.bindVertexArray(this.skyVao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.bindVertexArray(null);

            this.shadowTex = gl.createTexture()!;
            gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
            gl.bindTexture(gl.TEXTURE_2D, null);
            this.shadowFbo = gl.createFramebuffer()!;
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
            gl.drawBuffers([gl.NONE]);
            gl.readBuffer(gl.NONE);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
    }

    // the area's mood (web/hud.js): light colour (3), haze colour (3), how much haze colour, haze thickness
    private static mood: Float32Array = new Float32Array([1, 1, 1, 0.8, 0.86, 0.91, 0, 1]);
    private static moodTarget: Float32Array = new Float32Array([1, 1, 1, 0.8, 0.86, 0.91, 0, 1]);

    static setMood(m: number[]): void {
        if (m.length === 8) {
            this.moodTarget.set(m);
        }
    }

    private static skyProg: WebGLProgram | null = null;
    private static skyU: Record<string, WebGLUniformLocation | null> = {};
    private static skyVao: WebGLVertexArrayObject | null = null;
    private static shadowTex: WebGLTexture | null = null;
    private static shadowFbo: WebGLFramebuffer | null = null;
    // towards the sun (x east, y down, z north): south-west, about 40 degrees up, like the client's own light
    private static readonly SUN: [number, number, number] = (() => {
        const v: number[] = [-0.62, -0.62, -0.48];
        const m: number = Math.hypot(v[0], v[1], v[2]);
        return [v[0] / m, v[1] / m, v[2] / m];
    })();

    private static drawModels(gl: WebGL2RenderingContext, u: Record<string, WebGLUniformLocation | null>): void {
        for (let i: number = 0; i < this.drawCount; i++) {
            const d: Draw = this.draws[i];
            if (d.e.opaque === 0) {
                continue;
            }
            gl.bindVertexArray(d.e.vao);
            gl.uniform2f(u.u_yaw, d.sin, d.cos);
            gl.uniform3f(u.u_off, d.x, d.y, d.z);
            gl.uniform2f(u.u_sway, d.sway, d.phase);
            gl.drawArrays(gl.TRIANGLES, 0, d.e.opaque);
        }
        gl.uniform2f(u.u_sway, 0, 0);
    }

    // modern look: the scene's depth seen from the sun, for shadows
    private static shadowPass(gl: WebGL2RenderingContext, u: Record<string, WebGLUniformLocation | null>): void {
        const [sx, sy, sz] = this.SUN;
        // right = sun x up(0,-1,0), up = right x sun... any basis works as long as main pass uses the same
        let rx: number = sz, rz: number = -sx;
        const rm: number = Math.hypot(rx, rz) || 1;
        rx /= rm;
        rz /= rm;
        const ux: number = sy * rz - sz * 0, uy: number = sz * rx - sx * rz, uz: number = sx * 0 - sy * rx;
        const half: number = Math.min(Pix3D.drawEdge, 4800) * 0.75;
        // centre the sun's view ahead of the camera, round the ground in view
        const fx: number = -this.sinYaw, fz: number = this.cosYaw;
        const cx: number = fx * half * 0.7, cz: number = fz * half * 0.7, cy: number = 700;
        for (const prog of [u]) {
            gl.uniform3f(prog.u_lx, rx, 0, rz);
            gl.uniform3f(prog.u_ly, ux, uy, uz);
            gl.uniform3f(prog.u_lz, sx, sy, sz);
            gl.uniform3f(prog.u_lc, cx, cy, cz);
            gl.uniform2f(prog.u_lr, half, 8000);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
        gl.viewport(0, 0, SHADOW, SHADOW);
        gl.disable(gl.SCISSOR_TEST);
        gl.clearDepth(1);
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(2, 4);
        gl.uniform1f(u.u_pass, 1);
        if (this.terrainCount > 0 && this.terrainEntry) {
            gl.bindVertexArray(this.terrainEntry.vao);
            gl.uniform2f(u.u_yaw, 0, 1);
            gl.uniform3f(u.u_off, 0, 0, 0);
            gl.uniform1f(u.u_terrain, 1);
            gl.drawArrays(gl.TRIANGLES, 0, this.terrainCount);
            gl.uniform1f(u.u_terrain, 0);
        }
        this.drawModels(gl, u);
        gl.uniform1f(u.u_pass, 0);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // Draws the last recorded frame into the given rectangle (GL pixels, origin bottom-left).
    // viewW/viewH are the client's own 3D view size (512x334), which fixes the field of view.
    static render(x: number, y: number, w: number, h: number, viewW: number, viewH: number, night: number, dusk: number, grade: number): boolean {
        const gl: WebGL2RenderingContext | null = this.gl;
        if (!gl || !this.hasFrame) {
            return false;
        }
        if (!this.prog) {
            this.compile(gl);
        }
        if (!this.texArray && Pix3D.texPal[0]) {
            this.uploadTextures(gl);
        }
        if (this.waterDirty) {
            this.uploadWater(gl);
        }

        let fog: [number, number, number] = [0.62 - 0.45 * night + 0.12 * dusk, 0.72 - 0.5 * night, 0.86 - 0.45 * night - 0.1 * dusk];
        // custom (mockup): the Hollow King's arena, violet dusk (or blood red once he's enraged); a shake on big hits
        const mk: number = Math.min(1, GpuFx.mood);
        const rage: number = Math.max(0, GpuFx.mood - 1);
        const moodFog: number[] = [0.16 + 0.14 * rage, 0.1, 0.22 - 0.1 * rage];
        fog = [fog[0] + (moodFog[0] - fog[0]) * mk, fog[1] + (moodFog[1] - fog[1]) * mk, fog[2] + (moodFog[2] - fog[2]) * mk];
        const shake: number = GpuFx.shake * GpuFx.shake * 9;
        x += Math.round((Math.random() - 0.5) * shake);
        y += Math.round((Math.random() - 0.5) * shake);

        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x, y, w, h);
        gl.viewport(x, y, w, h);
        gl.clearColor(fog[0], fog[1], fog[2], 1);
        gl.clearDepth(1);
        gl.depthMask(true);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.enable(gl.CULL_FACE);
        gl.frontFace(gl.CCW);
        gl.disable(gl.BLEND);

        gl.useProgram(this.prog);
        const u = this.u;
        gl.uniform4f(u.u_cam, this.sinYaw, this.cosYaw, this.sinPitch, this.cosPitch);
        gl.uniform2f(u.u_proj, 512 / (viewW / 2), 512 / (viewH / 2));
        gl.uniform3f(u.u_fog, fog[0], fog[1], fog[2]);
        // fade out before the edge of the drawn area (25 tiles = 3200 by default, more with a longer view distance)
        const fogEnd = Pix3D.drawEdge;
        if (TERRAIN_LOOK > 0) {
            this.loadFar(gl);
        }
        // with the far land, the haze reaches much further out: the drawn area no longer ends at the loaded ground
        const far: boolean = TERRAIN_LOOK > 0 && this.far !== null;
        const fadeEnd: number = far ? FAR_LAND_END : fogEnd;
        gl.uniform2f(u.u_fogRange, fadeEnd * (0.84 - 0.1 * mk), fadeEnd);
        gl.uniform4f(u.u_far, 0, 0, 0, 0);
        gl.uniform1f(u.u_night, night);
        gl.uniform1f(u.u_dusk, dusk);
        gl.uniform1f(u.u_grade, grade);
        gl.uniform4f(u.u_mood, 0.66 + 0.25 * rage, 0.6 - 0.15 * rage, 0.86 - 0.3 * rage, mk * 0.85);
        gl.uniform3f(u.u_moodFog, moodFog[0], moodFog[1], moodFog[2]);
        gl.uniform1i(u.u_tex, 1);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArray);
        if (!this.detailTex) {
            this.detailTex = this.makeDetail(gl);
        }
        gl.uniform1i(u.u_detail, 2);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.detailTex);
        gl.uniform1i(u.u_water, 3);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.waterTex);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform3f(u.u_eye, this.eyeX, this.eyeY, this.eyeZ);
        gl.uniform1f(u.u_time, GpuFx.now() % 3600);
        gl.uniform2f(u.u_sway, 0, 0);
        gl.uniform3f(u.u_tilt, 0, 0, 0);
        gl.uniform1f(u.u_terrain, 0);
        gl.uniform1f(u.u_sea, this.seaLevel);
        gl.uniform2fv(u.u_spots, this.spots);
        gl.uniform1i(u.u_spotCount, this.spotCount);
        gl.uniform1f(u.u_pass, 0);
        gl.uniform1f(u.u_look, TERRAIN_LOOK);
        gl.uniform1i(u.u_shadow, 4);
        gl.uniform2f(u.u_lr, 1, 1);
        const skyTime: number = (performance.now() / 1000) % 3600;
        gl.uniform3f(u.u_sun, this.SUN[0], this.SUN[1], this.SUN[2]);
        gl.uniform1f(u.u_skyTime, skyTime);
        gl.uniform1f(u.u_skyNight, night);
        gl.uniform1f(u.u_skyDusk, dusk);
        // the area's mood eases in as you walk between areas
        const mood: Float32Array = this.mood;
        for (let i: number = 0; i < 8; i++) {
            mood[i] += (this.moodTarget[i] - mood[i]) * 0.03;
        }
        gl.uniform1f(u.u_haze, (far ? Math.max(fogEnd, 9000) : fogEnd) / mood[7]);
        gl.uniform3f(u.u_moodTint, mood[0], mood[1], mood[2]);
        gl.uniform4f(u.u_moodHaze, mood[3], mood[4], mood[5], mood[6]);
        const edgeUp: number = -Math.max(64, this.seaLevel - this.eyeY) / fadeEnd;
        gl.uniform1f(u.u_edgeUp, edgeUp);
        gl.uniform3fv(u.u_wake, this.wake);

        if (this.terrainCount > 0) {
            if (!this.terrainEntry) {
                this.terrainEntry = this.newEntry(gl);
                this.live.delete(this.terrainEntry); // never expires
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainEntry.buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(this.terrain, 0, this.terrainCount * Layout.STRIDE), gl.STREAM_DRAW);
        }

        if (TERRAIN_LOOK > 0 && this.shadowFbo && this.skyProg) {
            this.shadowPass(gl, u);
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(x, y, w, h);
            gl.viewport(x, y, w, h);
            gl.uniform1i(u.u_shadow, 4);
            gl.activeTexture(gl.TEXTURE4);
            gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
            gl.activeTexture(gl.TEXTURE0);
            // the sky behind everything
            gl.disable(gl.DEPTH_TEST);
            gl.useProgram(this.skyProg);
            const su = this.skyU;
            gl.uniform4f(su.u_cam, this.sinYaw, this.cosYaw, this.sinPitch, this.cosPitch);
            gl.uniform2f(su.u_proj, 512 / (viewW / 2), 512 / (viewH / 2));
            gl.uniform3f(su.u_sun, this.SUN[0], this.SUN[1], this.SUN[2]);
            gl.uniform1f(su.u_skyTime, skyTime);
            gl.uniform1f(su.u_skyNight, night);
            gl.uniform1f(su.u_skyDusk, dusk);
            gl.uniform1f(su.u_edgeUp, edgeUp);
            gl.uniform4f(su.u_moodHaze, mood[3], mood[4], mood[5], mood[6]);
            gl.bindVertexArray(this.skyVao);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.enable(gl.DEPTH_TEST);
            gl.useProgram(this.prog);
        }

        // custom: far land, under the loaded ground where they overlap, and cut away inside the drawn part of the loaded area
        if (far && this.far) {
            gl.bindVertexArray(this.far.vao);
            gl.uniform2f(u.u_yaw, 0, 1);
            gl.uniform3f(u.u_off, (this.far.originX - this.sceneBaseX) * 128 - this.eyeX, 10 - this.eyeY, (this.far.originZ - this.sceneBaseZ) * 128 - this.eyeZ);
            gl.uniform4f(u.u_far, 1, fogEnd - 2 * 128, this.waterW, this.waterH);
            gl.disable(gl.CULL_FACE);
            gl.drawElements(gl.TRIANGLES, this.far.count, gl.UNSIGNED_INT, 0);
            gl.enable(gl.CULL_FACE);
            gl.uniform4f(u.u_far, 0, 0, 0, 0);
        }

        // terrain
        if (this.terrainCount > 0 && this.terrainEntry) {
            gl.bindVertexArray(this.terrainEntry.vao);
            gl.uniform2f(u.u_yaw, 0, 1);
            gl.uniform3f(u.u_off, 0, 0, 0);
            gl.disable(gl.CULL_FACE);
            gl.uniform1f(u.u_terrain, 1);
            gl.drawArrays(gl.TRIANGLES, 0, this.terrainCount);
            gl.uniform1f(u.u_terrain, 0);
            gl.enable(gl.CULL_FACE);
        }

        // solid model faces
        this.drawModels(gl, u);

        // custom: trees falling over: speeding up as they go, a little bounce, then they sink into the ground
        const now: number = GpuFx.now();
        this.falls = this.falls.filter(f => now - f.start < 3.2 && !f.e.dead);
        gl.uniform2f(u.u_sway, 0, 0);
        for (const f of this.falls) {
            const t: number = now - f.start;
            const fall: number = 0.9;
            let angle: number = t < fall ? (Math.PI / 2) * (t / fall) * (t / fall) : Math.PI / 2 - Math.max(0, Math.sin((t - fall) * 14) * 0.09 * Math.exp(-(t - fall) * 6));
            if (!f.landed && t >= fall) {
                f.landed = true;
                GpuFx.dust(f.x, f.y, f.z, f.az, -f.ax, f.h * 0.9);
            }
            angle = Math.min(angle, Math.PI / 2 - 0.04); // rest just above the ground
            const sink: number = t > 2.3 ? ((t - 2.3) / 0.9) * 160 : 0;
            f.e.frame = this.frame; // keep its buffer
            gl.bindVertexArray(f.e.vao);
            gl.uniform2f(u.u_yaw, f.sin, f.cos);
            gl.uniform3f(u.u_off, f.x - this.eyeX, f.y - this.eyeY + sink, f.z - this.eyeZ);
            gl.uniform3f(u.u_tilt, f.ax, f.az, angle);
            gl.drawArrays(gl.TRIANGLES, 0, f.e.opaque + f.e.alpha);
        }
        gl.uniform3f(u.u_tilt, 0, 0, 0);

        // see-through faces last, far to near as the client queued them, without writing depth
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        for (let i: number = 0; i < this.drawCount; i++) {
            const d: Draw = this.draws[i];
            if (d.e.alpha === 0) {
                continue;
            }
            gl.bindVertexArray(d.e.vao);
            gl.uniform2f(u.u_yaw, d.sin, d.cos);
            gl.uniform3f(u.u_off, d.x, d.y, d.z);
            gl.uniform2f(u.u_sway, d.sway, d.phase);
            gl.drawArrays(gl.TRIANGLES, d.e.opaque, d.e.alpha);
        }

        // custom: smoke, sparks, chips, splashes, birds and butterflies (GpuFx), after everything else, both sides
        const fxCount: number = GpuFx.build(this.eyeX, this.eyeY, this.eyeZ, this.sinYaw, this.cosYaw, this.sinPitch, this.cosPitch);
        if (fxCount > 0) {
            if (!this.fxEntry) {
                this.fxEntry = this.newEntry(gl);
                this.live.delete(this.fxEntry); // never expires
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, this.fxEntry.buf);
            gl.bufferData(gl.ARRAY_BUFFER, GpuFx.data(), gl.STREAM_DRAW);
            gl.bindVertexArray(this.fxEntry.vao);
            gl.uniform2f(u.u_yaw, 0, 1);
            gl.uniform3f(u.u_off, 0, 0, 0);
            gl.uniform2f(u.u_sway, 0, 0);
            gl.disable(gl.CULL_FACE);
            gl.drawArrays(gl.TRIANGLES, 0, fxCount);
        }

        // leave the context the way the page expects it
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.SCISSOR_TEST);
        gl.bindVertexArray(null);
        gl.useProgram(null);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0);
        return true;
    }
}

(globalThis as unknown as { GpuWorld: typeof GpuWorld }).GpuWorld = GpuWorld;
(globalThis as unknown as { GpuFx: typeof GpuFx }).GpuFx = GpuFx; // the page reads the boss's health and the shake (web/hud.js)
