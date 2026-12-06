import { CollisionFlag } from '@2004scape/rsmod-pathfinder';

import LocType from '#/cache/config/LocType.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import Loc from '#/engine/entity/Loc.js';
import { isClientConnected } from '#/engine/entity/NetworkPlayer.js';
import Player from '#/engine/entity/Player.js';
import { isFlagged, isZoneAllocated } from '#/engine/GameMap.js';
import Island from '#/engine/Island.js';
import World from '#/engine/World.js';

// The test sailing boat (single-player web build). The boat itself sails in the client (webclient/src/client/Boat.ts):
// it glides between tiles at 50 frames a second, which the world's 600 ms ticks can't do. The world only keeps the
// character on the tile under the boat (so the map, music and areas follow) and owns the moored boat, a loc.
//
//   tap the moored boat (op1 Board, no script) -> Player.defaultOp -> tap(): the loc goes, the client starts sailing
//   page commands (worker message { type: 'boat', cmd }):
//     { type: 'pos', x, z }                      the tile under the boat, whenever it changes
//     { type: 'land', x, z, bx, bz, angle }      step off onto land tile x,z, leaving the boat moored at bx,bz
//   replies: { kind: 'board', x, z, angle }, { kind: 'off' }, { kind: 'stay', why } (can't step off there)
//
// Nothing is saved: after a reload the boat is back at Driftwood Cove. A character found standing in the water
// (a reload while sailing) is put on the nearest land.

const MOOR = { x: 1502, z: 2022, angle: 3 }; // Driftwood Cove: the open beach straight south of the hearth camp (CAMP 1503,2056), bow west onto the sand. Re-place it if worldgen moves the cove

type Sailing = { player: Player; x: number; z: number; angle: number };

const water = (x: number, z: number) => isFlagged(x, z, 0, CollisionFlag.FLOOR);
const standable = (x: number, z: number) => isZoneAllocated(0, x, z) && !isFlagged(x, z, 0, CollisionFlag.WALK_BLOCKED);

class BoatManager {
    onReply: ((data: any) => void) | null = null;
    private commands: any[] = [];
    private boat: Loc | null = null;
    private sailing: Sailing | null = null;

    command(cmd: any): void {
        this.commands.push(cmd);
    }

    // Player.defaultOp: op1 on a loc with no script. True when it was the boat.
    tap(player: Player, loc: Loc): boolean {
        if (LocType.get(loc.type).debugname !== 'wm_boat') return false;
        if (!isClientConnected(player) || this.sailing) return true;
        if (player.level !== 0) return true;
        World.removeLoc(loc, 0);
        if (this.boat === loc) this.boat = null;
        this.sailing = { player, x: loc.x, z: loc.z, angle: loc.angle };
        player.clearWaypoints();
        player.teleJump(loc.x, loc.z, 0);
        this.onReply?.({ kind: 'board', x: loc.x, z: loc.z, angle: loc.angle });
        return true;
    }

    tick(): void {
        if (!this.boat && !this.sailing && World.currentTick > 1) this.moor(MOOR.x, MOOR.z, MOOR.angle);
        const cmds = this.commands;
        this.commands = [];
        for (const cmd of cmds) this.run(cmd);
        const s = this.sailing;
        if (s && (!s.player.isActive || !isClientConnected(s.player))) {
            // the character was switched or logged out at sea: leave the boat where it was and put them ashore
            this.sailing = null;
            this.moor(s.x, s.z, s.angle);
            if (s.player.isActive) this.ashore(s.player);
        }
        if (World.currentTick % 5 === 0) {
            for (const p of World.players) {
                if (p.isActive && p.level === 0 && p !== this.sailing?.player && water(p.x, p.z)) this.ashore(p);
            }
        }
    }

    private run(cmd: any): void {
        const s = this.sailing;
        if (!cmd || typeof cmd !== 'object' || !s) return;
        const x = cmd.x | 0;
        const z = cmd.z | 0;
        if (cmd.type === 'pos') {
            if ((x === s.player.x && z === s.player.z) || !isZoneAllocated(0, x, z)) return;
            s.x = x;
            s.z = z;
            s.player.clearWaypoints();
            s.player.teleJump(x, z, 0);
        } else if (cmd.type === 'land') {
            const bx = cmd.bx | 0;
            const bz = cmd.bz | 0;
            if (!standable(x, z) || !isZoneAllocated(0, bx, bz)) {
                this.onReply?.({ kind: 'stay', why: "You can't step off there." });
                return;
            }
            if (!Island.areaOpen(Island.areaAt(x, z))) {
                this.onReply?.({ kind: 'stay', why: "That part of the island isn't open yet." });
                return;
            }
            this.sailing = null;
            this.moor(bx, bz, cmd.angle & 3);
            s.player.clearWaypoints();
            s.player.teleJump(x, z, 0);
            this.onReply?.({ kind: 'off' });
        }
    }

    private moor(x: number, z: number, angle: number): void {
        const type = LocType.getId('wm_boat');
        if (type === -1) return;
        const loc = new Loc(0, x, z, 1, 1, EntityLifeCycle.DESPAWN, type, 10, angle);
        World.addLoc(loc, 1 << 30);
        this.boat = loc;
    }

    // the nearest tile a character can stand on
    private ashore(p: Player): void {
        for (let r = 1; r < 24; r++) {
            for (let dx = -r; dx <= r; dx++) {
                for (let dz = -r; dz <= r; dz++) {
                    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
                    if (standable(p.x + dx, p.z + dz) && Island.areaOpen(Island.areaAt(p.x + dx, p.z + dz))) {
                        p.teleJump(p.x + dx, p.z + dz, 0);
                        return;
                    }
                }
            }
        }
    }
}

const Boat = new BoatManager();
// op1 on a loc with no script: the boat first, then the crafting stations (Stations.ts, imported before this)
const stationTap = Player.onStationTap;
Player.onStationTap = (player, loc) => Boat.tap(player, loc) || (stationTap?.(player, loc) ?? false);
export default Boat;
