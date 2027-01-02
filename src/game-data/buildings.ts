/**
 * Data-driven building definitions for all three factions.
 *
 * The ten shared building roles from the design prompt each have a named
 * variant per faction with identical role behavior: main building, gold
 * drop-off, basic/heavy/siege production, expansion, light/heavy tower, wall
 * and gate. Walls and gates are placed directly from the map outside the
 * shared build queue, with short build times.
 */

import { BALANCE } from './balance';
import {
  getEffectiveSightTiles,
  getRepairHpPerTick,
  getRepairSpeedMultiplier,
} from './factions';
import { getUnitDefinition } from './units';
import type {
  BuildingDefinition,
  BuildingId,
  BuildingRole,
  CounterRef,
  FactionId,
  TargetRole,
  UnitDefinition,
  UnitId,
  WeaponDefinition,
} from './types';

// ---------------------------------------------------------------------------
// Shared tower weapons.
// ---------------------------------------------------------------------------

const GROUND_TARGETS: readonly TargetRole[] = [
  'lightInfantry',
  'heavyInfantry',
  'spearInfantry',
  'rangedInfantry',
  'lightCavalry',
  'heavyCavalry',
  'scout',
  'siegeEngine',
  'beast',
  'harvester',
];

/** Light tower: automatic fire on nearby light units, weak against heavy siege. */
const LIGHT_TOWER_WEAPON: WeaponDefinition = {
  damage: 10,
  cooldownTicks: 24,
  rangeTiles: 6,
  minRangeTiles: 0,
  damageType: 'ranged',
  canAttack: GROUND_TARGETS,
  bonusVs: {
    lightInfantry: 1.25,
    spearInfantry: 1.25,
    rangedInfantry: 1.25,
    lightCavalry: 1.5,
    scout: 1.5,
    heavyInfantry: 0.5,
    heavyCavalry: 0.5,
    beast: 0.25,
    siegeEngine: 0.25,
  },
  setupTicks: 0,
  canFireWhileMoving: false,
  splashRadiusTiles: 0,
};

/** Heavy tower: slow-firing bolts against slow heavy targets. */
const HEAVY_TOWER_WEAPON: WeaponDefinition = {
  damage: 34,
  cooldownTicks: 60,
  rangeTiles: 9,
  minRangeTiles: 0,
  damageType: 'piercing',
  canAttack: GROUND_TARGETS,
  bonusVs: {
    heavyInfantry: 1.5,
    heavyCavalry: 1.5,
    beast: 1.75,
    siegeEngine: 1.5,
    lightInfantry: 0.75,
    scout: 0.75,
    rangedInfantry: 0.85,
  },
  setupTicks: 0,
  canFireWhileMoving: false,
  splashRadiusTiles: 0,
};

// ---------------------------------------------------------------------------
// Shared counter lists.
// ---------------------------------------------------------------------------

/** Light units that light towers are strong against. */
const LIGHT_TOWER_STRONG: readonly CounterRef[] = [
  'axe-mob',
  'grove-blades',
  'scout-rider',
  'wolf-scout',
  'glade-scout',
  'boar-riders',
  'stag-riders',
  'ash-slingers',
  'crossbow-company',
  'longbow-company',
];

/** Heavy targets that heavy towers are strong against. */
const HEAVY_TOWER_STRONG: readonly CounterRef[] = [
  'shieldguard',
  'iron-knights',
  'stone-golem',
  'war-elephant',
  'siege-ram',
  'field-trebuchet',
  'ironjaw-ram',
  'thorn-ballista',
];

/** Siege units that bombard every building role. */
const SIEGE_WEAK: readonly CounterRef[] = ['field-trebuchet', 'stone-golem', 'thorn-ballista'];

/** Siege units that break walls and gates (rams included). */
const WALL_AND_GATE_WEAK: readonly CounterRef[] = [
  'siege-ram',
  'field-trebuchet',
  'stone-golem',
  'ironjaw-ram',
  'thorn-ballista',
];

// ---------------------------------------------------------------------------
// Per-role shared stats and per-faction names/ids.
// ---------------------------------------------------------------------------

interface RoleStats {
  price: number;
  buildTicks: number;
  health: number;
  sightTiles: number;
  footprint: { width: number; height: number };
  requiresRoles: readonly BuildingRole[];
  buildRadiusTiles: number;
  /** Optional: placement ignores the friendly build-range requirement (Base Camps). */
  ignoresBuildRange?: boolean;
  blocksMovement: boolean;
  canBeBuilt: boolean;
  isStartingBuilding: boolean;
  isRepairable: boolean;
  isSellable: boolean;
  includedHarvesters: number;
  populationBonus?: number;
  storageCapacity?: number;
  weapon: WeaponDefinition | null;
  targetRole: TargetRole;
  tooltip: string;
  strongAgainst: readonly CounterRef[];
  weakAgainst: readonly CounterRef[];
}

const ROLE_STATS: Record<BuildingRole, RoleStats> = {
  main: {
    price: 0,
    buildTicks: 0,
    health: 3000,
    sightTiles: 10,
    footprint: { width: 3, height: 3 },
    requiresRoles: [],
    buildRadiusTiles: 14,
    blocksMovement: true,
    canBeBuilt: false,
    isStartingBuilding: true,
    isRepairable: true,
    isSellable: false,
    includedHarvesters: 0,
    weapon: null,
    targetRole: 'structure',
    tooltip:
      'Central construction hub. Grants build radius. Cannot be sold, moved or rebuilt within the match. If it falls you fight on from your other buildings: you are only eliminated when every building except walls and gates is destroyed.',
    strongAgainst: [],
    weakAgainst: SIEGE_WEAK,
  },
  goldDropOff: {
    price: 250,
    buildTicks: 300,
    health: 1200,
    sightTiles: 7,
    footprint: { width: 3, height: 2 },
    requiresRoles: ['main'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: BALANCE.goldCart.includedWithGoldYard,
    weapon: null,
    targetRole: 'structure',
    tooltip:
      `Gold drop-off. The first Gold Cart is included; replacement carts cost ${BALANCE.goldCart.replacementPrice} gold. Carts drive here automatically to unload.`,
    strongAgainst: [],
    weakAgainst: SIEGE_WEAK,
  },
  basicProduction: {
    price: 180,
    buildTicks: 240,
    health: 1000,
    sightTiles: 7,
    footprint: { width: 2, height: 2 },
    requiresRoles: ['main'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    weapon: null,
    targetRole: 'structure',
    tooltip: 'Trains basic companies and scouts. Required before heavy and siege production.',
    strongAgainst: [],
    weakAgainst: SIEGE_WEAK,
  },
  heavyProduction: {
    price: 300,
    buildTicks: 360,
    health: 1400,
    sightTiles: 7,
    footprint: { width: 3, height: 2 },
    requiresRoles: ['basicProduction'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    weapon: null,
    targetRole: 'structure',
    tooltip: 'Trains faction-specific heavy units. Requires basic production.',
    strongAgainst: [],
    weakAgainst: SIEGE_WEAK,
  },
  siegeProduction: {
    price: 320,
    buildTicks: 400,
    health: 1100,
    sightTiles: 7,
    footprint: { width: 3, height: 2 },
    requiresRoles: ['basicProduction'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    weapon: null,
    targetRole: 'structure',
    tooltip: 'Builds siege engines. Requires basic production; no extra technology layer.',
    strongAgainst: [],
    weakAgainst: SIEGE_WEAK,
  },
  expansion: {
    price: 300,
    buildTicks: 200,
    health: 600,
    sightTiles: 9,
    footprint: { width: 1, height: 1 },
    // No main-building requirement: a Keep-less player must be able to place
    // their first Base Camp to keep fighting.
    requiresRoles: [],
    buildRadiusTiles: 8,
    ignoresBuildRange: true,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    weapon: null,
    targetRole: 'structure',
    tooltip:
      'Forward base camp. Place it anywhere in visible territory, even outside existing build range, and chain camps toward new land and gold. Grants sight and an 8-tile build radius; does not shoot. Counts as a main building for construction requirements, so you can keep building after your Keep has fallen.',
    strongAgainst: [],
    weakAgainst: SIEGE_WEAK,
  },
  housing: {
    price: 100,
    buildTicks: 180,
    health: 500,
    sightTiles: 6,
    footprint: { width: 2, height: 2 },
    requiresRoles: ['main'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    populationBonus: BALANCE.housingPopulationBonus,
    weapon: null,
    targetRole: 'structure',
    tooltip: `Raises the active army cap by ${BALANCE.housingPopulationBonus} places, up to the faction maximum. If destroyed, the cap falls but existing units are not removed.`,
    strongAgainst: [],
    weakAgainst: SIEGE_WEAK,
  },
  storage: {
    price: 225,
    buildTicks: 300,
    health: 900,
    sightTiles: 7,
    footprint: { width: 3, height: 2 },
    requiresRoles: ['goldDropOff'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    storageCapacity: BALANCE.storageCapacityPerBuilding,
    weapon: null,
    targetRole: 'structure',
    tooltip: `Stores up to ${BALANCE.storageCapacityPerBuilding} gold above the liquid capacity. Spending uses liquid gold first. Enemy scouts can raid the registered reserve; destroying the building loses its stored gold.`,
    strongAgainst: [],
    weakAgainst: [...SIEGE_WEAK, 'scout-rider', 'wolf-scout', 'glade-scout'],
  },
  lightTower: {
    price: 150,
    buildTicks: 200,
    health: 500,
    sightTiles: 8,
    footprint: { width: 1, height: 1 },
    requiresRoles: ['main'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    weapon: LIGHT_TOWER_WEAPON,
    targetRole: 'structure',
    tooltip:
      'Automatically fires on nearby light units. Relatively weak against heavy armor and siege. No manual crewing.',
    strongAgainst: LIGHT_TOWER_STRONG,
    weakAgainst: SIEGE_WEAK,
  },
  heavyTower: {
    price: 280,
    buildTicks: 300,
    health: 800,
    sightTiles: 10,
    footprint: { width: 1, height: 1 },
    requiresRoles: ['siegeProduction'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    weapon: HEAVY_TOWER_WEAPON,
    targetRole: 'structure',
    tooltip:
      'Fires slow, heavy bolts at slow heavy targets with a low fire rate. Requires siege production. No manual crewing.',
    strongAgainst: HEAVY_TOWER_STRONG,
    weakAgainst: SIEGE_WEAK,
  },
  wall: {
    price: 20,
    buildTicks: 40,
    health: 400,
    sightTiles: 2,
    footprint: { width: 1, height: 1 },
    requiresRoles: ['main'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    weapon: null,
    targetRole: 'wall',
    tooltip:
      'Wall segment placed directly from the map, outside the shared build queue. Drag in straight lines; blocks movement when finished. Destroyed segments become passable again.',
    strongAgainst: [],
    weakAgainst: WALL_AND_GATE_WEAK,
  },
  gate: {
    price: 100,
    buildTicks: 120,
    health: 900,
    sightTiles: 3,
    footprint: { width: 1, height: 1 },
    requiresRoles: ['main'],
    buildRadiusTiles: 0,
    blocksMovement: true,
    canBeBuilt: true,
    isStartingBuilding: false,
    isRepairable: true,
    isSellable: true,
    includedHarvesters: 0,
    weapon: null,
    targetRole: 'gate',
    tooltip:
      'Gate placed directly from the map. Opens automatically for own and allied units; enemies cannot open it and must use an open gate, destroy it or drive around. Closed gates block routes.',
    strongAgainst: [],
    weakAgainst: WALL_AND_GATE_WEAK,
  },
};

const BUILDING_NAMES: Record<FactionId, Record<BuildingRole, string>> = {
  humans: {
    main: 'Keep',
    goldDropOff: 'Gold Yard',
    basicProduction: 'Barracks',
    heavyProduction: 'Royal Stables',
    siegeProduction: 'Siege Workshop',
    expansion: 'Base Camp',
    housing: 'House',
    storage: 'Treasury',
    lightTower: 'Arrow Tower',
    heavyTower: 'Bolt Tower',
    wall: 'Stone Wall',
    gate: 'Iron Gate',
  },
  orcs: {
    main: 'Warhold',
    goldDropOff: 'Spoils Yard',
    basicProduction: 'War Camp',
    heavyProduction: 'Runeforge',
    siegeProduction: 'Scrapworks',
    expansion: 'Raid Camp',
    housing: 'Bone Hut',
    storage: 'Spoils Hoard',
    lightTower: 'Spike Tower',
    heavyTower: 'Heavy Bolt Tower',
    wall: 'Timber Wall',
    gate: 'Skull Gate',
  },
  elves: {
    main: 'Highgrove',
    goldDropOff: 'Gold Exchange',
    basicProduction: 'Warden Hall',
    heavyProduction: 'Beast Grove',
    siegeProduction: 'Thornwright Lodge',
    expansion: 'Grove Camp',
    housing: 'Grove Home',
    storage: 'Gold Vault',
    lightTower: 'Thorn Tower',
    heavyTower: 'Greatbow Tower',
    wall: 'Living Wall',
    gate: 'Thorn Gate',
  },
};

const BUILDING_IDS: Record<FactionId, Record<BuildingRole, BuildingId>> = {
  humans: {
    main: 'keep',
    goldDropOff: 'gold-yard',
    basicProduction: 'barracks',
    heavyProduction: 'royal-stables',
    siegeProduction: 'siege-workshop',
    expansion: 'outpost',
    housing: 'house',
    storage: 'treasury',
    lightTower: 'arrow-tower',
    heavyTower: 'bolt-tower',
    wall: 'stone-wall',
    gate: 'iron-gate',
  },
  orcs: {
    main: 'warhold',
    goldDropOff: 'spoils-yard',
    basicProduction: 'war-camp',
    heavyProduction: 'runeforge',
    siegeProduction: 'scrapworks',
    expansion: 'war-post',
    housing: 'bone-hut',
    storage: 'spoils-hoard',
    lightTower: 'spike-tower',
    heavyTower: 'heavy-bolt-tower',
    wall: 'timber-wall',
    gate: 'skull-gate',
  },
  elves: {
    main: 'highgrove',
    goldDropOff: 'gold-exchange',
    basicProduction: 'warden-hall',
    heavyProduction: 'beast-grove',
    siegeProduction: 'thornwright-lodge',
    expansion: 'watchpost',
    housing: 'grove-home',
    storage: 'gold-vault',
    lightTower: 'thorn-tower',
    heavyTower: 'greatbow-tower',
    wall: 'living-wall',
    gate: 'thorn-gate',
  },
};

/** Units produced per faction and production role. */
const PRODUCTION: Record<FactionId, Record<'goldDropOff' | 'basicProduction' | 'heavyProduction' | 'siegeProduction', readonly UnitId[]>> = {
  humans: {
    goldDropOff: ['gold-cart'],
    basicProduction: ['shieldguard', 'royal-pikemen', 'crossbow-company', 'firepot-company', 'scout-rider'],
    heavyProduction: ['iron-knights'],
    siegeProduction: ['siege-ram', 'field-trebuchet'],
  },
  orcs: {
    goldDropOff: ['spoils-cart'],
    basicProduction: ['axe-mob', 'hook-spears', 'ash-slingers', 'wolf-scout'],
    heavyProduction: ['boar-riders', 'stone-golem', 'marrow-ogre'],
    siegeProduction: ['ironjaw-ram'],
  },
  elves: {
    goldDropOff: ['gold-wain'],
    basicProduction: ['grove-blades', 'thorn-wardens', 'longbow-company', 'glade-scout'],
    heavyProduction: ['stag-riders', 'war-elephant', 'briar-colossus'],
    siegeProduction: ['thorn-ballista'],
  },
};

function producesFor(faction: FactionId, role: BuildingRole): readonly UnitId[] {
  switch (role) {
    case 'goldDropOff':
    case 'basicProduction':
    case 'heavyProduction':
    case 'siegeProduction':
      return PRODUCTION[faction][role];
    default:
      return [];
  }
}

function building(faction: FactionId, role: BuildingRole): BuildingDefinition {
  const stats = ROLE_STATS[role];
  return {
    id: BUILDING_IDS[faction][role],
    faction,
    name: BUILDING_NAMES[faction][role],
    role,
    price: stats.price,
    buildTicks: stats.buildTicks,
    health: stats.health,
    armorClass: 'structure',
    sightTiles: stats.sightTiles,
    footprint: { ...stats.footprint },
    requiresRoles: stats.requiresRoles,
    produces: producesFor(faction, role),
    weapon: stats.weapon,
    buildRadiusTiles: stats.buildRadiusTiles,
    ignoresBuildRange: stats.ignoresBuildRange ?? false,
    blocksMovement: stats.blocksMovement,
    canBeBuilt: stats.canBeBuilt,
    isStartingBuilding: stats.isStartingBuilding,
    isRepairable: stats.isRepairable,
    isSellable: stats.isSellable,
    includedHarvesters: stats.includedHarvesters,
    populationBonus: stats.populationBonus ?? 0,
    storageCapacity: stats.storageCapacity ?? 0,
    tooltip: stats.tooltip,
    strongAgainst: stats.strongAgainst,
    weakAgainst: stats.weakAgainst,
    targetRole: stats.targetRole,
  };
}

// ---------------------------------------------------------------------------
// Building definitions: ten roles times three factions.
// ---------------------------------------------------------------------------

export const BUILDINGS: Record<BuildingId, BuildingDefinition> = {
  keep: building('humans', 'main'),
  'gold-yard': building('humans', 'goldDropOff'),
  barracks: building('humans', 'basicProduction'),
  'royal-stables': building('humans', 'heavyProduction'),
  'siege-workshop': building('humans', 'siegeProduction'),
  outpost: building('humans', 'expansion'),
  house: building('humans', 'housing'),
  treasury: building('humans', 'storage'),
  'arrow-tower': building('humans', 'lightTower'),
  'bolt-tower': building('humans', 'heavyTower'),
  'stone-wall': building('humans', 'wall'),
  'iron-gate': building('humans', 'gate'),

  warhold: building('orcs', 'main'),
  'spoils-yard': building('orcs', 'goldDropOff'),
  'war-camp': building('orcs', 'basicProduction'),
  runeforge: building('orcs', 'heavyProduction'),
  scrapworks: building('orcs', 'siegeProduction'),
  'war-post': building('orcs', 'expansion'),
  'bone-hut': building('orcs', 'housing'),
  'spoils-hoard': building('orcs', 'storage'),
  'spike-tower': building('orcs', 'lightTower'),
  'heavy-bolt-tower': building('orcs', 'heavyTower'),
  'timber-wall': building('orcs', 'wall'),
  'skull-gate': building('orcs', 'gate'),

  highgrove: building('elves', 'main'),
  'gold-exchange': building('elves', 'goldDropOff'),
  'warden-hall': building('elves', 'basicProduction'),
  'beast-grove': building('elves', 'heavyProduction'),
  'thornwright-lodge': building('elves', 'siegeProduction'),
  watchpost: building('elves', 'expansion'),
  'grove-home': building('elves', 'housing'),
  'gold-vault': building('elves', 'storage'),
  'thorn-tower': building('elves', 'lightTower'),
  'greatbow-tower': building('elves', 'heavyTower'),
  'living-wall': building('elves', 'wall'),
  'thorn-gate': building('elves', 'gate'),
};

// ---------------------------------------------------------------------------
// Lookup helpers.
// ---------------------------------------------------------------------------

/** Returns the definition of a building by id. */
export function getBuildingDefinition(id: BuildingId): BuildingDefinition {
  return BUILDINGS[id];
}

/** Returns all building definitions of one faction. */
export function getBuildingsForFaction(faction: FactionId): BuildingDefinition[] {
  return Object.values(BUILDINGS).filter((definition) => definition.faction === faction);
}

/**
 * Returns the faction's building variant for a shared role, e.g.
 * getBuildingByRole('orcs', 'goldDropOff') returns the Spoils Yard.
 */
export function getBuildingByRole(faction: FactionId, role: BuildingRole): BuildingDefinition {
  return BUILDINGS[BUILDING_IDS[faction][role]];
}

/** Returns the buildings of a faction that appear in the build menu. */
export function getBuildableBuildings(faction: FactionId): BuildingDefinition[] {
  return getBuildingsForFaction(faction).filter((definition) => definition.canBeBuilt);
}

/** Returns the unit definitions a building can produce, in roster order. */
export function getUnitsProducedBy(buildingId: BuildingId): UnitDefinition[] {
  return BUILDINGS[buildingId].produces.map((unitId) => getUnitDefinition(unitId));
}

export { getEffectiveSightTiles, getRepairHpPerTick, getRepairSpeedMultiplier };
