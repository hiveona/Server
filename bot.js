/* global window, document */
// Auto-play scripts: pick one from the list ("Chop oaks", "Mine iron", "Net shrimps", "Fight cows")
// and the character plays it live until you stop it. Scripts you don't have the level or tool for
// say why. The work happens inside the game world (src/engine/AutoPlay.ts); this file is the list,
// the running strip, and window.hudBot for the HUD's Tasks sheet. Worker commands:
//   window.singlePlayerBot({ type: 'scripts' | 'start' (settings: { id }) | 'stop' | 'status' })
//   replies and status arrive as 'sp-bot' events ({ status } or { reply }).
(() => {
    const PHASES = { working: 'Working', waiting: 'Waiting for respawn', to_bank: 'Walking to a storage chest', banking: 'Storing', returning: 'Walking back', break: 'On a break', walking: 'Walking' };
    const SAVE_KEY = 'singleplayer.bot';

    const send = cmd => window.singlePlayerBot && window.singlePlayerBot(cmd);
    const el = (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    };
    const load = () => {
        try {
            return JSON.parse(window.localStorage.getItem(SAVE_KEY) || '{}');
        } catch {
            return {};
        }
    };
    const store = v => {
        try {
            window.localStorage.setItem(SAVE_KEY, JSON.stringify(v));
        } catch {
            /* private mode: settings just aren't remembered */
        }
    };
    const fmtTime = s => {
        s = Math.round(s);
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = s % 60;
        return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
    };
    const fmtNum = n => (n >= 100000 ? `${Math.round(n / 1000)}k` : n >= 10000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));

    // pixel icons come from the HUD (hud.js); without it, a plain dot
    const iconEl = (name, skill) => {
        const span = el('span', 'bot-icon');
        const real = skill !== undefined && window.hudSkillIcon && window.hudSkillIcon(skill);
        if (real) span.append(real);
        else if (window.hudIcon) span.append(window.hudIcon(name));
        else span.textContent = '•';
        return span;
    };

    // ---- elements
    const root = el('div', 'bot');
    const openBtn = el('button', 'bot-open');
    openBtn.type = 'button';
    openBtn.innerHTML = '<span>▶</span> Auto';

    const paint = el('div', 'bot-paint');
    paint.hidden = true;

    const sheet = el('div', 'bot-sheet');
    sheet.hidden = true;
    const panel = el('div', 'bot-panel');
    sheet.append(panel);

    const toast = el('div', 'bot-toast');
    toast.hidden = true;

    root.append(openBtn, paint, sheet, toast);

    let running = false;
    let starting = false; // Start was just tapped: show why if it stops right away
    let settings = load();

    const showToast = text => {
        toast.textContent = text;
        toast.hidden = false;
        clearTimeout(showToast.t);
        showToast.t = setTimeout(() => (toast.hidden = true), 4000);
    };

    // ---- the panel
    const close = () => {
        sheet.hidden = true;
    };
    sheet.addEventListener('pointerdown', e => e.target === sheet && close());

    const header = (title, back) => {
        const h = el('div', 'bot-head');
        if (back) {
            const b = el('button', 'bot-back', '‹');
            b.type = 'button';
            b.onclick = back;
            h.append(b);
        }
        h.append(el('b', '', title));
        const x = el('button', 'bot-x', '✕');
        x.type = 'button';
        x.onclick = close;
        h.append(x);
        return h;
    };

    // the script list comes from the world: every tree, rock, fishing spot and monster on the map,
    // with your levels and tools already checked
    let scripts = null;
    const SKILL_ICON = { Woodcutting: 'axe', Mining: 'pick', Fishing: 'fish', Cooking: 'tasks', Smithing: 'tasks', Crafting: 'tasks', Combat: 'sword', Magic: 'tasks' };
    const SKILL_ORDER = ['Woodcutting', 'Mining', 'Fishing', 'Cooking', 'Smithing', 'Crafting', 'Combat', 'Magic'];

    function startScript(id) {
        if (running) return;
        const sc = scripts && scripts.find(x => x.id === id);
        if (!sc || !sc.ready) {
            if (sc) showToast(sc.locked ? `${sc.name}: ${sc.note.toLowerCase()}.` : `${sc.name}: ${sc.note.toLowerCase()}.`);
            return;
        }
        starting = true;
        settings.last = id;
        store(settings);
        const o = options(id);
        send({
            type: 'start',
            settings: {
                id,
                loot: settings.loot !== false,
                food: o.food,
                eatAt: o.eatAt,
                then: o.then || undefined,
                stopMinutes: o.stop === '30m' ? 30 : o.stop === '1h' ? 60 : 0,
                stopLevel: o.stop === 'level' ? -1 : 0,
                stopItems: o.stop === 'items' ? 100 : 0
            }
        });
        close();
    }

    // each script remembers its own options (the card under its row in the Tasks sheet)
    // stop: never | 30m | 1h | level | items (100); food: auto | always | none; eatAt: % health; then: a script id
    const OPTION_DEFAULTS = { stop: 'never', food: 'auto', eatAt: 50, then: '' };
    function options(id) {
        return Object.assign({}, OPTION_DEFAULTS, (settings.opts && settings.opts[id]) || {});
    }
    function setOptions(id, o) {
        settings.opts = settings.opts || {};
        settings.opts[id] = Object.assign(options(id), o);
        store(settings);
    }

    function showList() {
        panel.replaceChildren(header('Scripts'));
        if (!scripts) {
            panel.append(el('p', 'bot-note', 'Loading…'));
            return;
        }
        for (const skill of SKILL_ORDER) {
            const mine = scripts.filter(x => x.skill === skill);
            if (!mine.length) continue;
            panel.append(el('div', 'bot-sub bot-sub-gap', skill));
            const list = el('div', 'bot-list');
            for (const sc of mine) {
                const b = el('button', 'bot-script' + (sc.ready ? '' : ' off'));
                b.type = 'button';
                b.append(iconEl(SKILL_ICON[sc.skill], sc.stat));
                const t = el('span', 'bot-script-text');
                t.append(el('b', '', sc.name), el('small', '', sc.note));
                b.append(t, el('span', 'bot-go', sc.ready ? 'Start' : sc.locked ? '🔒' : ''));
                b.onclick = () => startScript(sc.id);
                list.append(b);
            }
            panel.append(list);
        }
        panel.append(el('p', 'bot-note', 'Tap a script and it starts. It banks when the bag is full, uses your own tools from the bag or bank, and stops and says why if it gets stuck. Tap Stop or walk somewhere to stop it.'));
    }

    openBtn.onclick = () => {
        if (running) return;
        sheet.hidden = false;
        showList();
        send({ type: 'scripts' }); // levels and tools may have changed
    };

    // the HUD's Tasks sheet shows the same list and starts scripts through this
    const api = {
        running: false,
        get scripts() {
            return scripts;
        },
        get current() {
            return current;
        },
        refresh() {
            send({ type: 'scripts' });
        },
        start: startScript,
        options,
        setOptions,
        order: SKILL_ORDER,
        // fights pick up what monsters drop (on unless turned off)
        get loot() {
            return settings.loot !== false;
        },
        set loot(on) {
            settings.loot = !!on;
            store(settings);
        },
        stop() {
            send({ type: 'stop' });
        }
    };
    window.hudBot = api;

    // ---- the paint
    // one line while running (icon, script, time, Stop); tap the line for XP per hour and the rest
    const stopBtn = el('button', 'bot-stop');
    stopBtn.type = 'button';
    stopBtn.setAttribute('aria-label', 'Stop script');
    stopBtn.onclick = e => {
        e.stopPropagation();
        send({ type: 'stop' });
    };
    const paintTop = el('div', 'bot-paint-top');
    const paintBody = el('div', 'bot-paint-body');
    paintBody.hidden = true;
    paint.append(paintTop, paintBody);
    paint.addEventListener('click', () => (paintBody.hidden = !paintBody.hidden));

    let current = null;
    function renderPaint(st) {
        const sc = scripts && scripts.find(x => x.name === st.script);
        const title = st.script || (st.goal ? st.goal.text.charAt(0).toUpperCase() + st.goal.text.slice(1) : st.label || 'Auto');
        current = st.script || null;
        paintTop.replaceChildren(iconEl(sc ? SKILL_ICON[sc.skill] : st.walk ? 'map' : 'tasks', sc ? sc.stat : undefined), el('b', '', title), el('span', '', fmtTime(st.seconds || 0)), stopBtn);
        paintBody.replaceChildren(el('div', 'bot-target-name', st.label || ''));
        if (st.goal) {
            const bar = el('div', 'bot-bar');
            const fill = el('i');
            fill.style.width = `${Math.round(st.goal.progress * 100)}%`;
            bar.append(fill);
            paintBody.append(bar, el('div', 'bot-goal-line', st.goal.detail || ''));
        }
        const phase = st.phase === 'break' && st.breakSeconds !== undefined ? `On a break (${fmtTime(st.breakSeconds)})` : st.note || PHASES[st.phase] || '';
        paintBody.append(el('div', 'bot-phase', phase));
        const rows = el('div', 'bot-rows');
        for (const x of (st.xp || []).slice(0, 2)) {
            rows.append(el('span', '', `${x.skill} ${x.level}`), el('span', '', `${fmtNum(x.gained)} xp`), el('span', 'bot-hl', `${fmtNum(x.perHour)}/h`));
            if (x.toLevel > 0 && x.etaSeconds > 0) rows.append(el('span', 'bot-dim', 'next level'), el('span', 'bot-dim', `${fmtNum(x.toLevel)} xp`), el('span', 'bot-dim', fmtTime(x.etaSeconds)));
        }
        if (st.items) rows.append(el('span', '', 'Items'), el('span', '', String(st.items)), el('span', 'bot-hl', `${fmtNum(st.itemsPerHour)}/h`));
        if (st.eaten) rows.append(el('span', '', 'Food eaten'), el('span', '', String(st.eaten)), el('span', ''));
        if (!rows.childNodes.length && !st.walk) rows.append(el('span', 'bot-dim', 'Getting started…'));
        paintBody.append(rows);
    }

    window.addEventListener('sp-bot', e => {
        const msg = e.detail;
        if (msg.reply) {
            if (msg.reply.kind === 'scripts') {
                scripts = msg.reply.scripts;
                if (!sheet.hidden) showList();
            } else if (msg.reply.kind === 'error') {
                showToast(msg.reply.message);
            }
            return;
        }
        const st = msg.status;
        if (!st) return;
        if (st.running) {
            running = true;
            api.running = true;
            starting = false;
            paint.hidden = false;
            openBtn.hidden = true;
            renderPaint(st);
        } else {
            if ((running || starting || st.walk) && st.reason) showToast(st.walk ? st.reason : `Auto ${st.next ? 'finished' : 'stopped'}: ${st.reason}`);
            if (st.next) {
                starting = true; // the next script starts at once: keep the strip until it does
                return;
            }
            running = false;
            api.running = false;
            starting = false;
            current = null;
            paint.hidden = true;
            paintBody.hidden = true;
            openBtn.hidden = false;
        }
    });

    // ---- placement: under the status box, only while logged in
    function layout() {
        const client = window.gameClient;
        const ingame = !!(client && client.ingame);
        root.hidden = !ingame;
        if (!ingame) {
            if (running) send({ type: 'status' });
            return;
        }
        if (!scripts && performance.now() - (layout.asked || -1e9) > 3000) {
            layout.asked = performance.now();
            send({ type: 'scripts' });
        }
        // under the status box, or under the town job strip when there is one; the HUD's Tasks tab replaces the Scripts button
        const status = document.querySelector('#hud .hud-status');
        const job = document.querySelector('#hud .hud-strip');
        const above = job && !job.hidden && job.offsetParent ? job : status;
        const r = above && above.offsetParent ? above.getBoundingClientRect() : null;
        const hud = document.getElementById('hud');
        root.classList.toggle('in-hud', !!hud);
        root.classList.toggle('covered', !!(hud && hud.classList.contains('world-open'))); // the world map is open
        root.classList.toggle('portrait-cards', !!(hud && hud.classList.contains('portrait'))); // the party cards show the script
        root.style.setProperty('--bot-top', `${r ? Math.round(r.bottom + 6) : 10}px`);
        root.style.setProperty('--bot-left', `${r ? Math.round(r.left) : 10}px`);
        if (r) root.style.setProperty('--bot-w', `${Math.round(Math.max(r.width, 190))}px`);
    }

    const mount = () => {
        document.body.append(root);
        layout();
        setInterval(layout, 250);
    };
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount);
})();
