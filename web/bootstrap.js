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
  padding:24px 22px max(28px,env(safe-area-inset-bottom));box-sizing:border-box;overflow:hidden;text-align:center;
  color:#f3ead7;font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  background:linear-gradient(180deg,#141a33 0%,#2b2f55 34%,#7a5a72 58%,#d9925e 74%,#2a2a22 74.2%,#16170f 100%);
  transition:opacity .45s ease}
#sp-cover.sp-gone{opacity:0;pointer-events:none}
#sp-cover svg.sp-land{position:absolute;left:0;right:0;bottom:0;width:100%;height:46%;pointer-events:none}
#sp-cover .sp-stars{position:absolute;inset:0 0 50% 0;pointer-events:none;
  background-image:radial-gradient(1.4px 1.4px at 12% 18%,#fff8 50%,transparent 51%),radial-gradient(1.2px 1.2px at 32% 8%,#fff6 50%,transparent 51%),
  radial-gradient(1.6px 1.6px at 58% 22%,#fff9 50%,transparent 51%),radial-gradient(1.2px 1.2px at 74% 12%,#fff7 50%,transparent 51%),
  radial-gradient(1.3px 1.3px at 88% 30%,#fff6 50%,transparent 51%),radial-gradient(1.1px 1.1px at 44% 34%,#fff5 50%,transparent 51%),
  radial-gradient(1.2px 1.2px at 6% 40%,#fff5 50%,transparent 51%);animation:sp-twinkle 5s ease-in-out infinite alternate}
@keyframes sp-twinkle{from{opacity:.55}to{opacity:1}}
#sp-cover .sp-head{position:absolute;left:0;right:0;top:max(16vh,60px);display:flex;flex-direction:column;align-items:center;gap:6px;padding:0 20px}
#sp-cover .sp-title{font:700 clamp(46px,15vw,84px)/1 Georgia,"Times New Roman",serif;letter-spacing:.04em;color:#f7dfa0;
  text-shadow:0 2px 0 #6b4a1c,0 6px 24px #0009}
#sp-cover .sp-tag{font-size:14px;letter-spacing:.32em;text-transform:uppercase;color:#e9d2b0cc}
#sp-cover .sp-panel{position:relative;width:min(100%,380px);display:flex;flex-direction:column;align-items:center;gap:12px;
  padding:18px 18px 16px;border-radius:18px;background:#120f0bcc;border:1px solid #f5c54233;box-shadow:0 10px 40px #0008;
  -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
#sp-cover .sp-status{font-weight:600}
#sp-cover .sp-bar{width:100%;height:8px;border-radius:99px;background:#ffffff1a;overflow:hidden}
#sp-cover .sp-fill{height:100%;width:0;border-radius:99px;background:linear-gradient(90deg,#c9892e,#f5c542);transition:width .4s ease}
#sp-cover .sp-tip{font-size:13px;color:#c9bda5;min-height:2.8em}
#sp-cover .sp-detail{font-size:12px;color:#ff9f8a;word-break:break-word}
#sp-cover .sp-detail:empty{display:none}
#sp-cover button{min-width:160px;min-height:50px;padding:0 22px;border-radius:14px;border:1px solid #f5c542;
  background:linear-gradient(#7a5b2a,#4f3a1b);color:#ffe7a8;font:inherit;font-weight:700;letter-spacing:.02em;cursor:pointer}
#sp-cover button.sp-quiet{background:#1f1a12;border-color:#f5c54266;color:#e9d2b0}
#sp-cover .sp-help{display:none;gap:10px;flex-wrap:wrap;justify-content:center}
@media (orientation:landscape) and (max-height:500px){#sp-cover .sp-head{top:8vh}#sp-cover .sp-title{font-size:clamp(40px,9vh,64px)}}
`;
    const cover = document.createElement('div');
    cover.id = 'sp-cover';
    // an original moorland silhouette: rolling hills, a lone tree and a cottage with a lit window
    cover.innerHTML = `
<div class="sp-stars"></div>
<svg class="sp-land" viewBox="0 0 400 300" preserveAspectRatio="none" aria-hidden="true">
  <path d="M0 120 C60 90 120 104 170 92 C230 78 300 100 400 82 V300 H0Z" fill="#3a3b45"/>
  <path d="M0 160 C70 130 140 150 210 136 C280 122 340 146 400 128 V300 H0Z" fill="#2a2d27"/>
  <path d="M0 205 C90 180 170 198 250 186 C320 176 360 190 400 182 V300 H0Z" fill="#1b1d16"/>
  <g fill="#1b1d16"><rect x="292" y="150" width="34" height="26"/><path d="M286 152 L309 132 L332 152Z"/><rect x="318" y="134" width="5" height="12"/></g>
  <rect x="300" y="158" width="7" height="7" fill="#f5c542"/>
  <g fill="#2a2d27"><rect x="72" y="118" width="4" height="26"/><circle cx="74" cy="112" r="13"/><circle cx="64" cy="118" r="8"/><circle cx="84" cy="119" r="9"/></g>
</svg>
<div class="sp-head"><div class="sp-title">Wenmoor</div><div class="sp-tag">An island adventure</div></div>`;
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
    window.addEventListener('DOMContentLoaded', () => document.body.append(cover));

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
