import {
  BALANCE,
  BUILDINGS,
  FACTIONS,
  MAP_IDS,
  UNITS,
  createGameMap,
  formatCounterList,
  getBuildingsForFaction,
  getUnitsForFaction,
  listMapDefinitions,
} from './index';
import type {
  BuildingDefinition,
  BuildingRole as DataBuildingRole,
  FactionId as DataFactionId,
  MapId,
  TargetRole,
  UnitDefinition,
  WeaponDefinition,
} from './types';
import type {
  ArmorClass,
  AttackKind,
  BuildingRole,
  BuildingRules,
  DamageArmor,
  FactionRules,
  RulesRegistry,
  TargetType,
  UnitRole,
  UnitRules,
  WeaponRules,
} from '../simulation/rules';
import type { FactionId, SimulationMap, TerrainType } from '../simulation/types';

const ROLE_MAP: Record<DataBuildingRole, BuildingRole> = {
  main: 'keep',
  goldDropOff: 'goldYard',
  basicProduction: 'barracks',
  heavyProduction: 'heavy',
  siegeProduction: 'siegeWorkshop',
  expansion: 'outpost',
  housing: 'housing',
  storage: 'storage',
  lightTower: 'lightTower',
  heavyTower: 'heavyTower',
  wall: 'wall',
  gate: 'gate',
};

const ATTACK_KIND: Record<WeaponDefinition['damageType'], AttackKind> = {
  melee: 'melee',
  piercing: 'bolt',
  ranged: 'arrow',
  siege: 'siege',
};

const FACTION_PRESENTATION: Record<DataFactionId, { color: string; emblem: string }> = {
  humans: { color: '#d7b56d', emblem: 'C' },
  orcs: { color: '#c96f62', emblem: 'A' },
  elves: { color: '#7fa36b', emblem: 'T' },
};

function mapRole(role: DataBuildingRole): BuildingRole {
  return ROLE_MAP[role];
}

function mapWeapon(weapon: WeaponDefinition, passage?: { wall: number; gate: number }): WeaponRules {
  const damageVs = { ...weapon.bonusVs } as Partial<Record<ArmorClass, number>>;
  // Regular (non-siege) weapons barely damage walls and gates: the central
  // nonSiegeVsPassage multiplier folds into their effective wall/gate bonus
  // (weapons without an explicit bonus count as 1). Siege-tagged units and
  // buildings pass no passage multiplier and keep their full damage.
  if (passage) {
    if (weapon.canAttack.includes('wall')) damageVs.wall = (damageVs.wall ?? 1) * passage.wall;
    if (weapon.canAttack.includes('gate')) damageVs.gate = (damageVs.gate ?? 1) * passage.gate;
  }
  return {
    range: weapon.rangeTiles,
    minimumRange: weapon.minRangeTiles,
    damage: weapon.damage,
    attackTicks: weapon.cooldownTicks,
    targets: [...weapon.canAttack] as TargetType[],
    damageVs,
    kind: ATTACK_KIND[weapon.damageType],
    setupTicks: weapon.setupTicks,
    canFireWhileMoving: weapon.canFireWhileMoving,
    damageType: weapon.damageType,
    armorMultipliers: { ...BALANCE.damageTypeVsArmor[weapon.damageType] } as Partial<Record<DamageArmor, number>>,
    splashRadius: weapon.splashRadiusTiles,
    storageRaidAmount: weapon.storageRaidAmount,
  };
}

function unitRadius(definition: UnitDefinition): number {
  if (definition.unitClass === 'beast') return 0.85;
  if (definition.unitClass === 'siege') return 0.55;
  if (definition.unitClass === 'harvester') return 0.5;
  if (definition.unitClass === 'cavalry') return 0.45;
  if (definition.unitClass === 'scout') return 0.3;
  return definition.memberCount > 1 ? 0.38 : 0.32;
}

function mapUnit(definition: UnitDefinition): UnitRules {
  const role: UnitRole = definition.unitClass === 'harvester' ? 'economy' : definition.unitClass;
  return {
    id: definition.id,
    name: definition.name,
    faction: definition.faction,
    role,
    description: definition.tooltip,
    counter: `Weak against: ${formatCounterList(definition.weakAgainst)}`,
    cost: definition.price,
    buildTicks: definition.trainingTicks,
    maxHealth: definition.health,
    speed: definition.speedTilesPerSecond,
    sight: definition.sightTiles,
    radius: unitRadius(definition),
    armor: definition.targetRole as ArmorClass,
    damageArmor: definition.armorClass,
    incomingDamageMultipliers: { ...definition.incomingDamageMultipliers },
    population: definition.populationCost,
    members: definition.memberCount,
    producer: mapRole(definition.producedBy),
    requiresRoles: definition.requiresRoles.map(mapRole),
    weapon: definition.weapon
      ? mapWeapon(definition.weapon, definition.tags.includes('siege') ? undefined : BALANCE.nonSiegeVsPassage)
      : undefined,
    canHarvest: definition.isHarvester,
    cargoCapacity: definition.cargoCapacity,
  };
}

function mapBuilding(definition: BuildingDefinition): BuildingRules {
  return {
    id: definition.id,
    name: definition.name,
    faction: definition.faction,
    role: mapRole(definition.role),
    description: definition.tooltip,
    cost: definition.price,
    buildTicks: definition.buildTicks,
    maxHealth: definition.health,
    sight: definition.sightTiles,
    buildRadius: definition.buildRadiusTiles,
    ignoresBuildRange: definition.ignoresBuildRange,
    width: definition.footprint.width,
    height: definition.footprint.height,
    requiresRoles: definition.requiresRoles.map(mapRole),
    produces: [...definition.produces],
    weapon: definition.weapon ? mapWeapon(definition.weapon) : undefined,
    blocksMovement: definition.blocksMovement,
    damageArmor: definition.armorClass,
    includedHarvesters: definition.includedHarvesters,
    populationBonus: definition.populationBonus,
    storageCapacity: definition.storageCapacity,
  };
}

function mapFaction(id: DataFactionId): FactionRules {
  const definition = FACTIONS[id];
  const trainingTicksMultiplier: Record<string, number> = {};
  const training = definition.bonuses.trainingTimeMultiplier;
  if (training) {
    for (const unitId of training.unitIds) trainingTicksMultiplier[unitId] = training.multiplier;
  }
  const sightMultiplier: Record<string, number> = {};
  const sight = definition.bonuses.sightMultiplier;
  if (sight) {
    for (const unitId of sight.unitIds) sightMultiplier[unitId] = sight.multiplier;
    for (const role of sight.buildingRoles) {
      for (const building of Object.values(BUILDINGS)) {
        if (building.faction === id && building.role === role) sightMultiplier[building.id] = sight.multiplier;
      }
    }
  }
  const repairSpeedMultiplier: Partial<Record<BuildingRole, number>> = {};
  const repair = definition.bonuses.repairSpeedMultiplier;
  if (repair) {
    for (const role of repair.buildingRoles) repairSpeedMultiplier[mapRole(role)] = repair.multiplier;
  }
  return {
    id: id as FactionId,
    name: definition.name,
    description: definition.playstyle,
    bonus: definition.bonusDescription,
    color: FACTION_PRESENTATION[id].color,
    emblem: FACTION_PRESENTATION[id].emblem,
    trainingTicksMultiplier,
    sightMultiplier,
    repairSpeedMultiplier,
  };
}

export function createGameRegistry(): RulesRegistry {
  const units = new Map<string, UnitRules>(Object.values(UNITS).map((definition) => [definition.id, mapUnit(definition)]));
  const buildings = new Map<string, BuildingRules>(Object.values(BUILDINGS).map((definition) => [definition.id, mapBuilding(definition)]));
  const factions = new Map(DataFactionIds().map((id) => [id, mapFaction(id)]));
  return {
    balance: {
      ticksPerSecond: BALANCE.ticksPerSecond,
      startGold: BALANCE.startingGold,
      armyLimit: BALANCE.populationCap,
      maxArmyLimit: BALANCE.maxPopulationCap,
      liquidGoldCapacity: BALANCE.liquidGoldCapacity,
      cartCapacity: BALANCE.goldCart.cargoCapacity,
      cartLoadTicks: BALANCE.goldCart.harvestTicks,
      cartUnloadTicks: BALANCE.goldCart.unloadTicks,
      replacementCartCost: BALANCE.goldCart.replacementPrice,
      startedRefundRatio: BALANCE.refundRates.inProgress,
      repairGoldPerHealth: BALANCE.repair.goldPerHp,
      repairHealthPerTick: BALANCE.repair.baseHpPerTick,
      maxBuildQueue: BALANCE.queueLimits.sharedBuildOrders,
      maxProductionQueue: BALANCE.queueLimits.productionOrdersPerBuilding,
    },
    getUnit: (id) => units.get(id),
    getBuilding: (id) => buildings.get(id),
    getFaction: (id) => {
      const faction = factions.get(id as DataFactionId);
      if (!faction) throw new Error(`Unknown faction ${id}`);
      return faction;
    },
    unitsForFaction: (faction) => getUnitsForFaction(faction as DataFactionId).map((definition) => units.get(definition.id)!),
    buildingsForFaction: (faction) => getBuildingsForFaction(faction as DataFactionId).map((definition) => buildings.get(definition.id)!),
  };
}

function DataFactionIds(): DataFactionId[] {
  return ['humans', 'orcs', 'elves'];
}

export function isMapId(value: string): value is MapId {
  return (MAP_IDS as readonly string[]).includes(value);
}

export function toSimulationMap(mapId: MapId): SimulationMap {
  const map = createGameMap(mapId);
  return {
    id: map.definition.id,
    name: map.definition.name,
    size: map.definition.size,
    width: map.width,
    height: map.height,
    description: map.definition.description,
    terrain: map.terrain.flat() as TerrainType[],
    starts: map.startSlots.map((start) => ({
      id: `start-${start.slot}`,
      name: start.name,
      x: start.x,
      y: start.y,
    })),
    goldVeins: map.goldVeins.map((vein, index) => ({
      id: index + 1,
      x: vein.x,
      y: vein.y,
      amount: vein.remaining,
      maxAmount: vein.amount,
    })),
  };
}

export function listSimulationMaps(): SimulationMap[] {
  return listMapDefinitions().map((definition) => toSimulationMap(definition.id));
}

export function targetRoleName(role: TargetRole): string {
  return role.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase());
}
