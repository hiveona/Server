/* global window, document, location, Worker, MediaMetadata, BUILD, BUILD_LABEL */
// Single-player bootstrap: starts the game world in a Web Worker and points the
// unmodified game client at it instead of a real server.
(() => {
    const base = new URL('./', location.href);

    // --- start the world ---
    let world;
    try {
        world = new Worker(new URL('game/world.js?v=' + BUILD, base), { type: 'module' });
    } catch (e) {
        // e.g. a browser too old for module workers: say so on the loading screen
        setTimeout(() => window.dispatchEvent(new CustomEvent('sp-error', { detail: 'This browser cannot start the world: ' + (e.message || e) })), 0);
        world = { postMessage() {}, set onmessage(f) {}, set onerror(f) {} };
    }
    let ready = false;
    const waiting = [];
    // resolves once the world has loaded; auto-login waits for it
    window.singlePlayerReady = new Promise(resolve => waiting.push(resolve));
    const sockets = new Map();

    world.onmessage = e => {
        const msg = e.data;
        if (msg.type === 'ready') {
            ready = true;
            window.singlePlayerWorldUp = true;
            console.log('[single-player] world ready');
            waiting.splice(0).forEach(fn => fn());
            return;
        }
        if (msg.type === 'bot') {
            window.dispatchEvent(new CustomEvent('sp-bot', { detail: msg }));
            return;
        }
        const sock = sockets.get(msg.id);
        if (!sock) return;
        if (msg.type === 'data') {
            const data = msg.data;
            const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
            sock._emit('message', { data: buf });
        } else if (msg.type === 'close') {
            sock._remoteClose();
        }
    };
    // bot scripts (web/bot.js) talk to the world through this
    window.singlePlayerBot = cmd => ready && world.postMessage({ type: 'bot', cmd });

    world.onerror = e => {
        console.error('[single-player] world error', e.message || e);
        window.dispatchEvent(new CustomEvent('sp-error', { detail: 'World: ' + (e.message || 'failed to start') }));
    };

    // save when the tab is hidden or closed (phones rarely log out properly)
    const save = () => ready && world.postMessage({ type: 'autosave' });
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && save());
    window.addEventListener('pagehide', save);

    // --- a WebSocket look-alike that talks to the world worker ---
    class LocalSocket extends EventTarget {
        static CONNECTING = 0;
        static OPEN = 1;
        static CLOSING = 2;
        static CLOSED = 3;

        constructor(url) {
            super();
            this.url = url;
            this.binaryType = 'arraybuffer';
            this.readyState = 0;
            this.onopen = this.onmessage = this.onclose = this.onerror = null;
            this.id = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + '-0-0-0-0';
            const open = () => {
                sockets.set(this.id, this);
                world.postMessage({ type: 'connection', id: this.id });
                this.readyState = 1;
                this._emit('open', {});
            };
            if (ready) setTimeout(open, 0);
            else waiting.push(open);
        }

        _emit(type, init) {
            const ev = new Event(type);
            Object.assign(ev, init);
            const handler = this['on' + type];
            if (handler) handler.call(this, ev);
            this.dispatchEvent(ev);
        }

        send(data) {
            if (this.readyState !== 1) return;
            const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data);
            world.postMessage({ type: 'data', id: this.id, data: bytes }, [bytes.buffer]);
        }

        close() {
            if (this.readyState >= 2) return;
            world.postMessage({ type: 'close', id: this.id });
            this._remoteClose();
        }

        _remoteClose() {
            if (this.readyState === 3) return;
            this.readyState = 3;
            sockets.delete(this.id);
            this._emit('close', { code: 1000, reason: '', wasClean: true });
        }
    }
    window.WebSocket = LocalSocket;

    // --- serve the client's absolute cache URLs from static files ---
    const ARCHIVES = ['crc', 'title', 'config', 'interface', 'media', 'models', 'textures', 'wordenc', 'sounds'];
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
        if (typeof input === 'string' && input.startsWith('/') && !input.startsWith('//')) {
            const name = input.slice(1).split('?')[0];
            if (name.endsWith('.mid')) {
                const song = name.substring(0, name.lastIndexOf('_')) + '.mid';
                return realFetch(new URL('cache/songs/' + song + '?v=' + BUILD, base), init);
            }
            const archive = ARCHIVES.find(a => name.startsWith(a));
            if (archive) return realFetch(new URL('cache/' + archive + '?v=' + BUILD, base), init);
            return realFetch(new URL(name, base), init);
        }
        return realFetch(input, init);
    };
})();

// --- one character per phone: log straight in, never show the login screen ---
// Each browser keeps its own save, so each phone simply has its own character.
(() => {
    const KEY = 'singleplayer.username';
    const PASSWORD = 'singleplayer'; // the single-player world does not check passwords
    const DEFAULT_NAME = 'Player';

    let name = DEFAULT_NAME;
    try {
        name = localStorage.getItem(KEY) || DEFAULT_NAME; // keeps a name made before this change
    } catch {
        /* storage unavailable */
    }

    // a cover over the game whenever it is not in the world (loading, logged out, errors)
    const css = document.createElement('style');
    css.textContent = `
#sp-cover{position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;
  padding:24px 18px max(26px,env(safe-area-inset-bottom));box-sizing:border-box;overflow:hidden;text-align:center;
  color:#f3ead7;font:16px/1.35 'Pixelify Sans',system-ui,sans-serif;background:#10142a;transition:opacity .45s steps(5)}
#sp-cover.sp-gone{opacity:0;pointer-events:none}
#sp-cover canvas.sp-scene{position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated;image-rendering:crisp-edges}
#sp-cover .sp-head{position:absolute;left:0;right:0;top:max(13vh,48px);display:flex;flex-direction:column;align-items:center;gap:8px;padding:0 16px}
#sp-cover .sp-title{font:700 clamp(48px,16vw,92px)/1 'Pixelify Sans',monospace;letter-spacing:.02em;color:#ffd84a;
  text-shadow:0 4px 0 #b06d12,4px 0 0 #3a2108,-4px 0 0 #3a2108,0 -4px 0 #3a2108,0 8px 0 #3a2108,4px 4px 0 #3a2108,-4px 4px 0 #3a2108,4px 8px 0 #1a0f04}
#sp-cover .sp-tag{font-size:15px;letter-spacing:.18em;text-transform:uppercase;color:#f3e2b5;text-shadow:2px 2px 0 #000}
#sp-cover .sp-panel{position:relative;width:min(100%,380px);display:flex;flex-direction:column;align-items:center;gap:12px;padding:16px 16px 14px;
  background:#3d3428;border:4px solid #120d07;
  box-shadow:inset 4px 4px 0 #6d5d47,inset -4px -4px 0 #211b13,0 6px 0 #0008}
#sp-cover .sp-status{font-weight:700;font-size:18px;color:#ffe9a8;text-shadow:2px 2px 0 #000}
#sp-cover .sp-bar{width:100%;height:24px;box-sizing:border-box;padding:4px;background:#1a140c;
  box-shadow:inset 4px 4px 0 #0c0905,inset -4px -4px 0 #5a4c3a}
#sp-cover .sp-fill{height:100%;width:0;transition:width .4s steps(6);
  background:repeating-linear-gradient(90deg,#e0a92c 0 12px,#c98a1c 12px 16px);box-shadow:inset 0 4px 0 #ffd84a,inset 0 -4px 0 #9a6410}
#sp-cover .sp-tip{font-size:14px;color:#d8c9a8;min-height:2.7em}
#sp-cover .sp-detail{font-size:13px;color:#ff9f8a;word-break:break-word}
#sp-cover .sp-detail:empty{display:none}
#sp-cover button{min-width:160px;min-height:50px;padding:0 20px;font:700 18px 'Pixelify Sans',system-ui,sans-serif;color:#ffd84a;cursor:pointer;
  background:#4b4033;border:4px solid #120d07;border-radius:0;text-shadow:2px 2px 0 #000;
  box-shadow:inset 4px 4px 0 #7d6a50,inset -4px -4px 0 #211b13}
#sp-cover button:active{box-shadow:inset 4px 4px 0 #211b13,inset -4px -4px 0 #7d6a50}
#sp-cover button.sp-quiet{color:#e9d2b0;background:#332a1f}
#sp-cover .sp-help{display:none;gap:10px;flex-wrap:wrap;justify-content:center}
@media (orientation:landscape) and (max-height:500px){#sp-cover .sp-head{top:6vh}#sp-cover .sp-title{font-size:clamp(40px,10vh,70px)}}
`;
    const cover = document.createElement('div');
    cover.id = 'sp-cover';

    // the backdrop is original pixel art, drawn small and scaled up with hard pixel edges:
    // a night sky, a moon, rolling moors, a stone tower with a lit window, a cottage and pine trees
    const scene = document.createElement('canvas');
    scene.className = 'sp-scene';
    let flicker = 0;
    const drawScene = () => {
        const vw = window.innerWidth || 390;
        const vh = window.innerHeight || 844;
        const P = Math.max(3, Math.round(Math.min(vw, vh) / 110)); // screen pixels per art pixel
        const w = Math.ceil(vw / P),
            h = Math.ceil(vh / P);
        if (scene.width !== w || scene.height !== h) {
            scene.width = w;
            scene.height = h;
        }
        const g = scene.getContext('2d');
        const px = (x, y, c, ww = 1, hh = 1) => {
            g.fillStyle = c;
            g.fillRect(x | 0, y | 0, ww, hh);
        };
        // sky in hard bands with a checker dither between them
        const bands = ['#10142a', '#151a36', '#1c2142', '#25284e', '#33305a', '#463864', '#5d4266', '#7a4c66', '#9a5a62'];
        const horizon = Math.round(h * (h > w ? 0.6 : 0.7)); // higher on a tall phone so the panel leaves the cottage in view
        const bandH = horizon / bands.length;
        for (let i = 0; i < bands.length; i++) {
            const y0 = Math.round(i * bandH);
            px(0, y0, bands[i], w, Math.ceil(bandH) + 1);
            if (i > 0) for (let x = y0 & 1; x < w; x += 2) px(x, y0, bands[i - 1]);
        }
        // stars (fixed pattern), a few twinkle
        let seed = 7;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < (w * horizon) / 90; i++) {
            const x = rnd() * w,
                y = rnd() * horizon * 0.75;
            const tw = (i + flicker) % 7 === 0;
            px(x, y, tw ? '#fff6d0' : rnd() > 0.5 ? '#aab2e0' : '#ffffff');
            if (tw) {
                px(x - 1, y, '#8088b8');
                px(x + 1, y, '#8088b8');
            }
        }
        // moon
        const mx = Math.round(w * 0.74),
            my = Math.round(h * 0.4);
        g.fillStyle = '#f1e7c2';
        for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) if (x * x + y * y <= 38) g.fillRect(mx + x, my + y, 1, 1);
        g.fillStyle = '#d6c99c';
        [
            [-2, -2],
            [-1, -2],
            [2, 1],
            [3, 1],
            [2, 2],
            [-3, 3]
        ].forEach(([x, y]) => g.fillRect(mx + x, my + y, 1, 1));
        // rolling hills: stepped silhouettes, back to front
        const hill = (base, amp, freq, phase, c, top) => {
            for (let x = 0; x < w; x++) {
                const y = Math.round(base + amp * Math.sin(x * freq + phase) + amp * 0.4 * Math.sin(x * freq * 2.3 + phase * 2));
                px(x, y, c, 1, h - y);
                if (top) px(x, y, top);
            }
        };
        hill(horizon - h * 0.05, h * 0.03, 0.05, 1.2, '#3b3550', '#4a4262');
        hill(horizon + h * 0.02, h * 0.025, 0.07, 3.1, '#2b3a2c', '#3c5236');
        // stone tower on the far hill, with a lit window
        const tx = Math.round(w * 0.2),
            ty = Math.round(horizon - h * 0.05 - 26);
        px(tx, ty, '#2a2733', 9, 30);
        for (let i = 0; i < 9; i += 2) px(tx + i, ty - 2, '#2a2733', 1, 2);
        px(tx + 1, ty, '#3a3646', 1, 30);
        px(tx + 4, ty + 6, flicker % 9 === 0 ? '#ffd84a' : '#f0a030', 2, 3);
        px(tx + 3, ty + 16, '#1e1c26', 3, 4);
        // the nearest moor
        hill(horizon + h * 0.1, h * 0.02, 0.045, 0.4, '#1f2a1c', '#2e4127');
        // cottage
        const cx = Math.round(w * 0.62),
            cy = Math.round(horizon + h * 0.1 - 14);
        px(cx, cy + 6, '#3a2d22', 18, 10);
        for (let i = 0; i < 8; i++) px(cx - 2 + i, cy + 6 - i, '#5a3c20', 22 - 2 * i, 1);
        px(cx + 13, cy - 4, '#2e241b', 3, 6);
        px(cx + 3, cy + 9, flicker % 11 === 0 ? '#ffe07a' : '#f5b23a', 3, 3);
        px(cx + 11, cy + 10, '#1a140e', 3, 6);
        // pines
        const pine = (x, y, s) => {
            for (let i = 0; i < s; i++) px(x - Math.floor(i / 2), y + i, '#14200f', 1 + 2 * Math.floor(i / 2), 1);
            px(x, y + s, '#24180e', 1, 2);
        };
        pine(Math.round(w * 0.08), Math.round(horizon + h * 0.07), 14);
        pine(Math.round(w * 0.14), Math.round(horizon + h * 0.08), 10);
        pine(Math.round(w * 0.9), Math.round(horizon + h * 0.08), 12);
        // foreground grass tufts
        const fg = Math.round(horizon + h * 0.13);
        for (let x = 0; x < w; x += 3) px(x, fg + ((x * 7) % 5) - 2, '#2e4127', 1, 2);
    };
    window.addEventListener('resize', drawScene);
    setInterval(() => {
        if (cover.style.display === 'none') return;
        flicker++;
        drawScene();
    }, 400);
    cover.append(scene);
    const head = document.createElement('div');
    head.className = 'sp-head';
    head.innerHTML = '<div class="sp-title">Wenmoor</div><div class="sp-tag">An island adventure</div>';
    cover.append(head);
    const panel = document.createElement('div');
    panel.className = 'sp-panel';
    const status = document.createElement('div');
    status.className = 'sp-status';
    status.textContent = 'Loading…';
    const bar = document.createElement('div');
    bar.className = 'sp-bar';
    const fill = document.createElement('div');
    fill.className = 'sp-fill';
    bar.append(fill);
    const tip = document.createElement('div');
    tip.className = 'sp-tip';
    const detail = document.createElement('div');
    detail.className = 'sp-detail';
    const play = document.createElement('button');
    play.textContent = 'Tap to play';
    play.hidden = true;
    const reload = document.createElement('button');
    reload.textContent = 'Reload';
    reload.onclick = () => location.reload();
    const reveal = document.createElement('button');
    reveal.textContent = 'Show game screen';
    reveal.className = 'sp-quiet';
    const help = document.createElement('div');
    help.className = 'sp-help';
    help.append(reload, reveal);
    panel.append(status, bar, tip, detail, play, help);
    cover.append(panel);
    window.addEventListener('DOMContentLoaded', () => document.head.append(css));
    window.addEventListener('DOMContentLoaded', () => {
        document.body.append(cover);
        drawScene();
    });

    const TIPS = [
        'Your game saves on this phone as you play.',
        'Hold on anything to see all its options.',
        'Pinch to zoom, drag to turn the camera.',
        'The world keeps running while the screen is off.',
        'Turn up View distance in the menu to see further.'
    ];
    let tipIndex = Math.floor(Math.random() * TIPS.length);
    tip.textContent = TIPS[tipIndex];
    setInterval(() => {
        tipIndex = (tipIndex + 1) % TIPS.length;
        tip.textContent = TIPS[tipIndex];
    }, 5000);

    // the bar moves through each loading stage and creeps forward while a stage takes its time
    let shown = 0;
    const progress = (from, to, secsInStage, expected) => {
        const p = from + (to - from) * (1 - Math.exp(-secsInStage / expected));
        shown = Math.max(shown, p);
        fill.style.width = (shown * 100).toFixed(1) + '%';
    };
    let stage = '';
    let stageStart = Date.now();
    const enterStage = name => {
        if (stage !== name) {
            stage = name;
            stageStart = Date.now();
        }
        return (Date.now() - stageStart) / 1000;
    };
    const showCover = () => {
        cover.style.display = 'flex';
        cover.classList.remove('sp-gone');
    };
    const hideCover = () => {
        if (cover.classList.contains('sp-gone')) return;
        cover.classList.add('sp-gone');
        setTimeout(() => {
            if (cover.classList.contains('sp-gone')) cover.style.display = 'none';
        }, 500);
    };

    // show what goes wrong instead of loading forever
    const errors = [];
    const addError = msg => {
        if (!msg || errors.length >= 3) return;
        errors.push(String(msg).slice(0, 200));
        detail.textContent = errors.join(' · ');
    };
    window.addEventListener('sp-error', e => addError(e.detail));
    window.addEventListener('error', e => addError(e.message));
    window.addEventListener('unhandledrejection', e => addError(e.reason && (e.reason.message || e.reason)));
    let hidden = false; // "Show game screen": stop covering the game for this visit
    reveal.onclick = () => {
        hidden = true;
        hideCover();
    };

    let busy = false;
    const login = async () => {
        const c = window.gameClient;
        if (!c || busy || c.ingame) return;
        busy = true;
        play.hidden = true;
        await window.singlePlayerReady;
        status.textContent = 'Logging in…';
        // after a dropped connection the world keeps the character in for up to a minute, so keep trying
        const until = Date.now() + 75000;
        for (let i = 0; !c.ingame && (i < 5 || Date.now() < until); i++) {
            c.usernameInput = name;
            c.titleScreenState = 2;
            await c.tryLogin(name, PASSWORD, false);
            if (c.ingame) break;
            const stillIn = /already logged in/i.test(c.loginMessage0 || '');
            if (!stillIn && i >= 4) break;
            if (stillIn) status.textContent = 'Reconnecting…';
            await new Promise(r => setTimeout(r, stillIn ? 3000 : 1500));
        }
        busy = false;
        if (c.ingame) {
            try {
                localStorage.setItem(KEY, name);
            } catch {
                /* storage unavailable */
            }
        } else {
            status.textContent = "Couldn't log in.";
            addError([c.loginMessage0, c.loginMessage1].filter(Boolean).join(' '));
            play.textContent = 'Try again';
            play.hidden = false;
        }
    };
    play.onclick = login;

    const started = Date.now();
    let wasIngame = false;
    let readyTicks = 0;
    setInterval(() => {
        const c = window.gameClient;
        // only lift the cover once the game has really drawn the world for a moment;
        // lifting it the instant the login finished showed the old title screen underneath
        const drawing = !!(c?.ingame && c.sceneState === 2 && c.areaViewport && !c.flameActive);
        readyTicks = drawing ? readyTicks + 1 : 0;
        if (c?.ingame) {
            wasIngame = true;
            if (readyTicks >= 3) {
                fill.style.width = '100%';
                hideCover();
                return;
            }
            status.textContent = 'Entering Wenmoor…';
            progress(0.9, 0.99, enterStage('enter'), 1.5);
            if (!hidden) showCover();
            return;
        }
        if (!hidden) showCover();
        const secs = Math.round((Date.now() - started) / 1000);
        if (secs >= 40) help.style.display = 'flex';
        if (!c) {
            status.textContent = `Loading the game… ${secs}s`;
            progress(0, 0.15, enterStage('page'), 3);
            return;
        }
        if (busy) {
            progress(0.75, 0.9, enterStage('login'), 2);
            return;
        }
        if (wasIngame) {
            // logged out (or the connection dropped): wait for a tap instead of the login screen
            wasIngame = false;
            status.textContent = 'Logged out. Your progress is saved.';
            play.textContent = 'Tap to play';
            play.hidden = false;
            shown = 0;
            fill.style.width = '0%';
        } else if (play.hidden) {
            if (!(c.imageTitlebox && c.fontBold12)) {
                status.textContent = `Loading game files… ${secs}s`;
                progress(0.15, 0.5, enterStage('files'), 6);
            } else if (!window.singlePlayerWorldUp) {
                status.textContent = `Starting the world… ${secs}s`;
                progress(0.5, 0.75, enterStage('world'), 6);
            }
            if (c.imageTitlebox && c.fontBold12 && window.singlePlayerWorldUp) login(); // all ready: go straight in
        }
    }, 250);

    window.addEventListener('DOMContentLoaded', () => {
        const controls = document.getElementById('controls');
        if (!controls) return;
        const tag = document.createElement('span');
        tag.style.color = '#888';
        tag.textContent = 'build ' + BUILD_LABEL;
        controls.append(' | ', tag);
    });
})();

// --- stay awake in the background ---
// Android freezes a browser tab soon after you switch apps or lock the screen, and the whole
// world (it runs in this tab) stops with it. A tab that is playing sound is left running, so
// after the first tap we loop a sound nobody can hear: a 30 Hz hum at -60 dB. Phone speakers
// can't reproduce 30 Hz at all, but Chrome still counts the tab as playing audio (its cut-off
// for "silent" is about -72 dB). Playing media also keeps Chrome's media notification up,
// which stops Android from closing the browser while the screen is off.
(() => {
    const RATE = 8000;
    const SECONDS = 2; // a whole number of 30 Hz cycles, so the loop has no click
    const samples = RATE * SECONDS;
    const wav = new DataView(new ArrayBuffer(44 + samples * 2));
    const text = (at, s) => [...s].forEach((ch, i) => wav.setUint8(at + i, ch.charCodeAt(0)));
    text(0, 'RIFF');
    wav.setUint32(4, 36 + samples * 2, true);
    text(8, 'WAVEfmt ');
    wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true); // PCM
    wav.setUint16(22, 1, true); // mono
    wav.setUint32(24, RATE, true);
    wav.setUint32(28, RATE * 2, true);
    wav.setUint16(32, 2, true);
    wav.setUint16(34, 16, true);
    text(36, 'data');
    wav.setUint32(40, samples * 2, true);
    for (let i = 0; i < samples; i++) {
        wav.setInt16(44 + i * 2, Math.round(33 * Math.sin((2 * Math.PI * 30 * i) / RATE)), true); // 33/32768 = -60 dB
    }

    const audio = document.createElement('audio');
    audio.src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    audio.loop = true;
    audio.preload = 'auto';
    audio.setAttribute('playsinline', '');
    window.keepAwakeAudio = audio; // for checking from the console

    if ('mediaSession' in navigator) {
        try {
            navigator.mediaSession.metadata = new MediaMetadata({ title: 'Wenmoor', artist: 'Your game keeps running in the background' });
        } catch {
            /* old browser */
        }
    }

    // Browsers only allow sound after a tap, so (re)start on every tap until it plays. This also
    // brings it back after another app took the sound over or it was paused from the notification.
    const start = () => {
        if (!audio.paused) return;
        const p = audio.play();
        if (p && p.catch) p.catch(() => {});
    };
    for (const type of ['pointerdown', 'touchend', 'keydown']) {
        window.addEventListener(type, start, { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && start());
})();
