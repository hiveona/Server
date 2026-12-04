/* global window */
// Opens the built web game (dist/web) in a headless phone browser, logs in, and saves a screenshot.
// Also the smoke test: exits with an error if the game fails to load or the page throws.
//
//   npm run build && npm run build:web     (first)
//   npm run shot                           -> shot.png, phone portrait
//   npm run shot -- --size landscape --cmd "::tele 0,23,33,10,10" --wait 3000 --out bank.png
//   npm run shot -- --eval "window.singlePlayerBot({ type: 'list' })"
//   npm run shot -- --check                -> no screenshot, just pass/fail
//
// Options: --out FILE, --size portrait|landscape|desktop, --cmd "::cheat" (repeatable; typed into the
// game like a player would), --eval "js" (repeatable; runs in the page), --wait MS (after commands, before evals and the screenshot),
// --scale N (device pixel ratio, default 1), --check, --timeout MS (login, default 90000).
// Needs Playwright: preinstalled in Claude cloud sessions; elsewhere `npm i --no-save playwright && npx playwright install chromium`.
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createRequire } from 'module';

const args = process.argv.slice(2);
const opt = { out: 'shot.png', size: 'portrait', cmd: [], eval: [], wait: 1500, scale: 1, check: false, timeout: 90000 };
for (let i = 0; i < args.length; i++) {
    const key = args[i].replace(/^--/, '');
    if (key === 'check') opt.check = true;
    else if (Array.isArray(opt[key])) opt[key].push(args[++i]);
    else if (key in opt) opt[key] = typeof opt[key] === 'number' ? Number(args[++i]) : args[++i];
    else throw new Error('unknown option ' + args[i]);
}

const SIZES = { portrait: { width: 412, height: 915 }, landscape: { width: 915, height: 412 }, desktop: { width: 1280, height: 800 } };
const viewport = SIZES[opt.size];
if (!viewport) throw new Error('--size must be portrait, landscape or desktop');

const ROOT = path.resolve('dist/web');
if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
    console.error('dist/web is missing. Run `npm run build && npm run build:web` first.');
    process.exit(1);
}

let playwright;
try {
    playwright = createRequire(import.meta.url)('playwright');
} catch {
    playwright = createRequire(path.join(process.env.NODE_PATH ?? '/usr/lib/node_modules', 'x'))('playwright');
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const errors = [];
const browser = await playwright.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let ok = false;
try {
    const page = await browser.newPage({ viewport, deviceScaleFactor: opt.scale, isMobile: opt.size !== 'desktop', hasTouch: opt.size !== 'desktop' });
    page.on('pageerror', e => errors.push('page error: ' + e.message));
    page.on('console', m => m.type() === 'error' && errors.push('console: ' + m.text()));

    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => window.gameClient?.ingame && window.gameClient.sceneState === 2, null, { timeout: opt.timeout });
    console.log('logged in');

    for (const cmd of opt.cmd) {
        await page.focus('#canvas');
        await page.keyboard.type(cmd, { delay: 15 });
        await page.keyboard.press('Enter');
        await page.waitForTimeout(600);
        console.log('typed', cmd);
    }
    await page.waitForTimeout(opt.wait);
    for (const js of opt.eval) {
        console.log('eval', js, '->', JSON.stringify(await page.evaluate(js)) ?? 'undefined');
    }

    if (!opt.check) {
        await page.screenshot({ path: opt.out });
        console.log('saved', opt.out);
    }
    ok = errors.length === 0;
} catch (e) {
    errors.push(String(e.message ?? e));
} finally {
    await browser.close();
    server.close();
}
for (const e of errors) console.error(e);
console.log(ok ? 'OK' : 'FAILED');
process.exit(ok ? 0 : 1);
