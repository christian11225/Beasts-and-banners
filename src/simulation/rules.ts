import type { FactionId } from './types';

export type UnitRole = 'infantry' | 'ranged' | 'cavalry' | 'scout' | 'siege' | 'beast' | 'economy';
export type BuildingRole = 'keep' | 'goldYard' | 'barracks' | 'heavy' | 'siegeWorkshop' | 'outpost' | 'housing' | 'storage' | 'lightTower' | 'heavyTower' | 'wall' | 'gate';
export type ArmorClass =
  | 'light' | 'armored' | 'cavalry' | 'beast' | 'siege' | 'structure' | 'wall' | 'gate'
  | 'lightInfantry' | 'heavyInfantry' | 'spearInfantry' | 'rangedInfantry'
  | 'lightCavalry' | 'heavyCavalry' | 'scout' | 'siegeEngine' | 'harvester';
export type DamageArmor = 'unarmored' | 'light' | 'heavy' | 'structure';
export type DamageType = 'melee' | 'piercing' | 'ranged' | 'siege';
export type TargetType = 'unit' | 'building' | ArmorClass;
export type AttackKind = 'melee' | 'arrow' | 'bolt' | 'siege';

export interface WeaponRules {
  range: number;
  minimumRange?: number;
  damage: number;
  attackTicks: number;
  targets: TargetType[];
  damageVs?: Partial<Record<ArmorClass, number>>;
  kind: AttackKind;
  setupTicks?: number;
  canFireWhileMoving?: boolean;
  damageType?: DamageType;
  armorMultipliers?: Partial<Record<DamageArmor, number>>;
  splashRadius?: number;
  /** Gold stolen per attack when this weapon raids an active storage building. */
  storageRaidAmount?: number;
}

export interface UnitRules {
  id: string;
  name: string;
  faction: FactionId | 'shared';
  role: UnitRole;
  description: string;
  counter: string;
  cost: number;
  buildTicks: number;
  maxHealth: number;
  speed: number;
  sight: number;
  radius: number;
  /** Target role used by the visible counter matrix. */
  armor: ArmorClass;
  /** Armor class used by the central damage-type matrix. */
  damageArmor?: DamageArmor;
  incomingDamageMultipliers?: Partial<Record<DamageType, number>>;
  population: number;
  members: number;
  producer: BuildingRole;
  requires?: BuildingRole;
  requiresRoles?: BuildingRole[];
  weapon?: WeaponRules;
  canHarvest?: boolean;
  cargoCapacity?: number;
}

export interface BuildingRules {
  id: string;
  name: string;
  faction: FactionId | 'shared';
  role: BuildingRole;
  description: string;
  cost: number;
  buildTicks: number;
  maxHealth: number;
  sight: number;
  buildRadius: number;
  /** Base Camps may be placed outside every friendly build range (visible tiles only). */
  ignoresBuildRange: boolean;
  width: number;
  height: number;
  requires?: BuildingRole;
  requiresRoles?: BuildingRole[];
  produces?: string[];
  weapon?: WeaponRules;
  blocksMovement: boolean;
  damageArmor?: DamageArmor;
  includedHarvesters: number;
  populationBonus: number;
  storageCapacity: number;
}

export interface FactionRules {
  id: FactionId;
  name: string;
  description: string;
  bonus: string;
  color: string;
  emblem: string;
  trainingTicksMultiplier?: Partial<Record<string, number>>;
  sightMultiplier?: Partial<Record<string, number>>;
  repairSpeedMultiplier?: Partial<Record<BuildingRole, number>>;
}

export interface BalanceRules {
  ticksPerSecond: number;
  startGold: number;
  /** Base army places before active Houses. */
  armyLimit: number;
  maxArmyLimit: number;
  liquidGoldCapacity: number;
  cartCapacity: number;
  cartLoadTicks: number;
  cartUnloadTicks: number;
  replacementCartCost: number;
  startedRefundRatio: number;
  repairGoldPerHealth: number;
  repairHealthPerTick: number;
  maxBuildQueue: number;
  maxProductionQueue: number;
}

export interface RulesRegistry {
  balance: BalanceRules;
  getUnit(id: string): UnitRules | undefined;
  getBuilding(id: string): BuildingRules | undefined;
  getFaction(id: FactionId): FactionRules;
  unitsForFaction(faction: FactionId): UnitRules[];
  buildingsForFaction(faction: FactionId): BuildingRules[];
}

export function trainingTicks(registry: RulesRegistry, unit: UnitRules, faction: FactionId): number {
  const multiplier = registry.getFaction(faction).trainingTicksMultiplier?.[unit.id] ?? 1;
  return Math.max(1, Math.round(unit.buildTicks * multiplier));
}

export function sightRange(registry: RulesRegistry, typeId: string, faction: FactionId, baseSight: number): number {
  const multiplier = registry.getFaction(faction).sightMultiplier?.[typeId] ?? 1;
  return baseSight * multiplier;
}

export function damageAgainst(
  weapon: WeaponRules,
  armor: ArmorClass,
  damageArmor: DamageArmor = 'light',
  incomingMultiplier = 1,
): number {
  return weapon.damage
    * (weapon.damageVs?.[armor] ?? 1)
    * (weapon.armorMultipliers?.[damageArmor] ?? 1)
    * incomingMultiplier;
}
