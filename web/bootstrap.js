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
        if (msg.type === 'party') {
            window.dispatchEvent(new CustomEvent('sp-party', { detail: msg.reply }));
            return;
        }
        if (msg.type === 'fog') {
            window.dispatchEvent(new CustomEvent('sp-fog', { detail: msg.reply }));
            return;
        }
        if (msg.type === 'island') {
            window.dispatchEvent(new CustomEvent('sp-island', { detail: msg.reply }));
            return;
        }
        if (msg.type === 'station') {
            window.dispatchEvent(new CustomEvent('sp-station', { detail: msg.reply }));
            return;
        }
        if (msg.type === 'boat') {
            window.dispatchEvent(new CustomEvent('sp-boat', { detail: msg.reply }));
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
    // several characters in the same world (web/party.js)
    window.singlePlayerParty = cmd => ready && world.postMessage({ type: 'party', cmd });
    // locked areas and party on the maps (web/hud.js)
    window.singlePlayerFog = cmd => ready && world.postMessage({ type: 'fog', cmd });
    // island projects and the upgrade board (web/hud.js, Menu > Island)
    window.singlePlayerIsland = cmd => ready && world.postMessage({ type: 'island', cmd });
    // crafting stations: the make menu a tap on one opens (web/hud.js)
    window.singlePlayerStation = cmd => ready && world.postMessage({ type: 'station', cmd });
    // the test sailing boat (web/boat.js)
    window.singlePlayerBoat = cmd => ready && world.postMessage({ type: 'boat', cmd });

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
#sp-cover{position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;
  padding:24px;box-sizing:border-box;background:#000;color:#d8c9a8;text-align:center;font:15px/1.35 'Pixelify Sans',system-ui,sans-serif;
  transition:opacity .4s ease}
#sp-cover.sp-gone{opacity:0;pointer-events:none}
#sp-cover .sp-title{font:700 clamp(44px,14vw,80px)/1 'Pixelify Sans',monospace;color:#ffd84a;text-shadow:0 4px 0 #6b4410}
#sp-cover .sp-bar{width:min(70vw,320px);height:10px;box-sizing:border-box;padding:2px;border:2px solid #5a4a2c}
#sp-cover .sp-fill{height:100%;width:0;background:#ffd84a;transition:width .4s ease}
#sp-cover .sp-status,#sp-cover .sp-detail{max-width:min(90vw,420px);word-break:break-word}
#sp-cover .sp-status:empty,#sp-cover .sp-detail:empty{display:none}
#sp-cover .sp-detail{font-size:13px;color:#ff9f8a}
#sp-cover button{min-width:150px;min-height:48px;padding:0 20px;font:700 17px 'Pixelify Sans',system-ui,sans-serif;color:#ffd84a;
  background:#000;border:2px solid #ffd84a;border-radius:0;cursor:pointer}
#sp-cover button.sp-quiet{color:#d8c9a8;border-color:#5a4a2c}
#sp-cover .sp-help{display:none;gap:10px;flex-wrap:wrap;justify-content:center}
`;
    // a plain black cover: the name, a loading bar, and only what's needed when something goes wrong
    const cover = document.createElement('div');
    cover.id = 'sp-cover';
    const titleEl = document.createElement('div');
    titleEl.className = 'sp-title';
    titleEl.textContent = 'Wenmoor';
    const bar = document.createElement('div');
    bar.className = 'sp-bar';
    const fill = document.createElement('div');
    fill.className = 'sp-fill';
    bar.append(fill);
    // status text stays empty while loading goes normally; it only speaks up for logouts and problems
    const status = document.createElement('div');
    status.className = 'sp-status';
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
    cover.append(titleEl, bar, status, detail, play, help);
    window.addEventListener('DOMContentLoaded', () => document.head.append(css));
    window.addEventListener('DOMContentLoaded', () => document.body.append(cover));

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
        status.textContent = '';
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
    // after switching characters, logging back in (or reloading) plays the one you switched to
    window.singlePlayerSetName = n => {
        name = n;
        try {
            localStorage.setItem(KEY, n);
        } catch {
            /* storage unavailable */
        }
    };
    window.singlePlayerName = () => name;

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
            progress(0.9, 0.99, enterStage('enter'), 1.5);
            if (!hidden) showCover();
            return;
        }
        if (!hidden) showCover();
        const secs = Math.round((Date.now() - started) / 1000);
        if (secs >= 40) {
            help.style.display = 'flex';
            if (!status.textContent) status.textContent = 'This is taking longer than usual.';
        }
        if (!c) {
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
                progress(0.15, 0.5, enterStage('files'), 6);
            } else if (!window.singlePlayerWorldUp) {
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
