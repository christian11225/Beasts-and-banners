/**
 * Data-driven unit definitions for all three factions.
 *
 * Every unit in the design prompt is defined here with price, training ticks,
 * health, speed, sight, weapon (range/damage/cooldown), armor and target
 * roles, requirements, population cost, company member count and counters.
 *
 * Regular infantry, ranged and cavalry companies appear with
 * BALANCE.companySize (10) visible members per order; scouts, siege engines,
 * war beasts and Gold Carts are produced individually (memberCount 1).
 */

import { BALANCE, getDamageTypeMultiplier } from './balance';
import { getEffectiveSightTiles, getEffectiveTrainingTicks } from './factions';
import type {
  BuildingDefinition,
  BuildingRole,
  CounterRef,
  DamageType,
  FactionId,
  TargetRole,
  UnitClass,
  UnitDefinition,
  UnitId,
  UnitTag,
  WeaponDefinition,
} from './types';

// ---------------------------------------------------------------------------
// Shared target lists for the counter matrix.
// ---------------------------------------------------------------------------

/** All ground roles plus structures: used by most combat units. */
const ALL_TARGETS: readonly TargetRole[] = [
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
  'structure',
  'wall',
  'gate',
];

/** Structures only: rams cannot fight mobile units. */
const STRUCTURE_TARGETS: readonly TargetRole[] = ['structure', 'wall', 'gate'];

/** Limited target list for scouts, which are not combat units. */
const SCOUT_TARGETS: readonly TargetRole[] = [
  'lightInfantry',
  'rangedInfantry',
  'scout',
  'harvester',
];

/**
 * War Elephant targets: light and medium targets plus structures at a
 * penalty. Heavy cavalry and other war beasts are excluded.
 */
const ELEPHANT_TARGETS: readonly TargetRole[] = [
  'lightInfantry',
  'heavyInfantry',
  'spearInfantry',
  'rangedInfantry',
  'lightCavalry',
  'scout',
  'siegeEngine',
  'harvester',
  'structure',
  'wall',
  'gate',
];

/** Shared counter refs used by several definitions. */
const LIGHT_TOWER_ROLE: CounterRef = 'role:lightTower';
const HEAVY_TOWER_ROLE: CounterRef = 'role:heavyTower';
const WALL_ROLE: CounterRef = 'role:wall';
const GATE_ROLE: CounterRef = 'role:gate';

/** Every building role as a counter ref: used by siege units vs buildings. */
const ALL_BUILDING_ROLES: readonly CounterRef[] = [
  'role:main',
  'role:goldDropOff',
  'role:basicProduction',
  'role:heavyProduction',
  'role:siegeProduction',
  'role:expansion',
  'role:housing',
  'role:storage',
  'role:lightTower',
  'role:heavyTower',
  'role:wall',
  'role:gate',
];

// ---------------------------------------------------------------------------
// Construction helpers.
// ---------------------------------------------------------------------------

type WeaponInit = Pick<
  WeaponDefinition,
  'damage' | 'cooldownTicks' | 'rangeTiles' | 'damageType' | 'canAttack'
> &
  Partial<WeaponDefinition>;

function weapon(init: WeaponInit): WeaponDefinition {
  const {
    minRangeTiles = 0,
    bonusVs = {},
    setupTicks = 0,
    canFireWhileMoving = false,
    splashRadiusTiles = 0,
    ...rest
  } = init;
  return { ...rest, minRangeTiles, bonusVs, setupTicks, canFireWhileMoving, splashRadiusTiles };
}

interface UnitInit {
  id: UnitId;
  faction: FactionId;
  name: string;
  unitClass: UnitClass;
  roleDescription: string;
  targetRole: TargetRole;
  armorClass: UnitDefinition['armorClass'];
  price: number;
  trainingTicks: number;
  health: number;
  speedTilesPerSecond: number;
  sightTiles: number;
  weapon: WeaponDefinition | null;
  producedBy: BuildingRole;
  tags: readonly UnitTag[];
  tooltip: string;
  strongAgainst: readonly CounterRef[];
  weakAgainst: readonly CounterRef[];
  populationCost?: number;
  memberCount?: number;
  incomingDamageMultipliers?: Partial<Record<DamageType, number>>;
  isHarvester?: boolean;
  cargoCapacity?: number;
}

/**
 * Regular infantry, ranged and cavalry companies field BALANCE.companySize
 * (10) visible members per order. Scouts, siege engines, war beasts and Gold
 * Carts are produced individually. Can be overridden per unit via init.
 */
function defaultMemberCount(unitClass: UnitClass): number {
  return unitClass === 'infantry' || unitClass === 'ranged' || unitClass === 'cavalry'
    ? BALANCE.companySize
    : 1;
}

function unit(init: UnitInit): UnitDefinition {
  const {
    populationCost = 1,
    memberCount = defaultMemberCount(init.unitClass),
    incomingDamageMultipliers = {},
    isHarvester = false,
    cargoCapacity = 0,
    ...rest
  } = init;
  return {
    ...rest,
    populationCost,
    memberCount,
    requiresRoles: [init.producedBy],
    incomingDamageMultipliers,
    isHarvester,
    cargoCapacity,
  };
}

/** Anti-cavalry spear bonus shared by all spear companies. */
const SPEAR_BONUS: Partial<Record<TargetRole, number>> = {
  lightCavalry: 2,
  heavyCavalry: 2,
  beast: 2,
};

// ---------------------------------------------------------------------------
// Unit definitions.
// ---------------------------------------------------------------------------

export const UNITS: Record<UnitId, UnitDefinition> = {
  // ----- The Ironbound Crown (humans) -------------------------------------
  shieldguard: unit({
    id: 'shieldguard',
    faction: 'humans',
    name: 'Shieldguard',
    unitClass: 'infantry',
    roleDescription: 'Line infantry',
    targetRole: 'heavyInfantry',
    armorClass: 'heavy',
    price: 130,
    trainingTicks: 200,
    health: 1000,
    speedTilesPerSecond: 1.7,
    sightTiles: 6,
    weapon: weapon({
      damage: 12,
      cooldownTicks: 20,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: { lightInfantry: 1.25 },
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry'],
    tooltip:
      'Sturdy sword infantry that holds the line against light attackers. Heavy materiel and armor-piercing bolts tear through it.',
    strongAgainst: ['axe-mob', 'grove-blades', 'ash-slingers', 'thorn-wardens'],
    weakAgainst: ['crossbow-company', 'firepot-company', 'thorn-ballista', HEAVY_TOWER_ROLE],
  }),
  'royal-pikemen': unit({
    id: 'royal-pikemen',
    faction: 'humans',
    name: 'Royal Pikemen',
    unitClass: 'infantry',
    roleDescription: 'Anti-cavalry spears',
    targetRole: 'spearInfantry',
    armorClass: 'light',
    price: 120,
    trainingTicks: 180,
    health: 900,
    speedTilesPerSecond: 1.6,
    sightTiles: 6,
    weapon: weapon({
      damage: 10,
      cooldownTicks: 24,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: SPEAR_BONUS,
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry', 'antiCavalry'],
    tooltip:
      'Spear company that protects shooters against cavalry and large beasts. Slow and vulnerable under ranged fire.',
    strongAgainst: ['class:cavalry', 'class:beast'],
    weakAgainst: ['crossbow-company', 'longbow-company'],
  }),
  'crossbow-company': unit({
    id: 'crossbow-company',
    faction: 'humans',
    name: 'Crossbow Company',
    unitClass: 'ranged',
    roleDescription: 'Ranged company',
    targetRole: 'rangedInfantry',
    armorClass: 'light',
    price: 150,
    trainingTicks: 220,
    health: 700,
    speedTilesPerSecond: 1.7,
    sightTiles: 7,
    weapon: weapon({
      damage: 14,
      cooldownTicks: 30,
      rangeTiles: 6,
      damageType: 'piercing',
      canAttack: ALL_TARGETS,
      bonusVs: {
        heavyInfantry: 1.75,
        spearInfantry: 1.5,
        beast: 1.5,
        structure: 0.75,
        wall: 0.75,
        gate: 0.75,
      },
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry', 'ranged'],
    tooltip:
      'Armor-piercing bolts are strong against armored foot companies and war beasts at range. Vulnerable when enemies close in.',
    strongAgainst: ['shieldguard', 'royal-pikemen', 'hook-spears', 'thorn-wardens', 'stone-golem'],
    weakAgainst: [
      'iron-knights',
      'axe-mob',
      'boar-riders',
      'grove-blades',
      'stag-riders',
      'war-elephant',
      'marrow-ogre',
      LIGHT_TOWER_ROLE,
    ],
  }),
  'iron-knights': unit({
    id: 'iron-knights',
    faction: 'humans',
    name: 'Iron Knights',
    unitClass: 'cavalry',
    roleDescription: 'Heavy cavalry',
    targetRole: 'heavyCavalry',
    armorClass: 'heavy',
    price: 260,
    trainingTicks: 320,
    health: 1400,
    speedTilesPerSecond: 3.4,
    sightTiles: 8,
    weapon: weapon({
      damage: 22,
      cooldownTicks: 22,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: {
        rangedInfantry: 1.5,
        siegeEngine: 1.75,
        harvester: 1.75,
        lightInfantry: 1.25,
        lightCavalry: 1.5,
      },
    }),
    producedBy: 'heavyProduction',
    tags: ['cavalry'],
    tooltip:
      'Heavy cavalry for fast flank attacks on shooters, gold carts and siege engines. Spear companies stop them cold.',
    strongAgainst: [
      'class:ranged',
      'class:siege',
      'class:harvester',
      'axe-mob',
      'grove-blades',
      'boar-riders',
      'stag-riders',
    ],
    weakAgainst: ['royal-pikemen', 'hook-spears', 'thorn-wardens', 'thorn-ballista', 'briar-colossus', HEAVY_TOWER_ROLE],
  }),
  'scout-rider': unit({
    id: 'scout-rider',
    faction: 'humans',
    name: 'Scout Rider',
    unitClass: 'scout',
    roleDescription: 'Scout',
    targetRole: 'scout',
    armorClass: 'light',
    price: 70,
    trainingTicks: 100,
    health: 220,
    speedTilesPerSecond: 4.6,
    sightTiles: 11,
    weapon: weapon({
      damage: 5,
      cooldownTicks: 20,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: SCOUT_TARGETS,
      storageRaidAmount: 45,
    }),
    producedBy: 'basicProduction',
    tags: ['scout'],
    tooltip: 'Fast mobile scout for winning vision and raiding up to 45 stored gold per attack. Weak in a frontal fight.',
    strongAgainst: ['role:storage'],
    weakAgainst: ['axe-mob', 'ash-slingers', 'war-elephant', LIGHT_TOWER_ROLE],
  }),
  'siege-ram': unit({
    id: 'siege-ram',
    faction: 'humans',
    name: 'Siege Ram',
    unitClass: 'siege',
    roleDescription: 'Siege ram',
    targetRole: 'siegeEngine',
    armorClass: 'heavy',
    price: 210,
    trainingTicks: 300,
    health: 600,
    speedTilesPerSecond: 1.3,
    sightTiles: 6,
    weapon: weapon({
      damage: 60,
      cooldownTicks: 40,
      rangeTiles: 1.5,
      damageType: 'siege',
      canAttack: STRUCTURE_TARGETS,
      bonusVs: { structure: 1, wall: 1.5, gate: 2 },
    }),
    producedBy: 'siegeProduction',
    tags: ['siege'],
    tooltip:
      'Armored ram that breaks gates and walls. It cannot attack mobile units at all, so escort it with companies.',
    strongAgainst: [GATE_ROLE, WALL_ROLE],
    weakAgainst: ['iron-knights', 'boar-riders', 'grove-blades', HEAVY_TOWER_ROLE],
  }),
  'field-trebuchet': unit({
    id: 'field-trebuchet',
    faction: 'humans',
    name: 'Field Trebuchet',
    unitClass: 'siege',
    roleDescription: 'Siege artillery',
    targetRole: 'siegeEngine',
    armorClass: 'light',
    price: 320,
    trainingTicks: 420,
    health: 380,
    speedTilesPerSecond: 1.0,
    sightTiles: 8,
    weapon: weapon({
      damage: 90,
      cooldownTicks: 90,
      rangeTiles: 12,
      minRangeTiles: 4,
      damageType: 'siege',
      canAttack: ALL_TARGETS,
      setupTicks: 40,
      canFireWhileMoving: false,
      splashRadiusTiles: 1.5,
      bonusVs: {
        structure: 1.5,
        wall: 1.25,
        gate: 1.25,
        beast: 1.5,
        heavyInfantry: 1.25,
        heavyCavalry: 1.25,
        siegeEngine: 1.25,
        lightInfantry: 0.75,
        scout: 0.5,
      },
    }),
    producedBy: 'siegeProduction',
    tags: ['siege'],
    tooltip:
      'Longest siege range of the humans. Must set up before firing, is slow, and cannot hit targets inside its minimum range.',
    strongAgainst: [...ALL_BUILDING_ROLES, 'stone-golem', 'war-elephant'],
    weakAgainst: ['iron-knights', 'boar-riders', 'grove-blades', HEAVY_TOWER_ROLE],
  }),

  'firepot-company': unit({
    id: 'firepot-company',
    faction: 'humans',
    name: 'Firepot Company',
    unitClass: 'ranged',
    roleDescription: 'Splash ranged company',
    targetRole: 'rangedInfantry',
    armorClass: 'light',
    price: 170,
    trainingTicks: 260,
    health: 650,
    speedTilesPerSecond: 1.5,
    sightTiles: 7,
    weapon: weapon({
      damage: 22,
      cooldownTicks: 45,
      rangeTiles: 4.5,
      damageType: 'ranged',
      canAttack: ALL_TARGETS,
      splashRadiusTiles: 1.25,
      bonusVs: { heavyInfantry: 1.35, lightInfantry: 1.2, structure: 0.35, wall: 0.2, gate: 0.2, beast: 1.25 },
    }),
    producedBy: 'basicProduction',
    tags: ['ranged'],
    incomingDamageMultipliers: { melee: 1.25 },
    tooltip: 'Slow firepot volley with a small splash radius. Strong against clustered infantry and beasts, vulnerable when cavalry closes in.',
    strongAgainst: ['shieldguard', 'briar-colossus'],
    weakAgainst: ['iron-knights', 'axe-mob', 'boar-riders', 'grove-blades', 'stag-riders', 'war-elephant', 'marrow-ogre'],
  }),

  // ----- The Ashvein Clans (orcs) -----------------------------------------
  'axe-mob': unit({
    id: 'axe-mob',
    faction: 'orcs',
    name: 'Axe Mob',
    unitClass: 'infantry',
    roleDescription: 'Light infantry',
    targetRole: 'lightInfantry',
    armorClass: 'unarmored',
    price: 105,
    trainingTicks: 160,
    health: 800,
    speedTilesPerSecond: 2.1,
    sightTiles: 6,
    weapon: weapon({
      damage: 9,
      cooldownTicks: 16,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: { rangedInfantry: 1.25, scout: 1.25 },
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry'],
    tooltip:
      'Cheap, fast attackers that thrive on early pressure. Almost no protection against arrows and heavy armor.',
    strongAgainst: ['class:ranged', 'class:scout'],
    weakAgainst: [
      'shieldguard',
      'iron-knights',
      'ash-slingers',
      'longbow-company',
      'stone-golem',
      'war-elephant',
      LIGHT_TOWER_ROLE,
    ],
  }),
  'hook-spears': unit({
    id: 'hook-spears',
    faction: 'orcs',
    name: 'Hook Spears',
    unitClass: 'infantry',
    roleDescription: 'Anti-cavalry spears',
    targetRole: 'spearInfantry',
    armorClass: 'light',
    price: 120,
    trainingTicks: 180,
    health: 850,
    speedTilesPerSecond: 1.7,
    sightTiles: 6,
    weapon: weapon({
      damage: 10,
      cooldownTicks: 24,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: SPEAR_BONUS,
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry', 'antiCavalry'],
    tooltip:
      'Spear company that defends against riders and beasts. Loses to well-screened shooters.',
    strongAgainst: ['class:cavalry', 'class:beast'],
    weakAgainst: ['crossbow-company', 'longbow-company'],
  }),
  'ash-slingers': unit({
    id: 'ash-slingers',
    faction: 'orcs',
    name: 'Ash Slingers',
    unitClass: 'ranged',
    roleDescription: 'Light ranged company',
    targetRole: 'rangedInfantry',
    armorClass: 'unarmored',
    price: 125,
    trainingTicks: 200,
    health: 650,
    speedTilesPerSecond: 1.8,
    sightTiles: 7,
    weapon: weapon({
      damage: 8,
      cooldownTicks: 26,
      rangeTiles: 5,
      damageType: 'ranged',
      canAttack: ALL_TARGETS,
      bonusVs: {
        lightInfantry: 1.5,
        scout: 1.5,
        heavyInfantry: 0.75,
        heavyCavalry: 0.75,
        beast: 0.75,
        structure: 0.5,
        wall: 0.5,
        gate: 0.5,
      },
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry', 'ranged'],
    tooltip:
      'Light ranged company, strong against unarmored infantry and scouts. Heavy armor shrugs off their stones.',
    strongAgainst: ['axe-mob', 'grove-blades', 'scout-rider', 'wolf-scout', 'glade-scout'],
    weakAgainst: [
      'shieldguard',
      'iron-knights',
      'axe-mob',
      'boar-riders',
      'grove-blades',
      'stag-riders',
      'war-elephant',
      LIGHT_TOWER_ROLE,
    ],
  }),
  'boar-riders': unit({
    id: 'boar-riders',
    faction: 'orcs',
    name: 'Boar Riders',
    unitClass: 'cavalry',
    roleDescription: 'Light cavalry',
    targetRole: 'lightCavalry',
    armorClass: 'light',
    price: 205,
    trainingTicks: 280,
    health: 1100,
    speedTilesPerSecond: 3.6,
    sightTiles: 8,
    weapon: weapon({
      damage: 16,
      cooldownTicks: 20,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: { harvester: 1.75, siegeEngine: 1.75, rangedInfantry: 1.25 },
    }),
    producedBy: 'heavyProduction',
    tags: ['cavalry'],
    tooltip:
      'Fast raiders that run down gold carts and siege machines. Avoid spear companies and towers.',
    strongAgainst: ['class:ranged', 'class:siege', 'class:harvester'],
    weakAgainst: ['royal-pikemen', 'hook-spears', 'thorn-wardens', 'iron-knights', LIGHT_TOWER_ROLE],
  }),
  'wolf-scout': unit({
    id: 'wolf-scout',
    faction: 'orcs',
    name: 'Wolf Scout',
    unitClass: 'scout',
    roleDescription: 'Scout',
    targetRole: 'scout',
    armorClass: 'unarmored',
    price: 65,
    trainingTicks: 100,
    health: 180,
    speedTilesPerSecond: 4.8,
    sightTiles: 11,
    weapon: weapon({
      damage: 4,
      cooldownTicks: 18,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: SCOUT_TARGETS,
      storageRaidAmount: 60,
    }),
    producedBy: 'basicProduction',
    tags: ['scout'],
    tooltip: 'Fast scout with good sight and a 60-gold storage raid per attack. Not intended as a combat unit.',
    strongAgainst: ['role:storage'],
    weakAgainst: ['axe-mob', 'ash-slingers', 'war-elephant', LIGHT_TOWER_ROLE],
  }),
  'stone-golem': unit({
    id: 'stone-golem',
    faction: 'orcs',
    name: 'Stone Golem',
    unitClass: 'beast',
    roleDescription: 'Living siege beast',
    targetRole: 'beast',
    armorClass: 'heavy',
    price: 330,
    trainingTicks: 600,
    health: 2200,
    speedTilesPerSecond: 1.0,
    sightTiles: 6,
    weapon: weapon({
      damage: 45,
      cooldownTicks: 50,
      rangeTiles: 1.5,
      damageType: 'siege',
      canAttack: ALL_TARGETS,
      bonusVs: { wall: 1.5, gate: 1.25, structure: 1.25, lightInfantry: 1.25 },
    }),
    producedBy: 'heavyProduction',
    tags: ['beast', 'siege'],
    populationCost: 2,
    incomingDamageMultipliers: { ranged: 0.5, piercing: 1.25, siege: 1.25 },
    tooltip:
      'A living stone giant that resists normal arrows and smashes walls and buildings. Slow, and vulnerable to heavy projectiles and armor-piercing shooters. Costs 2 population.',
    strongAgainst: [...ALL_BUILDING_ROLES, 'axe-mob', 'grove-blades'],
    weakAgainst: [
      'royal-pikemen',
      'hook-spears',
      'thorn-wardens',
      'crossbow-company',
      'field-trebuchet',
      'thorn-ballista',
      HEAVY_TOWER_ROLE,
    ],
  }),
  'ironjaw-ram': unit({
    id: 'ironjaw-ram',
    faction: 'orcs',
    name: 'Ironjaw Ram',
    unitClass: 'siege',
    roleDescription: 'Siege ram',
    targetRole: 'siegeEngine',
    armorClass: 'heavy',
    price: 230,
    trainingTicks: 340,
    health: 750,
    speedTilesPerSecond: 1.4,
    sightTiles: 6,
    weapon: weapon({
      damage: 80,
      cooldownTicks: 36,
      rangeTiles: 1.5,
      damageType: 'siege',
      canAttack: STRUCTURE_TARGETS,
      bonusVs: { gate: 2.5, wall: 1.25, structure: 1 },
    }),
    producedBy: 'siegeProduction',
    tags: ['siege'],
    tooltip:
      'Specialized storm ram that demolishes gates faster than a golem. Cannot attack combat units at all.',
    strongAgainst: [GATE_ROLE, WALL_ROLE],
    weakAgainst: ['iron-knights', 'boar-riders', 'grove-blades', HEAVY_TOWER_ROLE],
  }),

  'marrow-ogre': unit({
    id: 'marrow-ogre',
    faction: 'orcs',
    name: 'Marrow Ogre',
    unitClass: 'beast',
    roleDescription: 'Heavy shock beast',
    targetRole: 'beast',
    armorClass: 'heavy',
    price: 240,
    trainingTicks: 360,
    health: 1500,
    speedTilesPerSecond: 1.4,
    sightTiles: 6,
    weapon: weapon({
      damage: 32,
      cooldownTicks: 32,
      rangeTiles: 1.6,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: { heavyInfantry: 1.25, rangedInfantry: 1.5, structure: 0.75 },
    }),
    producedBy: 'heavyProduction',
    tags: ['beast'],
    populationCost: 2,
    incomingDamageMultipliers: { piercing: 1.25, ranged: 0.85 },
    tooltip: 'Individual heavy ogre that breaks infantry and shooters in melee. Costs 2 army places and falls to spears and piercing bolts.',
    strongAgainst: ['firepot-company', 'crossbow-company'],
    weakAgainst: ['royal-pikemen', 'hook-spears', 'thorn-wardens', 'briar-colossus'],
  }),

  // ----- The Thornveil Enclave (elves) ------------------------------------
  'grove-blades': unit({
    id: 'grove-blades',
    faction: 'elves',
    name: 'Grove Blades',
    unitClass: 'infantry',
    roleDescription: 'Light infantry',
    targetRole: 'lightInfantry',
    armorClass: 'light',
    price: 115,
    trainingTicks: 170,
    health: 750,
    speedTilesPerSecond: 2.2,
    sightTiles: 7,
    weapon: weapon({
      damage: 9,
      cooldownTicks: 15,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: { rangedInfantry: 1.25, siegeEngine: 1.25, harvester: 1.25 },
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry'],
    tooltip:
      'Fast light infantry for flank attacks, harassing shooters and siege, and screening your own ranged companies.',
    strongAgainst: ['class:ranged', 'class:siege', 'class:harvester'],
    weakAgainst: [
      'shieldguard',
      'iron-knights',
      'ash-slingers',
      'longbow-company',
      'stone-golem',
      'war-elephant',
      LIGHT_TOWER_ROLE,
    ],
  }),
  'thorn-wardens': unit({
    id: 'thorn-wardens',
    faction: 'elves',
    name: 'Thorn Wardens',
    unitClass: 'infantry',
    roleDescription: 'Anti-cavalry spears',
    targetRole: 'spearInfantry',
    armorClass: 'light',
    price: 135,
    trainingTicks: 190,
    health: 900,
    speedTilesPerSecond: 1.8,
    sightTiles: 6,
    weapon: weapon({
      damage: 11,
      cooldownTicks: 24,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: SPEAR_BONUS,
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry', 'antiCavalry'],
    tooltip:
      'Spear company against cavalry and beasts. Less effective against heavy foot infantry.',
    strongAgainst: ['class:cavalry', 'class:beast'],
    weakAgainst: ['shieldguard', 'crossbow-company', 'longbow-company'],
  }),
  'longbow-company': unit({
    id: 'longbow-company',
    faction: 'elves',
    name: 'Longbow Company',
    unitClass: 'ranged',
    roleDescription: 'Ranged company',
    targetRole: 'rangedInfantry',
    armorClass: 'light',
    price: 165,
    trainingTicks: 230,
    health: 680,
    speedTilesPerSecond: 1.8,
    sightTiles: 8,
    weapon: weapon({
      damage: 13,
      cooldownTicks: 28,
      rangeTiles: 7,
      damageType: 'ranged',
      canAttack: ALL_TARGETS,
      bonusVs: {
        heavyInfantry: 1.5,
        spearInfantry: 1.25,
        structure: 0.5,
        wall: 0.5,
        gate: 0.5,
      },
    }),
    producedBy: 'basicProduction',
    tags: ['basicInfantry', 'ranged'],
    tooltip:
      'Best range among regular ranged companies. Vulnerable up close and not good against walls.',
    strongAgainst: ['axe-mob', 'grove-blades', 'royal-pikemen', 'hook-spears', 'thorn-wardens'],
    weakAgainst: [
      'iron-knights',
      'axe-mob',
      'boar-riders',
      'grove-blades',
      'stag-riders',
      'war-elephant',
      LIGHT_TOWER_ROLE,
    ],
  }),
  'stag-riders': unit({
    id: 'stag-riders',
    faction: 'elves',
    name: 'Stag Riders',
    unitClass: 'cavalry',
    roleDescription: 'Light cavalry',
    targetRole: 'lightCavalry',
    armorClass: 'light',
    price: 215,
    trainingTicks: 290,
    health: 1000,
    speedTilesPerSecond: 3.8,
    sightTiles: 8,
    weapon: weapon({
      damage: 14,
      cooldownTicks: 18,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: { rangedInfantry: 1.5, harvester: 1.5, siegeEngine: 1.25 },
    }),
    producedBy: 'heavyProduction',
    tags: ['cavalry'],
    tooltip:
      'Light cavalry for flanks and cutting supply routes. Loses to spear companies and heavy knights.',
    strongAgainst: ['class:ranged', 'class:harvester'],
    weakAgainst: ['royal-pikemen', 'hook-spears', 'thorn-wardens', 'iron-knights', LIGHT_TOWER_ROLE],
  }),
  'glade-scout': unit({
    id: 'glade-scout',
    faction: 'elves',
    name: 'Glade Scout',
    unitClass: 'scout',
    roleDescription: 'Scout',
    targetRole: 'scout',
    armorClass: 'unarmored',
    price: 75,
    trainingTicks: 110,
    health: 160,
    speedTilesPerSecond: 5.0,
    sightTiles: 12,
    weapon: weapon({
      damage: 4,
      cooldownTicks: 20,
      rangeTiles: 1.5,
      damageType: 'melee',
      canAttack: SCOUT_TARGETS,
      storageRaidAmount: 40,
    }),
    producedBy: 'basicProduction',
    tags: ['scout'],
    tooltip: 'Scout with very large sight, little health and a 40-gold storage raid per attack. The elven bonus extends sight by 20%.',
    strongAgainst: ['role:storage'],
    weakAgainst: ['axe-mob', 'ash-slingers', 'war-elephant', LIGHT_TOWER_ROLE],
  }),
  'war-elephant': unit({
    id: 'war-elephant',
    faction: 'elves',
    name: 'War Elephant',
    unitClass: 'beast',
    roleDescription: 'War beast platform',
    targetRole: 'beast',
    armorClass: 'heavy',
    price: 350,
    trainingTicks: 640,
    health: 2600,
    speedTilesPerSecond: 1.5,
    sightTiles: 7,
    weapon: weapon({
      damage: 30,
      cooldownTicks: 40,
      rangeTiles: 5,
      damageType: 'ranged',
      canAttack: ELEPHANT_TARGETS,
      canFireWhileMoving: true,
      bonusVs: {
        lightInfantry: 1.25,
        rangedInfantry: 1.25,
        structure: 0.5,
        wall: 0.5,
        gate: 0.5,
      },
    }),
    producedBy: 'heavyProduction',
    tags: ['beast'],
    populationCost: 2,
    incomingDamageMultipliers: { siege: 1.5 },
    tooltip:
      'One armored elephant with archers on its back. Fires at light and medium targets while moving slowly. Weak against spears, heavy towers and siege projectiles; no ram replacement against walls. Costs 2 population.',
    strongAgainst: ['class:ranged', 'class:scout', 'class:harvester', 'axe-mob', 'grove-blades'],
    weakAgainst: [
      'royal-pikemen',
      'hook-spears',
      'thorn-wardens',
      'field-trebuchet',
      'thorn-ballista',
      HEAVY_TOWER_ROLE,
    ],
  }),
  'thorn-ballista': unit({
    id: 'thorn-ballista',
    faction: 'elves',
    name: 'Thorn Ballista',
    unitClass: 'siege',
    roleDescription: 'Siege artillery',
    targetRole: 'siegeEngine',
    armorClass: 'light',
    price: 260,
    trainingTicks: 380,
    health: 420,
    speedTilesPerSecond: 1.1,
    sightTiles: 8,
    weapon: weapon({
      damage: 70,
      cooldownTicks: 80,
      rangeTiles: 9,
      damageType: 'piercing',
      canAttack: ALL_TARGETS,
      setupTicks: 30,
      canFireWhileMoving: false,
      bonusVs: {
        heavyInfantry: 1.5,
        heavyCavalry: 1.5,
        beast: 1.5,
        siegeEngine: 1.25,
        structure: 1.5,
        wall: 1.25,
        gate: 1.25,
        lightInfantry: 0.6,
        scout: 0.6,
        rangedInfantry: 0.85,
      },
    }),
    producedBy: 'siegeProduction',
    tags: ['siege'],
    tooltip:
      'Deployable machine for heavy targets and fortifications. Must set up and turn before firing and cannot fire while moving. Less effective against spread-out light companies.',
    strongAgainst: [
      ...ALL_BUILDING_ROLES,
      'shieldguard',
      'iron-knights',
      'stone-golem',
      'war-elephant',
    ],
    weakAgainst: ['iron-knights', 'boar-riders', 'grove-blades', HEAVY_TOWER_ROLE],
  }),

  'briar-colossus': unit({
    id: 'briar-colossus',
    faction: 'elves',
    name: 'Briar Colossus',
    unitClass: 'beast',
    roleDescription: 'Living heavy guardian',
    targetRole: 'beast',
    armorClass: 'heavy',
    price: 310,
    trainingTicks: 480,
    health: 2000,
    speedTilesPerSecond: 0.9,
    sightTiles: 7,
    weapon: weapon({
      damage: 38,
      cooldownTicks: 45,
      rangeTiles: 1.8,
      damageType: 'melee',
      canAttack: ALL_TARGETS,
      bonusVs: { lightCavalry: 1.5, heavyCavalry: 1.5, siegeEngine: 1.25, structure: 0.8 },
    }),
    producedBy: 'heavyProduction',
    tags: ['beast'],
    populationCost: 2,
    incomingDamageMultipliers: { ranged: 0.75, piercing: 1.2, melee: 0.9 },
    tooltip: 'Slow living guardian that anchors a flank and punishes cavalry and siege. Costs 2 army places; firepots and piercing weapons hurt it.',
    strongAgainst: ['marrow-ogre', 'iron-knights'],
    weakAgainst: ['royal-pikemen', 'hook-spears', 'thorn-wardens', 'firepot-company'],
  }),

  // ----- Gold Cart variants (identical economy, faction-flavored names) ----
  'gold-cart': unit({
    id: 'gold-cart',
    faction: 'humans',
    name: 'Gold Cart',
    unitClass: 'harvester',
    roleDescription: 'Gold harvester',
    targetRole: 'harvester',
    armorClass: 'unarmored',
    price: BALANCE.goldCart.replacementPrice,
    trainingTicks: 120,
    health: 300,
    speedTilesPerSecond: 2.6,
    sightTiles: 6,
    weapon: null,
    producedBy: 'goldDropOff',
    tags: ['harvester'],
    populationCost: 0,
    isHarvester: true,
    cargoCapacity: BALANCE.goldCart.cargoCapacity,
    tooltip:
      'Automatic gold harvester. Drives between a known reachable vein and a friendly Gold Yard. Costs no population. Guard its route.',
    strongAgainst: [],
    weakAgainst: ['iron-knights', 'boar-riders', 'grove-blades', 'stag-riders', 'war-elephant'],
  }),
  'spoils-cart': unit({
    id: 'spoils-cart',
    faction: 'orcs',
    name: 'Spoils Cart',
    unitClass: 'harvester',
    roleDescription: 'Gold harvester',
    targetRole: 'harvester',
    armorClass: 'unarmored',
    price: BALANCE.goldCart.replacementPrice,
    trainingTicks: 120,
    health: 300,
    speedTilesPerSecond: 2.6,
    sightTiles: 6,
    weapon: null,
    producedBy: 'goldDropOff',
    tags: ['harvester'],
    populationCost: 0,
    isHarvester: true,
    cargoCapacity: BALANCE.goldCart.cargoCapacity,
    tooltip:
      'Automatic gold harvester (orc variant of the Gold Cart, identical economy). Drives between a known reachable vein and a friendly Spoils Yard. Costs no population.',
    strongAgainst: [],
    weakAgainst: ['iron-knights', 'boar-riders', 'grove-blades', 'stag-riders', 'war-elephant'],
  }),
  'gold-wain': unit({
    id: 'gold-wain',
    faction: 'elves',
    name: 'Gold Wain',
    unitClass: 'harvester',
    roleDescription: 'Gold harvester',
    targetRole: 'harvester',
    armorClass: 'unarmored',
    price: BALANCE.goldCart.replacementPrice,
    trainingTicks: 120,
    health: 300,
    speedTilesPerSecond: 2.6,
    sightTiles: 6,
    weapon: null,
    producedBy: 'goldDropOff',
    tags: ['harvester'],
    populationCost: 0,
    isHarvester: true,
    cargoCapacity: BALANCE.goldCart.cargoCapacity,
    tooltip:
      'Automatic gold harvester (elven variant of the Gold Cart, identical economy). Drives between a known reachable vein and a friendly Gold Exchange. Costs no population.',
    strongAgainst: [],
    weakAgainst: ['iron-knights', 'boar-riders', 'grove-blades', 'stag-riders', 'war-elephant'],
  }),
};

// ---------------------------------------------------------------------------
// Lookup helpers.
// ---------------------------------------------------------------------------

/** Returns the definition of a unit by id. */
export function getUnitDefinition(id: UnitId): UnitDefinition {
  return UNITS[id];
}

/** Returns all unit definitions of one faction (including its Gold Cart). */
export function getUnitsForFaction(faction: FactionId): UnitDefinition[] {
  return Object.values(UNITS).filter((definition) => definition.faction === faction);
}

/** Returns all unit ids, optionally filtered by faction. */
export function getUnitIds(faction?: FactionId): UnitId[] {
  return Object.values(UNITS)
    .filter((definition) => !faction || definition.faction === faction)
    .map((definition) => definition.id);
}

/** Returns true for regular companies with BALANCE.companySize members. */
export function isRegularCompany(definition: UnitDefinition): boolean {
  return definition.memberCount === BALANCE.companySize;
}

/**
 * Returns the total incoming damage multiplier for a defender hit by a damage
 * type: the central armor matrix times the defender's own incoming
 * multipliers (e.g. a Stone Golem resists ranged damage).
 */
export function getDefenseMultiplier(
  defender: UnitDefinition | BuildingDefinition,
  damageType: DamageType,
): number {
  const own: Partial<Record<DamageType, number>> =
    'incomingDamageMultipliers' in defender ? defender.incomingDamageMultipliers : {};
  return getDamageTypeMultiplier(damageType, defender.armorClass) * (own[damageType] ?? 1);
}

export { getEffectiveSightTiles, getEffectiveTrainingTicks };
