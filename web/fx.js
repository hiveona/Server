/* global window, document, requestAnimationFrame, HTMLCanvasElement, Option, location */
// HD presenter. The game draws its normal 789x532 picture into a hidden canvas. When HD is on,
// the client also hands over its 3D view at 2x with a depth buffer and a list of fire/torch
// positions (window.__hdView). This script puts it all on screen with one WebGL shader:
// sharp 2x world, sky, distance fog, firelight, colour grading, bloom, vignette and day/night.
(() => {
    const LIGHT_MODES = [
        ['off', 'Lighting: off'],
        ['hd', 'Lighting: HD'],
        ['daynight', 'HD + day/night'],
        ['fast', 'HD + fast day/night'],
        ['night', 'HD + always night']
    ];
    const QUALITY = {
        classic: { label: 'Quality: classic', scale: 1, depth: false, viewDistance: 25 },
        medium: { label: 'Quality: medium', scale: 1, depth: true, viewDistance: 32 },
        high: { label: 'Quality: high', scale: 2, depth: true, viewDistance: 32 },
        ultra: { label: 'Quality: ultra', scale: 2, depth: true, viewDistance: 40 }
    };
    const store = {
        get(k, d) {
            try {
                return window.localStorage.getItem(k) ?? d;
            } catch {
                return d;
            }
        },
        set(k, v) {
            try {
                window.localStorage.setItem(k, v);
            } catch {
                /* storage unavailable */
            }
        }
    };

    let mode = store.get('singleplayer.lighting', 'daynight');
    const saved = store.get('singleplayer.quality', 'high');
    const quality = QUALITY[saved] ? saved : 'high';
    const q = QUALITY[quality];

    // settings the client reads when it starts (see web/client/src/client/Hd.ts)
    window.__hd = Object.assign(window.__hd || {}, { scale: q.scale, depth: q.depth, viewDistance: q.viewDistance });

    const VIEW = [8, 11, 512, 334]; // where the client draws the 3D world
    const MAX_LIGHTS = 32;

    const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
    v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
    gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

    const FRAG = `
precision highp float;
uniform sampler2D u_ui;     // the game's own 1x picture
uniform sampler2D u_hi;     // 3D view at HD resolution (bytes: b g r -)
uniform sampler2D u_base;   // 3D view at 1x before overlays (bytes: b g r -)
uniform sampler2D u_depth;  // view-space depth per HD pixel (little-endian int32)
uniform vec2 u_logical;
uniform vec4 u_view;
uniform vec2 u_hiSize;
uniform float u_useHi;
uniform float u_hasDepth;
uniform float u_on;
uniform float u_world;      // 1 when the 3D view is visible (in game, no window covering it)
uniform float u_night;
uniform float u_dusk;
uniform float u_far;
uniform float u_under;
uniform float u_focal;
uniform vec4 u_lights[${MAX_LIGHTS}];
uniform float u_lightCount;
uniform float u_debug;
varying vec2 v_uv;

const vec3 LUMA = vec3(0.299, 0.587, 0.114);

vec3 grade(vec3 c, float k) {
    c = mix(c, (c - 0.5) * 1.1 + 0.5, k);
    float l = dot(c, LUMA);
    c = mix(c, mix(vec3(l), c, 1.2), k);
    return c * mix(vec3(1.0), vec3(1.03, 1.0, 0.95), k);
}

vec3 skyColour(float y) {
    vec3 dayTop = vec3(0.30, 0.52, 0.86), dayLow = vec3(0.72, 0.84, 0.95);
    vec3 nightTop = vec3(0.01, 0.02, 0.07), nightLow = vec3(0.07, 0.10, 0.20);
    vec3 duskLow = vec3(0.98, 0.58, 0.32);
    vec3 top = mix(dayTop, nightTop, u_night);
    vec3 low = mix(mix(dayLow, nightLow, u_night), duskLow, u_dusk * 0.8);
    return mix(top, low, smoothstep(0.0, 0.75, y));
}

float depthAt(vec2 uv) {
    vec4 b = texture2D(u_depth, uv) * 255.0;
    return floor(b.r + 0.5) + floor(b.g + 0.5) * 256.0 + floor(b.b + 0.5) * 65536.0;
}

void main() {
    vec2 lp = v_uv * u_logical;
    vec3 ui = texture2D(u_ui, v_uv).rgb;
    if (u_on < 0.5) { gl_FragColor = vec4(ui, 1.0); return; }

    bool inView = lp.x >= u_view.x && lp.y >= u_view.y && lp.x < u_view.x + u_view.z && lp.y < u_view.y + u_view.w;
    if (!inView || u_world < 0.5) { gl_FragColor = vec4(grade(ui, 0.4), 1.0); return; }

    vec2 vuv = (lp - u_view.xy) / u_view.zw;
    vec3 c = ui;
    float d = -1.0;

    if (u_useHi > 0.5) {
        vec3 base = texture2D(u_base, vuv).bgr;
        if (any(greaterThan(abs(ui - base), vec3(0.02)))) {
            // a 2D overlay (name, hitsplat, chat) was drawn here: show it as the game drew it
            gl_FragColor = vec4(grade(ui, 0.6), 1.0);
            return;
        }
        c = texture2D(u_hi, vuv).bgr;
        if (u_hasDepth > 0.5) d = depthAt(vuv);
    }

    vec2 lo = vec2(0.5) / u_hiSize, hi = vec2(1.0) - lo;
    vec2 px = 1.0 / u_hiSize;

    // bloom from bright pixels (fires, spells, sunlit sky)
    float thr = mix(0.82, 0.7, u_night);
    vec3 bloom = vec3(0.0);
    if (u_useHi > 0.5) {
        for (int i = 0; i < 12; i++) {
            float a = float(i) * 0.5236;
            vec2 dir = vec2(cos(a), sin(a)) * px * (u_hiSize.x / 512.0);
            vec3 s1 = texture2D(u_hi, clamp(vuv + dir * 3.0, lo, hi)).bgr;
            vec3 s2 = texture2D(u_hi, clamp(vuv + dir * 7.0, lo, hi)).bgr;
            bloom += s1 * max(dot(s1, LUMA) - thr, 0.0);
            bloom += s2 * max(dot(s2, LUMA) - thr, 0.0) * 0.6;
        }
        bloom *= 4.0 / 19.2;
    } else {
        for (int i = 0; i < 12; i++) {
            float a = float(i) * 0.5236;
            vec2 dir = vec2(cos(a), sin(a)) / u_logical;
            vec3 s1 = texture2D(u_ui, v_uv + dir * 3.0).rgb;
            vec3 s2 = texture2D(u_ui, v_uv + dir * 7.0).rgb;
            bloom += s1 * max(dot(s1, LUMA) - thr, 0.0);
            bloom += s2 * max(dot(s2, LUMA) - thr, 0.0) * 0.6;
        }
        bloom *= 4.0 / 19.2;
    }

    bool sky = d == 0.0;
    vec3 skyC = u_under > 0.5 ? vec3(0.0) : skyColour(vuv.y);

    if (sky) {
        c = skyC;
    } else {
        c = grade(c, 1.0);

        // night: cool and dark, bright things keep their light
        float lum = dot(c, LUMA);
        vec3 nightC = c * vec3(0.5, 0.6, 0.9) * 0.72 + c * smoothstep(0.7, 0.95, lum) * 0.45;
        c = mix(c, nightC, u_night);
        c *= 1.0 + u_dusk * vec3(0.12, 0.02, -0.1);

        if (d > 0.0) {
            // firelight: warm light on surfaces near each fire, torch and candle
            vec2 p = vuv * u_hiSize;
            vec3 warm = vec3(0.0);
            for (int i = 0; i < ${MAX_LIGHTS}; i++) {
                if (float(i) >= u_lightCount) break;
                vec4 L = u_lights[i];
                float worldR = L.w < 1.5 ? 520.0 : 260.0;
                float r = worldR * u_focal / L.z;
                float sd = length(p - L.xy) / r;
                float zd = abs(d - L.z) / worldR;
                float att = max(0.0, 1.0 - sd) * max(0.0, 1.0 - zd * 0.5);
                att *= att;
                warm += vec3(1.0, 0.62, 0.28) * att * (L.w < 1.5 ? 1.0 : 0.6);
            }
            if (u_debug > 0.5 && u_debug < 1.5) { gl_FragColor = vec4(warm, 1.0); return; }
            if (u_debug > 1.5) { gl_FragColor = vec4(vec3(d / u_far), 1.0); return; }
            float strength = mix(0.35, 1.25, u_night);
            c += c * warm * strength * 3.0 + warm * strength * 0.15;

            // distance fog towards the horizon colour (darkness underground)
            float f = smoothstep(u_far * 0.45, u_far * 0.98, d);
            vec3 fogC = u_under > 0.5 ? vec3(0.0) : skyColour(0.75);
            c = mix(c, fogC, f * (u_under > 0.5 ? 0.85 : 0.9));
        }
    }

    c += bloom * mix(0.9, 1.8, u_night) * vec3(1.0, 0.88, 0.7);

    vec2 q = vuv - 0.5;
    c *= 1.0 - dot(q, q) * mix(0.5, 0.8, u_night);

    gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

    function hourOfDay() {
        const now = new Date();
        if (mode === 'fast') return ((now.getTime() / 1000) % 240) / 10; // a full day every 4 minutes
        return now.getHours() + now.getMinutes() / 60;
    }

    function sky(h) {
        const s = (a, b, x) => Math.min(1, Math.max(0, (x - a) / (b - a)));
        const day = s(5.5, 7.5, h) * (1 - s(18.5, 20.5, h));
        const dusk = Math.exp(-((h - 19.3) ** 2) / 0.8) + Math.exp(-((h - 6.6) ** 2) / 0.6);
        return { night: (1 - day) * 0.85, dusk: Math.min(1, dusk) };
    }

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    let installed = false;

    HTMLCanvasElement.prototype.getContext = function (type, opts) {
        if (this.id !== 'canvas' || type !== '2d') return origGetContext.call(this, type, opts);
        if (this.__fx2d) return this.__fx2d;

        const visible = this; // eslint-disable-line @typescript-eslint/no-this-alias
        const gl = origGetContext.call(visible, 'webgl', { preserveDrawingBuffer: true, antialias: false, alpha: false });
        if (!gl) {
            window.__hd.scale = 1; // no WebGL: classic picture only
            window.__hd.depth = false;
            return origGetContext.call(this, type, opts);
        }

        // the game draws here at its normal size; the visible canvas is the output
        const src = document.createElement('canvas');
        src.width = visible.width;
        src.height = visible.height;
        const ctx = origGetContext.call(src, '2d', opts);
        visible.__fx2d = ctx;

        const compile = (kind, code) => {
            const s = gl.createShader(kind);
            gl.shaderSource(s, code);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
            return s;
        };
        const prog = gl.createProgram();
        gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
        gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(prog);
        gl.useProgram(prog);

        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(prog, 'a_pos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

        const makeTex = (unit, name) => {
            const t = gl.createTexture();
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
            gl.uniform1i(gl.getUniformLocation(prog, name), unit);
            return t;
        };
        const tUI = makeTex(0, 'u_ui');
        const tHi = makeTex(1, 'u_hi');
        const tBase = makeTex(2, 'u_base');
        const tDepth = makeTex(3, 'u_depth');

        const U = {};
        for (const n of ['u_logical', 'u_view', 'u_hiSize', 'u_useHi', 'u_hasDepth', 'u_on', 'u_world', 'u_night', 'u_dusk', 'u_far', 'u_under', 'u_focal', 'u_lights', 'u_lightCount', 'u_debug']) {
            U[n] = gl.getUniformLocation(prog, n);
        }

        const S = window.__hd.scale || 1;
        let lastFrame = -1;
        const lightBuf = new Float32Array(MAX_LIGHTS * 4);
        const asBytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

        const frame = () => {
            if (visible.width !== src.width * S || visible.height !== src.height * S) {
                visible.width = src.width * S;
                visible.height = src.height * S;
            }
            gl.viewport(0, 0, visible.width, visible.height);

            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, tUI);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);

            const gc = window.gameClient;
            const hd = window.__hdView;
            const world = !!(gc?.ingame && (gc.mainModalId ?? gc.viewportInterfaceId ?? -1) === -1);
            const fresh = !!(hd && world && performance.now() - hd.time < 1000);

            if (fresh && hd.frame !== lastFrame) {
                lastFrame = hd.frame;
                gl.activeTexture(gl.TEXTURE1);
                gl.bindTexture(gl.TEXTURE_2D, tHi);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, hd.w, hd.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, asBytes(hd.data));
                gl.activeTexture(gl.TEXTURE2);
                gl.bindTexture(gl.TEXTURE_2D, tBase);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, VIEW[2], VIEW[3], 0, gl.RGBA, gl.UNSIGNED_BYTE, asBytes(hd.base));
                if (hd.depth) {
                    gl.activeTexture(gl.TEXTURE3);
                    gl.bindTexture(gl.TEXTURE_2D, tDepth);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, hd.w, hd.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, asBytes(hd.depth));
                }
                const n = Math.min(hd.lightCount, MAX_LIGHTS);
                lightBuf.fill(0);
                lightBuf.set(hd.lights.subarray(0, n * 4));
                gl.uniform4fv(U.u_lights, lightBuf);
                gl.uniform1f(U.u_lightCount, n);
            }

            let night = 0, dusk = 0;
            if (mode === 'night') night = 0.85;
            else if (mode === 'daynight' || mode === 'fast') ({ night, dusk } = sky(hourOfDay()));

            gl.uniform2f(U.u_logical, src.width, src.height);
            gl.uniform4f(U.u_view, VIEW[0], VIEW[1], VIEW[2], VIEW[3]);
            gl.uniform2f(U.u_hiSize, hd ? hd.w : VIEW[2], hd ? hd.h : VIEW[3]);
            gl.uniform1f(U.u_useHi, fresh ? 1 : 0);
            gl.uniform1f(U.u_hasDepth, fresh && hd.depth ? 1 : 0);
            gl.uniform1f(U.u_on, mode !== 'off' ? 1 : 0);
            gl.uniform1f(U.u_world, world ? 1 : 0);
            gl.uniform1f(U.u_night, night);
            gl.uniform1f(U.u_dusk, dusk);
            gl.uniform1f(U.u_far, hd ? hd.far : 3500);
            gl.uniform1f(U.u_under, hd?.underground ? 1 : 0);
            gl.uniform1f(U.u_focal, 512 * (hd ? hd.scale : 1));
            gl.uniform1f(U.u_debug, window.__fxDebug || 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            window.__fxState = { fresh, world, lights: hd ? Math.min(hd.lightCount, MAX_LIGHTS) : 0, night };
            requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        installed = true;
        return ctx;
    };

    // pickers under the game
    window.addEventListener('DOMContentLoaded', () => {
        const controls = document.getElementById('controls');
        if (!controls || !installed) return;

        const light = document.createElement('select');
        for (const [value, label] of LIGHT_MODES) light.add(new Option(label, value, false, value === mode));
        light.onchange = () => {
            mode = light.value;
            store.set('singleplayer.lighting', mode);
        };

        const qual = document.createElement('select');
        for (const [value, cfg] of Object.entries(QUALITY)) qual.add(new Option(cfg.label, value, false, value === quality));
        qual.onchange = () => {
            store.set('singleplayer.quality', qual.value);
            location.reload(); // the client picks its render size at start-up
        };

        controls.append(' | ', light, ' | ', qual);
    });
})();
