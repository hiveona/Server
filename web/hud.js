/* global window, document, localStorage, sessionStorage, location, requestAnimationFrame, performance, MouseEvent, KeyboardEvent */
// Mobile HUD for the single-player web build.
//
// The game client always draws its classic 789x532 layout onto #canvas. In mobile mode this
// script scales the canvas so only the 3D view fills the screen, then shows the rest of the
// classic layout (minimap, side panel, chatbox, tab icons) in touch-sized overlays. Each overlay
// is a live copy of part of the canvas, and taps on it are passed back to the client at the
// matching spot, so every game feature keeps working without changing the client.
(() => {
    const GW = 789;
    const GH = 532;
    const VIEW = { x: 8, y: 11, w: 512, h: 334 };
    const SIDE = { x: 562, y: 231, w: 190, h: 261 };
    const MAP = { x: 592, y: 7, w: 160, h: 160 };
    const COMPASS = { x: 557, y: 5, w: 36, h: 36 };
    const CHAT = { x: 8, y: 352, w: 505, h: 120 };
    const LAYOUT_KEY = 'hud.layout';

    // the 14 classic tabs: id, name, click point and icon area on the canvas
    const TABS = [
        { id: 0, name: 'Combat', x: 566, y: 213, icon: [549, 195, 34, 36] },
        { id: 1, name: 'Stats', x: 594, y: 212, icon: [579, 194, 30, 37] },
        { id: 2, name: 'Quests', x: 622, y: 212, icon: [607, 194, 30, 37] },
        { id: 3, name: 'Inventory', x: 657, y: 211, icon: [635, 194, 44, 35] },
        { id: 4, name: 'Equipment', x: 691, y: 212, icon: [676, 194, 30, 37] },
        { id: 5, name: 'Prayer', x: 719, y: 212, icon: [704, 194, 30, 37] },
        { id: 6, name: 'Magic', x: 749, y: 213, icon: [732, 195, 34, 36] },
        { id: 8, name: 'Friends', x: 597, y: 510, icon: [582, 492, 30, 37] },
        { id: 9, name: 'Ignore', x: 624, y: 510, icon: [609, 492, 30, 37] },
        { id: 10, name: 'Logout', x: 659, y: 510, icon: [637, 493, 44, 35] },
        { id: 11, name: 'Options', x: 694, y: 510, icon: [679, 492, 30, 37] },
        { id: 12, name: 'Run', x: 721, y: 510, icon: [706, 492, 30, 37] },
        { id: 13, name: 'Music', x: 751, y: 510, icon: [734, 492, 34, 36] }
    ];
    const tab = id => TABS.find(t => t.id === id);
    const BAR = [3, 4, 0, 5, 6]; // always visible; the rest live under "More"
    const MORE = [1, 2, 12, 11, 8, 9, 13, 10];

    const COLORS = { red: '#ff0000', gre: '#00ff00', blu: '#6a8cff', yel: '#ffff00', cya: '#00ffff', mag: '#ff00ff', whi: '#ffffff', bla: '#bbbbbb', lre: '#ff9040', dre: '#d04040', dbl: '#6a8cff', or1: '#ffb000', or2: '#ff7000', or3: '#ff3000', gr1: '#c0ff00', gr2: '#80ff00', gr3: '#40ff00' };

    const isTouch = () => /Android|webOS|iPhone|iPad|iPod|BlackBerry|Windows Phone|Mobile/i.test(navigator.userAgent) || navigator.maxTouchPoints > 0;
    let layout = null;
    try {
        layout = localStorage.getItem(LAYOUT_KEY);
    } catch {
        /* storage unavailable */
    }
    if (layout !== 'mobile' && layout !== 'classic') layout = isTouch() ? 'mobile' : 'classic';

    const setLayout = value => {
        try {
            localStorage.setItem(LAYOUT_KEY, value);
        } catch {
            /* storage unavailable */
        }
        location.reload();
    };

    // phones need a 1:1 viewport for the HUD to size correctly
    if (layout === 'mobile') {
        const meta = document.querySelector('meta[name=viewport]');
        if (meta) meta.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
        document.documentElement.classList.add('hud-on');
    }

    const el = (tag, attrs = {}, ...kids) => {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
            if (k === 'class') e.className = v;
            else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
            else e.setAttribute(k, v);
        }
        e.append(...kids);
        return e;
    };

    const svg = path => {
        const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        s.setAttribute('viewBox', '0 0 24 24');
        s.setAttribute('aria-hidden', 'true');
        s.innerHTML = `<path d="${path}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
        return s;
    };

    window.addEventListener('DOMContentLoaded', () => {
        const controls = document.getElementById('controls');
        if (layout === 'classic') {
            // desktop: offer the mobile layout from the controls row
            if (controls) {
                const link = el('a', { href: '#', class: 'green', onclick: e => (e.preventDefault(), setLayout('mobile')) }, 'Mobile layout');
                controls.append(' | ', link);
            }
            return;
        }
        start();
    });

    function start() {
        const game = document.getElementById('canvas');
        const box = document.getElementById('game');
        const mirrors = [];
        let client = null;

        // ---------- sending input to the client ----------
        const toClient = (gx, gy) => {
            const r = game.getBoundingClientRect();
            return { clientX: r.left + (gx * r.width) / GW, clientY: r.top + (gy * r.height) / GH };
        };

        // The client works out what is under the cursor once per frame and a click uses that list,
        // so move the cursor there first and click a few frames later.
        const hover = (gx, gy) => client && game.dispatchEvent(new MouseEvent('mousemove', toClient(gx, gy)));
        const HOVER_MS = 80;

        // a click at a point on the classic 789x532 layout. On phones the client decides left vs
        // right click from how long the finger was down, so set that up too.
        const click = (gx, gy, right = false, hovered = 0) => {
            if (!client) return;
            const wait = HOVER_MS - (performance.now() - hovered);
            if (wait > 0) {
                hover(gx, gy);
                setTimeout(() => click(gx, gy, right, performance.now() - HOVER_MS), wait);
                return;
            }
            const p = toClient(gx, gy);
            client.time = right ? performance.now() - 1000 : performance.now();
            game.dispatchEvent(new MouseEvent('mousemove', p));
            game.dispatchEvent(new MouseEvent('mousedown', { ...p, button: right ? 2 : 0 }));
            game.dispatchEvent(new MouseEvent('mouseup', { ...p, button: right ? 2 : 0 }));
        };

        const press = key => {
            const code = key === 'Enter' ? 'Enter' : key === 'Backspace' ? 'Backspace' : key === ' ' ? 'Space' : 'Key' + key.toUpperCase();
            game.dispatchEvent(new KeyboardEvent('keydown', { key, code }));
            game.dispatchEvent(new KeyboardEvent('keyup', { key, code }));
        };
        const typeText = text => {
            for (const ch of text) press(ch);
            press('Enter');
        };

        // ---------- live copies of parts of the canvas ----------
        const mirror = (region, { interactive = true } = {}) => {
            const cv = el('canvas', { class: 'hud-mirror' });
            cv.width = region.w;
            cv.height = region.h;
            const m = { cv, region, ctx: cv.getContext('2d') };
            mirrors.push(m);
            if (interactive) touchable(cv, region);
            return cv;
        };

        // tap = left click, hold = right click (options menu)
        const touchable = (node, region, onTap) => {
            let timer = null;
            let start = null;
            let held = false;
            const point = e => {
                const r = node.getBoundingClientRect();
                return { x: region.x + ((e.clientX - r.left) * region.w) / r.width, y: region.y + ((e.clientY - r.top) * region.h) / r.height };
            };
            node.addEventListener('pointerdown', e => {
                e.preventDefault();
                node.setPointerCapture?.(e.pointerId);
                start = { x: e.clientX, y: e.clientY, p: point(e), t: performance.now() };
                if (!onTap) hover(start.p.x, start.p.y);
                held = false;
                clearTimeout(timer);
                timer = setTimeout(() => {
                    held = true;
                    click(start.p.x, start.p.y, true, start.t);
                    navigator.vibrate?.(15);
                }, 450);
            });
            node.addEventListener('pointermove', e => {
                if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) clearTimeout(timer);
            });
            node.addEventListener('pointerup', e => {
                clearTimeout(timer);
                if (!start) return;
                const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12;
                if (!held && !moved) {
                    if (onTap) onTap();
                    else click(start.p.x, start.p.y, false, start.t);
                }
                start = null;
            });
            node.addEventListener('pointercancel', () => (clearTimeout(timer), (start = null)));
            node.addEventListener('contextmenu', e => e.preventDefault());
        };

        // ---------- build the HUD ----------
        const hud = el('div', { id: 'hud' });

        const orb = (cls, label) => el('button', { class: 'hud-orb ' + cls, 'aria-label': label }, el('span'));
        const hp = orb('hp', 'Hitpoints');
        const pray = orb('pray', 'Prayer');
        const run = orb('run', 'Run energy');
        hud.append(el('div', { class: 'hud-orbs' }, hp, pray, run));

        const mapBox = el('div', { class: 'hud-map' }, mirror(MAP));
        const compass = el('button', { class: 'hud-compass', 'aria-label': 'Compass: face north' }, mirror(COMPASS, { interactive: false }));
        touchable(compass, COMPASS);
        mapBox.append(compass);
        hud.append(mapBox);

        const panel = el('section', { class: 'hud-panel', 'aria-label': 'Side panel', hidden: '' }, mirror(SIDE));
        hud.append(panel);

        const tabButton = id => {
            const t = tab(id);
            const icon = mirror({ x: t.icon[0], y: t.icon[1], w: t.icon[2], h: t.icon[3] }, { interactive: false });
            const b = el('button', { class: 'hud-tab', 'aria-label': t.name, 'data-tab': id, onclick: () => openTab(id) }, icon);
            return b;
        };
        const moreButton = el('button', { class: 'hud-tab hud-more-btn', 'aria-label': 'More', onclick: () => toggleMore() }, svg('M5 12h.01M12 12h.01M19 12h.01'));
        const bar = el('nav', { class: 'hud-tabs', 'aria-label': 'Tabs' }, ...BAR.map(tabButton), moreButton);
        hud.append(bar);

        const fullscreen = () => {
            const d = document.documentElement;
            if (document.fullscreenElement) document.exitFullscreen?.();
            else (d.requestFullscreen || d.webkitRequestFullscreen)?.call(d);
            toggleMore(false);
        };
        const switchPlayer = () => {
            try {
                sessionStorage.setItem('singleplayer.choose', '1');
            } catch {
                /* storage unavailable */
            }
            location.reload();
        };
        // the lighting picker (if this build has one) sits in the hidden controls row; cycle it from here
        const lightingSelect = [...document.querySelectorAll('#controls select')].find(sel => [...sel.options].some(o => /lighting/i.test(o.text)));
        const lightingButton = el('button', { hidden: '' });
        const showLighting = () => (lightingButton.textContent = lightingSelect.options[lightingSelect.selectedIndex].text.replace(/^HD \+ /, 'Lighting: '));
        if (lightingSelect) {
            lightingButton.hidden = false;
            showLighting();
            lightingButton.addEventListener('click', () => {
                lightingSelect.selectedIndex = (lightingSelect.selectedIndex + 1) % lightingSelect.options.length;
                lightingSelect.dispatchEvent(new Event('change'));
                showLighting();
            });
        }
        const more = el(
            'div',
            { class: 'hud-more', hidden: '' },
            el('div', { class: 'hud-more-grid' }, ...MORE.map(id => el('div', { class: 'hud-more-item' }, tabButton(id), el('span', {}, tab(id).name)))),
            el(
                'div',
                { class: 'hud-more-links' },
                el('button', { onclick: fullscreen }, 'Fullscreen'),
                el('button', { onclick: () => setLayout('classic') }, 'Classic layout'),
                el('button', { onclick: switchPlayer }, 'Switch player'),
                lightingButton
            )
        );
        hud.append(more);

        const toast = el('div', { class: 'hud-toast', 'aria-live': 'polite' });
        const chatBtn = el('button', { class: 'hud-chat-btn', 'aria-label': 'Open chat', onclick: () => setChat(!chatOpen) }, svg('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'));
        hud.append(el('div', { class: 'hud-chatbar' }, chatBtn, toast));

        const input = el('input', { type: 'text', placeholder: 'Type a message or ::command', autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'send', 'aria-label': 'Message' });
        const form = el('form', { class: 'hud-chat-input' }, input, el('button', { type: 'submit' }, 'Send'));
        form.addEventListener('submit', e => {
            e.preventDefault();
            if (!input.value) return;
            typeText(input.value);
            input.value = '';
            input.blur();
        });
        const chat = el('section', { class: 'hud-chat', 'aria-label': 'Chat', hidden: '' }, el('button', { class: 'hud-close', 'aria-label': 'Close chat', onclick: () => setChat(false, true) }, svg('M6 6l12 12M18 6L6 18')), mirror(CHAT), form);
        hud.append(chat);

        const menu = el('div', { class: 'hud-menu', role: 'menu' });
        const menuLayer = el('div', { class: 'hud-menu-layer', hidden: '' }, menu);
        menuLayer.addEventListener('pointerdown', e => e.target === menuLayer && closeMenu());
        hud.append(menuLayer);

        hud.append(el('div', { class: 'hud-rotate' }, 'Turn your phone sideways for the best view'));
        document.body.append(hud);

        // ---------- behaviour ----------
        let panelTab = null; // tab shown in the side panel, or 'side' for a server-opened side interface
        let panelSince = 0;
        let moreOpen = false;
        let chatOpen = false;
        let chatDismissed = false;

        const toggleMore = force => {
            moreOpen = force ?? !moreOpen;
            more.hidden = !moreOpen;
            moreButton.classList.toggle('on', moreOpen);
        };

        const showPanel = which => {
            panelTab = which;
            panelSince = performance.now();
            panel.hidden = which === null;
            hud.classList.toggle('panel-open', which !== null);
        };

        function openTab(id) {
            toggleMore(false);
            if (!client || client.tabInterfaceId[id] === -1) return;
            if (panelTab === id && client.selectedTab === id) return showPanel(null);
            const t = tab(id);
            click(t.x, t.y);
            showPanel(id);
        }

        function setChat(open, dismissed = false) {
            chatOpen = open;
            chatDismissed = dismissed;
            chat.hidden = !open;
            hud.classList.toggle('chat-open', open);
            chatBtn.classList.toggle('on', open);
        }

        // options menu: show the client's menu as big buttons
        let menuShown = false;
        const closeMenu = () => {
            if (client) {
                const area = client.menuArea;
                client.menuVisible = false;
                if (area === 1) client.redrawSidebar = true;
                if (area === 2) client.redrawChatback = true;
            }
            menuLayer.hidden = true;
            menuShown = false;
        };
        const colored = text => {
            const out = el('span');
            let color = '#ffffff';
            for (const part of String(text).split(/(@[a-z0-9]{3}@)/)) {
                const m = /^@([a-z0-9]{3})@$/.exec(part);
                if (m) {
                    color = COLORS[m[1]] || color;
                } else if (part) {
                    const s = el('span', {}, part);
                    s.style.color = color;
                    out.append(s);
                }
            }
            return out;
        };
        const showMenu = () => {
            menu.textContent = '';
            const n = client.menuSize;
            for (let i = n - 1; i >= 0; i--) {
                const option = client.menuOption[i];
                const b = el('button', { role: 'menuitem', class: i === n - 1 ? 'first' : '' }, colored(option));
                b.addEventListener('click', () => {
                    client.useMenuOption(i);
                    closeMenu();
                });
                menu.append(b);
            }
            // place it next to where the menu was opened
            const area = client.menuArea;
            const ox = area === 1 ? SIDE.x : area === 2 ? CHAT.x : 0;
            const oy = area === 1 ? SIDE.y : area === 2 ? CHAT.y : 0;
            let p = toClient(client.menuX + ox, client.menuY + oy);
            if (area === 1) p = { clientX: panel.getBoundingClientRect().left - 8, clientY: panel.getBoundingClientRect().top };
            if (area === 2) p = { clientX: chat.getBoundingClientRect().right + 8, clientY: chat.getBoundingClientRect().top };
            menuLayer.hidden = false;
            const w = menu.offsetWidth;
            const h = menu.offsetHeight;
            let x = area === 1 ? p.clientX - w : p.clientX;
            let y = p.clientY;
            x = Math.max(8, Math.min(window.innerWidth - w - 8, x));
            y = Math.max(8, Math.min(window.innerHeight - h - 8, y));
            menu.style.left = x + 'px';
            menu.style.top = y + 'px';
            menuShown = true;
        };

        // ---------- layout ----------
        const fit = () => {
            const W = window.innerWidth;
            const H = window.innerHeight;
            const s = Math.min(H / VIEW.h, W / VIEW.w);
            const vw = VIEW.w * s;
            const vh = VIEW.h * s;
            const portrait = H > W;
            const top = portrait ? 0 : (H - vh) / 2;
            // #game becomes a window onto just the 3D view
            Object.assign(box.style, { left: (W - vw) / 2 + 'px', top: top + 'px', width: vw + 'px', height: vh + 'px' });
            Object.assign(game.style, {
                position: 'absolute',
                width: GW * s + 'px',
                height: GH * s + 'px',
                maxWidth: 'none',
                left: -VIEW.x * s + 'px',
                top: -VIEW.y * s + 'px'
            });
            hud.style.setProperty('--gutter', (W - vw) / 2 + 'px');
            hud.style.setProperty('--view-bottom', top + vh + 'px');
            // side panel: as big as fits between the orbs and the tab rail (rail = 2 tabs + gaps)
            const ps = Math.min((H - 32) / SIDE.h, (W - 2 * 46 - 20 - 30 - 64) / SIDE.w, 1.5);
            hud.style.setProperty('--pw', SIDE.w * ps + 12 + 'px');
            hud.style.setProperty('--ph', SIDE.h * ps + 12 + 'px');
            hud.classList.toggle('portrait', portrait);
        };
        window.addEventListener('resize', fit);
        window.visualViewport?.addEventListener('resize', fit);
        fit();

        // ---------- per-frame updates ----------
        let lastMessage = null;
        let toastTimer = null;
        let lastSide = -1;
        let lastChatInterface = false;
        const orbFill = (b, value, max, text) => {
            const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
            b.style.setProperty('--fill', pct + '%');
            b.firstChild.textContent = text;
        };

        const frame = () => {
            requestAnimationFrame(frame);
            client = window.gameClient || null;
            if (!client) return;
            if (!client.hudPatched) {
                // the client uses different maths when it thinks it is fullscreen; the HUD handles that itself
                client.isFullScreen = () => false;
                client.hudPatched = true;
            }
            hud.classList.toggle('ingame', !!client.ingame);
            if (!client.ingame) {
                if (panelTab !== null) showPanel(null);
                if (chatOpen) setChat(false);
                if (menuShown) closeMenu();
                return;
            }

            // copy the visible regions (from the 2D canvas the game really draws into, when lighting
            // effects have put a WebGL canvas in front of it: reading WebGL back every frame is slow)
            const source = game.__fx2d?.canvas || game;
            for (const m of mirrors) {
                if (m.cv.offsetParent === null) continue;
                m.ctx.drawImage(source, m.region.x, m.region.y, m.region.w, m.region.h, 0, 0, m.region.w, m.region.h);
            }

            // tab buttons: enabled state and the selected one
            for (const b of hud.querySelectorAll('.hud-tab[data-tab]')) {
                const id = +b.dataset.tab;
                b.disabled = client.tabInterfaceId[id] === -1;
                b.classList.toggle('on', panelTab === id && client.selectedTab === id);
            }

            // side interfaces the game opens itself (shop, bank inventory...) show the panel
            const side = client.sidebarInterfaceId ?? -1;
            if (side !== lastSide) {
                if (side !== -1) showPanel('side');
                else if (panelTab === 'side') showPanel(null);
                lastSide = side;
            }
            if (typeof panelTab === 'number' && client.selectedTab !== panelTab && side === -1 && performance.now() - panelSince > 600) showPanel(null);

            // dialogues and number prompts live in the chatbox, so open chat for them
            // (tutorial hints are 'sticky' and stay up for minutes, so those only badge the chat button)
            const chatInterface = client.chatInterfaceId !== -1 || client.chatbackInputOpen || client.showSocialInput;
            chatBtn.classList.toggle('badge', !chatOpen && client.stickyChatInterfaceId !== -1);
            if (chatInterface && !lastChatInterface && !chatOpen) setChat(true);
            if (!chatInterface && lastChatInterface && chatOpen && !chatDismissed) setChat(false);
            lastChatInterface = chatInterface;
            form.hidden = client.chatInterfaceId !== -1 && !client.chatbackInputOpen;

            // newest chat line as a short-lived toast
            const msg = client.messageText[0];
            if (msg && msg !== lastMessage) {
                if (lastMessage !== null && !chatOpen) {
                    toast.textContent = '';
                    const sender = client.messageTextSender[0];
                    if (sender) toast.append(el('b', {}, sender + ': '));
                    toast.append(colored(msg));
                    toast.classList.add('show');
                    clearTimeout(toastTimer);
                    toastTimer = setTimeout(() => toast.classList.remove('show'), 5000);
                }
                lastMessage = msg;
            }

            // orbs
            const lvl = client.skillLevel;
            const base = client.skillBaseLevel;
            if (lvl && base) {
                orbFill(hp, lvl[3], base[3], String(lvl[3]));
                orbFill(pray, lvl[5], base[5], String(lvl[5]));
            }
            orbFill(run, client.energy ?? 0, 100, String(client.energy ?? 0));

            // options menu
            if (client.menuVisible && !menuShown) showMenu();
            else if (!client.menuVisible && menuShown) closeMenu();
        };

        hp.addEventListener('click', () => openTab(1));
        pray.addEventListener('click', () => openTab(5));
        run.addEventListener('click', () => openTab(12));
        requestAnimationFrame(frame);
    }
})();
