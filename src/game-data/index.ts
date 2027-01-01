/**
 * Public API of the game-data module.
 *
 * The simulation, UI, AI and tests import from here (or from the individual
 * entry points: types.ts, balance.ts, factions.ts, units.ts, buildings.ts,
 * maps.ts, tooltips.ts). All content is data-driven and deterministic.
 */

// ----- Types and shared constants ------------------------------------------
export type {
  AIDifficulty,
  ArmorClass,
  BuildingDefinition,
  BuildingId,
  BuildingRole,
  CounterRef,
  DamageType,
  DefinitionId,
  FactionBonuses,
  FactionDefinition,
  FactionId,
  GameMap,
  GoldVein,
  GoldVeinInstance,
  MapDefinition,
  MapId,
  MapSize,
  StartSlot,
  SymmetryType,
  TargetRole,
  TerrainProperties,
  TerrainType,
  UnitClass,
  UnitDefinition,
  UnitId,
  UnitTag,
  WeaponDefinition,
} from './types';
export {
  AI_DIFFICULTIES,
  ARMOR_CLASS_LABELS,
  BUILDING_ROLE_LABELS,
  FACTION_IDS,
  MAP_IDS,
  TARGET_ROLE_LABELS,
  UNIT_CLASS_LABELS,
} from './types';

// ----- Central balance constants -------------------------------------------
export { BALANCE, getDamageTypeMultiplier, getRepairGoldCost } from './balance';
export type { BalanceConfig } from './balance';

// ----- Factions and bonus helpers ------------------------------------------
export {
  FACTIONS,
  getEffectiveSightTiles,
  getEffectiveTrainingTicks,
  getFactionDefinition,
  getFactionIds,
  getRepairHpPerTick,
  getRepairSpeedMultiplier,
  getTrainingTimeMultiplier,
} from './factions';

// ----- Units ----------------------------------------------------------------
export {
  UNITS,
  getDefenseMultiplier,
  getUnitDefinition,
  getUnitIds,
  getUnitsForFaction,
  isRegularCompany,
} from './units';

// ----- Buildings ------------------------------------------------------------
export {
  BUILDINGS,
  getBuildableBuildings,
  getBuildingByRole,
  getBuildingDefinition,
  getBuildingsForFaction,
  getUnitsProducedBy,
} from './buildings';

// ----- Tooltips and counter resolution --------------------------------------
export {
  formatCounterList,
  formatCounterRef,
  getBuildingTooltip,
  getUnitTooltip,
  resolveCounterRefs,
} from './tooltips';

// ----- Maps -----------------------------------------------------------------
export {
  MAPS,
  TERRAIN_PROPERTIES,
  applySymmetry,
  blocksSightTerrain,
  buildMapDefinition,
  createGameMap,
  createGameMapFromDefinition,
  getMapDefinition,
  getMapIds,
  getMapsBySize,
  getRemainingGold,
  getStartSlot,
  getTotalGoldAmount,
  isBuildableTerrain,
  isWalkableTerrain,
  listMapDefinitions,
} from './maps';
