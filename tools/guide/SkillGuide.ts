// The skill guide: for each skill, everything it unlocks by level, read from the game's own content
// (data/src/scripts configs and the skill scripts), so it always matches what the skills really do.
// web/build.ts writes it to dist/web/skillguide.json; the Skills sheet in web/hud.js shows it.
//
//   npx tsx tools/guide/SkillGuide.ts      prints a summary of what each skill lists
//
// Experience in the configs is in tenths (like stat_advance); the guide stores real xp.

import fs from 'fs';
import path from 'path';

const SCRIPTS = 'data/src/scripts';

// the stat slots the HUD shows (src/engine/entity/PlayerStat.ts)
const STAT = { melee: 0, defence: 1, ranged: 4, magic: 6, cooking: 7, woodcutting: 8, fishing: 10, crafting: 12, smithing: 13, mining: 14, farming: 19 } as const;
// skills merged into others (skill overhaul): their xp and level checks count for the skill that absorbed them
const STAT_NAMES: Record<string, number> = { ...STAT, attack: 0, strength: 0, hitpoints: 1, fletching: 12, herblore: 7, runecraft: 6 };

// where to find a row's spot on the map: loc names, an npc category, or a station
export type Find = { loc: string[] } | { npc: string } | { station: 'furnace' | 'anvil' | 'range' | 'spring' } | { locName: string };

export type GuideRow = {
    name: string;
    level: number;
    xp: number; // per action, 0 when it gives none (gear you can wear)
    obj: number; // icon
    count?: number; // made per action, when more than 1
    uses?: [number, number][]; // [obj, count] used up per action
    tools?: number[]; // kept in the bag
    stat?: number; // when another skill's level is checked (Bolt: Magic, plain runestones: Crafting...)
    note?: string;
    find?: Find;
};
export type GuideTab = { name: string; rows: GuideRow[] };
export type SkillGuide = { skills: Record<number, GuideTab[]>; names: Record<number, string> };

type Block = { name: string; keys: Map<string, string[][]>; file: string };

// ---- reading configs: "[name]" then "key=value" lines; repeated keys are kept in order
function readBlocks(file: string): Block[] {
    const blocks: Block[] = [];
    let cur: Block | null = null;
    for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
        const line = raw.trim();
        if (!line || line.startsWith('//')) continue;
        const head = /^\[([^\]]+)\]$/.exec(line);
        if (head) {
            cur = { name: head[1], keys: new Map(), file };
            blocks.push(cur);
            continue;
        }
        const eq = line.indexOf('=');
        if (!cur || eq === -1) continue;
        const key = line.slice(0, eq);
        const value = line.slice(eq + 1);
        if (!cur.keys.has(key)) cur.keys.set(key, []);
        cur.keys.get(key)!.push([value]);
    }
    return blocks;
}

function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === '_test' || e.name.startsWith('removed.')) continue; // removed.*: empty stubs of cut 2004 configs
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else out.push(p);
    }
    return out;
}

class Content {
    files = walk(SCRIPTS);
    objIds = new Map<string, number>();
    objs = new Map<string, Block>(); // only objs that are really in the game (not the removed 2004 stubs)
    npcs = new Map<string, Block>();
    locs = new Map<string, Block>();
    invs = new Map<string, Block>();
    structs = new Map<string, Block>();
    enums = new Map<string, Map<string, string>>();
    rows = new Map<string, Block[]>(); // dbrows by table
    scripts: { file: string; text: string }[] = [];

    constructor() {
        for (const line of fs.readFileSync('data/src/pack/obj.pack', 'utf8').split('\n')) {
            const eq = line.indexOf('=');
            if (eq > 0) this.objIds.set(line.slice(eq + 1).trim(), Number(line.slice(0, eq)));
        }
        for (const f of this.files) {
            if (f.endsWith('.obj')) for (const b of readBlocks(f)) this.objs.set(b.name, b);
            else if (f.endsWith('.npc')) for (const b of readBlocks(f)) this.npcs.set(b.name, b);
            else if (f.endsWith('.loc')) for (const b of readBlocks(f)) this.locs.set(b.name, b);
            else if (f.endsWith('.inv')) for (const b of readBlocks(f)) this.invs.set(b.name, b);
            else if (f.endsWith('.struct')) for (const b of readBlocks(f)) this.structs.set(b.name, b);
            else if (f.endsWith('.dbrow'))
                for (const b of readBlocks(f)) {
                    const t = this.one(b, 'table');
                    if (!t) continue;
                    if (!this.rows.has(t)) this.rows.set(t, []);
                    this.rows.get(t)!.push(b);
                }
            else if (f.endsWith('.enum'))
                for (const b of readBlocks(f)) {
                    const m = new Map<string, string>();
                    for (const [v] of b.keys.get('val') ?? []) {
                        const c = v.indexOf(',');
                        m.set(v.slice(0, c), v.slice(c + 1));
                    }
                    this.enums.set(b.name, m);
                }
            else if (f.endsWith('.rs2')) this.scripts.push({ file: f, text: fs.readFileSync(f, 'utf8') });
        }
    }

    one(b: Block | undefined, key: string): string | undefined {
        return b?.keys.get(key)?.[0]?.[0];
    }

    // dbrow "data=column,a,b,c" values, every line of that column
    data(b: Block, col: string): string[][] {
        return (b.keys.get('data') ?? [])
            .map(([v]) => v.split(','))
            .filter(v => v[0] === col)
            .map(v => v.slice(1));
    }
    datum(b: Block, col: string, i = 0): string | undefined {
        const v = this.data(b, col)[0]?.[i];
        return v === undefined || v === 'null' ? undefined : v;
    }

    params(b: Block | undefined): Map<string, string> {
        const m = new Map<string, string>();
        for (const [v] of b?.keys.get('param') ?? []) {
            const c = v.indexOf(',');
            m.set(v.slice(0, c), v.slice(c + 1));
        }
        return m;
    }

    real(name: string | undefined): boolean {
        return !!name && this.objs.has(name) && this.objIds.has(name);
    }
    id(name: string): number {
        return this.objIds.get(name) ?? -1;
    }
    objName(name: string): string {
        return this.one(this.objs.get(name), 'name') ?? name.replace(/_/g, ' ');
    }
    members(name: string): boolean {
        return this.one(this.objs.get(name), 'members') === 'yes';
    }
}

// what is really on the island: the locs and npcs in its map squares (plus the rare spots that come and go)
class Island {
    locIds = new Map<number, string>();
    npcIds = new Map<number, string>();
    placedLoc = new Set<string>();
    placedNpc = new Set<string>();
    swaps: [number, number][] = []; // things a trader turns into others, found by obtainable()

    constructor(private c: Content) {
        const pack = (file: string, into: Map<number, string>) => {
            for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
                const eq = line.indexOf('=');
                if (eq > 0) into.set(Number(line.slice(0, eq)), line.slice(eq + 1).trim());
            }
        };
        pack('data/src/pack/loc.pack', this.locIds);
        pack('data/src/pack/npc.pack', this.npcIds);
        for (const f of fs.readdirSync('data/src/maps')) {
            const m = /^m(\d+)_(\d+)\.jm2$/.exec(f);
            if (!m || Number(m[1]) < 20 || Number(m[1]) > 25 || Number(m[2]) < 30 || Number(m[2]) > 35) continue;
            let section = '';
            for (const line of fs.readFileSync(path.join('data/src/maps', f), 'utf8').split('\n')) {
                if (line.startsWith('====')) {
                    section = line;
                    continue;
                }
                const id = /: (\d+)/.exec(line)?.[1];
                if (id === undefined) continue;
                if (section.includes('LOC')) this.placedLoc.add(this.locIds.get(Number(id)) ?? '');
                else if (section.includes('NPC')) this.placedNpc.add(this.npcIds.get(Number(id)) ?? '');
            }
        }
        const rare = fs.existsSync('src/engine/RareSpots.ts') ? fs.readFileSync('src/engine/RareSpots.ts', 'utf8') : '';
        for (const m of rare.matchAll(/loc: '(\w+)'/g)) this.placedLoc.add(m[1]);
    }

    placedLocs(names: string[]): string[] {
        return names.filter(n => this.placedLoc.has(n));
    }

    present(find: Find | undefined): boolean {
        if (!find) return false;
        if ('loc' in find) return find.loc.length > 0;
        if ('npc' in find) return [...this.placedNpc].some(n => this.c.one(this.c.npcs.get(n), 'category') === find.npc);
        if ('locName' in find) return [...this.placedLoc].some(n => this.c.one(this.c.locs.get(n), 'name') === find.locName);
        return true;
    }

    // obj ids you can get without making them: shops of traders who live here, drops of monsters who live
    // here, and what the live scripts give out (not the leftover areas/quests/minigames)
    obtainable(): Set<number> {
        const c = this.c;
        const names = new Set<string>();
        const npcs = [...this.placedNpc].map(n => c.npcs.get(n)).filter((b): b is Block => !!b);
        for (const b of npcs) {
            const shop = c.invs.get(c.params(b).get('owned_shop') ?? '');
            for (const [v] of shop?.keys.get('stock1') ? [...shop.keys].filter(([k]) => k.startsWith('stock')).flatMap(([, v]) => v) : []) names.add(v.split(',')[0]);
        }
        const subjects = new Set([...npcs.map(b => b.name), ...npcs.map(b => '_' + c.one(b, 'category'))]);
        // leftover 2004 scripts (areas, quests, minigames) count only when they belong to someone or something
        // on the island, like the tanner; a monster's drop table counts when that monster lives here
        const locSubjects = new Set([...this.placedLoc, ...[...this.placedLoc].map(n => '_' + c.one(c.locs.get(n), 'category'))]);
        for (const s of c.scripts) {
            const drops = /drop tables[\\/]/.test(s.file);
            const blocks = s.text.split(/\n(?=\[)/);
            const subject = (b: string) => /^\[\w+,([^\]]+)\]/.exec(b)?.[1] ?? '';
            const leftover = /[\\/](areas|quests|minigames|macro events)[\\/]/.test(s.file);
            if (leftover && !blocks.some(b => subjects.has(subject(b)) || locSubjects.has(subject(b)))) continue;
            for (const block of blocks) {
                if (drops && !(subjects.has(subject(block)) || block.startsWith('[proc,'))) continue;
                for (const m of block.matchAll(/(?:inv_add|obj_add)\([^,]+, ([a-z_0-9]+)/g)) names.add(m[1]);
                // the tanner turns hides into leather: [hide, leather]
                for (const m of block.matchAll(/~tan_leather\((\w+), (\w+),/g)) this.swaps.push([c.id(m[1]), c.id(m[2])]);
            }
        }
        const ids = new Set<number>();
        for (const n of names) if (c.real(n)) ids.add(c.id(n));
        return ids;
    }
}

const xp = (tenths: string | number | undefined) => Math.round(Number(tenths ?? 0)) / 10;
const int = (v: string | undefined, fallback = 1) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? fallback : Number(v));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const byLevel = (a: GuideRow, b: GuideRow) => a.level - b.level || a.name.localeCompare(b.name);

export function buildSkillGuide(): SkillGuide {
    const c = new Content();
    const world = new Island(c);
    type Entry = { stat: number; tab: string; row: GuideRow; kind: 'gather' | 'make' | 'gear' };
    const entries: Entry[] = [];
    // gather: a tree, rock, spot or plot that is on the island; make: everything it uses can be had;
    // gear: the item itself can be had. Anything else is a 2004 leftover that Wenmoor has no way to reach.
    const add = (stat: number, tab: string, row: GuideRow | null, kind: Entry['kind'] = 'make') => {
        if (!row || row.obj === -1) return;
        if (row.uses?.some(([o]) => o === -1) || row.tools?.some(o => o === -1)) return;
        entries.push({ stat, tab, row, kind });
    };
    const uses = (...list: [string | undefined, number][]): [number, number][] => list.filter(([n]) => n).map(([n, k]) => [c.id(n!), k]);

    // ---- Woodcutting: woodcutting_trees
    for (const r of c.rows.get('woodcutting_trees') ?? []) {
        const product = c.datum(r, 'product');
        if (!c.real(product) || !/logs$/i.test(c.objName(product!))) continue;
        const trees = world.placedLocs(c.data(r, 'tree').map(v => v[0]));
        const names = [...new Set(trees.map(t => c.one(c.locs.get(t), 'name') ?? 'Tree'))];
        add(
            STAT.woodcutting,
            'Trees',
            {
                name: names.length === 1 && !/^(tree|dead tree)$/i.test(names[0]) ? names[0] : c.objName(product!),
                level: Math.max(1, int(c.datum(r, 'levelrequired'))),
                xp: xp(c.datum(r, 'productexp')),
                obj: c.id(product!),
                note: names.length > 1 ? `From ${names.slice(0, 3).join(', ').toLowerCase()}` : undefined,
                find: { loc: trees }
            },
            'gather'
        );
    }

    // ---- Mining: mining_table
    for (const r of c.rows.get('mining_table') ?? []) {
        const product = c.datum(r, 'rock_output');
        if (!c.real(product)) continue;
        const ore = c.datum(r, 'ore_name') ?? c.objName(product!);
        add(
            STAT.mining,
            'Rocks',
            {
                name: /rune stones/i.test(ore) ? 'Rune essence' : c.objName(product!),
                level: int(c.datum(r, 'rock_level')),
                xp: xp(c.datum(r, 'rock_exp')),
                obj: c.id(product!),
                find: { loc: world.placedLocs(c.data(r, 'rock').map(v => v[0])) }
            },
            'gather'
        );
    }

    // ---- Fishing: the spot scripts (skill_fishing/scripts/fishing_spots): ~fish_roll(fish, second fish, tool, bait)
    // inside a label that checks "stat(fishing) < level"; the second fish needs the level in "stat(fishing) >= level"
    for (const s of c.scripts.filter(x => /fishing_spots[\\/](saltfish|freshfish|rarefish|memberfish)\.rs2$/.test(x.file))) {
        const category = path.basename(s.file, '.rs2');
        for (const label of s.text.split(/\n(?=\[label,)/)) {
            if (!/^\[label,/.test(label)) continue;
            const base = int(/stat\(fishing\) < (\d+)/.exec(label)?.[1]);
            for (const m of label.matchAll(/(?:stat\(fishing\) >= (\d+)\)\s*\{\s*)?~fish_roll\((\w+), (\w+), (\w+), (\w+)\)/g)) {
                const [, second, fish1, fish2, tool, bait] = m;
                const fishes: [string, number][] = [[fish1, base]];
                if (fish2 !== 'null' && second) fishes.push([fish2, int(second)]);
                for (const [fish, level] of fishes) {
                    if (!c.real(fish)) continue;
                    const st = c.structs.get(c.params(c.objs.get(fish)).get('fishing_struct') ?? '');
                    add(
                        STAT.fishing,
                        'Fish',
                        {
                            name: cap(c.objName(fish).replace(/^Raw /i, '')),
                            level,
                            xp: xp(c.params(st).get('productexp')),
                            obj: c.id(fish),
                            uses: bait !== 'null' ? uses([bait, 1]) : undefined,
                            tools: c.real(tool) ? [c.id(tool)] : undefined,
                            find: { npc: category }
                        },
                        'gather'
                    );
                }
            }
        }
    }

    // ---- Cooking: cooking_generic, and potions (Herblore is part of Cooking)
    for (const r of c.rows.get('cooking_generic') ?? []) {
        const raw = c.datum(r, 'uncooked');
        const cooked = c.datum(r, 'cooked');
        if (!c.real(raw) || !c.real(cooked) || /^burnt/i.test(c.objName(cooked!))) continue;
        const fireOnly = !!c.datum(r, 'cantcookmessage_range');
        add(STAT.cooking, 'Food', {
            name: c.objName(cooked!),
            level: int(c.datum(r, 'levelrequired')),
            xp: xp(c.datum(r, 'experience')),
            obj: c.id(cooked!),
            uses: uses([raw, 1]),
            note: fireOnly ? 'On a fire' : undefined,
            find: fireOnly ? undefined : { station: 'range' }
        });
    }
    for (const [name, st] of c.structs) {
        const p = c.params(st);
        const mixture = p.get('brew_potion_mixture');
        if (!mixture || !c.real(mixture) || !p.has('brew_potion_ingredient')) continue;
        const finished = p.has('brew_potion_exp');
        add(STAT.cooking, 'Potions', {
            name: finished ? c.objName(mixture) : `${c.objName(p.get('brew_potion_ingredient')!)} potion (unf)`,
            level: int(p.get('brew_potion_level')),
            xp: xp(p.get('brew_potion_exp')),
            obj: c.id(mixture),
            uses: uses([p.get('brew_potion_solvent'), 1], [p.get('brew_potion_ingredient'), 1]),
            note: name.startsWith('unf_') ? 'Herb in a vial of water' : undefined
        });
    }

    // herbs from the plots come out grimy: identifying one (Herblore, part of Cooking) gives the clean herb
    for (const s of c.scripts.filter(x => /identifying[\\/]identify\.rs2$/.test(x.file))) {
        for (const m of s.text.matchAll(/\[opheld1,(\w+)\]\s*~attempt_identify_herb\((\w+),/g)) {
            const [, grimy, herb] = m;
            if (!c.real(grimy) || !c.real(herb)) continue;
            const p = c.params(c.objs.get(herb));
            add(STAT.cooking, 'Herbs', { name: c.objName(herb), level: int(p.get('identified_herb_level'), 3), xp: xp(p.get('identified_herb_exp')), obj: c.id(herb), uses: uses([grimy, 1]), note: 'Identify a grimy herb' });
        }
    }

    // ---- Smithing: bars (smelting structs) and things made on the anvil (smithing dbrows)
    for (const [, st] of c.structs) {
        const p = c.params(st);
        const bar = p.get('product');
        if (!p.has('ingredient') || !p.has('bar_count') || !c.real(bar)) continue;
        add(STAT.smithing, 'Bars', {
            name: c.objName(bar!),
            level: int(p.get('levelrequired')),
            xp: xp(p.get('productexp')),
            obj: c.id(bar!),
            uses: uses([p.get('ingredient'), int(p.get('bar_count'))], [p.get('ingredient_secondary'), int(p.get('ingredient_secondary_count'))]),
            find: { station: 'furnace' }
        });
    }
    for (const r of c.rows.get('smithing') ?? []) {
        const product = c.datum(r, 'product') ?? c.datum(r, 'ifproduct');
        const bar = c.datum(r, 'bar');
        if (!c.real(product) || !c.real(bar)) continue;
        if (/dart|wire|nail|stud|bowl/i.test(product!)) continue; // quest odds and ends (auto-play skips them too)
        const bars = int(c.datum(r, 'bar_amount'));
        const perBar = c.params(c.structs.get(c.params(c.objs.get(bar!)).get('smithing_anvil_struct') ?? '')).get('xpperbar');
        const kind = c.one(c.objs.get(product!), 'wearpos');
        const tab = /axe$|pickaxe/.test(product!) && !/battleaxe/.test(product!) ? 'Tools' : kind === 'righthand' ? 'Weapons' : kind ? 'Armour' : 'Other';
        add(STAT.smithing, tab, {
            name: c.objName(product!),
            level: int(c.datum(r, 'levelrequired')),
            xp: xp(int(perBar, 0) * bars),
            obj: c.id(product!),
            count: int(c.datum(r, 'product_amount')) > 1 ? int(c.datum(r, 'product_amount')) : undefined,
            uses: uses([bar, bars]),
            tools: c.real('hammer') ? [c.id('hammer')] : undefined,
            find: { station: 'anvil' }
        });
    }

    // ---- Crafting: fletching (part of Crafting), gems, jewellery, leather and the small crafts
    for (const r of c.rows.get('fletch_bow_table') ?? []) {
        const log = c.datum(r, 'log');
        if (!c.real(log)) continue;
        const shafts = int(c.datum(r, 'shafts'), 0);
        if (shafts > 0 && c.real('arrow_shaft')) add(STAT.crafting, 'Fletching', { name: 'Arrow shafts', level: 1, xp: xp(50), obj: c.id('arrow_shaft'), count: shafts, uses: uses([log, 1]), tools: [c.id('knife')] });
        for (const col of ['shortbow', 'longbow']) {
            const [bow, level, exp] = c.data(r, col)[0] ?? [];
            if (!c.real(bow)) continue;
            add(STAT.crafting, 'Fletching', { name: c.objName(bow) + ' (u)', level: int(level), xp: xp(exp), obj: c.id(bow), uses: uses([log, 1]), tools: [c.id('knife')] });
        }
    }
    for (const r of c.rows.get('fletching_table') ?? []) {
        const item = c.datum(r, 'item');
        const product = c.datum(r, 'product');
        if (!c.real(item) || !c.real(product)) continue;
        const arrows = /arrowheads$/.test(item!);
        const strung = /^unstrung_/.test(item!);
        const count = int(c.datum(r, 'product', 1));
        add(STAT.crafting, 'Fletching', {
            name: c.objName(product!),
            level: int(c.datum(r, 'level')),
            xp: xp(int(c.datum(r, 'experience'), 0) * (arrows ? count : 1)),
            obj: c.id(product!),
            count: count > 1 ? count : undefined,
            uses: uses([item, arrows ? count : 1], [arrows ? 'headless_arrow' : strung ? 'bow_string' : undefined, arrows ? count : 1])
        });
    }
    for (const r of c.rows.get('gem_cutting_table') ?? []) {
        const uncut = c.datum(r, 'uncut_gem');
        const cut = c.datum(r, 'cut_gem');
        if (!c.real(uncut) || !c.real(cut)) continue;
        add(STAT.crafting, 'Gems', { name: c.objName(cut!), level: int(c.datum(r, 'level')), xp: xp(c.datum(r, 'experience')), obj: c.id(cut!), uses: uses([uncut, 1]), tools: [c.id('chisel')] });
    }
    for (const r of c.rows.get('craft_leather_table') ?? []) {
        const product = c.datum(r, 'product');
        const [leather, n] = c.data(r, 'leather')[0] ?? [];
        if (!c.real(product) || !c.real(leather)) continue;
        // hides make ranged armour, cloth makes robes (skill_crafting/scripts/leather/wm_gear.rs2)
        const cloth = ['flax', 'ball_of_wool', 'wm_moss_fibre', 'wm_frostweave', 'wm_manaweave', 'wm_emberweave'].includes(leather!);
        add(STAT.crafting, cloth ? 'Robes' : 'Leather', {
            name: c.objName(product!),
            level: int(c.datum(r, 'levelrequired')),
            xp: xp(c.datum(r, 'productexp')),
            obj: c.id(product!),
            uses: uses([leather, int(n)]),
            tools: [c.id('needle')]
        });
    }
    // upgraded hides and cloth: "@wm_weave(base, ingredient, product, level, xp)", one of each per product
    const weaves = new Set<string>();
    for (const s of c.scripts) {
        for (const m of s.text.matchAll(/@wm_weave\((\w+), (\w+), (\w+), (\d+), (\d+)\)/g)) {
            const [, base, extra, product, level, exp] = m;
            if (weaves.has(product) || !c.real(product)) continue;
            weaves.add(product);
            add(STAT.crafting, 'Materials', { name: c.objName(product), level: int(level), xp: xp(exp), obj: c.id(product), uses: uses([base, 1], [extra, 1]) });
        }
    }
    // the struct crafts: jewellery, glass, pottery, spinning, studded leather, battlestaves
    for (const [name, st] of c.structs) {
        const dir = /skill_crafting[\\/]configs[\\/](\w+)[\\/]/.exec(st.file)?.[1];
        if (!dir || !['jewellery', 'glass', 'pottery', 'spinning', 'studded', 'battlestaves'].includes(dir)) continue;
        const p = c.params(st);
        const product = p.get('product');
        if (!c.real(product) || !p.has('productexp')) continue;
        const level = int(p.get('levelrequired') ?? p.get('levelrequire'));
        const exp = int(p.get('productexp'), 0) + int(p.get('processexp'), 0);
        const row = (tab: string, input: [string | undefined, number][], tools?: string[]) =>
            add(STAT.crafting, tab, { name: c.objName(product!), level, xp: xp(exp), obj: c.id(product!), uses: uses(...input), tools: tools?.filter(t => c.real(t)).map(t => c.id(t)) });
        if (dir === 'jewellery') {
            const mould = /amulet/.test(product!) ? 'amulet_mould' : /necklace/.test(product!) ? 'necklace_mould' : 'ring_mould';
            const metal = /holy|unholy|symbol|tiara/.test(name) ? 'silver_bar' : 'gold_bar';
            row(
                'Jewellery',
                [
                    [metal, 1],
                    [p.get('gem'), 1]
                ],
                [mould]
            );
        } else if (dir === 'glass') row('Glass & pottery', [['molten_glass', 1]], ['glassblowingpipe']);
        else if (dir === 'pottery') row('Glass & pottery', [['soft_clay', 1]]);
        else if (dir === 'spinning') row('Spinning', [[p.get('ingredient'), 1]]);
        else if (dir === 'studded')
            row('Leather', [
                [p.get('ingredient'), 1],
                ['steel_studs', 1]
            ]);
        else if (dir === 'battlestaves')
            row('Staffs', [
                [p.get('ingredient'), 1],
                ['battlestaff', 1]
            ]);
    }

    // ---- Wenmoor's own crafts and runestones (skill_magic/scripts/runestones.rs2)
    const runestones = c.scripts.find(s => s.file.endsWith('runestones.rs2'));
    if (runestones) {
        for (const m of runestones.text.matchAll(/@wm_make_staff\((\w+), (\w+), (\w+), (\d+), (\d+)\)/g)) {
            const [, gem, logs, staff, level, exp] = m;
            add(STAT.crafting, 'Staffs', { name: c.objName(staff), level: int(level), xp: xp(exp), obj: c.id(staff), uses: uses([gem, 1], [logs, 1]), tools: [c.id('knife')] });
        }
        for (const m of runestones.text.matchAll(/@wm_sew\((\w+), (\d+), (\d+), (\d+)\)/g)) {
            const [, robe, flax, level, exp] = m;
            add(STAT.crafting, 'Robes', { name: c.objName(robe), level: int(level), xp: xp(exp), obj: c.id(robe), uses: uses(['flax', int(flax)]), tools: [c.id('needle')] });
        }
        // each runestone label: what it uses (inv_del), makes (inv_add), the level check and stat_advance
        for (const label of runestones.text.split(/\n(?=\[)/)) {
            const made = /inv_add\(inv, (wm_rune_\w+)/.exec(label)?.[1];
            const adv = /stat_advance\((\w+), calc\(\$count \* (\d+)\)\)/.exec(label);
            if (!made || !adv || !c.real(made)) continue;
            const stat = STAT_NAMES[adv[1]] ?? STAT.magic;
            const level = int(/stat\(\w+\) < (\d+)/.exec(label)?.[1]);
            const used = [...label.matchAll(/inv_del\(inv, (\w+), /g)].map(x => x[1]).filter(o => o !== made);
            const where = /\[oploc\w*,wm_frost_spring\]|stat\(magic\) < 25/.test(label) ? 'spring' : /ember/.test(made) ? 'furnace' : null;
            const tools = /carve/.test(label) ? [c.id('chisel')] : undefined;
            add(STAT.magic, 'Runestones', {
                name: c.objName(made),
                level,
                xp: xp(adv[2]),
                obj: c.id(made),
                uses: uses(...used.map(o => [o, 1] as [string, number])),
                tools,
                stat: stat !== STAT.magic ? stat : undefined,
                note: stat !== STAT.magic ? `Needs ${cap(Object.keys(STAT).find(k => STAT[k as keyof typeof STAT] === stat)!)} ${level}` : undefined,
                find: where ? { station: where } : undefined
            });
        }
    }

    // ---- Magic: Wenmoor's spells (paid in runestones; the old 2004 spells only monsters cast)
    for (const r of c.rows.get('magic_spell_table') ?? []) {
        const runes = c.data(r, 'runesrequired')[0] ?? [];
        if (!runes.some(x => /^wm_rune_/.test(x))) continue;
        const pairs: [string, number][] = [];
        for (let i = 0; i + 1 < runes.length; i += 2) if (runes[i] !== 'null') pairs.push([runes[i], int(runes[i + 1])]);
        const spellName = c.datum(r, 'name') ?? r.name;
        add(STAT.magic, 'Spells', { name: spellName, level: int(c.datum(r, 'levelrequired')), xp: xp(c.datum(r, 'experience')), obj: c.id(pairs[0][0]), uses: uses(...pairs) });
    }

    // ---- gear you can wear: "[opheld2,item] @levelrequire_<skill>(level, ...)" in every script
    const GEAR: Record<string, [number, number][]> = {
        attack: [[STAT.melee, 0]],
        attack_caps: [[STAT.melee, 0]],
        defence: [[STAT.defence, 0]],
        defence_caps: [[STAT.defence, 0]],
        ranged: [[STAT.ranged, 0]],
        ranged_lower: [[STAT.ranged, 0]],
        magic: [[STAT.magic, 0]],
        magic_and_attack: [
            [STAT.magic, 0],
            [STAT.melee, 1]
        ],
        ranged_and_defence: [
            [STAT.ranged, 0],
            [STAT.defence, 1]
        ]
    };
    for (const s of c.scripts) {
        for (const m of s.text.matchAll(/\[opheld2,(\w+)\]\s*@levelrequire_(\w+)\(([^)]*)\)/g)) {
            const [, item, kind, args] = m;
            const rule = GEAR[kind];
            if (!rule || !c.real(item)) continue;
            const levels = args.split(',').map(a => Number(a.trim()));
            const wearpos = c.one(c.objs.get(item), 'wearpos');
            for (const [stat, arg] of rule) {
                const level = levels[arg];
                if (!Number.isFinite(level) || level <= 1) continue; // anyone can wear it
                const tab = stat === STAT.magic ? 'Staffs' : stat === STAT.defence ? 'Armour' : stat === STAT.ranged ? (wearpos === 'righthand' || wearpos === 'quiver' ? 'Bows & ammo' : 'Armour') : 'Weapons';
                add(stat, tab, { name: c.objName(item), level, xp: 0, obj: c.id(item), note: wearpos === 'righthand' ? 'Wield' : 'Wear' }, 'gear');
            }
        }
    }

    // ---- Farming: the crop enums (worldgen/configs/farming.enum)
    const crop = (e: string) => c.enums.get(e) ?? new Map<string, string>();
    for (const [n, seed] of crop('wm_crop_seed')) {
        const produce = crop('wm_crop_produce').get(n);
        if (!c.real(produce) || !c.real(seed)) continue;
        const harvest = xp(crop('wm_crop_harvestxp').get(n));
        const steps = int(crop('wm_crop_steps').get(n), 0);
        add(
            STAT.farming,
            'Crops',
            {
                name: cap(crop('wm_crop_name').get(n) ?? c.objName(produce!)),
                level: int(crop('wm_crop_level').get(n)),
                xp: harvest,
                obj: c.id(produce!),
                count: undefined,
                uses: uses([seed, 1]),
                note: `${xp(crop('wm_crop_plantxp').get(n))} xp to plant, ${harvest} xp each picked · ${crop('wm_crop_min').get(n)}-${crop('wm_crop_max').get(n)} picked · grows in ${Math.max(1, Math.round(steps / 2))} min`,
                find: { locName: 'Farming plot' }
            },
            'gather'
        );
    }

    // what can be had on the island: shop stock, drops of monsters that live here, what live scripts hand out,
    // then whatever can be gathered or made from those, until nothing new turns up
    const have = world.obtainable();
    const keep = new Set<Entry>();
    for (const e of entries) if (e.kind === 'gather' && world.present(e.row.find)) keep.add(e);
    for (const e of keep) have.add(e.row.obj);
    for (let grew = true; grew; ) {
        grew = false;
        for (const [from, to] of world.swaps) {
            if (!have.has(from) || have.has(to)) continue;
            have.add(to);
            grew = true;
        }
        for (const e of entries) {
            if (e.kind !== 'make' || keep.has(e)) continue;
            if (![...(e.row.uses ?? []).map(u => u[0]), ...(e.row.tools ?? [])].every(o => have.has(o))) continue;
            keep.add(e);
            have.add(e.row.obj);
            grew = true;
        }
    }
    for (const e of entries) if (e.kind === 'gear' && have.has(e.row.obj)) keep.add(e);

    const skills: Record<number, GuideTab[]> = {};
    for (const e of entries) {
        if (!keep.has(e)) continue;
        const tabs = (skills[e.stat] ??= []);
        let t = tabs.find(x => x.name === e.tab);
        if (!t) tabs.push((t = { name: e.tab, rows: [] }));
        // one row per thing: the same product from two tables keeps the lower level
        const old = t.rows.find(r => r.obj === e.row.obj && r.name === e.row.name);
        if (old) {
            if (e.row.level < old.level) Object.assign(old, e.row);
            continue;
        }
        t.rows.push(e.row);
    }
    for (const tabs of Object.values(skills)) for (const t of tabs) t.rows.sort(byLevel);
    // names of everything a row uses, for "uses 2 tin ore" lines
    const names: Record<number, string> = {};
    const byId = new Map([...c.objIds].map(([n, id]) => [id, n]));
    for (const tabs of Object.values(skills)) for (const t of tabs) for (const r of t.rows) for (const o of [...(r.uses ?? []).map(u => u[0]), ...(r.tools ?? [])]) names[o] = c.objName(byId.get(o) ?? '');
    // an unfinished potion is called "Unfinished potion" whatever the herb: use the guide's own name for it
    for (const t of skills[STAT.cooking] ?? []) for (const r of t.rows) if (names[r.obj] && /unf\)$/.test(r.name)) names[r.obj] = r.name;
    return { skills, names };
}

// npx tsx tools/guide/SkillGuide.ts: a quick look at what each skill lists
if (process.argv[1] && /SkillGuide\.ts$/.test(process.argv[1])) {
    const g = buildSkillGuide();
    for (const [stat, tabs] of Object.entries(g.skills)) {
        console.log(`stat ${stat}: ${tabs.map(t => `${t.name} ${t.rows.length}`).join(', ')}`);
        if (process.argv.includes('-v')) for (const t of tabs) for (const r of t.rows) console.log(`   ${t.name}: ${r.level} ${r.name} ${r.xp}xp obj ${r.obj}${r.uses ? ' uses ' + JSON.stringify(r.uses) : ''}${r.note ? ' · ' + r.note : ''}`);
    }
}
