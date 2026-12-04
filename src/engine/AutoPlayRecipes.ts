// What auto-play knows about making things: cooking on a range, smelting at a furnace, smithing at an
// anvil and fletching with a knife (part of Crafting now). Read from the game's own tables, so the levels,
// ingredients and products are always the ones the skill scripts use.
import CategoryType from '#/cache/config/CategoryType.js';
import DbRowType from '#/cache/config/DbRowType.js';
import DbTableType from '#/cache/config/DbTableType.js';
import LocType from '#/cache/config/LocType.js';
import ObjType from '#/cache/config/ObjType.js';
import { ParamHelper } from '#/cache/config/ParamHelper.js';
import ParamType from '#/cache/config/ParamType.js';
import StructType from '#/cache/config/StructType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

export type MakeSkill = 'Cooking' | 'Smithing' | 'Crafting' | 'Magic';
export type Station = 'range' | 'furnace' | 'anvil' | 'spring';

// what to answer when the game asks what to make
export type Choice = { resume?: number; smith?: number } | null;

export type Recipe = {
    id: string;
    skill: MakeSkill;
    name: string; // "Cook shrimps", "Smelt bronze bars", "Smith bronze", "Fletch oak logs"
    stat: number; // the stat the game checks
    hudStat: number; // the skill it shows up as
    level: number;
    station: Station | null; // null: made in the bag (knife on logs)
    use: number; // the item used on the station, or the tool used on `on`
    on: number; // item-on-item: the item the tool is used on, else -1
    inputs: { obj: number; count: number }[]; // used up by one action
    tool: number; // kept in the bag (hammer, knife), or -1
    choose: ((level: number, carried: (obj: number) => number) => Choice) | null;
    products: number[];
    what: string; // "raw shrimps", for messages
};

let recipes: Recipe[] | null = null;

const obj = (name: string) => ObjType.getId(name);
const lowerName = (id: number) => (ObjType.get(id).name ?? 'item').toLowerCase();

function column(table: number, name: string): number {
    return DbTableType.get(table)?.columnNames.indexOf(name) ?? -1;
}

function field(row: DbRowType, col: number): (number | string)[] {
    return col === -1 ? [] : (row.columnValues[col] ?? []);
}

export function plural(n: string): string {
    const IRREGULAR: Record<string, string> = { man: 'men', woman: 'women', wolf: 'wolves', tuna: 'tuna', trout: 'trout', pike: 'pike', salmon: 'salmon', swordfish: 'swordfish', shrimps: 'shrimps', anchovies: 'anchovies', meat: 'meat' };
    const lower = n.toLowerCase();
    const last = lower.split(' ').pop()!;
    const head = lower.slice(0, lower.length - last.length);
    if (IRREGULAR[last]) return head + IRREGULAR[last];
    if (/s$/.test(last)) return lower;
    if (/(sh|ch|x)$/.test(last)) return `${lower}es`;
    if (/[^aeiou]y$/.test(last)) return `${lower.slice(0, -1)}ies`;
    return `${lower}s`;
}

// which locs count as each station
export function isStation(station: Station, type: LocType): boolean {
    // cooking: a range, or a camp fire (the wild island has fires at its camps and no ranges)
    if (station === 'range') return type.category !== -1 && (type.category === CategoryType.getId('cooking_oven') || type.category === CategoryType.getId('cooking_fire'));
    if (station === 'furnace') return type.category !== -1 && type.category === CategoryType.getId('smithing_furnace');
    if (station === 'spring') return type.name === 'Frost spring';
    return type.name === 'Anvil';
}

// how a station is named in the bot's messages
export function stationName(station: Station): string {
    return station === 'spring' ? 'Frost spring' : station === 'range' ? 'cooking fire' : station;
}

export function allRecipes(foods: number[]): Recipe[] {
    if (recipes) return recipes;
    const list: Recipe[] = [];

    // cooking: what you can catch or get from monsters, one at a time on a range
    const cooking = DbTableType.getId('cooking_generic');
    if (cooking !== -1) {
        const cCooked = column(cooking, 'cooked');
        const cRaw = column(cooking, 'uncooked');
        const cBurnt = column(cooking, 'burnt');
        const cLevel = column(cooking, 'levelrequired');
        const cNoRange = column(cooking, 'cantcookmessage_range');
        const cNoFire = column(cooking, 'cantcookmessage_fire');
        const cooks = new Set([...foods, obj('raw_beef'), obj('raw_chicken')].filter(o => o !== -1));
        const names = new Set<string>();
        for (const row of DbRowType.getInTable(cooking)) {
            const raw = field(row, cRaw)[0] as number;
            const cooked = field(row, cCooked)[0] as number;
            if (raw === undefined || cooked === undefined || !cooks.has(raw)) continue;
            // only food that cooks on both a range and a fire, so the nearest of either will do
            if (String(field(row, cNoRange)[0] ?? '').length > 0 || String(field(row, cNoFire)[0] ?? '').length > 0) continue;
            const name = `Cook ${plural((ObjType.get(cooked).name ?? 'food').replace(/^cooked /i, ''))}`;
            if (names.has(name)) continue;
            names.add(name);
            const burnt = field(row, cBurnt)[0] as number | undefined;
            list.push({
                id: `Cooking:${ObjType.get(raw).debugname}`,
                skill: 'Cooking',
                name,
                stat: PlayerStat.COOKING,
                hudStat: PlayerStat.COOKING,
                level: Math.max(1, (field(row, cLevel)[0] as number) ?? 1),
                station: 'range',
                use: raw,
                on: -1,
                inputs: [{ obj: raw, count: 1 }],
                tool: -1,
                choose: null,
                products: [cooked, ...(burnt !== undefined ? [burnt] : [])],
                what: lowerName(raw)
            });
        }
    }

    // smelting: the main ore on the furnace makes one bar
    const smeltParam = ParamType.getId('smelting_struct');
    const p = (name: string) => ParamType.getId(name);
    for (const bar of ['bronze_bar', 'iron_bar', 'silver_bar', 'steel_bar', 'gold_bar', 'mithril_bar', 'adamantite_bar', 'runite_bar']) {
        const id = obj(bar);
        if (id === -1 || smeltParam === -1) continue;
        const structId = ParamHelper.getIntParam(smeltParam, ObjType.get(id), -1);
        if (structId === -1) continue;
        const st = StructType.get(structId);
        const ore = ParamHelper.getIntParam(p('ingredient'), st, -1);
        if (ore === -1) continue;
        const inputs = [{ obj: ore, count: Math.max(1, ParamHelper.getIntParam(p('bar_count'), st, 1)) }];
        const second = ParamHelper.getIntParam(p('ingredient_secondary'), st, -1);
        if (second !== -1) inputs.push({ obj: second, count: Math.max(1, ParamHelper.getIntParam(p('ingredient_secondary_count'), st, 1)) });
        const metal = bar.replace(/_bar$/, '').replace('adamantite', 'adamant').replace('runite', 'rune');
        list.push({
            id: `Smelt:${bar}`,
            skill: 'Smithing',
            name: `Smelt ${metal} bars`,
            stat: PlayerStat.SMITHING,
            hudStat: PlayerStat.SMITHING,
            level: Math.max(1, ParamHelper.getIntParam(p('levelrequired'), st, 1)),
            station: 'furnace',
            use: ore,
            on: -1,
            inputs,
            tool: -1,
            choose: null,
            products: [id],
            what: inputs.map(i => lowerName(i.obj)).join(' and ')
        });
    }

    // smithing: a bar on the anvil opens the smithing window; pick the best thing you can make, 10 at a time
    const smithing = DbTableType.getId('smithing');
    const hammer = obj('hammer');
    if (smithing !== -1 && hammer !== -1) {
        const cIf = column(smithing, 'ifproduct');
        const cLevel = column(smithing, 'levelrequired');
        const cBar = column(smithing, 'bar');
        const cBars = column(smithing, 'bar_amount');
        const byBar = new Map<number, { ifproduct: number; level: number; bars: number }[]>();
        for (const row of DbRowType.getInTable(smithing)) {
            const ifproduct = field(row, cIf)[0] as number;
            const bar = field(row, cBar)[0] as number;
            if (ifproduct === undefined || bar === undefined) continue;
            // quest-only or members-only odds and ends
            if (/dart|wire|nail|stud|bowl/i.test(ObjType.get(ifproduct).debugname ?? '')) continue;
            if (!byBar.has(bar)) byBar.set(bar, []);
            byBar.get(bar)!.push({ ifproduct, level: (field(row, cLevel)[0] as number) ?? 1, bars: (field(row, cBars)[0] as number) ?? 1 });
        }
        for (const [bar, items] of byBar) {
            items.sort((a, b) => b.level - a.level || b.bars - a.bars);
            const metal = lowerName(bar).replace(/ bar$/, '');
            list.push({
                id: `Smith:${ObjType.get(bar).debugname}`,
                skill: 'Smithing',
                name: `Smith ${metal}`,
                stat: PlayerStat.SMITHING,
                hudStat: PlayerStat.SMITHING,
                level: Math.min(...items.map(i => i.level)),
                station: 'anvil',
                use: bar,
                on: -1,
                inputs: [{ obj: bar, count: 1 }],
                tool: hammer,
                choose: (level, carried) => {
                    const have = carried(bar);
                    const best = items.find(i => i.level <= level && i.bars <= have);
                    return best ? { smith: best.ifproduct } : null;
                },
                products: items.map(i => i.ifproduct),
                what: `${metal} bars`
            });
        }
    }

    // fletching (part of Crafting): a knife on logs makes the best bow you can, or arrow shafts
    const bows = DbTableType.getId('fletch_bow_table');
    const knife = obj('knife');
    if (bows !== -1 && knife !== -1) {
        const cLog = column(bows, 'log');
        const cShafts = column(bows, 'shafts');
        const cShort = column(bows, 'shortbow');
        const cLong = column(bows, 'longbow');
        for (const row of DbRowType.getInTable(bows)) {
            const log = field(row, cLog)[0] as number;
            if (log === undefined) continue;
            const shafts = (field(row, cShafts)[0] as number) ?? 0;
            const [shortBow, shortLevel] = field(row, cShort) as number[];
            const [longBow, longLevel] = field(row, cLong) as number[];
            if (shortBow === undefined || longBow === undefined) continue;
            const level = shafts > 0 ? 1 : shortLevel;
            list.push({
                id: `Fletch:${ObjType.get(log).debugname}`,
                skill: 'Crafting',
                name: `Fletch ${lowerName(log)}`,
                stat: PlayerStat.FLETCHING,
                hudStat: PlayerStat.CRAFTING,
                level,
                station: null,
                use: knife,
                on: log,
                inputs: [{ obj: log, count: 1 }],
                tool: knife,
                // the question has arrow shafts first when the logs can make them
                choose: lvl => {
                    const off = shafts > 0 ? 1 : 0;
                    if (lvl >= longLevel) return { resume: off + 1 };
                    if (lvl >= shortLevel) return { resume: off };
                    return shafts > 0 ? { resume: 0 } : null;
                },
                products: [obj('arrow_shaft'), shortBow, longBow].filter(o => o !== -1),
                what: lowerName(log)
            });
        }
    }

    // Magic: the four runestones (skill_magic/scripts/runestones.rs2). Each action does the whole bagful.
    const plain = obj('wm_rune_plain');
    const essence = obj('blankrune');
    const chisel = obj('chisel');
    if (plain !== -1 && essence !== -1 && chisel !== -1) {
        const stone = (id: string, name: string, stat: number, level: number, station: Station | null, use: number, on: number, inputs: number[], tool: number, product: string, what: string) => {
            const made = obj(product);
            if (made === -1 || inputs.some(i => i === -1)) return;
            list.push({ id: `Runestones:${id}`, skill: 'Magic', name, stat, hudStat: PlayerStat.MAGIC, level, station, use, on, inputs: inputs.map(o => ({ obj: o, count: 1 })), tool, choose: null, products: [made], what });
        };
        stone('plain', 'Carve plain runestones', PlayerStat.CRAFTING, 1, null, chisel, essence, [essence], chisel, 'wm_rune_plain', 'rune essence');
        stone('frost', 'Soak frost runestones', PlayerStat.MAGIC, 25, 'spring', plain, -1, [plain, obj('wm_frost_scale')], -1, 'wm_rune_frost', 'plain runestones and frost scales');
        stone('ember', 'Fire ember runestones', PlayerStat.MAGIC, 40, 'furnace', plain, -1, [plain, obj('coal')], -1, 'wm_rune_ember', 'plain runestones and coal');
        stone('verdant', 'Grow verdant runestones', PlayerStat.MAGIC, 55, null, plain, obj('wm_manaleaf'), [plain, obj('wm_manaleaf')], -1, 'wm_rune_verdant', 'plain runestones and manaleaf');
    }

    recipes = list;
    return list;
}
