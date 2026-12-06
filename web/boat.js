/* global window, document */
// The test sailing boat. The sailing happens in the client (webclient/src/client/Boat.ts) and the world keeps the
// moored boat (src/engine/Boat.ts); this joins the two and shows the wind vane while you're at sea.
// Worker commands go through window.singlePlayerBoat(cmd); replies arrive as 'sp-boat' events.
(() => {
    const send = cmd => window.singlePlayerBoat && window.singlePlayerBoat(cmd);
    const client = () => window.gameClient || null;

    // the vane: a small stone plate with an arrow showing where the wind blows, turned with the camera
    const vane = document.createElement('div');
    vane.id = 'boat-vane';
    vane.hidden = true;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 24;
    const label = document.createElement('div');
    label.className = 'boat-vane-label';
    vane.append(canvas, label);
    const mount = () => document.body && !vane.isConnected && document.body.appendChild(vane);

    const g = canvas.getContext('2d');
    const draw = angle => {
        // angle: screen direction the wind blows towards, 0 = up the screen, clockwise
        g.clearRect(0, 0, 24, 24);
        const dx = Math.sin(angle);
        const dy = -Math.cos(angle);
        const px = (x, y, c) => {
            g.fillStyle = c;
            g.fillRect(Math.round(x), Math.round(y), 2, 2);
        };
        // a faint ring
        for (let k = 0; k < 16; k++) px(11 + Math.cos((k / 16) * Math.PI * 2) * 10, 11 + Math.sin((k / 16) * Math.PI * 2) * 10, '#6d5d47');
        // shaft from tail to tip, a darker shadow under it
        for (let t = -7; t <= 7; t += 0.5) px(11 + dx * t + 1, 11 + dy * t + 1, '#211b13');
        for (let t = -7; t <= 7; t += 0.5) px(11 + dx * t, 11 + dy * t, '#f4e6c4');
        // head and tail feathers
        for (const s of [-1, 1]) {
            const a = angle + Math.PI + s * 0.6;
            for (let t = 0; t <= 4; t += 0.5) px(11 + dx * 7 + Math.sin(a) * t, 11 + dy * 7 - Math.cos(a) * t, '#ffd54a');
            const b = angle + Math.PI + s * 0.5;
            for (let t = 1; t <= 3; t += 0.5) px(11 - dx * 7 + Math.sin(b) * t, 11 - dy * 7 - Math.cos(b) * t, '#b8a682');
        }
    };

    let shown = '';
    const tick = () => {
        const c = client();
        const st = c && c.boatState ? c.boatState() : null;
        if (st && st.active) {
            mount();
            vane.hidden = false;
            const cam = (st.cameraYaw / 2048) * Math.PI * 2;
            const angle = st.windFrom + Math.PI - cam;
            const key = Math.round(angle * 32) + '|' + st.label;
            if (key !== shown) {
                shown = key;
                draw(angle);
                label.textContent = st.label;
            }
        } else if (!vane.hidden) {
            vane.hidden = true;
            shown = '';
        }
        window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);

    window.addEventListener('sp-boat', e => {
        const r = e.detail || {};
        const c = client();
        if (!c || !c.boat) return;
        c.boat.send = send;
        if (r.kind === 'board') c.boat.board(r.x, r.z, r.angle);
        else if (r.kind === 'off') c.boat.stop();
        else if (r.kind === 'stay') {
            c.boat.stay();
            if (r.why && c.boat.say) c.boat.say(r.why);
        }
    });
})();
