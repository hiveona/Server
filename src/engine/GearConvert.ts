// Retired gear (the "one of each" gear rework): each metal now has one sword, helm, body, legs and shield.
// Smithing and monster drops only give those, and this swaps any retired piece a save still holds (bag,
// worn, bank and storage chests, the party's shared bank) for the kept piece of the same metal and slot.
//
// The rules match data/src/scripts/drop tables (remapped the same way):
// - dagger, scimitar, longsword, 2h sword, mace, warhammer, battleaxe, spear -> the sword of that metal
// - med helm -> helm (full_helm), chainbody -> body (platebody), plateskirt -> legs (platelegs),
//   square shield -> shield (kiteshield)
// - black (drops only, not a smithing metal) -> steel; dragon -> rune; dragon shield halves -> rune shield
// Ranged and magic (one hood, body, legs and hands piece per tier; one bow per wood; arrows only):
// - darts, javelins, throwing knives and axes -> arrows of that metal; crossbow bolts -> bronze arrows
// - longbows -> the shortbow of the same wood
// - coif -> leather hood (leather_cowl); hard and studded leather -> leather body/chaps; gloves, boots -> vambraces
// - blue, red and black dragonhide -> green (dragon leather) pieces
import ObjType from '#/cache/config/ObjType.js';
import Player from '#/engine/entity/Player.js';
import { Inventory } from '#/engine/Inventory.js';

const METAL: Record<string, string> = { bronze: 'bronze', iron: 'iron', steel: 'steel', mithril: 'mithril', adamant: 'adamant', rune: 'rune', black: 'steel', dragon: 'rune' };
const WEAPON = /^(dagger|scimitar|longsword|2h_sword|mace|warhammer|battleaxe|spear)(_p)?$/;
const ARMOUR: Record<string, string> = { med_helm: 'full_helm', chainbody: 'platebody', plateskirt: 'platelegs', sq_shield: 'kiteshield' };
const KEPT = new Set(['sword', 'full_helm', 'platebody', 'platelegs', 'kiteshield', 'axe']);

const LEATHER: Record<string, string> = {
    coif: 'leather_cowl',
    hardleather_body: 'leather_armour',
    studded_body: 'leather_armour',
    studded_chaps: 'leather_chaps',
    leather_gloves: 'leather_vambraces',
    leather_boots: 'leather_vambraces',
    bolt: 'bronze_arrow',
    poison_bolt: 'bronze_arrow',
    adamnt_thrownaxe: 'adamant_arrow'
};

export function retiredGearTarget(name: string): string | null {
    if (LEATHER[name]) return LEATHER[name];
    const dhide = /^(?:blue|red|black)_(dragonhide_body|dragonhide_chaps|dragon_vambraces)$/.exec(name);
    if (dhide) return dhide[1];
    const longbow = /^(unstrung_)?(?:(\w+)_)?longbow$/.exec(name);
    if (longbow) return `${longbow[1] ?? ''}${longbow[2] ? longbow[2] + '_' : ''}shortbow`;
    const thrown = /^(bronze|iron|steel|black|mithril|adamant|rune)_(dart|javelin|knife|thrownaxe)(_p)?$/.exec(name);
    if (thrown) return `${METAL[thrown[1]]}_arrow`;
    if (name === 'dragonshield_a' || name === 'dragonshield_b') return 'rune_kiteshield';
    if (name === 'adamnt_warhammer') return 'adamant_sword'; // the 2004 name has a typo
    const m = /^(bronze|iron|steel|mithril|adamant|rune|black|dragon)_(\w+)$/.exec(name);
    if (!m) return null;
    const metal = METAL[m[1]];
    const rest = m[2];
    let kept: string;
    if (WEAPON.test(rest)) kept = 'sword';
    else if (ARMOUR[rest]) kept = ARMOUR[rest];
    else if (KEPT.has(rest) && metal !== m[1]) kept = rest;
    else return null;
    const target = `${metal}_${kept}`;
    return target !== name ? target : null;
}

// obj id -> kept obj id (noted items map to the kept item's note), built once
let table: Map<number, number> | null = null;
function lookup(): Map<number, number> {
    if (table) return table;
    table = new Map();
    for (let id = 0; id < ObjType.configs.length; id++) {
        const type = ObjType.get(id);
        if (!type?.debugname || type.certtemplate !== -1) continue;
        const name = retiredGearTarget(type.debugname);
        const to = name ? ObjType.getId(name) : -1;
        if (to === -1) continue;
        table.set(id, to);
        const toNote = ObjType.get(to).certlink;
        if (type.certlink !== -1 && toNote !== -1) table.set(type.certlink, toNote);
    }
    return table;
}

// swap retired gear in every inventory the player has; returns how many items changed
export function convertRetiredGear(player: Player): number {
    const map = lookup();
    let changed = 0;
    for (const inv of player.invs.values()) {
        for (let slot = 0; slot < inv.capacity; slot++) {
            const item = inv.get(slot);
            const to = item ? map.get(item.id) : undefined;
            if (!item || to === undefined) continue;
            const stacks = inv.stackType === Inventory.ALWAYS_STACK || ObjType.get(to).stackable;
            const at = stacks ? inv.getItemIndex(to) : -1;
            if (at !== -1 && at !== slot) {
                inv.delete(slot);
                inv.set(at, { id: to, count: Math.min(0x7fffffff, inv.get(at)!.count + item.count) });
            } else {
                inv.set(slot, { id: to, count: item.count });
            }
            changed += item.count;
        }
    }
    return changed;
}
