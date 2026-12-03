/* global window, document, location, Worker, BUILD, BUILD_LABEL */
// Single-player bootstrap: starts the game world in a Web Worker and points the
// unmodified game client at it instead of a real server.
(() => {
    const base = new URL('./', location.href);

    // --- start the world ---
    const world = new Worker(new URL('game/world.js?v=' + BUILD, base), { type: 'module' });
    let ready = false;
    const waiting = [];
    // resolves once the world has loaded; auto-login waits for it
    window.singlePlayerReady = new Promise(resolve => waiting.push(resolve));
    const sockets = new Map();

    world.onmessage = e => {
        const msg = e.data;
        if (msg.type === 'ready') {
            ready = true;
            console.log('[single-player] world ready');
            waiting.splice(0).forEach(fn => fn());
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
    world.onerror = e => console.error('[single-player] world error', e.message || e);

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

// --- auto login: remember the last player and log straight back in ---
(() => {
    const KEY = 'singleplayer.username';
    const PASSWORD = 'singleplayer'; // the single-player world does not check passwords
    const DEFAULT_NAME = 'Player'; // used the very first time, before anyone has logged in
    const CHOOSE = 'singleplayer.choose'; // set by "Switch player" to show the title screen once
    let tries = 0;

    const timer = setInterval(() => {
        const c = window.gameClient;
        if (!c || ++tries > 600) return tries > 600 && clearInterval(timer);
        if (!c.imageTitlebox || !c.fontBold12 || c.ingame) return;
        clearInterval(timer);

        // remember whoever logs in successfully
        const tryLogin = c.tryLogin.bind(c);
        c.tryLogin = async (user, pass, reconnect) => {
            await tryLogin(user, pass, reconnect);
            if (c.ingame) {
                try {
                    localStorage.setItem(KEY, user);
                } catch {
                    /* storage unavailable */
                }
            }
        };

        let name = DEFAULT_NAME;
        try {
            if (sessionStorage.getItem(CHOOSE)) {
                sessionStorage.removeItem(CHOOSE);
                return; // the player asked to pick a name this time
            }
            name = localStorage.getItem(KEY) || DEFAULT_NAME;
        } catch {
            /* storage unavailable */
        }
        c.usernameInput = name;
        c.titleScreenState = 2;
        // log in once the world is up; retry a few times if the first attempt fails
        const attempt = async left => {
            await window.singlePlayerReady;
            if (c.ingame) return;
            await c.tryLogin(name, PASSWORD, false);
            if (!c.ingame && left > 0) setTimeout(() => attempt(left - 1), 1500);
        };
        attempt(4);
    }, 250);

    // "Switch player" link: show the title screen once so another name can be used
    window.addEventListener('DOMContentLoaded', () => {
        const controls = document.getElementById('controls');
        if (!controls) return;
        const link = document.createElement('a');
        link.href = '#';
        link.className = 'green';
        link.textContent = 'Switch player';
        link.onclick = e => {
            e.preventDefault();
            try {
                sessionStorage.setItem(CHOOSE, '1');
            } catch {
                /* storage unavailable */
            }
            location.reload();
        };
        const tag = document.createElement('span');
        tag.style.color = '#888';
        tag.textContent = 'build ' + BUILD_LABEL;
        controls.append(' | ', link, ' | ', tag);
    });
})();
