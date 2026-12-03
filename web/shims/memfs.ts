// In-memory replacement for Node's `fs`, used by the browser build.
// Game data is mounted from a packed archive; files under data/players/ are
// persisted to IndexedDB so saves survive page reloads.

declare const __VFS_PACK__: string | null;

const files = new Map<string, Uint8Array>();
const dirs = new Set<string>(['']);

const PERSIST_PREFIX = 'data/players/';
// the modern reskin keeps its own saves, so playing it never touches a character on the live medieval build
const DB_NAME = 'lostcity-saves-modern';
const STORE = 'files';

function norm(p: unknown): string {
    let s = String(p instanceof URL ? p.pathname : p).replace(/\\/g, '/');
    while (s.startsWith('./')) s = s.slice(2);
    s = s.replace(/\/+/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    const out: string[] = [];
    for (const part of s.split('/')) {
        if (part === '.' || part === '') continue;
        if (part === '..') out.pop();
        else out.push(part);
    }
    return out.join('/');
}

function addDirs(path: string) {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
}

function enoent(op: string, p: string): Error {
    const err = new Error(`ENOENT: no such file or directory, ${op} '${p}'`) as Error & { code: string };
    err.code = 'ENOENT';
    return err;
}

function decode(data: Uint8Array, enc: string): string {
    if (enc === 'ascii' || enc === 'latin1' || enc === 'binary') {
        let s = '';
        for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
        return s;
    }
    if (enc === 'base64') return (globalThis as any).Buffer.from(data).toString('base64');
    return new TextDecoder().decode(data);
}

function toBytes(data: unknown): Uint8Array {
    if (typeof data === 'string') return new TextEncoder().encode(data);
    if (data instanceof Uint8Array) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
    throw new Error('memfs: unsupported data type');
}

// ---- IndexedDB persistence ----

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
    dbPromise ??= new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    return dbPromise;
}

function persist(path: string, data: Uint8Array | null) {
    openDb()
        .then(db => {
            const tx = db.transaction(STORE, 'readwrite');
            if (data) tx.objectStore(STORE).put(data, path);
            else tx.objectStore(STORE).delete(path);
        })
        .catch(err => console.error('memfs: failed to save', path, err));
}

async function loadPersisted() {
    if (typeof indexedDB === 'undefined') return;
    try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const req = tx.objectStore(STORE).openCursor();
            req.onsuccess = () => {
                const cur = req.result;
                if (!cur) return resolve();
                const p = String(cur.key);
                files.set(p, new Uint8Array(cur.value));
                addDirs(p);
                cur.continue();
            };
            req.onerror = () => reject(req.error);
        });
    } catch (err) {
        console.error('memfs: could not open save storage', err);
    }
}

// ---- pack mounting ----
// Format: repeated [u16 nameLen][name utf8][u32 dataLen][data], gzip-compressed.

async function mountPack(url: string) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`memfs: failed to fetch ${url}: ${res.status}`);
    const stream = res.body!.pipeThrough(new DecompressionStream('gzip'));
    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    const view = new DataView(buf.buffer);
    const dec = new TextDecoder();
    let pos = 0;
    while (pos < buf.length) {
        const nameLen = view.getUint16(pos);
        pos += 2;
        const name = dec.decode(buf.subarray(pos, pos + nameLen));
        pos += nameLen;
        const len = view.getUint32(pos);
        pos += 4;
        files.set(name, buf.subarray(pos, pos + len));
        addDirs(name);
        pos += len;
    }
}

await loadPersisted();
if (typeof __VFS_PACK__ === 'string' && __VFS_PACK__) {
    await mountPack(__VFS_PACK__);
}

// ---- fs API ----

export function existsSync(p: unknown): boolean {
    const n = norm(p);
    return files.has(n) || dirs.has(n);
}

export function readFileSync(p: unknown, opts?: string | { encoding?: string }): any {
    const n = norm(p);
    const data = files.get(n);
    if (!data) throw enoent('open', n);
    const enc = typeof opts === 'string' ? opts : opts?.encoding;
    if (enc) return decode(data, enc);
    const B = (globalThis as any).Buffer;
    return B ? B.from(data.buffer, data.byteOffset, data.byteLength) : data;
}

export function writeFileSync(p: unknown, data: unknown): void {
    const n = norm(p);
    const bytes = toBytes(data);
    files.set(n, bytes);
    addDirs(n);
    if (n.startsWith(PERSIST_PREFIX)) persist(n, bytes);
}

export function appendFileSync(p: unknown, data: unknown): void {
    const n = norm(p);
    const old = files.get(n) ?? new Uint8Array(0);
    const add = toBytes(data);
    const out = new Uint8Array(old.length + add.length);
    out.set(old);
    out.set(add, old.length);
    writeFileSync(n, out);
}

export function unlinkSync(p: unknown): void {
    const n = norm(p);
    files.delete(n);
    if (n.startsWith(PERSIST_PREFIX)) persist(n, null);
}

export function mkdirSync(p: unknown): void {
    const n = norm(p);
    addDirs(n + '/x');
}

export function readdirSync(p: unknown): string[] {
    const n = norm(p);
    if (!dirs.has(n)) throw enoent('scandir', n);
    const prefix = n ? n + '/' : '';
    const out = new Set<string>();
    for (const key of files.keys()) {
        if (key.startsWith(prefix)) out.add(key.slice(prefix.length).split('/')[0]);
    }
    for (const key of dirs) {
        if (key.startsWith(prefix) && key.length > prefix.length) out.add(key.slice(prefix.length).split('/')[0]);
    }
    return [...out].sort();
}

export function statSync(p: unknown) {
    const n = norm(p);
    const isFile = files.has(n);
    if (!isFile && !dirs.has(n)) throw enoent('stat', n);
    return {
        isFile: () => isFile,
        isDirectory: () => !isFile,
        size: isFile ? files.get(n)!.length : 0,
        mtimeMs: 0,
        mtime: new Date(0)
    };
}

export function watch() {
    return { close() {}, on() {} };
}

function unsupported(name: string) {
    return () => {
        throw new Error(`fs.${name} is not available in the browser build`);
    };
}

export const openSync = unsupported('openSync');
export const readSync = unsupported('readSync');
export const writeSync = unsupported('writeSync');
export const closeSync = unsupported('closeSync');
export const fstatSync = unsupported('fstatSync');

export const promises = {
    readFile: async (p: unknown, opts?: any) => readFileSync(p, opts),
    writeFile: async (p: unknown, data: unknown) => writeFileSync(p, data),
    readdir: async (p: unknown) => readdirSync(p),
    mkdir: async (p: unknown) => mkdirSync(p),
    stat: async (p: unknown) => statSync(p)
};

export const readFile = promises.readFile;
export const writeFile = promises.writeFile;

export default {
    existsSync,
    readFileSync,
    writeFileSync,
    appendFileSync,
    unlinkSync,
    mkdirSync,
    readdirSync,
    statSync,
    watch,
    openSync,
    readSync,
    writeSync,
    closeSync,
    fstatSync,
    promises
};
