export const enum PlayerStat {
    ATTACK,
    DEFENCE,
    STRENGTH,
    HITPOINTS,
    RANGED,
    PRAYER,
    MAGIC,
    COOKING,
    WOODCUTTING,
    FLETCHING,
    FISHING,
    FIREMAKING,
    CRAFTING,
    SMITHING,
    MINING,
    HERBLORE,
    AGILITY,
    THIEVING,
    CARPENTRY,
    FARMING,
    RUNECRAFT
}

export const PlayerStatMap: Map<string, number> = new Map([
    ['ATTACK', PlayerStat.ATTACK],
    ['DEFENCE', PlayerStat.DEFENCE],
    ['STRENGTH', PlayerStat.STRENGTH],
    ['HITPOINTS', PlayerStat.HITPOINTS],
    ['RANGED', PlayerStat.RANGED],
    ['PRAYER', PlayerStat.PRAYER],
    ['MAGIC', PlayerStat.MAGIC],
    ['COOKING', PlayerStat.COOKING],
    ['WOODCUTTING', PlayerStat.WOODCUTTING],
    ['FLETCHING', PlayerStat.FLETCHING],
    ['FISHING', PlayerStat.FISHING],
    ['FIREMAKING', PlayerStat.FIREMAKING],
    ['CRAFTING', PlayerStat.CRAFTING],
    ['SMITHING', PlayerStat.SMITHING],
    ['MINING', PlayerStat.MINING],
    ['HERBLORE', PlayerStat.HERBLORE],
    ['AGILITY', PlayerStat.AGILITY],
    ['THIEVING', PlayerStat.THIEVING],
    ['CARPENTRY', PlayerStat.CARPENTRY],
    ['FARMING', PlayerStat.FARMING],
    ['RUNECRAFT', PlayerStat.RUNECRAFT],
]);

export const PlayerStatNameMap: Map<number, string> = new Map(
    Array.from(PlayerStatMap.entries()).map(([key, value]) => [value, key])
);

// Wenmoor skill overhaul: 12 skills. The stats that count toward the total level are the ones a player trains.
// attack (shown as Melee), defence, ranged, magic, cooking, woodcutting, fishing, crafting, smithing, mining, farming
export const PlayerStatEnabled = [true, true, false, false, true, false, true, true, true, false, true, false, true, true, true, false, false, false, false, true, false];

// Merged skills. XP earned in the key stat goes to the value stat instead, so old content keeps working as written.
export const PlayerStatRoute: Map<number, number> = new Map([
    [PlayerStat.STRENGTH, PlayerStat.ATTACK], // Melee
    [PlayerStat.HITPOINTS, PlayerStat.DEFENCE], // health grows with Defence
    [PlayerStat.FLETCHING, PlayerStat.CRAFTING],
    [PlayerStat.HERBLORE, PlayerStat.COOKING],
    [PlayerStat.RUNECRAFT, PlayerStat.MAGIC]
]);

// Each merged stat mirrors the skill that absorbed it: [trained stat, mirrored stat, xp head start].
// Hitpoints keeps its level 10 start, so it runs 1,154 xp ahead of Defence.
export const HITPOINTS_HEAD_START = 11540;
export const PlayerStatMirrors: [number, number, number][] = [
    [PlayerStat.ATTACK, PlayerStat.STRENGTH, 0],
    [PlayerStat.DEFENCE, PlayerStat.HITPOINTS, HITPOINTS_HEAD_START],
    [PlayerStat.CRAFTING, PlayerStat.FLETCHING, 0],
    [PlayerStat.COOKING, PlayerStat.HERBLORE, 0],
    [PlayerStat.MAGIC, PlayerStat.RUNECRAFT, 0]
];

// Skills removed from the game: they stay at level 1 and never gain xp.
export const PlayerStatCut: Set<number> = new Set([PlayerStat.PRAYER, PlayerStat.FIREMAKING, PlayerStat.AGILITY, PlayerStat.THIEVING]);

export const PlayerStatFree = [true, true, true, true, true, true, true, true, true, false, true, true, true, true, true, false, false, false, false, false, true];
