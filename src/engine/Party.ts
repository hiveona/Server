import InvType from '#/cache/config/InvType.js';
import { isClientConnected, NetworkPlayer } from '#/engine/entity/NetworkPlayer.js';
import Player, { getExpByLevel, getLevelByExp } from '#/engine/entity/Player.js';
import World from '#/engine/World.js';
import AutoPlay from '#/engine/AutoPlay.js';
import Island from '#/engine/Island.js';
import { AwayReport, catchUp, formatAway } from '#/engine/Offline.js';
import ChatFilterSettings from '#/network/game/server/model/ChatFilterSettings.js';
import UpdateUid192 from '#/network/game/server/model/UpdatePid.js';
import NullClientSocket from '#/server/NullClientSocket.js';
import { toDisplayName, toSafeName } from '#/util/JString.js';

import * as rsbuf from '@2004scape/rsbuf';

// Several characters of yours in the same world at once (single-player web build).
// One of them has the game client (the one you control); the others stay logged in with no
// client and keep doing whatever bot script they were given. Switching moves the client's
// connection from one character to the other without logging anyone out.
// All of them share one bank: the first character's. The others don't save a bank of their own
// while they share it, so nothing is ever counted twice.
//
// Page commands (worker message { type: 'party', cmd }):
//   { type: 'roster', names }   who is in the party; logs in any that aren't in the world yet
//   { type: 'list' }            replies { kind: 'party', members }
//   { type: 'switch', name }    control another character
//   { type: 'create', name }    a new character joins the party
//   { type: 'remove', name }    a character leaves the party (it is saved and logged out)
// Replies also include { kind: 'away', report } when a character catches up on time away (Offline.ts).

export const MAX_PARTY = 4; // the most a party can ever have; the footbridge opens the 4th place (Island.partyMax)

// names for characters added without one (safe names: lower case, _ for a space)
const NAMES = [
    'aldric',
    'bryn',
    'cael',
    'dorran',
    'edda',
    'fenna',
    'garrick',
    'hale',
    'ilse',
    'jory',
    'kestrel',
    'linnet',
    'maren',
    'nell',
    'osric',
    'pell',
    'quill',
    'rowan',
    'sabel',
    'tamsin',
    'ulric',
    'vesper',
    'wren',
    'yarrow',
    'brannoc',
    'corin',
    'elspeth',
    'fallow',
    'gideon',
    'hester',
    'isolde',
    'merrow',
    'odell',
    'perrin',
    'ashby',
    'thistle'
];

export type PartyMember = {
    name: string;
    display: string;
    online: boolean;
    controlled: boolean;
    combat: number;
    hp: number;
    maxHp: number;
    script: string | null;
    phase: string | null;
    stopped: string | null;
    resume: string | null; // the script to start again when the game is reopened
    stat: number; // the skill its script trains (-1: none)
    level: number; // that skill's level
    pct: number; // 0-100 of the way to the next level
    bag: number; // bag slots in use, of 28
};

class PartyManager {
    names: string[] = []; // safe names; names[0] holds the shared bank
    private commands: any[] = [];
    private fresh = new Set<string>(); // made just now: give them their own look
    onReply: ((data: any) => void) | null = null;
    // scripts that were running when the game was closed, started again once each character is in
    private pending = new Map<string, { id: string; since: number }>();

    private get bankType(): number {
        return InvType.getId('bank');
    }

    isMember(player: Player): boolean {
        return this.names.includes(player.username);
    }

    command(cmd: any): void {
        this.commands.push(cmd);
    }

    // your characters are never timed out or idled out (see below)
    keepAlive(player: Player): void {
        if (!this.isMember(player)) return;
        // The engine logs idle players out: the client reports no input for a while, or (every few minutes)
        // the input report it asks for never comes, which is always the case with no client. A logged-out
        // party member showed as "Away" until the game was reopened, so party members are never idled out.
        // Logging out yourself (requestLogout) still works.
        player.requestIdleLogout = false;
        if (!isClientConnected(player)) {
            player.lastResponse = World.currentTick;
            player.lastConnected = World.currentTick;
        }
    }

    // the character the game client is playing right now
    controlled(): Player | null {
        for (const p of World.players) if (isClientConnected(p)) return p;
        return null;
    }

    tick(): void {
        this.resumeScripts();
        if (World.currentTick % 10 === 0) this.loginMissing(false);
        const list = this.commands.splice(0);
        for (const cmd of list) {
            try {
                this.run(cmd);
            } catch (err) {
                console.error(err);
                this.onReply?.({ kind: 'party-error', message: 'Something went wrong.' });
            }
        }
    }

    private run(cmd: any): void {
        if (cmd?.type === 'roster') {
            const names = (Array.isArray(cmd.names) ? cmd.names : []).map((n: unknown) => toSafeName(String(n))).filter((n: string) => n.length > 0 && n.length <= 12);
            this.names = [...new Set<string>(names)].slice(0, MAX_PARTY);
            // the character the page logs the game client in as; everyone else comes in without one
            if (typeof cmd.me === 'string') this.clientName = toSafeName(cmd.me);
            this.loginMissing(true);
            for (const p of World.players) this.shareBank(p);
            this.resume(cmd.scripts);
            this.list();
        } else if (cmd?.type === 'list') {
            this.list();
        } else if (cmd?.type === 'switch') {
            this.switchTo(toSafeName(String(cmd.name ?? '')));
        } else if (cmd?.type === 'create') {
            this.create(String(cmd.name ?? ''));
        } else if (cmd?.type === 'remove') {
            this.remove(toSafeName(String(cmd.name ?? '')));
        }
    }

    // { name: scriptId } the page saved while they ran: start them again once each character is in
    private resume(scripts: unknown): void {
        if (!scripts || typeof scripts !== 'object') return;
        for (const [raw, id] of Object.entries(scripts as Record<string, unknown>)) {
            const name = toSafeName(String(raw));
            if (this.names.includes(name) && typeof id === 'string' && id) this.pending.set(name, { id, since: World.currentTick });
        }
    }

    // It's one game with all your characters in it: anyone not in the world (still loading, or dropped out
    // for any reason) is logged in again, except the one the game client is about to log in as.
    private clientName = '';
    private loginTried = new Map<string, number>();

    private loginMissing(now: boolean): void {
        for (const name of this.names) {
            if (name === this.clientName || World.getPlayerByUsername(name)) continue;
            const tried = this.loginTried.get(name);
            if (!now && tried !== undefined && World.currentTick - tried < 20) continue;
            this.loginTried.set(name, World.currentTick);
            World.loginHeadless(name);
        }
    }

    private resumeScripts(): void {
        for (const [name, { id, since }] of this.pending) {
            const p = World.getPlayerByUsername(name);
            if (World.currentTick - since > 200) {
                this.pending.delete(name); // never came in: give up
                continue;
            }
            // wait a few ticks after logging in, for the login script to settle
            const loggedIn = this.loginTick.get(name) ?? World.currentTick;
            if (!p || !p.isActive || World.currentTick - loggedIn < 5) continue;
            // offline progress needs the bank this character uses (the shared one comes in with the first character)
            if (p.offlineSavedAt && !this.bankReady(p) && World.currentTick - loggedIn < 50) continue;
            this.pending.delete(name);
            if (AutoPlay.isRunning(p)) continue;
            if (this.catchUpOnLogin(p, id)) AutoPlay.startScript(p, id);
        }
    }

    // ---- offline progress (Offline.ts)

    private bankReady(player: Player): boolean {
        return player.bankShared || player.username === this.names[0] || !this.holder();
    }

    // time away since the save this character loaded from, for the script it was running then;
    // false when that script would have stopped while you were away (so it isn't started again)
    private catchUpOnLogin(player: Player, id: string): boolean {
        const savedAt = player.offlineSavedAt;
        player.offlineSavedAt = 0;
        if (!savedAt || player.offlineRun !== id || player.offlineLedger?.id !== id) return true;
        const report = catchUp(player, Date.now() - savedAt, player.displayName);
        return this.afterCatchUp(player, report);
    }

    // the tab was asleep (a phone puts a hidden page to sleep): everyone running a script catches up
    asleep(ms: number): void {
        for (const player of World.players) {
            if (!player.isActive || !AutoPlay.isRunning(player) || !player.offlineRun || player.offlineLedger?.id !== player.offlineRun) continue;
            const report = catchUp(player, ms, player.displayName);
            AutoPlay.resync(player);
            if (!this.afterCatchUp(player, report)) AutoPlay.stop(player, `${report!.stopped} while you were away.`);
        }
    }

    private afterCatchUp(player: Player, report: AwayReport | null): boolean {
        if (!report) return true;
        console.log(
            `offline: ${player.username} ${report.script} ${formatAway(report.awayMs)}: ${report.xp.map(x => `${x.skill} +${x.gained}`).join(', ')} | ${report.made.map(m => `${m.count} ${m.name}`).join(', ')}${report.stopped ? ` | ${report.stopped}` : ''}`
        );
        this.onReply?.({ kind: 'away', report });
        if (!report.stopped || report.stopped === 'the bank filled up') return true;
        player.offlineRun = null;
        AutoPlay.noteStopped(player, `${report.stopped} while you were away.`);
        return false;
    }

    // how far the trained skill is to its next level, and how full the bag is
    private progress(p: Player | null, stat: number): { stat: number; level: number; pct: number; bag: number } {
        const inv = p?.getInventory(InvType.INV);
        const bag = inv ? inv.capacity - inv.freeSlotCount : 0;
        if (!p || stat < 0) return { stat: -1, level: 0, pct: 0, bag };
        const level = getLevelByExp(p.stats[stat]);
        const from = level <= 1 ? 0 : getExpByLevel(level);
        const to = level >= 99 ? from : getExpByLevel(level + 1);
        const pct = to > from ? Math.floor((100 * (p.stats[stat] - from)) / (to - from)) : 100;
        return { stat, level, pct: Math.max(0, Math.min(100, pct)), bag };
    }

    list(): void {
        const me = this.controlled();
        const members: PartyMember[] = this.names.map(name => {
            const p = World.getPlayerByUsername(name);
            const run = p ? AutoPlay.summary(p) : null;
            return {
                name,
                display: toDisplayName(name),
                online: !!p && p.isActive,
                controlled: !!p && p === me,
                combat: p ? p.combatLevel : 0,
                hp: p ? p.levels[3] : 0,
                maxHp: p ? p.baseLevels[3] : 0,
                script: run?.script ?? null,
                phase: run?.phase ?? null,
                stopped: p ? AutoPlay.lastReason(p) : null,
                resume: this.pending.get(name)?.id ?? (p ? AutoPlay.resumeId(p) : null),
                ...this.progress(p ?? null, run?.stat ?? -1)
            };
        });
        this.onReply?.({ kind: 'party', members, max: Island.partyMax() });
    }

    private create(raw: string): void {
        const name = raw.trim() ? toSafeName(raw.trim()) : this.randomName();
        const error = (message: string) => this.onReply?.({ kind: 'party-error', message });
        const max = Island.partyMax();
        if (this.names.length >= max) return error(max < MAX_PARTY ? `You can have up to ${max} characters. Build the footbridge (Menu > Island) for room for one more.` : `You can have up to ${max} characters.`);
        if (!/^[a-z0-9_]{1,12}$/.test(name) || /^_|_$/.test(name)) return error('Use 1 to 12 letters, numbers or spaces.');
        if (this.names.includes(name)) return error('You already have a character called that.');
        if (World.getPlayerByUsername(name)) return error('That name is taken.');
        this.names.push(name);
        this.fresh.add(name);
        World.loginHeadless(name);
        this.onReply?.({ kind: 'party-created', name, names: this.names });
        this.list();
    }

    // a free name for a character added without one
    private randomName(): string {
        const free = NAMES.filter(n => !this.names.includes(n) && !World.getPlayerByUsername(n));
        if (free.length) return free[Math.floor(Math.random() * free.length)];
        return 'hand_' + Math.floor(1000 + Math.random() * 9000);
    }

    private remove(name: string): void {
        const error = (message: string) => this.onReply?.({ kind: 'party-error', message });
        const i = this.names.indexOf(name);
        if (i === -1) return;
        if (i === 0) return error('Your first character keeps the shared bank, so it stays.');
        const p = World.getPlayerByUsername(name);
        if (p && p === this.controlled()) return error('Switch to another character first.');
        this.names.splice(i, 1);
        if (p) {
            AutoPlay.stop(p, 'Left the party.');
            this.unshareBank(p);
            p.loggingOut = true; // saved by the normal logout
        }
        this.onReply?.({ kind: 'party-removed', name, names: this.names });
        this.list();
    }

    // ---- logging in

    private loginTick = new Map<string, number>();

    onLogin(player: Player): void {
        this.loginTick.set(player.username, World.currentTick);
        // the script this character was running when it was last saved starts again, even if the page forgot it
        if (this.isMember(player) && player.offlineRun && !this.pending.has(player.username)) {
            this.pending.set(player.username, { id: player.offlineRun, since: World.currentTick });
        }
        if (this.fresh.delete(player.username)) {
            // a new character gets its own colours so you can tell them apart
            const ranges = [12, 16, 16, 6, 8];
            for (let i = 0; i < player.colors.length && i < ranges.length; i++) {
                player.colors[i] = Math.floor(Math.random() * ranges[i]);
            }
            player.buildAppearance(InvType.WORN);
        }
        this.shareBank(player);
        if (player.username === this.names[0]) {
            // the bank holder arrived after the others: they share it from now on
            for (const p of World.players) this.shareBank(p);
        }
    }

    onLogout(player: Player): void {
        if (player.username !== this.names[0]) return;
        // the holder is leaving; the others go back to a bank of their own until it returns
        for (const p of World.players) if (p !== player) this.unshareBank(p);
    }

    private shareBank(player: Player): void {
        if (!this.isMember(player) || player.bankShared || player.username === this.names[0]) return;
        const holder = this.holder();
        if (!holder) return;
        const bank = this.bankType;
        const shared = holder.getInventory(bank);
        const own = player.getInventory(bank);
        if (!shared || !own || shared === own) return;
        // anything already in this character's own bank moves into the shared one
        for (let slot = 0; slot < own.capacity; slot++) {
            const item = own.items[slot];
            if (!item) continue;
            const moved = shared.add(item.id, item.count);
            if (moved.completed !== item.count) {
                if (moved.completed > 0) shared.remove(item.id, moved.completed);
                player.messageGame('The shared bank is full, so this character keeps its own bank for now.');
                return;
            }
            own.items[slot] = null;
        }
        player.invs.set(bank, shared);
        player.bankShared = true;
        player.refreshInvs();
    }

    private unshareBank(player: Player): void {
        if (!player.bankShared) return;
        player.bankShared = false;
        player.closeModal();
        player.invs.delete(this.bankType);
    }

    private holder(): Player | null {
        const name = this.names[0];
        if (!name) return null;
        const p = World.getPlayerByUsername(name);
        return p && p.isActive ? p : null;
    }

    // ---- switching

    private switchTo(name: string): void {
        const error = (message: string) => this.onReply?.({ kind: 'party-error', message });
        const from = this.controlled();
        const to = World.getPlayerByUsername(name);
        if (!from || !(from instanceof NetworkPlayer)) return error('Log in first.');
        if (!to || !to.isActive || !(to instanceof NetworkPlayer)) return error(`${toDisplayName(name)} isn't in the world yet.`);
        if (to === from) return;
        if (!this.isMember(to)) return;

        const socket = from.client;
        from.client = new NullClientSocket();
        from.client.player = from;
        from.buffer = [];
        rsbuf.cleanupPlayerBuildArea(from.pid);

        to.client = socket;
        socket.player = to;
        to.buffer = [];
        to.lastResponse = World.currentTick;
        to.lastConnected = World.currentTick;

        // the client now plays someone else: tell it who it is and send everything fresh
        rsbuf.cleanupPlayerBuildArea(to.pid);
        to.buildArea.clear(false);
        to.write(new UpdateUid192(to.pid));
        to.write(new ChatFilterSettings(to.publicChat, to.privateChat, to.tradeDuel));
        to.onReconnect();
        to.buildAppearance(InvType.WORN);
        to.messageGame(`You are now playing as ${to.displayName}.`);

        this.clientName = to.username;
        this.onReply?.({ kind: 'party-switched', name: to.username, display: to.displayName });
        AutoPlay.command({ type: 'status' });
        this.list();
    }
}

export default new PartyManager();
