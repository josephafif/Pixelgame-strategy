// Hearth & Banner: the rules as data. Ages, terrain, units, buildings,
// improvements, techs, wonders, city rewards and scoring.

export const AGES = [
  { key: 'stone', name: 'Stone Age' },
  { key: 'bronze', name: 'Bronze Age' },
  { key: 'iron', name: 'Iron Age' },
  { key: 'classical', name: 'Classical Age' },
  { key: 'medieval', name: 'Middle Ages' },
  { key: 'renaissance', name: 'Renaissance' },
  { key: 'industrial', name: 'Industrial Age' },
  { key: 'modern', name: 'Modern Age' },
];

/** Techs of an age a people must own to enter the next. */
export function techsNeeded(age) {
  return age === 0 ? 4 : 3;
}

// ---------------------------------------------------------------------------
// Terrain

export const T = Object.freeze({
  OCEAN: 0, COAST: 1, LAKE: 2, RIVER: 3, BEACH: 4, PLAINS: 5, MEADOW: 6, FOREST: 7,
  TAIGA: 8, MARSH: 9, DESERT: 10, HILLS: 11, MOUNTAIN: 12, PEAK: 13, TUNDRA: 14, ASH: 15,
});

/**
 * move: movement cost (Infinity: no walking); def: defence multiplier;
 * water: needs a boat (deep: needs Navigation).
 */
export const TERRAIN = [
  { key: 'ocean', name: 'Ocean', move: 1, def: 1, water: true, deep: true },
  { key: 'coast', name: 'Coastal waters', move: 1, def: 1, water: true },
  { key: 'lake', name: 'Lake', move: 1, def: 1, water: true },
  { key: 'river', name: 'River', move: 2, def: 1.25 },
  { key: 'beach', name: 'Beach', move: 1, def: 1 },
  { key: 'plains', name: 'Grassland', move: 1, def: 1 },
  { key: 'meadow', name: 'River meadow', move: 1, def: 1 },
  { key: 'forest', name: 'Forest', move: 2, def: 1.5 },
  { key: 'taiga', name: 'Pine forest', move: 2, def: 1.5 },
  { key: 'marsh', name: 'Marsh', move: 2, def: 0.85 },
  { key: 'desert', name: 'Desert', move: 1, def: 1 },
  { key: 'hills', name: 'Hills', move: 2, def: 1.5 },
  { key: 'mountain', name: 'Mountains', move: 3, def: 2 },
  { key: 'peak', name: 'High peaks', move: Infinity, def: 1 },
  { key: 'tundra', name: 'Tundra', move: 1, def: 1 },
  { key: 'ash', name: 'Ash fields', move: 1, def: 1 },
];

export const isWater = (t) => t <= T.LAKE;

/** Deposits (special resources) on tiles. */
export const RES = Object.freeze({ NONE: 0, IRON: 1, COAL: 2, GEMS: 3, HERBS: 4, FISH: 5, MARBLE: 6 });
export const RESOURCES = [
  null,
  { key: 'iron', name: 'Iron' },
  { key: 'coal', name: 'Coal' },
  { key: 'gems', name: 'Gems' },
  { key: 'herbs', name: 'Herbs' },
  { key: 'fish', name: 'Fish' },
  { key: 'marble', name: 'Marble' },
];

// ---------------------------------------------------------------------------
// Improvements: bought for a tile in your borders, finished next turn.

export const IMP = Object.freeze({ NONE: 0, FARM: 1, LUMBER: 2, MINE: 3, FISHING: 4 });
export const IMPROVEMENTS = [
  null,
  { key: 'farm', name: 'Farm', cost: 2, growth: 1, coin: 0, tech: null, on: [T.PLAINS, T.MEADOW, T.RIVER, T.BEACH, T.DESERT, T.TUNDRA, T.ASH], text: 'Fields: +1 growth (+1 more on meadows and rivers).' },
  { key: 'lumber', name: 'Lumber camp', cost: 3, growth: 0, coin: 1, tech: 'woodcraft', on: [T.FOREST, T.TAIGA], text: 'Timber: +1 coin (+1 growth on herbs).' },
  { key: 'mine', name: 'Mine', cost: 5, growth: 0, coin: 2, tech: 'masonry', on: [T.HILLS, T.MOUNTAIN], text: 'Stone and ore: +2 coins (+2 on iron, marble or gems).' },
  { key: 'fishing', name: 'Fishing boats', cost: 3, growth: 1, coin: 1, tech: 'sailing', on: [T.COAST, T.LAKE], text: 'Fish: +1 growth, +1 coin (+1 growth on a shoal).' },
];

// ---------------------------------------------------------------------------
// Units. Every unit belongs to the age it was trained in: the same kind
// grows stronger with each age (attack and defence ×(1 + 0.35·age)).

export const UNIT_CLASSES = {
  infantry: { name: 'Infantry', hp: 10, atk: 2, def: 2, move: 1, range: 1, cost: 3, tech: null },
  archer: { name: 'Archers', hp: 10, atk: 2, def: 1, move: 1, range: 2, cost: 4, tech: 'archery' },
  cavalry: { name: 'Cavalry', hp: 10, atk: 2.5, def: 1, move: 2, range: 1, cost: 5, tech: 'riding', skirmish: true },
  siege: { name: 'Siege', hp: 8, atk: 2.6, def: 0.5, move: 1, range: 2, cost: 7, tech: 'mathematics', vsCity: 1.6 },
  ship: { name: 'Warship', hp: 12, atk: 2.5, def: 2, move: 3, range: 2, cost: 6, tech: 'sailing', naval: true },
  settler: { name: 'Settlers', hp: 6, atk: 0, def: 1, move: 1, range: 0, cost: 6, tech: null, settler: true },
};

/** Names of each kind in each age. */
export const UNIT_NAMES = {
  infantry: ['Clubmen', 'Spearmen', 'Swordsmen', 'Legionaries', 'Men-at-arms', 'Musketeers', 'Riflemen', 'Infantry'],
  archer: ['Slingers', 'Archers', 'Bowmen', 'Auxiliaries', 'Crossbowmen', 'Arquebusiers', 'Sharpshooters', 'Gunners'],
  cavalry: ['Riders', 'Chariots', 'Horsemen', 'Cataphracts', 'Knights', 'Dragoons', 'Cavalry', 'Tanks'],
  siege: ['Rams', 'Rams', 'Catapults', 'Ballistae', 'Trebuchets', 'Cannons', 'Field guns', 'Artillery'],
  ship: ['Canoes', 'Galleys', 'Biremes', 'Triremes', 'Cogs', 'Galleons', 'Ironclads', 'Destroyers'],
  settler: ['Settlers', 'Settlers', 'Settlers', 'Settlers', 'Settlers', 'Settlers', 'Settlers', 'Settlers'],
};

export function tierMult(age) {
  return 1 + 0.35 * age;
}

export function unitCost(cls, age, cities = 1) {
  const c = UNIT_CLASSES[cls];
  if (c.settler) return c.cost + 3 * Math.max(0, cities - 1);
  return Math.round(c.cost * (1 + 0.8 * age));
}

/** Soldiers a people keeps for free; each beyond costs its upkeep a turn. */
export function freeUnits(cities) {
  return 2 + cities;
}

/** Coins a turn for a soldier beyond the free ones: later armies cost more. */
export function upkeep(age) {
  return Math.ceil(1 + age * 0.75);
}

/** Improvements a city can work: two, and one more for every two citizens. */
export function workers(size) {
  return 2 + Math.ceil(size / 2);
}

/** Cities stand at least this far apart (tiles). */
export const CITY_SPACING = 4;

/** Cost to bring a unit up to its owner's age (in one of their cities). */
export function upgradeCost(cls, from, to) {
  return Math.max(1, Math.round((unitCost(cls, to) - unitCost(cls, from)) * 0.7));
}

export const VETERAN_KILLS = 3;
export const VETERAN_HP = 5;

// ---------------------------------------------------------------------------
// Buildings: once per city, they stand in the town.

export const BUILDINGS = {
  temple: { name: 'Temple', cost: 8, tech: 'mysticism', growth: 1, score: 30, text: '+1 growth. Faith gathers the people.' },
  granary: { name: 'Granary', cost: 6, tech: 'pottery', growth: 1, text: '+1 growth. Stores against lean years.' },
  walls: { name: 'Walls', cost: 8, tech: 'masonry', text: 'Defenders in the city fight at triple strength and heal faster.' },
  barracks: { name: 'Barracks', cost: 8, tech: 'bronze', text: 'Soldiers trained here start as veterans.' },
  library: { name: 'Library', cost: 12, tech: 'writing', score: 20, research: 0.1, text: 'Techs cost 10% less (up to 30% with several).' },
  harbor: { name: 'Harbour', cost: 8, tech: 'sailing', coastal: true, text: '+1 growth for each fishing ground; ships cost 1 less.' },
  market: { name: 'Market', cost: 14, tech: 'currency', coin: 2, text: '+2 coins.' },
  arena: { name: 'Arena', cost: 18, tech: 'philosophy', growth: 1, score: 40, text: '+1 growth, glory.' },
  workshop: { name: 'Workshop', cost: 20, tech: 'engineering', coin: 2, text: '+2 coins.' },
  windmill: { name: 'Windmill', cost: 12, tech: 'plough', text: 'Every farm of this city gives +1 growth.' },
  university: { name: 'University', cost: 32, tech: 'printing', score: 40, research: 0.15, text: 'Techs cost 15% less (up to 30% in all).' },
  bank: { name: 'Bank', cost: 34, tech: 'banking', coin: 3, text: '+3 coins.' },
  factory: { name: 'Factory', cost: 48, tech: 'steam', coin: 4, text: '+4 coins.' },
  station: { name: 'Railway station', cost: 34, tech: 'railways', coin: 2, growth: 1, text: '+2 coins, +1 growth.' },
  exchange: { name: 'Exchange', cost: 64, tech: 'electricity', coin: 5, text: '+5 coins.' },
};

/** One of each in the whole world. */
export const WONDERS = {
  stones: { name: 'Standing Stones', cost: 12, tech: 'mysticism', score: 100, text: 'Temples everywhere give +1 more growth.' },
  ziggurat: { name: 'Great Ziggurat', cost: 24, tech: 'writing', score: 150, text: '+1 coin in every city.' },
  colossus: { name: 'Colossus', cost: 32, tech: 'currency', score: 150, text: '+3 coins here; ships cost 2 less.' },
  library: { name: 'Great Library', cost: 44, tech: 'philosophy', score: 200, text: 'A free tech, and all techs cost 10% less.' },
  cathedral: { name: 'Grand Cathedral', cost: 64, tech: 'feudalism', score: 250, text: '+2 growth in every city.' },
  palace: { name: 'Royal Palace', cost: 90, tech: 'banking', score: 250, text: '+6 coins here; cities resist capture.' },
  exhibition: { name: 'Great Exhibition', cost: 130, tech: 'steam', score: 300, text: 'Factories give +3 more coins.' },
  tower: { name: 'Sky Tower', cost: 200, tech: 'electricity', score: 400, text: 'Glory beyond measure.' },
};

// ---------------------------------------------------------------------------
// Techs: bought with coins. Cost grows with the age and with every city
// (a large realm learns more slowly per coin).

export const TECHS = [
  // Stone Age
  { key: 'agriculture', name: 'Agriculture', age: 0, start: true, text: 'Farms.' },
  { key: 'pottery', name: 'Pottery', age: 0, text: 'Granaries.' },
  { key: 'woodcraft', name: 'Woodcraft', age: 0, text: 'Lumber camps in the forests.' },
  { key: 'archery', name: 'Archery', age: 0, text: 'Archers: they shoot two tiles.' },
  { key: 'mysticism', name: 'Mysticism', age: 0, text: 'Temples; the Standing Stones.' },
  // Bronze Age
  { key: 'bronze', name: 'Bronze Working', age: 1, text: 'Barracks.' },
  { key: 'masonry', name: 'Masonry', age: 1, text: 'Walls and mines.' },
  { key: 'sailing', name: 'Sailing', age: 1, text: 'Boats, fishing, harbours and warships.' },
  { key: 'riding', name: 'Horseback Riding', age: 1, text: 'Cavalry: fast, can move after striking.' },
  { key: 'writing', name: 'Writing', age: 1, text: 'Libraries; the Great Ziggurat.' },
  // Iron Age
  { key: 'iron', name: 'Iron Working', age: 2, text: 'Mines on iron give +2 more coins.' },
  { key: 'mathematics', name: 'Mathematics', age: 2, text: 'Siege engines: strong against cities.' },
  { key: 'currency', name: 'Currency', age: 2, text: 'Markets; the Colossus.' },
  { key: 'wheel', name: 'The Wheel', age: 2, text: 'Roads join your cities: half cost to march along them.' },
  // Classical Age
  { key: 'philosophy', name: 'Philosophy', age: 3, text: 'Arenas; the Great Library.' },
  { key: 'engineering', name: 'Engineering', age: 3, text: 'Workshops; rivers cost 1 to cross.' },
  { key: 'law', name: 'Law', age: 3, text: 'Borders reach one tile further.' },
  { key: 'medicine', name: 'Medicine', age: 3, text: 'Units heal twice as fast.' },
  // Middle Ages
  { key: 'feudalism', name: 'Feudalism', age: 4, text: 'Walls stronger still; the Grand Cathedral.' },
  { key: 'plough', name: 'Heavy Plough', age: 4, text: 'Windmills; farms +1 growth.' },
  { key: 'navigation', name: 'Navigation', age: 4, text: 'Ships cross the open ocean; +1 move at sea.' },
  { key: 'guilds', name: 'Guilds', age: 4, text: 'Every city +1 coin.' },
  // Renaissance
  { key: 'printing', name: 'Printing Press', age: 5, text: 'Universities.' },
  { key: 'banking', name: 'Banking', age: 5, text: 'Banks; the Royal Palace.' },
  { key: 'gunpowder', name: 'Gunpowder', age: 5, text: 'Old walls crumble: siege ignores half their strength.' },
  { key: 'exploration', name: 'Exploration', age: 5, text: 'All units +1 move when embarked.' },
  // Industrial Age
  { key: 'steam', name: 'Steam Power', age: 6, text: 'Factories; the Great Exhibition.' },
  { key: 'railways', name: 'Railways', age: 6, text: 'Stations; roads become railways (a third of the cost).' },
  { key: 'sanitation', name: 'Sanitation', age: 6, text: 'Every city +2 growth.' },
  { key: 'fertilizer', name: 'Fertilizer', age: 6, text: 'Farms +1 growth more.' },
  // Modern Age
  { key: 'electricity', name: 'Electricity', age: 7, text: 'Exchanges; the Sky Tower.' },
  { key: 'combustion', name: 'Combustion', age: 7, text: 'Cavalry become tanks: +1 move.' },
  { key: 'radio', name: 'Radio', age: 7, text: 'Every city +2 coins.' },
];

export const TECH = Object.fromEntries(TECHS.map((t) => [t.key, t]));

/** Base cost of a tech of each age (before city count and libraries). */
export const TECH_BASE = [6, 12, 22, 34, 50, 70, 92, 116];

// ---------------------------------------------------------------------------
// Cities

/** Growth needed to reach the next size. */
export function growthNeeded(size) {
  return Math.round(8 + 6 * size + size * size);
}

/** Border radius (Chebyshev) by size. */
export function borderRadius(size, law = false) {
  return (size >= 6 ? 3 : size >= 3 ? 2 : 1) + (law && size >= 3 ? 1 : 0);
}

/** The two choices offered when a city grows to `size`. */
export function rewardsFor(size) {
  const pairs = [
    null,
    null,
    ['craftsmen', 'watch'],
    ['granary', 'palisade'],
    ['workshop', 'recruits'],
    ['festival', 'garrison'],
    ['guild', 'drill'],
  ];
  return pairs[size] || (size % 2 ? ['prosperity', 'monument'] : ['harvest', 'garrison']);
}

export const REWARDS = {
  craftsmen: { name: 'Craftsmen', text: '+1 coin every turn.' },
  watch: { name: 'Town watch', text: 'A free infantry unit.' },
  granary: { name: 'Common granary', text: '+1 growth every turn.' },
  palisade: { name: 'Palisade', text: 'Walls for free (or +2 coins if it has them).' },
  workshop: { name: 'Artisans', text: '+1 coin every turn.' },
  recruits: { name: 'Recruits', text: 'A free archer unit (or infantry).' },
  festival: { name: 'Festival', text: '+1 growth every turn, +20 glory.' },
  garrison: { name: 'Garrison', text: 'A free veteran unit of the best kind you can train.' },
  guild: { name: 'Merchant guild', text: '+2 coins every turn.' },
  drill: { name: 'Drill yard', text: 'Soldiers trained here start as veterans.' },
  prosperity: { name: 'Prosperity', text: '+1 coin every turn.' },
  monument: { name: 'Monument', text: '+60 glory.' },
  harvest: { name: 'Harvest feast', text: '+1 growth every turn.' },
};

// ---------------------------------------------------------------------------
// Peoples to play: names, colours and a small head start each.

export const PEOPLES = [
  { key: 'vikari', name: 'Vikari', culture: 0, color: '#3c6fd2', tech: 'woodcraft', text: 'Start with Woodcraft.' },
  { key: 'aurel', name: 'Aurelians', culture: 2, color: '#d24a3c', tech: 'pottery', text: 'Start with Pottery.' },
  { key: 'kyth', name: 'Kythians', culture: 3, color: '#22a68c', tech: 'archery', text: 'Start with Archery.' },
  { key: 'sarru', name: 'Sarrun', culture: 4, color: '#e0b030', tech: 'mysticism', text: 'Start with Mysticism.' },
  { key: 'tash', name: 'Tashkai', culture: 5, color: '#e07a2a', tech: 'archery', text: 'Start with Archery.' },
  { key: 'ael', name: 'Aelorin', culture: 6, color: '#8e4cc4', tech: 'woodcraft', text: 'Start with Woodcraft.' },
  { key: 'maona', name: 'Maona', culture: 7, color: '#d85a9a', tech: 'pottery', text: 'Start with Pottery.' },
  { key: 'stein', name: 'Steinholt', culture: 8, color: '#6c8a2a', tech: 'mysticism', text: 'Start with Mysticism.' },
];

export const NEUTRAL_COLOR = '#c8b88a';

// ---------------------------------------------------------------------------
// Map sizes (tiles) and how many rivals suit them.

export const MAP_SIZES = {
  tiny: { w: 40, h: 30, players: 2 },
  small: { w: 52, h: 38, players: 3 },
  medium: { w: 64, h: 46, players: 4 },
  large: { w: 80, h: 56, players: 6 },
  huge: { w: 96, h: 68, players: 8 },
};

export const DIFFICULTY = {
  easy: { name: 'Easy', coins: -1, startCoins: 3 },
  normal: { name: 'Normal', coins: 0, startCoins: 5 },
  hard: { name: 'Hard', coins: 2, startCoins: 8 },
  brutal: { name: 'Brutal', coins: 4, startCoins: 12 },
};

// ---------------------------------------------------------------------------
// Glory (score).

export const SCORE = {
  city: 40,
  size: 10,
  tech: 15,
  age: 60,
  tile: 1,
  kill: 5,
};
