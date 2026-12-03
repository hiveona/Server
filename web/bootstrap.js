/* global window, document, location, Worker */
// Single-player bootstrap: starts the game world in a Web Worker and points the
// unmodified game client at it instead of a real server.
(() => {
    const base = new URL('./', location.href);

    // --- start the world ---
    const world = new Worker(new URL('game/world.js', base), { type: 'module' });
    let ready = false;
    const waiting = [];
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
                return realFetch(new URL('cache/songs/' + song, base), init);
            }
            const archive = ARCHIVES.find(a => name.startsWith(a));
            if (archive) return realFetch(new URL('cache/' + archive, base), init);
            return realFetch(new URL(name, base), init);
        }
        return realFetch(input, init);
    };
})();
