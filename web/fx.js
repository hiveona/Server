/* global window, document, requestAnimationFrame, HTMLCanvasElement, Option */
// Lighting effects: the game still draws in software, but into a hidden canvas.
// The visible canvas shows that picture through a GPU shader that adds color
// grading, a vignette and an optional day/night cycle to the 3D view.
// The game only draws a small picture (the 3D view is 512x334), so a second pass scales it up
// to the screen's real resolution with a smooth (bicubic) filter instead of leaving the
// browser to stretch it into big blocks, after smoothing the jagged edges of the 3D view (FXAA).
(() => {
    const MODES = [
        ['off', 'Lighting: off'],
        ['hd', 'Lighting: HD'],
        ['daynight', 'HD + day/night'],
        ['fast', 'HD + fast day/night'],
        ['night', 'HD + always night']
    ];
    const KEY = 'singleplayer.lighting';
    let mode = 'daynight';
    try {
        mode = localStorage.getItem(KEY) || mode;
    } catch {
        /* storage unavailable */
    }

    // Renderer: 'gpu' (the default) draws the 3D world with WebGL2 at the screen's real resolution
    // (webclient/src/graphics/GpuWorld.ts); 'classic' keeps the 2004 software picture. Without WebGL2,
    // or if the GPU renderer fails, the game uses classic.
    const RENDERERS = [
        ['gpu', 'Renderer: GPU'],
        ['classic', 'Renderer: classic']
    ];
    const RKEY = 'singleplayer.renderer';
    const RDEFAULT_KEY = 'singleplayer.rendererGpuDefault'; // set once GPU became the default, so a later pick of classic sticks
    let renderer = 'gpu';
    try {
        if (localStorage.getItem(RDEFAULT_KEY)) {
            renderer = localStorage.getItem(RKEY) || renderer;
        } else {
            // classic used to be the default: start everyone on GPU once
            localStorage.setItem(RDEFAULT_KEY, '1');
            localStorage.setItem(RKEY, renderer);
        }
    } catch {
        /* storage unavailable */
    }

    // View distance: tiles drawn around the camera (the original game draws 25). The client reads the same key at startup.
    const DISTANCES = [
        [25, 'View distance: normal'],
        [35, 'View distance: far'],
        [45, 'View distance: very far'],
        [50, 'View distance: max']
    ];
    const DKEY = 'singleplayer.viewDistance';
    let distance = 25;
    try {
        distance = Number(localStorage.getItem(DKEY)) || distance;
    } catch {
        /* storage unavailable */
    }

    const VIEW = [8, 11, 512, 334]; // where the client draws the 3D world

    const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
    v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
    gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

    // Kept cheap on purpose: one texture read per pixel, no bloom.
    const FRAG = `
precision mediump float;
uniform sampler2D u_tex;
uniform vec2 u_size;
uniform vec4 u_view;
uniform float u_on;
uniform float u_ingame;
uniform float u_night;
uniform float u_dusk;
uniform float u_key;
varying vec2 v_uv;

vec3 grade(vec3 c, float k) {
    c = mix(c, (c - 0.5) * 1.1 + 0.5, k);
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(c, mix(vec3(l), c, 1.2), k);
    return c * mix(vec3(1.0), vec3(1.03, 1.0, 0.95), k);
}

void main() {
    vec3 c = texture2D(u_tex, v_uv).rgb;
    if (u_on < 0.5) { gl_FragColor = vec4(c, 1.0); return; }

    vec2 px = v_uv * u_size;
    bool inView = u_ingame > 0.5 && px.x >= u_view.x && px.y >= u_view.y &&
                  px.x < u_view.x + u_view.z && px.y < u_view.y + u_view.w;
    if (!inView) { gl_FragColor = vec4(grade(c, 0.4), 1.0); return; }
    // GPU renderer: the client left the key colour (magenta) wherever the 3D world goes.
    // u_key 1: world in view, key pixels become see-through and the GPU picture shows under them
    // u_key 2: a window (bank, shop...) covers the view; the world still shows around it
    // u_key 3: no fresh world to show (loading); key pixels turn black instead of magenta
    if (u_key > 0.5) {
        bool key = c.r > 0.98 && c.g < 0.02 && c.b > 0.98;
        if (key) { gl_FragColor = u_key > 2.5 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(0.0); return; }
        gl_FragColor = vec4(grade(c, u_key > 1.5 ? 0.4 : 1.0), 1.0);
        return;
    }

    c = grade(c, 1.0);

    // night: cool and dark, but bright things (fires, lamps) keep their light
    float lum = dot(c, vec3(0.299, 0.587, 0.114));
    float glow = smoothstep(0.65, 0.95, lum);
    vec3 nightC = c * vec3(0.5, 0.6, 0.9) * 0.75 + c * glow * 0.6;
    c = mix(c, nightC, u_night);

    // sunrise / sunset warmth
    c *= 1.0 + u_dusk * vec3(0.12, 0.02, -0.1);

    // vignette over the 3D view only
    vec2 q = (px - u_view.xy) / u_view.zw - 0.5;
    c *= 1.0 - dot(q, q) * mix(0.5, 0.8, u_night);

    gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

    // The lit picture lives in a texture with its rows upside down (GL's origin is bottom-left),
    // so the later passes read it through tex(), which takes top-left coordinates like everything else.
    const COMMON = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_tex;
uniform vec2 u_size;
uniform vec4 u_view;
uniform float u_ingame;
varying vec2 v_uv;

vec2 lo, hi;
vec3 tex(vec2 q) {
    q = clamp(q, lo, hi);
    return texture2D(u_tex, vec2(q.x, 1.0 - q.y)).rgb;
}

// keep samples on their own side of the 3D view's edge so the frame doesn't bleed in
bool setBounds(vec2 p) {
    bool inView = u_ingame > 0.5 && p.x >= u_view.x && p.y >= u_view.y &&
                  p.x < u_view.x + u_view.z && p.y < u_view.y + u_view.w;
    lo = inView ? (u_view.xy + 0.5) / u_size : vec2(0.5) / u_size;
    hi = inView ? (u_view.xy + u_view.zw - 0.5) / u_size : (u_size - 0.5) / u_size;
    return inView;
}
`;

    // second pass: smooth the jagged edges of the 3D view (FXAA), still at the game's own size.
    // The game's software renderer draws hard stair-step edges; this blends along them.
    const AA = COMMON + `
uniform float u_on;
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
    vec2 p = v_uv * u_size;
    bool inView = setBounds(p);
    vec3 m = tex(v_uv);
    if (!inView || u_on < 0.5) { gl_FragColor = vec4(m, 1.0); return; }

    vec2 r = 1.0 / u_size;
    float nw = luma(tex(v_uv + vec2(-1.0, -1.0) * r));
    float ne = luma(tex(v_uv + vec2(1.0, -1.0) * r));
    float sw = luma(tex(v_uv + vec2(-1.0, 1.0) * r));
    float se = luma(tex(v_uv + vec2(1.0, 1.0) * r));
    float lm = luma(m);
    float lmin = min(lm, min(min(nw, ne), min(sw, se)));
    float lmax = max(lm, max(max(nw, ne), max(sw, se)));

    vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se)); // along the edge
    float reduce = max((nw + ne + sw + se) * 0.03125, 1.0 / 128.0);
    float rcpMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
    dir = clamp(dir * rcpMin, -8.0, 8.0) * r;

    vec3 a = 0.5 * (tex(v_uv + dir * (1.0 / 3.0 - 0.5)) + tex(v_uv + dir * (2.0 / 3.0 - 0.5)));
    vec3 b = a * 0.5 + 0.25 * (tex(v_uv - dir * 0.5) + tex(v_uv + dir * 0.5));
    float lb = luma(b);
    gl_FragColor = vec4((lb < lmin || lb > lmax) ? a : b, 1.0);
}`;

    // last pass: scale up to the screen's real resolution. The 3D view gets a smooth
    // Catmull-Rom (bicubic) filter; the classic UI around it stays crisp with "sharp bilinear".
    const UP = COMMON + `
uniform float u_scale;
uniform float u_smooth;
uniform float u_gpu;

vec3 sharp(vec2 p) {
    vec2 c = floor(p) + 0.5;
    vec2 d = clamp((p - c) * u_scale, -0.5, 0.5);
    return tex((c + d) / u_size);
}

vec3 bicubic(vec2 p) {
    vec2 t1 = floor(p - 0.5) + 0.5;
    vec2 f = p - t1;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
    vec2 w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w12 = w1 + w2;
    vec2 a = (t1 - 1.0) / u_size;
    vec2 b = (t1 + w2 / w12) / u_size;
    vec2 d = (t1 + 2.0) / u_size;
    vec3 c = (tex(vec2(a.x, a.y)) * w0.x + tex(vec2(b.x, a.y)) * w12.x + tex(vec2(d.x, a.y)) * w3.x) * w0.y;
    c += (tex(vec2(a.x, b.y)) * w0.x + tex(vec2(b.x, b.y)) * w12.x + tex(vec2(d.x, b.y)) * w3.x) * w12.y;
    c += (tex(vec2(a.x, d.y)) * w0.x + tex(vec2(b.x, d.y)) * w12.x + tex(vec2(d.x, d.y)) * w3.x) * w3.y;
    return clamp(c, 0.0, 1.0);
}

vec4 sharpA(vec2 p) {
    vec2 c = floor(p) + 0.5;
    vec2 d = clamp((p - c) * u_scale, -0.5, 0.5);
    vec2 q = clamp((c + d) / u_size, lo, hi);
    return texture2D(u_tex, vec2(q.x, 1.0 - q.y));
}

void main() {
    vec2 p = v_uv * u_size;
    bool inView = setBounds(p);
    if (inView && u_gpu > 0.5) { gl_FragColor = sharpA(p); return; } // premultiplied, over the GPU world
    vec3 c = inView && u_smooth > 0.5 ? bicubic(p) : sharp(p);
    gl_FragColor = vec4(c, 1.0);
}`;

    const MAX_SCALE = 2; // upscale at most 2x the game's own size...
    const MAX_PIXELS = 1.7e6; // ...and keep the output under ~1.7 megapixels so slower phones keep up (the browser smooths the rest)

    // hours (0-24) for the current mode
    function hourOfDay() {
        const now = new Date();
        if (mode === 'fast') return ((now.getTime() / 1000) % 240) / 10; // full day every 4 minutes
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
    let gpuAvailable = false;
    const gpuWorld = () => (gpuAvailable && renderer === 'gpu' ? window.GpuWorld || null : null);

    HTMLCanvasElement.prototype.getContext = function (type, opts) {
        if (this.id !== 'canvas' || type !== '2d') return origGetContext.call(this, type, opts);
        if (this.__fx2d) return this.__fx2d;

        const visible = this; // eslint-disable-line @typescript-eslint/no-this-alias
        // WebGL2 (with a depth buffer) lets the GPU renderer share this canvas; plain WebGL still runs the effects
        const gl2 = origGetContext.call(visible, 'webgl2', { antialias: false, alpha: false, depth: true, stencil: false });
        const gl = gl2 || origGetContext.call(visible, 'webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power' });
        if (!gl) return origGetContext.call(this, type, opts); // no WebGL: plain game
        gpuAvailable = !!gl2;

        // The client reads canvas.width/height as its own game size (for mouse positions and its
        // draw area), so those keep reporting the game size while the real drawing buffer grows
        // to match the screen.
        const W = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
        const H = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'height');
        let gameW = visible.width;
        let gameH = visible.height;
        Object.defineProperty(visible, 'width', {
            configurable: true,
            get: () => gameW,
            set: v => {
                gameW = v | 0;
            }
        });
        Object.defineProperty(visible, 'height', {
            configurable: true,
            get: () => gameH,
            set: v => {
                gameH = v | 0;
            }
        });

        const src = document.createElement('canvas');
        src.width = gameW;
        src.height = gameH;
        const ctx = origGetContext.call(src, '2d', opts);
        visible.__fx2d = ctx;

        // only redraw when the game has drawn something new (it draws up to 50 times a second,
        // the screen may refresh 60-120 times a second)
        let dirty = true;
        for (const name of ['putImageData', 'drawImage', 'fillRect', 'clearRect', 'fill', 'fillText', 'stroke', 'strokeRect']) {
            const orig = ctx[name];
            if (typeof orig !== 'function') continue;
            ctx[name] = function (...args) {
                dirty = true;
                return orig.apply(this, args);
            };
        }

        const compile = (kind, code) => {
            const s = gl.createShader(kind);
            gl.shaderSource(s, code);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
            return s;
        };
        const vert = compile(gl.VERTEX_SHADER, VERT);
        const program = frag => {
            const prog = gl.createProgram();
            gl.attachShader(prog, vert);
            gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag));
            gl.bindAttribLocation(prog, 0, 'a_pos');
            gl.linkProgram(prog);
            const u = {};
            const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
            for (let i = 0; i < n; i++) {
                const name = gl.getActiveUniform(prog, i).name;
                u[name] = gl.getUniformLocation(prog, name);
            }
            return { prog, u };
        };
        const fx = program(FRAG);
        const aa = program(AA);
        const up = program(UP);

        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        const texture = filter => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            return t;
        };
        const gameTex = texture(gl.NEAREST); // what the game drew
        // in-between pictures, at the game's own size: after lighting, then after anti-aliasing
        const target = () => ({ tex: texture(gl.LINEAR), fbo: gl.createFramebuffer() });
        const lit = target();
        const smooth = target();
        let fxW = 0, fxH = 0;

        const maxDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
        const maxW = Math.min(4096, maxDims[0]);
        const maxH = Math.min(4096, maxDims[1]);

        // The sharper picture costs GPU time, so it only switches on once the game is up and running
        // smoothly, and switches off for good if the phone then can't keep up (the browser then
        // stretches the game's own picture, as before). Both the screen's frame rate and the game's
        // own tick rate count: a busy phone can keep drawing smoothly while the game falls behind.
        let scaleCap = 1;
        let sharpState = 'waiting'; // waiting -> on, or off
        let lastT = 0, slowMs = 16, gameFps = 50, frames = 0;
        const watchSpeed = t => {
            const dt = lastT ? t - lastT : 16;
            lastT = t;
            if (sharpState === 'off' || document.hidden || dt > 250) return;
            const gc = window.gameClient;
            if (!gc?.ingame || gc.sceneState !== 2) {
                frames = 0;
                return;
            }
            frames++;
            slowMs = slowMs * 0.95 + dt * 0.05;
            if (gc.fps > 0) gameFps = gameFps * 0.98 + gc.fps * 0.02;
            if (frames < 120) return;
            const slow = slowMs > 30 || gameFps < 35;
            if (sharpState === 'waiting') {
                if (slow) {
                    sharpState = 'off';
                } else {
                    sharpState = 'on';
                    scaleCap = MAX_SCALE;
                    frames = 0;
                }
            } else if (slow) {
                sharpState = 'off';
                scaleCap = 1;
            }
        };

        // how big the canvas really is on screen, in device pixels
        const outputSize = () => {
            const dpr = window.devicePixelRatio || 1;
            const cssW = visible.clientWidth || gameW;
            const cssH = visible.clientHeight || gameH;
            // the GPU renderer draws at the screen's own resolution (up to ~4 megapixels)
            const gpu = !!gpuWorld();
            const cap = gpu ? 4 : scaleCap;
            const pixels = gpu ? 4e6 : MAX_PIXELS;
            let k = Math.min((cssW * dpr) / gameW, (cssH * dpr) / gameH, cap, maxW / gameW, maxH / gameH, Math.sqrt(pixels / (gameW * gameH)));
            k = Math.max(1, k);
            return [Math.round(gameW * k), Math.round(gameH * k)];
        };

        let texW = 0, texH = 0;
        let lastMode = null, lastWorld = null, lastLight = 0, lastPixelated = null;
        const frame = t => {
            requestAnimationFrame(frame);
            watchSpeed(t);
            if (src.width !== gameW || src.height !== gameH) {
                src.width = gameW;
                src.height = gameH;
                dirty = true;
            }
            if (fxW !== gameW || fxH !== gameH) {
                fxW = gameW;
                fxH = gameH;
                for (const t of [lit, smooth]) {
                    gl.bindTexture(gl.TEXTURE_2D, t.tex);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fxW, fxH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
                    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
                    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
                }
                dirty = true;
            }
            // resizing the drawing buffer clears it, so it always needs a redraw
            const [outW, outH] = outputSize();
            if (W.get.call(visible) !== outW || H.get.call(visible) !== outH) {
                W.set.call(visible, outW);
                H.set.call(visible, outH);
                dirty = true;
            }

            const on = mode !== 'off';
            const gc = window.gameClient;
            const worldVisible = !!(gc?.ingame && (gc.viewportInterfaceId ?? -1) === -1);
            const G = gpuWorld();
            if (window.GpuWorld) {
                if (gl2 && !window.GpuWorld.gl) window.GpuWorld.gl = gl2;
                window.GpuWorld.enabled = !!G;
            }
            // the client redraws the world every frame it's in game, even under a bank or shop window
            const sceneLive = !!(gc?.ingame && gc.sceneState === 2);
            const gpuOn = !!(G && sceneLive);
            const keyMode = !G || !gc?.ingame ? 0 : !sceneLive ? 3 : worldVisible ? 1 : 2;
            // "Pixel Scaling" in the page's options keeps the blocky look on purpose
            const pixelated = visible.style.imageRendering === 'pixelated';
            const now = performance.now();
            // the day/night light changes slowly: refresh it a few times a second at most
            const timed = mode === 'daynight' || mode === 'fast';
            const lightDue = timed && now - lastLight > (mode === 'fast' ? 100 : 1000);
            if (!dirty && mode === lastMode && worldVisible === lastWorld && pixelated === lastPixelated && !lightDue) return;
            dirty = false;
            lastMode = mode;
            lastWorld = worldVisible;
            lastPixelated = pixelated;

            let night = 0, dusk = 0;
            if (mode === 'night') night = 0.85;
            else if (timed) {
                ({ night, dusk } = sky(hourOfDay()));
                lastLight = now;
            }

            // pass 1: lighting, at the game's own size
            gl.bindFramebuffer(gl.FRAMEBUFFER, lit.fbo);
            gl.viewport(0, 0, fxW, fxH);
            gl.useProgram(fx.prog);
            gl.bindTexture(gl.TEXTURE_2D, gameTex);
            if (texW !== src.width || texH !== src.height) {
                texW = src.width;
                texH = src.height;
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
            } else {
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
            }
            gl.uniform2f(fx.u.u_size, fxW, fxH);
            gl.uniform4f(fx.u.u_view, VIEW[0], VIEW[1], VIEW[2], VIEW[3]);
            gl.uniform1f(fx.u.u_on, on ? 1 : 0);
            gl.uniform1f(fx.u.u_ingame, worldVisible || keyMode ? 1 : 0);
            gl.uniform1f(fx.u.u_night, night);
            gl.uniform1f(fx.u.u_dusk, dusk);
            gl.uniform1f(fx.u.u_key, keyMode);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

            if (gpuOn) {
                // GPU renderer: the 3D world at full resolution, then the client's 2D bits and the interface over it
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
                const k = bw / fxW;
                const vx = Math.round(VIEW[0] * k), vw = Math.round(VIEW[2] * k);
                const vh = Math.round(VIEW[3] * k), vy = bh - Math.round(VIEW[1] * k) - vh;
                let drew = false;
                try {
                    drew = G.render(vx, vy, vw, vh, VIEW[2], VIEW[3], night, dusk, on ? 1 : 0);
                } catch (e) {
                    console.error('GPU renderer failed, back to classic', e);
                    renderer = 'classic';
                }
                gl.viewport(0, 0, bw, bh);
                if (drew) {
                    gl.enable(gl.BLEND);
                    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                }
                gl.useProgram(up.prog);
                gl.bindTexture(gl.TEXTURE_2D, lit.tex);
                gl.uniform2f(up.u.u_size, fxW, fxH);
                gl.uniform4f(up.u.u_view, VIEW[0], VIEW[1], VIEW[2], VIEW[3]);
                gl.uniform1f(up.u.u_scale, bw / fxW);
                gl.uniform1f(up.u.u_smooth, 0);
                gl.uniform1f(up.u.u_gpu, 1);
                gl.uniform1f(up.u.u_ingame, 1);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                gl.disable(gl.BLEND);
                return;
            }

            // pass 2: anti-aliasing, at the game's own size
            gl.bindFramebuffer(gl.FRAMEBUFFER, smooth.fbo);
            gl.useProgram(aa.prog);
            gl.bindTexture(gl.TEXTURE_2D, lit.tex);
            gl.uniform2f(aa.u.u_size, fxW, fxH);
            gl.uniform4f(aa.u.u_view, VIEW[0], VIEW[1], VIEW[2], VIEW[3]);
            gl.uniform1f(aa.u.u_ingame, worldVisible ? 1 : 0);
            gl.uniform1f(aa.u.u_on, pixelated ? 0 : 1);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

            // pass 3: scale up to the screen
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
            gl.useProgram(up.prog);
            gl.bindTexture(gl.TEXTURE_2D, smooth.tex);
            gl.uniform2f(up.u.u_size, fxW, fxH);
            gl.uniform4f(up.u.u_view, VIEW[0], VIEW[1], VIEW[2], VIEW[3]);
            gl.uniform1f(up.u.u_scale, gl.drawingBufferWidth / fxW);
            gl.uniform1f(up.u.u_smooth, pixelated ? 0 : 1);
            gl.uniform1f(up.u.u_gpu, 0);
            gl.uniform1f(up.u.u_ingame, worldVisible ? 1 : 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        requestAnimationFrame(frame);
        installed = true;
        return ctx;
    };

    // lighting picker under the game
    window.addEventListener('DOMContentLoaded', () => {
        const controls = document.getElementById('controls');
        if (!controls || !installed) return;
        const select = document.createElement('select');
        for (const [value, label] of MODES) select.add(new Option(label, value, false, value === mode));
        select.onchange = () => {
            mode = select.value;
            try {
                localStorage.setItem(KEY, mode);
            } catch {
                /* storage unavailable */
            }
        };
        controls.append(' | ', select);
        if (gpuAvailable) {
            const rsel = document.createElement('select');
            for (const [value, label] of RENDERERS) rsel.add(new Option(label, value, false, value === renderer));
            rsel.onchange = () => {
                renderer = rsel.value;
                try {
                    localStorage.setItem(RKEY, renderer);
                } catch {
                    /* storage unavailable */
                }
            };
            controls.append(' | ', rsel);
        }
        const dsel = document.createElement('select');
        for (const [value, label] of DISTANCES) dsel.add(new Option(label, String(value), false, value === distance));
        dsel.onchange = () => {
            distance = Number(dsel.value);
            try {
                localStorage.setItem(DKEY, String(distance));
            } catch {
                /* storage unavailable */
            }
            window.setViewDistance?.(distance);
        };
        controls.append(' | ', dsel);
    });
})();
