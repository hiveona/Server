/* global window, document */
// Auto-play: set a goal ("Woodcutting to 30", "collect 200 iron ore") or pick something nearby, and
// the character plays on its own. It uses the tool in your bag or takes one from the bank, picks
// the best tree, rock or spot for your level, and stops with a reason when it can't go on.
// The work happens inside the game world (src/engine/AutoPlay.ts); this file is only the setup
// panel and the running strip (the HUD's Tasks sheet opens it). The UI can also drive it directly:
//   window.singlePlayerBot({ type: 'goals' | 'scan' | 'start' | 'stop' | 'status', ... })
//   and listen for 'sp-bot' events ({ status } or { reply }).
(() => {
    const SCRIPTS = [
        { id: 'wc', name: 'Chop trees', blurb: 'Pick a tree near you.', ops: /^chop/i, kind: 'loc', icon: 'axe', skill: 8 },
        { id: 'mine', name: 'Mine rocks', blurb: 'Pick a rock near you.', ops: /^mine/i, kind: 'loc', icon: 'pick', skill: 14 },
        { id: 'fish', name: 'Fish', blurb: 'Pick a fishing spot near you.', ops: /^(net|small net|big net|bait|lure|cage|harpoon)/i, kind: 'npc', icon: 'fish', skill: 10 },
        { id: 'fight', name: 'Fight', blurb: 'Pick a monster near you. Stops when health gets low.', ops: /^attack/i, kind: 'npc', icon: 'sword', skill: 0 }
    ];
    const SKILLS = [
        { skill: 'Woodcutting', icon: 'axe', id: 8, what: 'logs' },
        { skill: 'Mining', icon: 'pick', id: 14, what: 'ore' },
        { skill: 'Fishing', icon: 'fish', id: 10, what: 'fish' }
    ];
    const PHASES = { working: 'Working', waiting: 'Waiting for respawn', to_bank: 'Walking to the bank', banking: 'Banking', returning: 'Walking back', break: 'On a break' };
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
    let picked = null; // script being set up
    let targets = null; // scan results
    let goals = null; // skills, levels and what each can collect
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
        picked = null;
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

    function showList() {
        picked = null;
        panel.replaceChildren(header('Auto'));
        panel.append(el('div', 'bot-sub', 'Set a goal'));
        const goalList = el('div', 'bot-list');
        for (const k of SKILLS) {
            const b = el('button', 'bot-script');
            b.type = 'button';
            b.append(iconEl(k.icon, k.id));
            const t = el('span', 'bot-script-text');
            const lvl = goals && goals.find(g => g.skill === k.skill);
            t.append(el('b', '', k.skill), el('small', '', lvl ? `Level ${lvl.level}. Train to a level or collect ${k.what}.` : `Train to a level or collect ${k.what}.`));
            b.append(t);
            b.onclick = () => showGoal(k);
            goalList.append(b);
        }
        panel.append(goalList, el('div', 'bot-sub bot-sub-gap', 'Or just do something nearby'));
        const list = el('div', 'bot-list');
        for (const s of SCRIPTS) {
            const b = el('button', 'bot-script');
            b.type = 'button';
            b.append(iconEl(s.icon, s.skill));
            const t = el('span', 'bot-script-text');
            t.append(el('b', '', s.name), el('small', '', s.blurb));
            b.append(t);
            b.onclick = () => showSetup(s);
            list.append(b);
        }
        panel.append(list, el('p', 'bot-note', 'It uses the tool in your bag, or takes one from your bank. If it gets stuck, it stops and says why. Tapping to walk also stops it.'));
        if (!goals) send({ type: 'goals' });
    }

    function showGoal(k) {
        picked = k;
        const saved = settings['goal_' + k.skill] || {};
        panel.replaceChildren(header(k.skill, showList));
        const info = goals && goals.find(g => g.skill === k.skill);
        const level = info ? info.level : 1;

        const mode = select(
            [
                ['level', 'Reach a level'],
                ['collect', `Collect ${k.what}`]
            ],
            saved.mode ?? 'level'
        );
        const target = el('input');
        target.type = 'number';
        target.inputMode = 'numeric';
        target.min = String(Math.min(99, level + 1));
        target.max = '99';
        target.value = String(Math.min(99, Math.max(level + 1, saved.level ?? level + 5)));
        const items = el('select');
        for (const it of info ? info.items : []) {
            const o = el('option', '', it.level > level ? `${it.name} (needs level ${it.level})` : it.name);
            o.value = String(it.obj);
            o.disabled = it.level > level;
            items.append(o);
        }
        if (saved.item !== undefined && [...items.options].some(o => o.value === String(saved.item) && !o.disabled)) items.value = String(saved.item);
        const count = select(
            [
                [28, '28'],
                [100, '100'],
                [250, '250'],
                [500, '500'],
                [1000, '1,000']
            ],
            saved.count ?? 100
        );
        const full = select(
            [
                ['bank', 'Bank it'],
                ['drop', 'Drop it']
            ],
            saved.full ?? 'bank'
        );
        const breaks = el('input');
        breaks.type = 'checkbox';
        breaks.checked = !!saved.breaks;

        const levelField = field('Level', target);
        const itemField = field('What', items);
        const countField = field('How many', count);
        const grid = el('div', 'bot-fields');
        grid.append(field('Goal', mode), levelField, itemField, countField, field('Bag full', full));
        const sync = () => {
            const collect = mode.value === 'collect';
            levelField.hidden = collect;
            itemField.hidden = !collect;
            countField.hidden = !collect;
        };
        mode.onchange = sync;
        sync();
        const br = el('label', 'bot-check');
        br.append(breaks, el('span', '', 'Take short breaks now and then'));
        const start = el('button', 'bot-start', 'Start');
        start.type = 'button';
        panel.append(el('p', 'bot-note bot-note-top', 'It picks the best spot for your level, moves on when you level up, and uses the best tool in your bag or bank.'), grid, br, start);
        start.onclick = () => {
            const collect = mode.value === 'collect';
            const goal = collect ? { skill: k.skill, item: Number(items.value), count: Number(count.value) } : { skill: k.skill, level: Math.max(level + 1, Math.min(99, parseInt(target.value, 10) || level + 1)) };
            settings['goal_' + k.skill] = { mode: mode.value, level: goal.level, item: goal.item, count: goal.count, full: full.value, breaks: breaks.checked };
            store(settings);
            starting = true;
            send({ type: 'start', settings: { goal, target: null, radius: 12, full: full.value, stopLevel: 0, stopMinutes: 0, stopItems: 0, breaks: breaks.checked } });
            close();
        };
    }

    function field(label, control) {
        const f = el('label', 'bot-field');
        f.append(el('span', '', label), control);
        return f;
    }

    function select(options, value) {
        const s = el('select');
        for (const [v, text] of options) {
            const o = el('option', '', text);
            o.value = String(v);
            s.append(o);
        }
        s.value = String(value);
        return s;
    }

    function showSetup(script) {
        picked = script;
        targets = null;
        const saved = settings[script.id] || {};
        panel.replaceChildren(header(script.name, showList));

        const targetBox = el('div', 'bot-targets');
        targetBox.append(el('p', 'bot-note', 'Looking around…'));

        const roam = select(
            [
                [6, 'Close by'],
                [12, 'Nearby'],
                [20, 'Wide']
            ],
            saved.radius ?? 12
        );
        const full = select(
            [
                ['bank', 'Bank it'],
                ['drop', 'Drop it'],
                ['stop', 'Stop']
            ],
            saved.full ?? 'bank'
        );
        const level = el('input');
        level.type = 'number';
        level.inputMode = 'numeric';
        level.min = '1';
        level.max = '99';
        level.placeholder = 'Never';
        level.value = saved.stopLevel ? String(saved.stopLevel) : '';
        const minutes = select(
            [
                [0, 'Never'],
                [15, '15 minutes'],
                [30, '30 minutes'],
                [60, '1 hour'],
                [120, '2 hours']
            ],
            saved.stopMinutes ?? 0
        );
        const items = select(
            [
                [0, 'Never'],
                [28, '28 items'],
                [100, '100 items'],
                [500, '500 items']
            ],
            saved.stopItems ?? 0
        );
        const breaks = el('input');
        breaks.type = 'checkbox';
        breaks.checked = !!saved.breaks;

        const start = el('button', 'bot-start', 'Start');
        start.type = 'button';
        start.disabled = true;

        const grid = el('div', 'bot-fields');
        grid.append(field('Roam', roam), field('Bag full', full), field('Stop at level', level), field('Stop after time', minutes), field('Stop after items', items));
        const br = el('label', 'bot-check');
        br.append(breaks, el('span', '', 'Take short breaks now and then'));

        panel.append(el('div', 'bot-sub', 'Target'), targetBox, grid, br, start);

        let choice = null;
        const renderTargets = () => {
            targetBox.replaceChildren();
            const mine = (targets || []).filter(t => t.kind === script.kind && script.ops.test(t.label));
            if (!mine.length) {
                targetBox.append(
                    el('p', 'bot-note', script.kind === 'loc' ? `Nothing to ${script.name === 'Miner' ? 'mine' : 'chop'} nearby. Walk closer and tap Refresh.` : `Nothing for the ${script.name.toLowerCase()} nearby. Walk closer and tap Refresh.`)
                );
            }
            for (const t of mine) {
                const b = el('button', 'bot-target');
                b.type = 'button';
                b.append(el('span', '', t.label), el('small', '', `${t.distance} tiles`));
                b.onclick = () => {
                    choice = t;
                    for (const n of targetBox.querySelectorAll('.bot-target')) n.classList.toggle('on', n === b);
                    start.disabled = false;
                };
                if (saved.target && saved.target.name === t.name && saved.target.op === t.op && saved.target.kind === t.kind) {
                    choice = t;
                    b.classList.add('on');
                    start.disabled = false;
                }
                targetBox.append(b);
            }
            const refresh = el('button', 'bot-refresh', 'Refresh');
            refresh.type = 'button';
            refresh.onclick = () => send({ type: 'scan', radius: 20 });
            targetBox.append(refresh);
        };
        showSetup.render = renderTargets;
        send({ type: 'scan', radius: 20 });

        start.onclick = () => {
            if (!choice) return;
            const s = {
                target: { kind: choice.kind, name: choice.name, op: choice.op, label: choice.label },
                radius: Number(roam.value),
                full: full.value,
                stopLevel: Math.max(0, Math.min(99, parseInt(level.value, 10) || 0)),
                stopMinutes: Number(minutes.value),
                stopItems: Number(items.value),
                breaks: breaks.checked
            };
            settings[script.id] = s;
            settings.last = script.id;
            store(settings);
            starting = true;
            send({ type: 'start', settings: { ...s, script: script.name } });
            close();
        };
    }

    openBtn.onclick = () => {
        if (running) return;
        sheet.hidden = false;
        goals = null; // levels may have changed
        showList();
    };

    // the HUD's Tasks sheet lists the scripts and opens their setup here
    const api = {
        scripts: SCRIPTS,
        goals: SKILLS,
        running: false,
        get current() {
            return current;
        },
        setup(id) {
            const s = SCRIPTS.find(x => x.id === id);
            if (!s || running) return;
            sheet.hidden = false;
            showSetup(s);
        },
        goal(skill) {
            const k = SKILLS.find(x => x.skill === skill);
            if (!k || running) return;
            sheet.hidden = false;
            showGoal(k);
            if (!goals) send({ type: 'goals' }); // the reply redraws this page with levels and items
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
        const script = SCRIPTS.find(s => s.name === st.script) || SCRIPTS.find(s => st.label && s.ops.test(st.label)) || SCRIPTS[0];
        const goalSkill = st.goal && SKILLS.find(k => st.goal.text.toLowerCase().startsWith(k.skill.toLowerCase())); // "Woodcutting to level 30"
        const title = st.goal ? st.goal.text.charAt(0).toUpperCase() + st.goal.text.slice(1) : script.name;
        current = st.goal ? null : script.name;
        paintTop.replaceChildren(goalSkill ? iconEl(goalSkill.icon, goalSkill.id) : iconEl(script.icon, script.skill), el('b', '', title), el('span', '', fmtTime(st.seconds || 0)), stopBtn);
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
        if (!rows.childNodes.length) rows.append(el('span', 'bot-dim', 'Getting started…'));
        paintBody.append(rows);
    }

    window.addEventListener('sp-bot', e => {
        const msg = e.detail;
        if (msg.reply) {
            if (msg.reply.kind === 'goals') {
                goals = msg.reply.goals;
                if (!sheet.hidden && !picked) showList();
                else if (!sheet.hidden && picked && picked.skill) showGoal(picked);
            } else if (msg.reply.kind === 'targets') {
                targets = msg.reply.targets;
                if (picked && showSetup.render) showSetup.render();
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
            if ((running || starting) && st.reason) showToast(`Auto stopped: ${st.reason}`);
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
        // under the status box, or under the town job strip when there is one; the HUD's Tasks tab replaces the Scripts button
        const status = document.querySelector('#hud .hud-status');
        const job = document.querySelector('#hud .hud-strip');
        const above = job && !job.hidden && job.offsetParent ? job : status;
        const r = above && above.offsetParent ? above.getBoundingClientRect() : null;
        root.classList.toggle('in-hud', !!(status && status.offsetParent));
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
