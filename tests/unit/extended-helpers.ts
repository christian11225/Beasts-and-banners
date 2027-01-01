/**
 * Shared helpers for the extended behavioral integration tests.
 *
 * Unlike tests/unit/helpers.ts (which uses a reduced fake rules registry),
 * these helpers run every scenario against the REAL game data
 * (src/game-data via createGameRegistry) on a flat, deterministic stage map,
 * so behavioral expectations can be derived from the shipped balance data.
 */

import { createGameRegistry } from '../../src/game-data/adapter';
import { BALANCE, getDamageTypeMultiplier } from '../../src/game-data/balance';
import { BUILDINGS } from '../../src/game-data/buildings';
import { getRepairSpeedMultiplier } from '../../src/game-data/factions';
import type { BuildingId, UnitId } from '../../src/game-data/types';
import { getUnitDefinition } from '../../src/game-data/units';
import { resetCombatBudget, updateCombat } from '../../src/simulation/combat';
import { Simulation } from '../../src/simulation/simulation';
import { spawnUnit } from '../../src/simulation/state';
import type { FactionId, Point, SimulationMap, SkirmishConfig } from '../../src/simulation/types';
import { recomputeVisibility } from '../../src/simulation/visibility';

export const STAGE_SIZE = 24;

/** Flat all-grass stage without gold veins; starts are supplied per scenario. */
export function flatStage(starts: Point[], size = STAGE_SIZE): SimulationMap {
  return {
    id: 'extended-flat',
    name: 'Extended Flat Stage',
    size: 'small',
    width: size,
    height: size,
    description: 'Flat deterministic stage for extended behavioral tests',
    terrain: Array.from({ length: size * size }, () => 'grass' as const),
    starts: starts.map((point, index) => ({ id: `start-${index}`, name: `Start ${index}`, x: point.x, y: point.y })),
    goldVeins: [],
  };
}

export interface ExtendedPlayerSpec {
  faction: FactionId;
  team: number;
  control?: 'human' | 'ai';
}

export function extendedConfig(starts: Point[], players: ExtendedPlayerSpec[], seed = 7): SkirmishConfig {
  return {
    mapId: 'extended-flat',
    seed,
    players: players.map((spec, index) => ({
      slot: index,
      faction: spec.faction,
      team: spec.team,
      control: spec.control ?? (index === 0 ? 'human' : 'ai'),
      difficulty: 'normal',
      startPositionId: `start-${index}`,
      name: `Player ${index}`,
    })),
  };
}

export function createExtendedSimulation(
  starts: Point[],
  players: ExtendedPlayerSpec[],
  seed = 7,
): Simulation {
  const simulation = new Simulation(extendedConfig(starts, players, seed), flatStage(starts), createGameRegistry());
  disableAi(simulation);
  return simulation;
}

/** Freezes every AI player (optionally except one) so scenarios stay deterministic. */
export function disableAi(simulation: Simulation, exceptPlayerId?: number): void {
  for (const player of simulation.state.players) {
    if (player.control === 'ai' && player.id !== exceptPlayerId) {
      player.ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
      player.ai.nextScoutTick = Number.MAX_SAFE_INTEGER;
    }
  }
}

/** Standard two-player stage: player 0 west, player 1 east. */
export function duelSimulation(
  player0Faction: FactionId,
  player1Faction: FactionId,
): Simulation {
  return createExtendedSimulation(
    [{ x: 2, y: 12 }, { x: 21, y: 12 }],
    [
      { faction: player0Faction, team: 0, control: 'human' },
      { faction: player1Faction, team: 1 },
    ],
  );
}

/**
 * Damage one attack of `attackerTypeId` deals to a unit of `defenderTypeId`,
 * derived purely from the shipped game data: weapon damage, the bonusVs entry
 * for the defender's target role, the central damage-type-vs-armor matrix and
 * the defender's own incoming damage multipliers. Company member scaling is
 * 1 at full health and therefore omitted.
 */
export function expectedUnitHitDamage(attackerTypeId: UnitId, defenderTypeId: UnitId): number {
  const attacker = getUnitDefinition(attackerTypeId);
  const defender = getUnitDefinition(defenderTypeId);
  const weapon = attacker.weapon;
  if (!weapon) throw new Error(`${attackerTypeId} has no weapon`);
  const bonus = weapon.bonusVs[defender.targetRole] ?? 1;
  const matrix = getDamageTypeMultiplier(weapon.damageType, defender.armorClass);
  const incoming = defender.incomingDamageMultipliers[weapon.damageType] ?? 1;
  return weapon.damage * bonus * matrix * incoming;
}

/** Same derivation as expectedUnitHitDamage but against a building definition. */
export function expectedBuildingHitDamage(attackerTypeId: UnitId, buildingTypeId: BuildingId): number {
  const attacker = getUnitDefinition(attackerTypeId);
  const building = BUILDINGS[buildingTypeId];
  const weapon = attacker.weapon;
  if (!weapon) throw new Error(`${attackerTypeId} has no weapon`);
  const bonus = weapon.bonusVs[building.targetRole] ?? 1;
  const matrix = getDamageTypeMultiplier(weapon.damageType, building.armorClass);
  return weapon.damage * bonus * matrix;
}

/**
 * Runs one isolated combat step between exactly two units on the flat stage
 * and returns the health the defender lost. Used to compare observed damage
 * against the data-derived expectations above.
 */
export function singleHitDamage(
  attackerTypeId: UnitId,
  attackerFaction: FactionId,
  defenderTypeId: UnitId,
  defenderFaction: FactionId,
): number {
  const simulation = duelSimulation(defenderFaction, attackerFaction);
  simulation.state.units = [];
  const defender = spawnUnit(simulation.state, simulation.registry, 0, defenderTypeId, { x: 10, y: 12 });
  const attacker = spawnUnit(simulation.state, simulation.registry, 1, attackerTypeId, { x: 11, y: 12 });
  recomputeVisibility(simulation.state, simulation.registry, true);
  const result = simulation.issue({ type: 'attack', playerId: 1, unitIds: [attacker.id], targetId: defender.id });
  if (!result.ok) throw new Error(`Setup attack order rejected: ${result.reason ?? 'unknown reason'}`);
  resetCombatBudget(simulation.state);
  updateCombat(simulation.state, simulation.registry);
  return defender.maxHealth - defender.health;
}

/**
 * Repairs: expected hit points restored per tick, derived from the shipped
 * faction bonus data (getRepairSpeedMultiplier) and the central balance
 * constants — independent of the simulation's own repair code path.
 */
export function expectedRepairHpPerTick(buildingTypeId: BuildingId): number {
  const building = BUILDINGS[buildingTypeId];
  return Math.max(1, Math.round(BALANCE.repair.baseHpPerTick * getRepairSpeedMultiplier(building)));
}

/** Repairs: expected gold cost per tick (price per hit point is faction-independent). */
export function expectedRepairGoldPerTick(buildingTypeId: BuildingId): number {
  return expectedRepairHpPerTick(buildingTypeId) * BALANCE.repair.goldPerHp;
}
