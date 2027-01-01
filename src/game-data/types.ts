/**
 * Shared type definitions for the Beasts & Banners game data.
 *
 * All balance-relevant content (units, buildings, factions, maps) is described
 * by the interfaces in this module so the simulation, UI and AI can import a
 * single, stable contract. Pure data only: no runtime logic lives here except
 * the id/label constants at the bottom.
 */

/** Playable factions in The Stonewild. */
export const FACTION_IDS = ['humans', 'orcs', 'elves'] as const;
export type FactionId = (typeof FACTION_IDS)[number];

/** Handcrafted skirmish maps shipped with the game. */
export const MAP_IDS = ['ember-crossing', 'hollowwood-basin', 'the-broken-march'] as const;
export type MapId = (typeof MAP_IDS)[number];

/** AI opponent difficulty presets used by the skirmish lobby. */
export const AI_DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type AIDifficulty = (typeof AI_DIFFICULTIES)[number];

/** Map size classes offered in the skirmish lobby. */
export type MapSize = 'small' | 'medium' | 'large';

/** Terrain tile types. Gold veins are entities on top of tiles, not terrain. */
export type TerrainType = 'grass' | 'forest' | 'rock' | 'water' | 'bridge';

/** Armor classes used by the central damage matrix in `balance.ts`. */
export type ArmorClass = 'unarmored' | 'light' | 'heavy' | 'structure';

/** Damage types used by the central damage matrix in `balance.ts`. */
export type DamageType = 'melee' | 'piercing' | 'ranged' | 'siege';

/**
 * Combat classification used for the counter matrix.
 *
 * Every unit has exactly one primary `targetRole`; buildings use `structure`,
 * `wall` or `gate`. Weapons declare which roles they can attack and which
 * roles they deal bonus (or reduced) damage to.
 */
export type TargetRole =
  | 'lightInfantry'
  | 'heavyInfantry'
  | 'spearInfantry'
  | 'rangedInfantry'
  | 'lightCavalry'
  | 'heavyCavalry'
  | 'scout'
  | 'siegeEngine'
  | 'beast'
  | 'harvester'
  | 'structure'
  | 'wall'
  | 'gate';

/** Broad unit categories, used for `class:` counter references and UI grouping. */
export type UnitClass =
  | 'infantry'
  | 'ranged'
  | 'cavalry'
  | 'scout'
  | 'siege'
  | 'beast'
  | 'harvester';

/** Shared building roles. Each faction has its own named variant per role. */
export type BuildingRole =
  | 'main'
  | 'goldDropOff'
  | 'basicProduction'
  | 'heavyProduction'
  | 'siegeProduction'
  | 'expansion'
  | 'housing'
  | 'storage'
  | 'lightTower'
  | 'heavyTower'
  | 'wall'
  | 'gate';

/** Informational unit tags (used by faction bonuses and UI filters). */
export type UnitTag =
  | 'basicInfantry'
  | 'antiCavalry'
  | 'ranged'
  | 'cavalry'
  | 'scout'
  | 'siege'
  | 'beast'
  | 'harvester';

/** All unit ids, including the three faction Gold Cart variants. */
export type UnitId =
  | 'shieldguard'
  | 'royal-pikemen'
  | 'crossbow-company'
  | 'iron-knights'
  | 'scout-rider'
  | 'siege-ram'
  | 'field-trebuchet'
  | 'firepot-company'
  | 'axe-mob'
  | 'hook-spears'
  | 'ash-slingers'
  | 'boar-riders'
  | 'wolf-scout'
  | 'stone-golem'
  | 'ironjaw-ram'
  | 'marrow-ogre'
  | 'grove-blades'
  | 'thorn-wardens'
  | 'longbow-company'
  | 'stag-riders'
  | 'glade-scout'
  | 'war-elephant'
  | 'thorn-ballista'
  | 'briar-colossus'
  | 'gold-cart'
  | 'spoils-cart'
  | 'gold-wain';

/** All building ids: ten shared roles times three factions. */
export type BuildingId =
  | 'keep'
  | 'warhold'
  | 'highgrove'
  | 'gold-yard'
  | 'spoils-yard'
  | 'gold-exchange'
  | 'barracks'
  | 'war-camp'
  | 'warden-hall'
  | 'royal-stables'
  | 'runeforge'
  | 'beast-grove'
  | 'siege-workshop'
  | 'scrapworks'
  | 'thornwright-lodge'
  | 'outpost'
  | 'war-post'
  | 'watchpost'
  | 'house'
  | 'bone-hut'
  | 'grove-home'
  | 'treasury'
  | 'spoils-hoard'
  | 'gold-vault'
  | 'arrow-tower'
  | 'spike-tower'
  | 'thorn-tower'
  | 'bolt-tower'
  | 'heavy-bolt-tower'
  | 'greatbow-tower'
  | 'stone-wall'
  | 'timber-wall'
  | 'living-wall'
  | 'iron-gate'
  | 'skull-gate'
  | 'thorn-gate';

export type DefinitionId = UnitId | BuildingId;

/**
 * A reference inside a `strongAgainst` / `weakAgainst` counter list.
 *
 * - A plain definition id targets that exact unit or building.
 * - `role:<BuildingRole>` targets every building with that shared role
 *   (faction-agnostic, e.g. `role:wall`).
 * - `class:<UnitClass>` targets every unit with that class
 *   (e.g. `class:cavalry`).
 */
export type CounterRef = DefinitionId | `role:${BuildingRole}` | `class:${UnitClass}`;

/** Weapon stats for units and defensive towers. */
export interface WeaponDefinition {
  /** Damage dealt per attack. Companies deal this as one combined volley. */
  damage: number;
  /** Ticks between attacks (20 ticks per second, see BALANCE.ticksPerSecond). */
  cooldownTicks: number;
  /** Maximum attack range in tiles. */
  rangeTiles: number;
  /** Minimum attack range in tiles (0 means no minimum). */
  minRangeTiles: number;
  damageType: DamageType;
  /** Target roles this weapon is allowed to attack. */
  canAttack: readonly TargetRole[];
  /**
   * Damage multipliers per target role. Values above 1 are bonuses,
   * values below 1 are penalties. Missing roles use a multiplier of 1.
   */
  bonusVs: Partial<Record<TargetRole, number>>;
  /** Ticks needed to set up before the first shot (0 means no setup). */
  setupTicks: number;
  /** Whether the weapon can fire while the owner is moving. */
  canFireWhileMoving: boolean;
  /** Splash radius in tiles (0 means single-target damage). */
  splashRadiusTiles: number;
  /** Optional storage raid damage, used by scout weapons instead of HP damage. */
  storageRaidAmount?: number;
}

/** Data-driven definition of a single unit type. */
export interface UnitDefinition {
  id: UnitId;
  faction: FactionId;
  /** English UI name, e.g. "Shieldguard". */
  name: string;
  unitClass: UnitClass;
  /** Short English role label for tooltips, e.g. "Line infantry". */
  roleDescription: string;
  /** Primary combat classification used by the counter matrix. */
  targetRole: TargetRole;
  armorClass: ArmorClass;
  /** Gold cost of one production order. */
  price: number;
  /** Base training time in ticks, before faction bonuses. */
  trainingTicks: number;
  /**
   * Total health pool. Regular companies share one pool across their members;
   * visible members fall as the pool drops.
   */
  health: number;
  speedTilesPerSecond: number;
  /** Base sight range in tiles, before faction bonuses. */
  sightTiles: number;
  /** Null for non-combat units such as Gold Carts. */
  weapon: WeaponDefinition | null;
  /** Combat population slots reserved by one order (Gold Carts cost 0). */
  populationCost: number;
  /** Visible members per order: 10 for regular companies, 1 otherwise. */
  memberCount: number;
  /** Shared building role that produces this unit. */
  producedBy: BuildingRole;
  /** Building roles that must exist before this unit can be produced. */
  requiresRoles: readonly BuildingRole[];
  tags: readonly UnitTag[];
  /** Flavor text shown in the tooltip after the generated stats. */
  tooltip: string;
  /** Main counters: what this definition is strong against. */
  strongAgainst: readonly CounterRef[];
  /** Main counters: what this definition is weak against. */
  weakAgainst: readonly CounterRef[];
  /** Extra incoming damage multipliers per damage type (default 1). */
  incomingDamageMultipliers: Partial<Record<DamageType, number>>;
  /** True for Gold Cart variants; they harvest gold automatically. */
  isHarvester: boolean;
  /** Gold carried per trip for harvesters (0 for other units). */
  cargoCapacity: number;
}

/** Data-driven definition of a single building type. */
export interface BuildingDefinition {
  id: BuildingId;
  faction: FactionId;
  /** English UI name, e.g. "Gold Yard". */
  name: string;
  role: BuildingRole;
  /** Gold cost. The main building costs 0 because it is the start building. */
  price: number;
  /** Construction time in ticks (0 for the starting main building). */
  buildTicks: number;
  health: number;
  armorClass: 'structure';
  sightTiles: number;
  /** Footprint in tiles. */
  footprint: { width: number; height: number };
  /** Building roles that must exist before this building can be placed. */
  requiresRoles: readonly BuildingRole[];
  /** Units this building can produce (empty for non-production buildings). */
  produces: readonly UnitId[];
  /** Defensive weapon for towers; null for all other buildings. */
  weapon: WeaponDefinition | null;
  /** Build radius granted in tiles; 0 for buildings that grant none. */
  buildRadiusTiles: number;
  /** True for Base Camps: they may be placed outside every friendly build range (still inside visible territory). */
  ignoresBuildRange: boolean;
  /** Whether the finished building blocks movement (walls, gates, main). */
  blocksMovement: boolean;
  /** Whether the building appears in the build menu. */
  canBeBuilt: boolean;
  /** Whether this is the starting main building of a faction. */
  isStartingBuilding: boolean;
  /** Whether players can repair this building for gold. */
  isRepairable: boolean;
  /** Whether this building can be sold. The Keep is never sellable. */
  isSellable: boolean;
  /** Free Gold Carts included when the first Gold Yard completes. */
  includedHarvesters: number;
  /** Army places added while this building is active (Houses). */
  populationBonus: number;
  /** Gold reserve capacity added while this building is active (Storage). */
  storageCapacity: number;
  /** Flavor text shown in the tooltip after the generated stats. */
  tooltip: string;
  strongAgainst: readonly CounterRef[];
  weakAgainst: readonly CounterRef[];
  /** Counter-matrix classification: structure, wall or gate. */
  targetRole: TargetRole;
}

/** Faction bonus modifiers. All multipliers apply to base stats. */
export interface FactionBonuses {
  /** Training time multiplier for the listed units (e.g. 0.85 = 15% faster). */
  trainingTimeMultiplier?: {
    unitIds: readonly UnitId[];
    multiplier: number;
  };
  /** Sight multiplier for the listed units and building roles. */
  sightMultiplier?: {
    unitIds: readonly UnitId[];
    buildingRoles: readonly BuildingRole[];
    multiplier: number;
  };
  /** Repair speed multiplier for the listed building roles (same gold per HP). */
  repairSpeedMultiplier?: {
    buildingRoles: readonly BuildingRole[];
    multiplier: number;
  };
}

/** Data-driven definition of a playable faction. */
export interface FactionDefinition {
  id: FactionId;
  /** English UI name, e.g. "The Ironbound Crown". */
  name: string;
  /** One-line English playstyle description. */
  playstyle: string;
  /** English description of the faction bonus for the UI. */
  bonusDescription: string;
  bonuses: FactionBonuses;
}

/** Symmetry transforms a map definition declares itself invariant under. */
export type SymmetryType = 'mirrorVertical' | 'mirrorHorizontal' | 'rotate180';

/** A selectable start position in a map. */
export interface StartSlot {
  /** Zero-based slot index used by the skirmish lobby. */
  slot: number;
  x: number;
  y: number;
  /** English slot name, e.g. "Northwest". */
  name: string;
}

/** A finite gold vein on a map definition. */
export interface GoldVein {
  id: string;
  x: number;
  y: number;
  /** Total finite gold in the vein. */
  amount: number;
  /** Contested veins sit between bases; base veins sit near a start slot. */
  contested: boolean;
}

/** A gold vein instance in a live match, with mutable remaining gold. */
export interface GoldVeinInstance extends GoldVein {
  remaining: number;
}

/** Immutable, deterministic map definition (template for match creation). */
export interface MapDefinition {
  id: MapId;
  /** English UI name, e.g. "Ember Crossing". */
  name: string;
  /** Short English description shown in the skirmish lobby. */
  description: string;
  size: MapSize;
  width: number;
  height: number;
  /** Number of start slots (2, 4 or 8). */
  maxSlots: number;
  /** Symmetries the terrain, starts and gold veins are invariant under. */
  symmetry: readonly SymmetryType[];
  /** Terrain rows indexed as terrain[y][x]. */
  terrain: readonly (readonly TerrainType[])[];
  startSlots: readonly StartSlot[];
  goldVeins: readonly GoldVein[];
}

/** Mutable per-match map instance created from a MapDefinition. */
export interface GameMap {
  definition: MapDefinition;
  width: number;
  height: number;
  /** Mutable terrain copy; the simulation may change tiles (e.g. walls). */
  terrain: TerrainType[][];
  startSlots: StartSlot[];
  /** Mutable gold veins with per-match remaining amounts. */
  goldVeins: GoldVeinInstance[];
}

/** Walkability/buildability/sight properties of a terrain type. */
export interface TerrainProperties {
  walkable: boolean;
  buildable: boolean;
  blocksSight: boolean;
}

/** English labels for building roles (used in tooltips and counter lists). */
export const BUILDING_ROLE_LABELS: Record<BuildingRole, string> = {
  main: 'Main buildings',
  goldDropOff: 'Gold drop-offs',
  basicProduction: 'Basic production buildings',
  heavyProduction: 'Heavy production buildings',
  siegeProduction: 'Siege production buildings',
  expansion: 'Forward base camps',
  housing: 'Housing',
  storage: 'Gold storage',
  lightTower: 'Light towers',
  heavyTower: 'Heavy towers',
  wall: 'Walls',
  gate: 'Gates',
};

/** English labels for unit classes (used in tooltips and counter lists). */
export const UNIT_CLASS_LABELS: Record<UnitClass, string> = {
  infantry: 'Infantry',
  ranged: 'Ranged companies',
  cavalry: 'Cavalry',
  scout: 'Scouts',
  siege: 'Siege engines',
  beast: 'War beasts',
  harvester: 'Gold carts',
};

/** English labels for target roles (used in tooltips). */
export const TARGET_ROLE_LABELS: Record<TargetRole, string> = {
  lightInfantry: 'Light infantry',
  heavyInfantry: 'Heavy infantry',
  spearInfantry: 'Spear infantry',
  rangedInfantry: 'Ranged infantry',
  lightCavalry: 'Light cavalry',
  heavyCavalry: 'Heavy cavalry',
  scout: 'Scouts',
  siegeEngine: 'Siege engines',
  beast: 'War beasts',
  harvester: 'Gold carts',
  structure: 'Buildings',
  wall: 'Walls',
  gate: 'Gates',
};

/** English labels for armor classes (used in tooltips). */
export const ARMOR_CLASS_LABELS: Record<ArmorClass, string> = {
  unarmored: 'Unarmored',
  light: 'Light armor',
  heavy: 'Heavy armor',
  structure: 'Structure',
};
