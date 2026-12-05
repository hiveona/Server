/* global window, document */
// Party: up to 3 of your characters in the same world at the same time, sharing one bank.
// You play one; the others keep doing the script you gave them (one chops, one mines...).
// A column of portraits on the left: tap one to play that character, "+" to add or remove one.
// The world side is src/engine/Party.ts. Worker commands go through window.singlePlayerParty(cmd);
// replies arrive as 'sp-party' events.
(() => {
    const KEY = 'singleplayer.party';
    const RUN_KEY = 'singleplayer.party.scripts'; // { name: script id } running when the game was last open
    const MOST = 4; // the most ever (the world says how many are open now: 3, or 4 once the footbridge is built)
    let MAX = 3;
    const send = cmd => window.singlePlayerParty && window.singlePlayerParty(cmd);
    const el = (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    };
    const title = n =>
        String(n)
            .replace(/_/g, ' ')
            .replace(/\b\w/g, c => c.toUpperCase());

    const loadNames = () => {
        try {
            const v = JSON.parse(localStorage.getItem(KEY) || '[]');
            return Array.isArray(v) ? v.filter(n => typeof n === 'string') : [];
        } catch {
            return [];
        }
    };
    const saveNames = names => {
        try {
            localStorage.setItem(KEY, JSON.stringify(names));
        } catch {
            /* private mode: the party is just this visit */
        }
    };
    const loadRuns = () => {
        try {
            const v = JSON.parse(localStorage.getItem(RUN_KEY) || '{}');
            return v && typeof v === 'object' ? v : {};
        } catch {
            return {};
        }
    };
    const saveRuns = runs => {
        try {
            localStorage.setItem(RUN_KEY, JSON.stringify(runs));
        } catch {
            /* private mode */
        }
    };
    const safe = n =>
        String(n || '')
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 12);

    // ---- elements
    const root = el('div', 'party');
    root.hidden = true;
    const bar = el('div', 'party-bar');
    const sheet = el('div', 'party-sheet');
    sheet.hidden = true;
    const panel = el('div', 'party-panel');
    sheet.append(panel);
    const toast = el('div', 'party-toast');
    toast.hidden = true;
    // "While you were away": what each character's script got done while the game was closed or asleep
    const away = el('div', 'party-sheet party-away');
    away.hidden = true;
    const awayPanel = el('div', 'party-panel');
    away.append(awayPanel);
    let awayReports = [];
    root.append(bar, sheet, away, toast);
    // typing a name must not reach the game
    for (const type of ['keydown', 'keyup', 'keypress']) sheet.addEventListener(type, e => e.stopPropagation());

    let members = [];
    let wasIngame = false;
    let switching = null;
    let lastList = 0;
    let error = '';
    let lastKey = '';
    let rosterSent = false;

    const showToast = text => {
        toast.textContent = text;
        toast.hidden = false;
        clearTimeout(showToast.t);
        showToast.t = setTimeout(() => (toast.hidden = true), 3500);
    };

    // what a character is up to, in a word
    const doing = m => {
        if (!m.online) return '…'; // coming in
        if (!m.script) return 'Idle';
        if (m.phase === 'to_bank' || m.phase === 'banking') return 'Storing';
        if (m.phase === 'walking' || m.phase === 'returning') return 'Walk';
        if (m.phase === 'break') return 'Rest';
        const word = m.script.split(' ')[0];
        return word.length > 5 ? word.slice(0, 5) : word;
    };

    // Portrait: a card per character along the bottom, over the HUD's button bar: what it's doing, how far its
    // skill is to the next level, how full its bag is, and a red light with the reason when it has stopped.
    // Tap another character's card to play it (an idle one opens "what next?" too); tap your own for "what next?".
    let cards = false;
    let pickAfterSwitch = false;
    const short = t => (t.length > 14 ? t.slice(0, 13) + '…' : t);
    const light = m => (!m.online ? 'off' : !m.script ? 'stuck' : m.phase === 'to_bank' || m.phase === 'banking' || m.phase === 'walking' || m.phase === 'returning' ? 'bank' : 'ok');
    const meter = (cls, pct) => {
        const b = el('span', 'pc-bar ' + cls);
        const i = el('i');
        i.style.width = Math.max(0, Math.min(100, pct)) + '%';
        b.append(i);
        return b;
    };
    const line = (a, b, cls) => {
        const l = el('span', 'pc-kv' + (cls ? ' ' + cls : ''));
        l.append(el('span', '', a), el('span', '', b));
        return l;
    };
    const renderCards = () => {
        bar.textContent = '';
        for (const m of members) {
            const b = el('button', 'party-card');
            b.type = 'button';
            b.classList.toggle('on', m.controlled);
            b.classList.toggle('away', !m.online);
            const state = light(m);
            const head = el('span', 'pc-who');
            head.append(el('span', 'party-face', m.display.charAt(0).toUpperCase()), el('span', 'pc-name', m.display), el('span', 'pc-dot ' + state));
            b.append(head);
            const task = el('span', 'pc-task');
            const ic = m.stat >= 0 && window.hudSkillIcon && window.hudSkillIcon(m.stat);
            if (ic) task.append(ic);
            task.append(el('span', '', !m.online ? 'Coming in…' : m.script ? short(m.script) : 'Idle'));
            b.append(task);
            if (m.online && m.script) {
                if (m.stat >= 0) b.append(meter('xp', m.pct), line(`Lv ${m.level}`, `${m.pct}%`));
                const bag = m.bag || 0;
                b.append(meter('bag' + (bag >= 28 ? ' full' : ''), (100 * bag) / 28), line(state === 'bank' ? (m.phase === 'walking' ? 'Walking…' : 'Storing…') : 'Bag', `${bag}/28`, state === 'bank' ? 'busy' : ''));
            } else if (m.online) {
                if (m.stopped) b.append(el('span', 'pc-why', m.stopped.replace(/\.$/, '')));
                b.append(el('span', 'pc-go', 'Pick a task'));
            }
            b.setAttribute('aria-label', `${m.display}${m.controlled ? ' (playing)' : ''}: ${m.script || 'idle'}`);
            b.onclick = () => {
                if (m.controlled) return window.hudOpenPicker ? window.hudOpenPicker() : openSheet();
                if (!m.online || switching) return;
                switching = m.name;
                pickAfterSwitch = !m.script;
                b.classList.add('wait');
                send({ type: 'switch', name: m.name });
            };
            bar.append(b);
        }
        if (members.length < MAX) {
            const more = el('button', 'party-card party-add-card', '+');
            more.type = 'button';
            more.setAttribute('aria-label', 'Add a character');
            more.onclick = () => openSheet();
            bar.append(more);
        }
    };

    const renderBar = () => {
        bar.classList.toggle('cards', cards);
        root.classList.toggle('cards', cards);
        if (cards) return renderCards();
        bar.textContent = '';
        for (const m of members) {
            const b = el('button', 'party-chip');
            b.type = 'button';
            b.classList.toggle('on', m.controlled);
            b.classList.toggle('away', !m.online);
            b.classList.toggle('busy', !!m.script);
            b.setAttribute('aria-label', `${m.display}${m.controlled ? ' (playing)' : ''}: ${doing(m)}`);
            const face = el('span', 'party-face', m.display.charAt(0).toUpperCase());
            const hp = el('span', 'party-hp');
            const fill = el('i');
            fill.style.width = (m.maxHp ? Math.max(0, Math.min(100, (100 * m.hp) / m.maxHp)) : 0) + '%';
            hp.append(fill);
            b.append(face, el('span', 'party-doing', doing(m)), hp);
            b.onclick = () => {
                if (m.controlled) {
                    openSheet();
                    return;
                }
                if (!m.online || switching) return;
                switching = m.name;
                b.classList.add('wait');
                send({ type: 'switch', name: m.name });
            };
            bar.append(b);
        }
        const more = el('button', 'party-chip party-more', members.length < MAX ? '+' : '⋯');
        more.type = 'button';
        more.setAttribute('aria-label', 'Characters');
        more.onclick = () => openSheet();
        bar.append(more);
    };

    const renderSheet = () => {
        panel.textContent = '';
        const head = el('div', 'party-head');
        head.append(el('b', '', 'Characters'));
        const close = el('button', 'party-x', '✕');
        close.type = 'button';
        close.setAttribute('aria-label', 'Close');
        close.onclick = () => (sheet.hidden = true);
        head.append(close);
        panel.append(head);
        panel.append(el('p', 'party-note', `Up to ${MAX} characters play in the same world at once and share one bank. Give each a script in Tasks, then switch.`));
        members.forEach((m, i) => {
            const row = el('div', 'party-row');
            row.classList.toggle('on', m.controlled);
            const face = el('span', 'party-face', m.display.charAt(0).toUpperCase());
            const text = el('div', 'party-text');
            text.append(el('b', '', m.display + (m.controlled ? ' (you)' : '')));
            const what = !m.online ? 'Logging in…' : m.script ? m.script : m.stopped ? `Idle: ${m.stopped}` : 'Idle';
            text.append(el('span', '', `Combat ${m.combat} · ${what}`));
            row.append(face, text);
            if (!m.controlled && m.online) {
                const play = el('button', 'party-btn', 'Play');
                play.type = 'button';
                play.onclick = () => {
                    sheet.hidden = true;
                    switching = m.name;
                    send({ type: 'switch', name: m.name });
                };
                row.append(play);
            }
            if (i > 0 && !m.controlled) {
                const rm = el('button', 'party-btn quiet', 'Remove');
                rm.type = 'button';
                rm.onclick = () => {
                    if (rm.dataset.sure) send({ type: 'remove', name: m.name });
                    else {
                        rm.dataset.sure = '1';
                        rm.textContent = 'Sure?';
                    }
                };
                row.append(rm);
            }
            panel.append(row);
        });
        if (members.length < MAX) {
            const form = el('form', 'party-add');
            const input = el('input');
            input.type = 'text';
            input.maxLength = 12;
            input.placeholder = 'Name (or leave empty)';
            input.autocomplete = 'off';
            input.setAttribute('autocapitalize', 'words');
            const add = el('button', 'party-btn', 'Add');
            add.setAttribute('aria-label', 'Add a character');
            add.type = 'submit';
            form.append(input, add);
            form.onsubmit = e => {
                e.preventDefault();
                const name = input.value.trim(); // empty: the world picks a random name
                error = '';
                send({ type: 'create', name });
                input.value = '';
                input.blur();
            };
            panel.append(form);
        }
        if (error) panel.append(el('p', 'party-error', error));
    };

    const num = n => Number(n).toLocaleString('en-US');
    const duration = ms => {
        const min = Math.round(ms / 60000);
        if (min < 60) return `${min} min`;
        const h = Math.floor(min / 60);
        const m = min % 60;
        return m ? `${h}h ${m}m` : `${h}h`;
    };
    const renderAway = () => {
        awayPanel.textContent = '';
        const longest = Math.max(...awayReports.map(r => r.awayMs));
        const head = el('div', 'party-head');
        head.append(el('b', '', 'While you were away'));
        head.append(el('span', 'away-time', duration(longest)));
        awayPanel.append(head);
        for (const r of awayReports) {
            const block = el('div', 'away-char');
            const top = el('div', 'away-top');
            top.append(el('span', 'party-face', r.display.charAt(0).toUpperCase()));
            const who = el('div', 'party-text');
            who.append(el('b', '', r.display), el('span', '', r.script));
            top.append(who);
            block.append(top);
            const list = el('ul', 'away-list');
            const line = (cls, text) => list.append(el('li', cls, text));
            if (r.tooShort) {
                line('away-dim', "It hadn't been running long enough to learn its pace, so nothing was added. Leave it running a few minutes next time.");
            } else {
                for (const x of r.xp) line('away-xp', `+${num(x.gained)} ${x.skill} xp` + (x.to > x.from ? `  ·  level ${x.from} → ${x.to}` : ''));
                for (const m of r.made) line('away-made', `${num(m.count)} × ${m.name}, in the bank`);
                for (const u of r.used) line('away-used', `Used ${num(u.count)} × ${u.name.toLowerCase()}`);
                if (!r.xp.length && !r.made.length) line('away-dim', 'Nothing came of it.');
                if (r.stopped) line('away-stop', `Stopped after ${duration(r.workedMs)}: ${r.stopped}.`);
                else if (r.capped) line('away-dim', 'Counted the first 12 hours.');
                if (r.lost > 0) line('away-stop', `${num(r.lost)} didn't fit in the bank.`);
            }
            block.append(list);
            awayPanel.append(block);
        }
        awayPanel.append(el('p', 'party-note', 'Scripts keep going while the game is closed, at 70% of their live pace, for up to 12 hours.'));
        const ok = el('button', 'party-btn away-ok', 'Nice');
        ok.type = 'button';
        ok.onclick = () => {
            away.hidden = true;
            awayReports = [];
        };
        awayPanel.append(ok);
    };

    const openSheet = () => {
        error = '';
        renderSheet();
        sheet.hidden = false;
        send({ type: 'list' });
    };
    window.partyOpenSheet = openSheet;

    window.addEventListener('sp-party', e => {
        const r = e.detail || {};
        if (r.kind === 'party') {
            // only redraw when something changed, so a finger on a button never loses it
            const key = JSON.stringify([r.members || [], r.max]);
            if (r.max) MAX = r.max;
            if (key === lastKey && !switching) return;
            lastKey = key;
            members = r.members || [];
            window.partyMembers = members;
            const runs = {};
            for (const m of members) if (m.resume) runs[m.name] = m.resume;
            saveRuns(runs);
            renderBar();
            if (!sheet.hidden && !(document.activeElement?.tagName === 'INPUT' && sheet.contains(document.activeElement))) renderSheet();
        } else if (r.kind === 'party-created' || r.kind === 'party-removed') {
            saveNames(r.names);
            if (r.kind === 'party-created') showToast(`${title(r.name)} joined. They start in Brackenford.`);
        } else if (r.kind === 'party-switched') {
            switching = null;
            if (window.singlePlayerSetName) window.singlePlayerSetName(r.name);
            if (window.hudResync) window.hudResync();
            if (window.hudBot && window.hudBot.refresh) window.hudBot.refresh();
            showToast(`Playing as ${r.display}`);
            // tapped an idle character: ask what it should do
            if (pickAfterSwitch && window.hudOpenPicker) setTimeout(() => window.hudOpenPicker(), 300);
            pickAfterSwitch = false;
        } else if (r.kind === 'away' && r.report) {
            // one card for everyone: a character's newer report replaces its older one
            awayReports = awayReports.filter(x => x.name !== r.report.name).concat(r.report);
            renderAway();
        } else if (r.kind === 'party-error') {
            switching = null;
            lastKey = '';
            error = r.message || '';
            if (!sheet.hidden) renderSheet();
            else showToast(error);
        }
    });

    const tick = () => {
        const c = window.gameClient;
        const ingame = !!(c && c.ingame);
        // tell the world who is in the party as soon as it's up, so everyone loads in together with you
        // (and again on logging in, in case you came back as someone else)
        if ((window.singlePlayerWorldUp && !rosterSent) || (ingame && !wasIngame)) {
            const me = safe(window.singlePlayerName ? window.singlePlayerName() : '');
            let names = loadNames().map(safe).filter(Boolean);
            if (me && !names.includes(me)) names.unshift(me);
            names = [...new Set(names)].slice(0, MOST);
            saveNames(names);
            // the first time, also which scripts were running, so everyone picks up where they left off
            send({ type: 'roster', names, me, scripts: rosterSent ? undefined : loadRuns() });
            rosterSent = true;
            lastList = performance.now();
        }
        wasIngame = ingame;
        const hud = document.getElementById('hud');
        // in portrait the sheets (skills, tasks, bag) span the screen's width: the column would sit on top of them
        const sheetOpen = !!(hud && hud.classList.contains('portrait') && ['tasks-open', 'panel-open'].some(c => hud.classList.contains(c)));
        const covered = !!(hud && (hud.classList.contains('window-open') || hud.classList.contains('world-open') || sheetOpen));
        root.hidden = !ingame;
        // a talk card or make menu sits where the cards are
        bar.hidden = covered || !!(hud && (hud.classList.contains('talk-open') || hud.classList.contains('more-open') || hud.classList.contains('station-open')));
        const portrait = !!(hud && hud.classList.contains('portrait'));
        if (portrait !== cards) {
            cards = portrait;
            renderBar();
        }
        if (!ingame) {
            sheet.hidden = true;
            return;
        }
        if (awayReports.length && away.hidden) away.hidden = false;
        if (performance.now() - lastList > (sheet.hidden ? 2000 : 1000)) {
            lastList = performance.now();
            send({ type: 'list' });
        }
        // under the status box and the running script strip
        let top = 10;
        let left = 12;
        for (const n of document.querySelectorAll('#hud .hud-status, #hud .hud-strip, .bot-paint')) {
            if (n.hidden || n.closest('[hidden]') || !n.getClientRects().length) continue;
            const r = n.getBoundingClientRect();
            if (!r.height) continue;
            top = Math.max(top, r.bottom);
            if (n.matches('.hud-status')) left = r.left;
        }
        root.style.setProperty('--party-top', Math.round(top + 8) + 'px');
        root.style.setProperty('--party-left', Math.round(left) + 'px');
        // the cards sit on the HUD's button bar; messages and toasts go above them (--party-h on the HUD)
        const dock = hud && hud.querySelector('.hud-dock');
        if (cards && dock) {
            const d = dock.getBoundingClientRect();
            root.style.setProperty('--party-bottom', Math.round(window.innerHeight - d.top + 8) + 'px');
            const h = bar.hidden ? 0 : Math.round(bar.getBoundingClientRect().height + 8);
            hud.style.setProperty('--party-h', h + 'px');
        } else if (hud) hud.style.setProperty('--party-h', '0px');
    };

    const mount = () => {
        document.body.append(root);
        setInterval(tick, 250);
    };
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount);
})();
