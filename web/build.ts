// Builds a fully static, single-player browser version of the game into dist/web/.
// The game world runs in a Web Worker; no server is needed to play.
//
//   npm run build        (packs the cache, needs Java)
//   npm run build:web    (this script)

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

import * as esbuild from 'esbuild';
import ejs from 'ejs';

import Packet from '#/io/Packet.js';

const ROOT = process.cwd();
// Every build gets an id; it is added to file URLs so phones never run a stale copy.
const BUILD = process.env.WEB_BUILD ?? String(Date.now());
const BUILD_LABEL = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: process.env.TZ_LABEL ?? 'America/Cancun' });
const OUT = path.join(ROOT, 'dist/web');
const GAME = path.join(OUT, 'game');

// Settings for the single-player world. Change these to mod your game.
const WEB_ENV: Record<string, string> = {
    STANDALONE_BUNDLE: 'true',
    NODE_ID: '10',
    NODE_MEMBERS: 'true',
    NODE_XPRATE: process.env.WEB_XPRATE ?? '1',
    NODE_PRODUCTION: 'false', // false = you get admin/dev commands (::tele, ::give, ...)
    NODE_DEBUG: 'false',
    NODE_PROFILE: 'main',
    NODE_MAX_PLAYERS: '16',
    LOGIN_SERVER: 'false',
    FRIEND_SERVER: 'false',
    LOGGER_SERVER: 'false',
    DB_BACKEND: 'sqlite',
    BUILD_STARTUP: 'false',
    BUILD_VERIFY: 'false'
};

if (!fs.existsSync('data/pack/server/script.dat') || !fs.existsSync('data/pack/client/config')) {
    console.error('Cache is not packed yet. Run `npm run build` first.');
    process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(GAME, { recursive: true });

// ---- 1. bundle the engine ----

const shim = (p: string) => path.join(ROOT, 'web/shims', p);
const STUBBED = new Set(['dotenv', 'dotenv/config', 'mysql2', 'mysql2/promise', 'better-sqlite3', 'kysely', 'net', 'tls', 'url', 'module', 'util', 'zlib', 'http', 'https', 'stream', 'events', 'timers', 'cluster', 'v8', 'child_process', 'readline', 'process', 'string_decoder', 'dns', 'assert', 'tty']);

const browserPlugin: esbuild.Plugin = {
    name: 'browser-shims',
    setup(build) {
        build.onResolve({ filter: /^(node:)?fs(\/promises)?$/ }, () => ({ path: shim('memfs.ts') }));
        build.onResolve({ filter: /^(node:)?path$/ }, () => ({ path: shim('path.ts') }));
        build.onResolve({ filter: /^(node:)?(crypto|os)$/ }, args => ({ path: shim(args.path.replace(/^node:/, '') + '.ts') }));
        build.onResolve({ filter: /^ws$/ }, () => ({ path: shim('ws.ts') }));
        build.onResolve({ filter: /^prom-client$/ }, () => ({ path: shim('prom-client.ts') }));
        build.onResolve({ filter: /^(node:)?worker_threads$/ }, () => ({ path: shim('worker_threads.ts') }));
        build.onResolve({ filter: /.*/ }, args => {
            const name = args.path.replace(/^node:/, '');
            if (STUBBED.has(name) || STUBBED.has(args.path)) return { path: shim('stub.cjs') };
            return undefined;
        });
        build.onResolve({ filter: /db\/query(\.js)?$/ }, () => ({ path: shim('stub.cjs') }));

        // wasm-bindgen node packages: embed the wasm instead of reading it from disk
        build.onLoad({ filter: /@2004scape[\\/](rsbuf|rsmod-pathfinder)[\\/]dist[\\/][^\\/]+\.js$/ }, async args => {
            let src = await fs.promises.readFile(args.path, 'utf8');
            const wasmName = path.basename(args.path, '.js') + '_bg.wasm';
            const b64 = (await fs.promises.readFile(path.join(path.dirname(args.path), wasmName))).toString('base64');
            src = src.replace(/require\(`util`\)/g, 'globalThis');
            src = src.replace(/const path = require\('path'\)\.join\(__dirname, '[^']+'\);\s*const bytes = require\('fs'\)\.readFileSync\(path\);/, `const bytes = Uint8Array.from(atob('${b64}'), c => c.charCodeAt(0));`);
            if (src.includes("require('fs')")) throw new Error('failed to patch wasm loader in ' + args.path);
            return { contents: src, loader: 'js' };
        });

        // load the helper threads with the build id so they are never stale
        build.onLoad({ filter: /src[\\/]engine[\\/]World\.ts$/ }, async args => {
            const src = await fs.promises.readFile(args.path, 'utf8');
            return { contents: src.replace(/'(Login|Friend|Logger)Thread\.js'/g, `'$1Thread.js?v=${BUILD}'`), loader: 'ts' };
        });

        // bzip2 wasm: always take the browser path
        build.onLoad({ filter: /bzip2-wasm[\\/]bzip2-wasm\.js$/ }, async args => {
            const src = await fs.promises.readFile(args.path, 'utf8');
            return { contents: src.replace("typeof process !== 'undefined'", 'false'), loader: 'js' };
        });
    }
};

const entries: Record<string, string> = {
    world: 'web/entry/world.ts',
    LoginThread: 'web/entry/LoginThread.ts',
    FriendThread: 'web/entry/FriendThread.ts',
    LoggerThread: 'web/entry/LoggerThread.ts'
};

for (const [name, entry] of Object.entries(entries)) {
    const result = await esbuild.build({
        entryPoints: [entry],
        outfile: path.join(GAME, `${name}.js`),
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        minify: true,
        sourcemap: false,
        logLevel: 'warning',
        inject: [shim('globals.ts')],
        banner: { js: `globalThis.__WEB_ENV__ = ${JSON.stringify(WEB_ENV)};` },
        define: {
            __VFS_PACK__: name === 'world' ? JSON.stringify(`game.pack.gz?v=${BUILD}`) : 'null'
        },
        plugins: [browserPlugin]
    });
    if (result.errors.length) process.exit(1);
    console.log(`bundled ${name}.js`);
}

// bzip2 wasm is fetched next to the worker scripts
fs.copyFileSync('src/3rdparty/bzip2-wasm/bzip2-1.0.8/bzip2.wasm', path.join(GAME, 'bzip2.wasm'));

// ---- 2. pack the game data the world reads ----

function walk(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

const packFiles = [...walk('data/pack'), 'data/src/maps/multiway.csv', 'data/src/maps/free2play.csv'];
const chunks: Buffer[] = [];
for (const file of packFiles) {
    const name = Buffer.from(file.split(path.sep).join('/'));
    const data = fs.readFileSync(file);
    const head = Buffer.alloc(2 + name.length + 4);
    head.writeUInt16BE(name.length, 0);
    name.copy(head, 2);
    head.writeUInt32BE(data.length, 2 + name.length);
    chunks.push(head, data);
}
const raw = Buffer.concat(chunks);
fs.writeFileSync(path.join(GAME, 'game.pack.gz'), zlib.gzipSync(raw, { level: 9 }));
console.log(`packed ${packFiles.length} files (${(raw.length / 1e6).toFixed(1)} MB raw)`);

fs.mkdirSync(path.join(GAME, 'data/config'), { recursive: true });
for (const pem of ['private.pem', 'public.pem']) {
    fs.copyFileSync(path.join('data/config', pem), path.join(GAME, 'data/config', pem));
}

// ---- 3. files the client downloads ----

const CACHE = path.join(OUT, 'cache');
fs.mkdirSync(path.join(CACHE, 'songs'), { recursive: true });
const archives = ['title', 'config', 'interface', 'media', 'models', 'textures', 'wordenc', 'sounds'];
const crc = new Packet(new Uint8Array(4 * 9));
crc.p4(0);
for (const name of archives) {
    const data = fs.readFileSync(`data/pack/client/${name}`);
    crc.p4(Packet.getcrc(data, 0, data.length));
    fs.copyFileSync(`data/pack/client/${name}`, path.join(CACHE, name));
}
fs.writeFileSync(path.join(CACHE, 'crc'), crc.data);
for (const song of fs.readdirSync('data/pack/client/songs')) {
    fs.copyFileSync(`data/pack/client/songs/${song}`, path.join(CACHE, 'songs', song));
}

// the game client, built from our modified copy in web/client
const CLIENT = path.join(OUT, 'client');
fs.mkdirSync(CLIENT, { recursive: true });
const clientResult = await esbuild.build({
    entryPoints: ['web/client/src/client/Client.ts'],
    outfile: path.join(CLIENT, 'client.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    logLevel: 'warning',
    tsconfig: 'web/client/tsconfig.json',
    define: {
        'process.env.SECURE_ORIGIN': '"false"',
        // the standard 2004 login key pair, matching data/config/*.pem
        'process.env.LOGIN_RSAE': JSON.stringify('58778699976184461502525193738213253649000149147835990136706041084440742975821'),
        'process.env.LOGIN_RSAN': JSON.stringify('7162900525229798032761816791230527296329313291232324290237849263501208207972894053929065636522363163621000728841182238772712427862772219676577293600221789'),
        'process.env.BUILD_TIME': JSON.stringify(new Date().toISOString())
    }
});
if (clientResult.errors.length) process.exit(1);
fs.copyFileSync('web/client/src/3rdparty/bzip2-wasm/bzip2.wasm', path.join(CLIENT, 'bzip2.wasm'));
fs.copyFileSync('web/client/src/3rdparty/tinymidipcm/tinymidipcm.wasm', path.join(CLIENT, 'tinymidipcm.wasm'));
fs.copyFileSync('public/client/SCC1_Florestan.sf2', path.join(CLIENT, 'SCC1_Florestan.sf2'));
console.log('bundled client.js');

// ---- 4. light sources: which objects glow (fires big, torches/candles small) ----

const locIds = new Map<string, number>();
for (const line of fs.readFileSync('data/src/pack/loc.pack', 'utf8').split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0) locIds.set(line.slice(eq + 1).trim(), Number(line.slice(0, eq)));
}
const BIG_NAMES = new Set(['Fire', 'Fireplace', 'Range', 'Cooking range', 'Furnace']);
const SMALL_NAMES = new Set(['Candles', 'Lamp', 'Standing torch', 'Torch', 'Candlestick holder', 'Lantern']);
const NOT_LIGHT = /orange|icon|chest|remains|temple|altar|portal|door|firewall|graphic|blockrange|warrior|obelisk|unlit/;
const lights: Record<number, number> = {};
for (const file of walk('data/src/scripts').filter(f => f.endsWith('.loc'))) {
    let debug = '';
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        const head = /^\[(\w+)\]/.exec(line);
        if (head) {
            debug = head[1];
            const id = locIds.get(debug);
            if (id !== undefined && !NOT_LIGHT.test(debug)) {
                if (/torch|candle|lamp|lantern/.test(debug)) lights[id] = 2;
                else if (/furnace|lavafire|newbiefire|range$|brazier/.test(debug)) lights[id] = 1;
            }
            continue;
        }
        const name = /^name=(.*)$/.exec(line.trim());
        const id = locIds.get(debug);
        if (name && id !== undefined && !NOT_LIGHT.test(debug)) {
            if (BIG_NAMES.has(name[1])) lights[id] = 1;
            else if (SMALL_NAMES.has(name[1])) lights[id] = 2;
        }
    }
}
console.log(`found ${Object.keys(lights).length} light sources`);

// ---- 5. the page ----

const page = await ejs.renderFile('view/client.ejs', { nodeid: 10, lowmem: 0, members: true, per_deployment_token: '' });
const bootstrap = `const BUILD = ${JSON.stringify(BUILD)}, BUILD_LABEL = ${JSON.stringify(BUILD_LABEL)};\n` + fs.readFileSync('web/bootstrap.js', 'utf8');
const html = page.replace("from './client/client.js'", `from './client/client.js?v=${BUILD}'`).replace('new Client(', 'window.gameClient = new Client(').replace('</head>', '    <link rel="manifest" href="manifest.webmanifest">\n    <meta name="apple-mobile-web-app-capable" content="yes">\n    <script>\nwindow.__hd = { lights: ' + JSON.stringify(lights) + ' };\n' + fs.readFileSync('web/fx.js', 'utf8') + '\n    </script>\n</head>').replace(/<script type="module">/, `<script>\n${bootstrap}\n</script>\n    <script type="module">`);
fs.writeFileSync(path.join(OUT, 'index.html'), html);
fs.copyFileSync('web/manifest.webmanifest', path.join(OUT, 'manifest.webmanifest'));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

console.log('done: dist/web');
