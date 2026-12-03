/* global window, document, requestAnimationFrame, HTMLCanvasElement, Option */
// Lighting effects: the game still draws in software, but into a hidden canvas.
// The visible canvas shows that picture through a GPU shader that adds color
// grading, a vignette and an optional day/night cycle to the 3D view.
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

    HTMLCanvasElement.prototype.getContext = function (type, opts) {
        if (this.id !== 'canvas' || type !== '2d') return origGetContext.call(this, type, opts);
        if (this.__fx2d) return this.__fx2d;

        const visible = this; // eslint-disable-line @typescript-eslint/no-this-alias
        const gl = origGetContext.call(visible, 'webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power' });
        if (!gl) return origGetContext.call(this, type, opts); // no WebGL: plain game

        const src = document.createElement('canvas');
        src.width = visible.width;
        src.height = visible.height;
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

        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        const u = name => gl.getUniformLocation(prog, name);
        const uSize = u('u_size'), uView = u('u_view'), uOn = u('u_on'), uIngame = u('u_ingame'), uNight = u('u_night'), uDusk = u('u_dusk');

        let texW = 0, texH = 0;
        let lastMode = null, lastWorld = null, lastLight = 0;
        const frame = () => {
            requestAnimationFrame(frame);
            if (src.width !== visible.width || src.height !== visible.height) {
                src.width = visible.width;
                src.height = visible.height;
                dirty = true;
            }

            const on = mode !== 'off';
            const gc = window.gameClient;
            const worldVisible = !!(gc?.ingame && (gc.viewportInterfaceId ?? -1) === -1);
            const now = performance.now();
            // the day/night light changes slowly: refresh it a few times a second at most
            const timed = mode === 'daynight' || mode === 'fast';
            const lightDue = timed && now - lastLight > (mode === 'fast' ? 100 : 1000);
            if (!dirty && mode === lastMode && worldVisible === lastWorld && !lightDue) return;
            dirty = false;
            lastMode = mode;
            lastWorld = worldVisible;

            gl.viewport(0, 0, visible.width, visible.height);
            if (texW !== src.width || texH !== src.height) {
                texW = src.width;
                texH = src.height;
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
            } else {
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
            }

            let night = 0, dusk = 0;
            if (mode === 'night') night = 0.85;
            else if (timed) {
                ({ night, dusk } = sky(hourOfDay()));
                lastLight = now;
            }

            gl.uniform2f(uSize, visible.width, visible.height);
            gl.uniform4f(uView, VIEW[0], VIEW[1], VIEW[2], VIEW[3]);
            gl.uniform1f(uOn, on ? 1 : 0);
            gl.uniform1f(uIngame, worldVisible ? 1 : 0);
            gl.uniform1f(uNight, night);
            gl.uniform1f(uDusk, dusk);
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
    });
})();
