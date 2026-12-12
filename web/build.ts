// Builds a fully static, single-player browser version of the game into dist/web/.
// The game world runs in a Web Worker; no server is needed to play.
//
//   npm run build        (packs the cache, needs Java)
//   npm run build:web    (this script)

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

import * as esbuild from 'esbuild';
import ejs from 'ejs';

import Packet from '#/io/Packet.js';

import { buildSkillGuide } from '#tools/guide/SkillGuide.js';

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
    NODE_IDLE_LOGOUT: 'false', // no 90-second idle logout; the tab stays awake in the background (bootstrap.js)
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

// Only the generated island's map squares go in (see tools/worldgen: ORIGIN_MX/MZ and SQUARES).
// The 2004 world is about 450 squares and 6,000 NPCs; the island is 36 squares and ~300 NPCs, so
// the world thread has ~20x less to simulate and the download is smaller.
// WEB_ISLAND_ONLY=false keeps the whole 2004 world.
const ISLAND = { x: 20, z: 30, size: 8 };
const ISLAND_ONLY = process.env.WEB_ISLAND_ONLY !== 'false';
const keepFile = (file: string) => {
    if (!ISLAND_ONLY) return true;
    const p = file.split(path.sep).join('/');
    if (!/^data\/pack\/(server|client)\/maps\//.test(p)) return true;
    const m = /\/[a-z](\d+)_(\d+)$/.exec(p);
    if (!m) return true;
    const x = +m[1], z = +m[2];
    return x >= ISLAND.x && x < ISLAND.x + ISLAND.size && z >= ISLAND.z && z < ISLAND.z + ISLAND.size;
};
const packFiles = [...walk('data/pack').filter(keepFile), 'data/src/maps/multiway.csv', 'data/src/maps/free2play.csv'];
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

// dev.js is the debug client for the Node server (view/dev.ejs); phones don't need it
fs.cpSync('public/client', path.join(OUT, 'client'), { recursive: true, filter: src => path.basename(src) !== 'dev.js' });

// ---- 4. the page ----

const page = await ejs.renderFile('view/client.ejs', { nodeid: 10, lowmem: 0, members: true, per_deployment_token: '' });
const bootstrap = `const BUILD = ${JSON.stringify(BUILD)}, BUILD_LABEL = ${JSON.stringify(BUILD_LABEL)};\n` + fs.readFileSync('web/bootstrap.js', 'utf8');
const html = page.replace('<title>2004Scape Game</title>', '<title>Wenmoor</title>').replace("from './client/client.js'", `from './client/client.js?v=${BUILD}'`).replace('new Client(', 'window.gameClient = new Client(').replace('</head>', '    <link rel="manifest" href="manifest.webmanifest">\n    <meta name="apple-mobile-web-app-capable" content="yes">\n    <!-- the game is already dark: stops phone browsers\' auto dark mode (Brave night mode, Chrome) from inverting grey item and skill icons to white -->\n    <meta name="color-scheme" content="dark">\n    <style>:root { color-scheme: dark; }</style>\n    <script>\n' + fs.readFileSync('web/fx.js', 'utf8') + '\n    </script>\n    <link rel="stylesheet" href="hud.css?v=' + BUILD + '">\n    <link rel="stylesheet" href="bot.css?v=' + BUILD + '">\n    <link rel="stylesheet" href="party.css?v=' + BUILD + '">\n    <link rel="stylesheet" href="boat.css?v=' + BUILD + '">\n</head>').replace(/<script type="module">/, `<script>\n${bootstrap}\n</script>\n    <script src="hud.js?v=${BUILD}"></script>\n    <script src="bot.js?v=${BUILD}"></script>\n    <script src="party.js?v=${BUILD}"></script>\n    <script src="boat.js?v=${BUILD}"></script>\n    <script type="module">`);
// link preview (chat apps, social sites) for the page. Crawlers need an absolute image URL: in the deploy workflow
// it is built from the repository name, so forks get their own; local builds fall back to a relative one
const [owner, repo] = (process.env.GITHUB_REPOSITORY ?? '').split('/');
const siteUrl = owner && repo ? `https://${owner.toLowerCase()}.github.io/${repo}/` : '';
const blurb = 'Wenmoor: a single-player RuneScape 2004 private server (RSPS) that runs entirely in your phone browser. No install, no account, no server.';
const preview = [
    `<meta name="description" content="${blurb}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:title" content="Wenmoor">',
    `<meta property="og:description" content="${blurb}">`,
    `<meta property="og:image" content="${siteUrl}og.jpg">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    ...(siteUrl ? [`<meta property="og:url" content="${siteUrl}">`] : []),
    '<meta name="twitter:card" content="summary_large_image">'
].map(line => '    ' + line + '\n').join('');
fs.writeFileSync(path.join(OUT, 'index.html'), html.replace('</head>', preview + '</head>'));
fs.copyFileSync('web/og.jpg', path.join(OUT, 'og.jpg'));
fs.copyFileSync('web/manifest.webmanifest', path.join(OUT, 'manifest.webmanifest'));
// mobile HUD (see web/hud.js)
fs.copyFileSync('web/hud.js', path.join(OUT, 'hud.js'));
fs.copyFileSync('web/hud.css', path.join(OUT, 'hud.css'));
// bot scripts panel and overlay (see web/bot.js)
fs.copyFileSync('web/bot.js', path.join(OUT, 'bot.js'));
fs.copyFileSync('web/bot.css', path.join(OUT, 'bot.css'));

// several characters in one world: the party bar (see web/party.js)
fs.copyFileSync('web/party.js', path.join(OUT, 'party.js'));
fs.copyFileSync('web/party.css', path.join(OUT, 'party.css'));

// the test sailing boat: wind vane and the link between client and world (see web/boat.js)
fs.copyFileSync('web/boat.js', path.join(OUT, 'boat.js'));
fs.copyFileSync('web/boat.css', path.join(OUT, 'boat.css'));
fs.cpSync('web/fonts', path.join(OUT, 'fonts'), { recursive: true }); // the HUD's pixel font (SIL OFL, see web/fonts/OFL.txt)
// world map of the generated island (written by tools/worldgen)
if (fs.existsSync('web/worldmap')) fs.cpSync('web/worldmap', path.join(OUT, 'worldmap'), { recursive: true });
// the far land the GPU renderer draws past the loaded area, built from the island's maps (tools/worldgen/far-land.mjs)
execSync(`node tools/worldgen/far-land.mjs ${path.join(OUT, 'worldmap', 'far.bin')}`, { stdio: 'inherit' });
// the skill guides: what each skill unlocks by level, read from the game's content (see tools/guide/SkillGuide.ts)
fs.writeFileSync(path.join(OUT, 'skillguide.json'), JSON.stringify(buildSkillGuide()));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

console.log('done: dist/web');
