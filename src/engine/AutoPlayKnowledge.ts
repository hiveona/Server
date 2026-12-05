// What auto-play knows about the game: which trees, rocks and fishing spots train which skill at
// which level, and which tools and bait they need.
// Trees and rocks come straight from the game's own skill tables, so new content is picked up
// automatically; fishing spots are listed by hand from the fishing scripts.
import CategoryType from '#/cache/config/CategoryType.js';
import DbRowType from '#/cache/config/DbRowType.js';
import DbTableType from '#/cache/config/DbTableType.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

export type GoalSkill = 'Woodcutting' | 'Mining' | 'Fishing';

export const SKILL_STAT: Record<GoalSkill, number> = {
    Woodcutting: PlayerStat.WOODCUTTING,
    Mining: PlayerStat.MINING,
    Fishing: PlayerStat.FISHING
};

// a tool the task needs; the first usable one in the list is the best.
// bare: the task also works by hand (slower), so the tool is an upgrade, not a must
export type ToolNeed = { name: string; options: { obj: number; level: number }[]; bare?: boolean };

export type Activity = {
    skill: GoalSkill;
    name: string; // "Oak", "Iron rocks", "Fishing spot (Lure)"
    kind: 'loc' | 'npc';
    types: number[]; // loc or npc type ids
    op: number; // 1-based
    opName: string;
    level: number;
    products: number[];
    tool: ToolNeed;
    bait: number; // obj id or -1
};

const obj = (name: string) => ObjType.getId(name);
const opts = (list: [string, number][]) => list.map(([name, level]) => ({ obj: obj(name), level })).filter(o => o.obj !== -1);

let activities: Activity[] | null = null;

function column(table: number, name: string, fallback: number): number {
    const names = DbTableType.get(table)?.columnNames ?? [];
    const i = names.indexOf(name);
    return i === -1 ? fallback : i;
}

function values(row: DbRowType, col: number): (number | string)[] {
    return row.columnValues[col] ?? [];
}

export function allActivities(): Activity[] {
    if (activities) return activities;
    const list: Activity[] = [];

    // axes have no woodcutting level in this era; any axe works, better ones cut faster
    const axes: ToolNeed = {
        name: 'an axe',
        bare: true,
        options: opts([
            ['rune_axe', 1],
            ['adamant_axe', 1],
            ['mithril_axe', 1],
            ['black_axe', 1],
            ['steel_axe', 1],
            ['iron_axe', 1],
            ['bronze_axe', 1]
        ])
    };
    const picks: ToolNeed = {
        name: 'a pickaxe',
        bare: true,
        options: opts([
            ['rune_pickaxe', 41],
            ['adamant_pickaxe', 31],
            ['mithril_pickaxe', 21],
            ['steel_pickaxe', 6],
            ['iron_pickaxe', 1],
            ['bronze_pickaxe', 1]
        ])
    };

    const trees = DbTableType.getId('woodcutting_trees');
    if (trees !== -1) {
        const cLevel = column(trees, 'levelrequired', 0);
        const cTree = column(trees, 'tree', 1);
        const cProduct = column(trees, 'product', 3);
        for (const row of DbRowType.getInTable(trees)) {
            const types = values(row, cTree) as number[];
            const product = (values(row, cProduct)[0] as number) ?? -1;
            if (!types.length || product === -1) continue;
            // name it after the product: "Logs" trees are plain trees, "Oak logs" come from oaks
            const productName = ObjType.get(product).name ?? '';
            if (!/logs$/i.test(productName)) continue; // skips charcoal from burnt trees
            const name = productName.toLowerCase() === 'logs' ? 'Tree' : productName.replace(/ logs$/i, '');
            list.push({ skill: 'Woodcutting', name, kind: 'loc', types, op: 1, opName: 'Chop down', level: Math.max(1, (values(row, cLevel)[0] as number) ?? 1), products: [product], tool: axes, bait: -1 });
        }
    }

    const mining = DbTableType.getId('mining_table');
    if (mining !== -1) {
        const cRock = column(mining, 'rock', 0);
        const cOre = column(mining, 'ore_name', 1);
        const cOutput = column(mining, 'rock_output', 2);
        const cLevel = column(mining, 'rock_level', 3);
        for (const row of DbRowType.getInTable(mining)) {
            const types = values(row, cRock) as number[];
            const product = (values(row, cOutput)[0] as number) ?? -1;
            const ore = String(values(row, cOre)[0] ?? '');
            if (!types.length || product === -1 || !ore || /rune stones|essence/i.test(ore)) continue;
            // only rocks you can mine with the "Mine" option
            if (!types.some(t => LocType.get(t).op?.[0] === 'Mine')) continue;
            const name = `${ore.charAt(0).toUpperCase()}${ore.slice(1)} rocks`;
            list.push({ skill: 'Mining', name, kind: 'loc', types, op: 1, opName: 'Mine', level: Math.max(1, (values(row, cLevel)[0] as number) ?? 1), products: [product], tool: picks, bait: -1 });
        }
    }

    // fishing spots (see data/src/scripts/skill_fishing/scripts/fishing_spots)
    // the fishing scripts work on npc categories (saltfish, freshfish, rarefish), so every spot in a category counts
    const byCategory = new Map<number, number[]>();
    for (let id = 0; id < NpcType.count; id++) {
        const c = NpcType.get(id).category;
        if (c === -1) continue;
        if (!byCategory.has(c)) byCategory.set(c, []);
        byCategory.get(c)!.push(id);
    }
    const spot = (category: string, op: number, opName: string, level: number, tool: string, toolName: string, bait: string | null, products: string[], bare = false) => {
        const ids = byCategory.get(CategoryType.getId(category)) ?? [];
        const t = opts([[tool, level]]);
        if (!ids.length || !t.length) return;
        list.push({
            skill: 'Fishing',
            name: `Fishing spot (${opName})`,
            kind: 'npc',
            types: ids,
            op,
            opName,
            level,
            products: products.map(obj).filter(o => o !== -1),
            tool: { name: toolName, options: t, bare },
            bait: bait ? obj(bait) : -1
        });
    };
    spot('saltfish', 1, 'Net', 1, 'net', 'a small fishing net', null, ['raw_shrimp', 'raw_anchovies'], true); // by hand without a net
    spot('saltfish', 3, 'Bait', 5, 'fishing_rod', 'a fishing rod', 'fishing_bait', ['raw_sardine', 'raw_herring']);
    spot('freshfish', 1, 'Lure', 20, 'fly_fishing_rod', 'a fly fishing rod', 'feather', ['raw_trout', 'raw_salmon']);
    spot('freshfish', 3, 'Bait', 25, 'fishing_rod', 'a fishing rod', 'fishing_bait', ['raw_pike']);
    spot('rarefish', 3, 'Harpoon', 35, 'harpoon', 'a harpoon', null, ['raw_tuna', 'raw_swordfish']);
    spot('rarefish', 1, 'Cage', 40, 'lobster_pot', 'a lobster pot', null, ['raw_lobster']);

    activities = list;
    return list;
}

// things a goal can ask to collect, per skill
export function collectables(skill: GoalSkill): { obj: number; name: string; level: number }[] {
    const seen = new Map<number, { obj: number; name: string; level: number }>();
    for (const a of allActivities()) {
        if (a.skill !== skill) continue;
        for (const p of a.products) {
            const old = seen.get(p);
            if (!old || a.level < old.level) seen.set(p, { obj: p, name: ObjType.get(p).name ?? 'item', level: a.level });
        }
    }
    return [...seen.values()].sort((a, b) => a.level - b.level);
}
