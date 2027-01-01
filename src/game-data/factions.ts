/**
 * Faction definitions and faction bonus helpers.
 *
 * The three factions play differently through their unit rosters and one
 * explicit bonus each. Bonus math lives here so the simulation, UI and tests
 * all apply exactly the same modifiers.
 */

import { BALANCE } from './balance';
import type {
  BuildingDefinition,
  FactionDefinition,
  FactionId,
  UnitDefinition,
  UnitId,
} from './types';
import { FACTION_IDS } from './types';

export const FACTIONS: Record<FactionId, FactionDefinition> = {
  humans: {
    id: 'humans',
    name: 'The Ironbound Crown',
    playstyle: 'Reliable combined arms, heavy cavalry and ranged siege.',
    bonusDescription:
      'Towers and gates repair 25% faster for the same gold per hit point. No bonus on the Keep.',
    bonuses: {
      repairSpeedMultiplier: {
        buildingRoles: ['lightTower', 'heavyTower', 'gate'],
        multiplier: 1.25,
      },
    },
  },
  orcs: {
    id: 'orcs',
    name: 'The Ashvein Clans',
    playstyle: 'Early pressure, gold-route raids and forced defenses.',
    bonusDescription:
      'Basic infantry and Wolf Scouts train 15% faster, with no discount on the price.',
    bonuses: {
      trainingTimeMultiplier: {
        unitIds: ['axe-mob', 'hook-spears', 'ash-slingers', 'wolf-scout'],
        multiplier: 0.85,
      },
    },
  },
  elves: {
    id: 'elves',
    name: 'The Thornveil Enclave',
    playstyle: 'Information advantage, mobile ranged companies and guided war beasts.',
    bonusDescription:
      'Glade Scouts and Watchposts have 20% greater sight range. Shared team vision works the same for all factions.',
    bonuses: {
      sightMultiplier: {
        unitIds: ['glade-scout'],
        buildingRoles: ['expansion'],
        multiplier: 1.2,
      },
    },
  },
};

/** Returns the definition of a faction. */
export function getFactionDefinition(faction: FactionId): FactionDefinition {
  return FACTIONS[faction];
}

/** Returns all faction ids in lobby order. */
export function getFactionIds(): FactionId[] {
  return [...FACTION_IDS];
}

/**
 * Returns the training time multiplier a faction applies to a unit.
 * Returns 1 when the faction has no training bonus for that unit.
 */
export function getTrainingTimeMultiplier(faction: FactionId, unitId: UnitId): number {
  const bonus = FACTIONS[faction].bonuses.trainingTimeMultiplier;
  if (bonus && bonus.unitIds.includes(unitId)) {
    return bonus.multiplier;
  }
  return 1;
}

/**
 * Returns the effective training time in ticks for a unit, including its
 * faction bonus, rounded to whole ticks (minimum 1 tick).
 */
export function getEffectiveTrainingTicks(unit: UnitDefinition): number {
  const multiplier = getTrainingTimeMultiplier(unit.faction, unit.id);
  return Math.max(1, Math.round(unit.trainingTicks * multiplier));
}

/**
 * Returns the effective sight range in tiles for a unit or building,
 * including its faction bonus (e.g. elven Glade Scouts and Watchposts).
 */
export function getEffectiveSightTiles(definition: UnitDefinition | BuildingDefinition): number {
  const bonus = FACTIONS[definition.faction].bonuses.sightMultiplier;
  if (!bonus) {
    return definition.sightTiles;
  }
  const applies =
    'memberCount' in definition
      ? bonus.unitIds.includes(definition.id)
      : bonus.buildingRoles.includes(definition.role);
  return applies ? definition.sightTiles * bonus.multiplier : definition.sightTiles;
}

/**
 * Returns the repair speed multiplier a faction applies to a building.
 * Humans repair towers and gates 25% faster; the Keep gets no bonus.
 * The gold cost per repaired hit point is identical for all factions.
 */
export function getRepairSpeedMultiplier(building: BuildingDefinition): number {
  const bonus = FACTIONS[building.faction].bonuses.repairSpeedMultiplier;
  if (bonus && bonus.buildingRoles.includes(building.role)) {
    return bonus.multiplier;
  }
  return 1;
}

/** Returns the effective repair speed in hit points per tick for a building. */
export function getRepairHpPerTick(building: BuildingDefinition): number {
  return BALANCE.repair.baseHpPerTick * getRepairSpeedMultiplier(building);
}
