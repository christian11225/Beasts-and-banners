import { describe, expect, it } from 'vitest';
import { AI_BALANCE } from '../../src/game-data/balance';
import { resetCombatBudget, updateCombat } from '../../src/simulation/combat';
import { resetMovementBudget, updateMovement } from '../../src/simulation/movement';
import { updateAi } from '../../src/simulation/ai';
import { createBuilding, removeUnit, spawnUnit } from '../../src/simulation/state';
import type { GameState, PlayerState, Point, UnitEntity } from '../../src/simulation/types';
import { recomputeVisibility } from '../../src/simulation/visibility';
import { tileIndex } from '../../src/simulation/geometry';
import { createTestSimulation } from './helpers';

function place(unit: UnitEntity, point: Point): void {
  unit.x = point.x;
  unit.y = point.y;
  unit.previousX = point.x;
  unit.previousY = point.y;
}

function simulationFor(difficulty: 'easy' | 'normal' | 'hard') {
  const simulation = createTestSimulation(false);
  for (const unit of [...simulation.state.units]) removeUnit(simulation.state, unit, false);
  for (const player of simulation.state.players) {
    player.usedPopulation = 0;
    player.reservedPopulation = 0;
    player.buildQueue = [];
    player.gold = 0;
    player.explored.fill(0);
    player.visible.fill(0);
  }
  const ai = simulation.state.players[1];
  ai.difficulty = difficulty;
  ai.ai.nextThinkTick = 0;
  ai.ai.nextScoutTick = Number.MAX_SAFE_INTEGER;
  ai.ai.nextProductionTick = Number.MAX_SAFE_INTEGER;
  ai.ai.attackTick = Number.MAX_SAFE_INTEGER;
  recomputeVisibility(simulation.state, simulation.registry, true);
  return simulation;
}

function aiPlayer(state: GameState): PlayerState {
  return state.players[1];
}

function addArmy(simulation: ReturnType<typeof simulationFor>, count: number, typeId = 'shieldguard'): UnitEntity[] {
  return Array.from({ length: count }, () => spawnUnit(simulation.state, simulation.registry, 1, typeId, { x: 12, y: 8 }));
}

function addProduction(simulation: ReturnType<typeof simulationFor>): void {
  const { state, registry } = simulation;
  createBuilding(state, registry, 1, 'barracks', { x: 9, y: 11 });
  createBuilding(state, registry, 1, 'gold-yard', { x: 9, y: 13 });
  spawnUnit(state, registry, 1, 'gold-cart', { x: 12, y: 10 }, false);
  // Keep the fixture within the finite liquid capacity; these tests need
  // enough gold for production, not an invalid overfilled treasury.
  aiPlayer(state).gold = 1500;
}

function militaryUnits(simulation: ReturnType<typeof simulationFor>): UnitEntity[] {
  return simulation.state.units.filter((unit) => {
    if (unit.ownerId !== 1) return false;
    const rules = simulation.registry.getUnit(unit.typeId);
    return Boolean(rules?.weapon && rules.role !== 'scout' && rules.role !== 'economy');
  });
}

function militaryOrders(simulation: ReturnType<typeof simulationFor>) {
  return simulation.state.buildings.filter((building) => building.ownerId === 1).flatMap((building) => (
    building.queue.filter((order) => {
      const rules = simulation.registry.getUnit(order.unitTypeId);
      return Boolean(rules?.weapon && rules.role !== 'scout' && rules.role !== 'economy');
    })
  ));
}

describe('AI pacing and defensive Easy behavior', () => {
  it('does not enqueue another military order during the production cooldown', () => {
    const simulation = simulationFor('easy');
    addProduction(simulation);
    addArmy(simulation, 1);
    simulation.state.tick = AI_BALANCE.initialProductionTicks.easy;
    aiPlayer(simulation.state).ai.nextProductionTick = 0;

    updateAi(simulation.state, simulation.registry);
    expect(militaryOrders(simulation)).toHaveLength(1);
    const nextProductionTick = aiPlayer(simulation.state).ai.nextProductionTick;
    expect(nextProductionTick).toBeGreaterThan(simulation.state.tick);

    simulation.state.tick += 1;
    aiPlayer(simulation.state).ai.nextThinkTick = 0;
    updateAi(simulation.state, simulation.registry);
    expect(militaryOrders(simulation)).toHaveLength(1);
  });

  it('stops Easy production at its military population cap', () => {
    const simulation = simulationFor('easy');
    addProduction(simulation);
    addArmy(simulation, AI_BALANCE.populationCap.easy);
    simulation.state.tick = AI_BALANCE.initialProductionTicks.easy;
    aiPlayer(simulation.state).ai.nextProductionTick = 0;

    updateAi(simulation.state, simulation.registry);
    expect(militaryOrders(simulation)).toHaveLength(0);
    expect(militaryUnits(simulation)).toHaveLength(AI_BALANCE.populationCap.easy);
  });

  it('counts reserved production against the Normal AI population cap', () => {
    const simulation = simulationFor('normal');
    addProduction(simulation);
    // The real base cap is 10; add active Houses for this AI-cap reservation
    // fixture instead of weakening the production cap check.
    createBuilding(simulation.state, simulation.registry, 1, 'bone-hut', { x: 12, y: 12 });
    addArmy(simulation, AI_BALANCE.populationCap.normal - 1);
    simulation.state.tick = AI_BALANCE.initialProductionTicks.normal;
    const barracks = simulation.state.buildings.find((building) => (
      building.ownerId === 1 && simulation.registry.getBuilding(building.typeId)?.role === 'barracks'
    ))!;
    expect(simulation.issue({
      type: 'trainUnit', playerId: 1, buildingId: barracks.id, unitTypeId: 'shieldguard',
    }).ok).toBe(true);
    expect(aiPlayer(simulation.state).reservedPopulation).toBe(1);
    aiPlayer(simulation.state).ai.nextProductionTick = 0;

    updateAi(simulation.state, simulation.registry);
    expect(militaryOrders(simulation)).toHaveLength(1);
    expect(aiPlayer(simulation.state).reservedPopulation).toBe(1);
  });

  it('does not send an Easy army toward an unexplored start when no target is visible', () => {
    const simulation = simulationFor('easy');
    const units = addArmy(simulation, 5);
    simulation.state.tick = AI_BALANCE.initialAttackTicks.easy;
    aiPlayer(simulation.state).ai.attackTick = 0;
    recomputeVisibility(simulation.state, simulation.registry, true);

    updateAi(simulation.state, simulation.registry);
    for (const unit of units) {
      expect(unit.orders.some((order) => order.type === 'attack' || order.type === 'attackMove')).toBe(false);
    }
  });

  it('sends at most one Easy company on a rare raid against a visible nearby unit', () => {
    const simulation = simulationFor('easy');
    const units = addArmy(simulation, 3);
    const scout = spawnUnit(simulation.state, simulation.registry, 1, 'scout-rider', { x: 5, y: 8 });
    const target = spawnUnit(simulation.state, simulation.registry, 0, 'shieldguard', { x: 0, y: 8 });
    units.forEach((unit) => place(unit, { x: 12, y: 8 }));
    place(scout, { x: 5, y: 8 });
    place(target, { x: 0, y: 8 });
    simulation.state.tick = AI_BALANCE.initialAttackTicks.easy;
    aiPlayer(simulation.state).ai.attackTick = 0;
    recomputeVisibility(simulation.state, simulation.registry, true);

    updateAi(simulation.state, simulation.registry);
    const attacks = units.filter((unit) => unit.orders[0]?.type === 'attack');
    expect(attacks).toHaveLength(1);
    expect(attacks[0].orders[0]?.targetId).toBe(target.id);
    expect(units.filter((unit) => unit !== attacks[0]).every((unit) => unit.orders.length === 0)).toBe(true);
  });

  it('does not attack an unexplored start with Normal AI, but defends against a visible unit', () => {
    const simulation = simulationFor('normal');
    const units = addArmy(simulation, 4);
    simulation.state.tick = AI_BALANCE.initialAttackTicks.normal;
    aiPlayer(simulation.state).ai.attackTick = 0;
    recomputeVisibility(simulation.state, simulation.registry, true);
    updateAi(simulation.state, simulation.registry);
    expect(units.every((unit) => unit.orders.length === 0)).toBe(true);

    const target = spawnUnit(simulation.state, simulation.registry, 0, 'shieldguard', { x: 8, y: 8 });
    place(target, { x: 8, y: 8 });
    recomputeVisibility(simulation.state, simulation.registry, true);
    aiPlayer(simulation.state).ai.nextThinkTick = 0;
    updateAi(simulation.state, simulation.registry);
    expect(units.some((unit) => unit.orders[0]?.type === 'attack' && unit.orders[0]?.targetId === target.id)).toBe(true);
  });
});

describe('fog boundaries for AI and filtered views', () => {
  it('clears an explicit target after vision is lost and retains only its last-seen point', () => {
    const simulation = simulationFor('normal');
    aiPlayer(simulation.state).ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
    const attacker = spawnUnit(simulation.state, simulation.registry, 1, 'shieldguard', { x: 12, y: 8 });
    const target = spawnUnit(simulation.state, simulation.registry, 0, 'shieldguard', { x: 8, y: 8 });
    place(attacker, { x: 12, y: 8 });
    place(target, { x: 8, y: 8 });
    recomputeVisibility(simulation.state, simulation.registry, true);
    expect(simulation.issue({ type: 'attack', playerId: 1, unitIds: [attacker.id], targetId: target.id }).ok).toBe(true);

    resetMovementBudget(simulation.state, 100);
    updateMovement(simulation.state, simulation.registry);
    const lastSeen = attacker.orders[0]?.point;
    expect(lastSeen).toEqual({ x: 8, y: 8 });

    place(target, { x: 0, y: 8 });
    recomputeVisibility(simulation.state, simulation.registry, true);
    resetCombatBudget(simulation.state, 100);
    updateCombat(simulation.state, simulation.registry);
    expect(attacker.targetId).toBeUndefined();
    expect(target.health).toBe(target.maxHealth);
    expect(simulation.state.events.some((event) => event.type === 'attack' && event.sourceId === attacker.id)).toBe(false);

    resetMovementBudget(simulation.state, 100);
    updateMovement(simulation.state, simulation.registry);
    expect(attacker.targetId).toBeUndefined();
    expect(attacker.orders[0]?.point).toEqual(lastSeen);
    expect(Object.keys(attacker.orders[0]?.point ?? {}).sort()).toEqual(['x', 'y']);
  });

  it('masks unexplored starts and strips internal fields from visible and last-seen enemies', () => {
    const simulation = simulationFor('normal');
    aiPlayer(simulation.state).ai.nextThinkTick = Number.MAX_SAFE_INTEGER;
    const enemy = spawnUnit(simulation.state, simulation.registry, 0, 'shieldguard', { x: 8, y: 8 });
    place(enemy, { x: 8, y: 8 });
    enemy.combatOrigin = { x: 1, y: 1 };
    enemy.suppressedTargetId = 999;
    enemy.suppressedUntilTick = 999;
    enemy.setupProgress = 4;
    enemy.cooldown = 7;
    const enemyKeep = simulation.state.buildings.find((building) => building.ownerId === 0)!;
    enemyKeep.gateOpen = true;
    enemyKeep.gateOpenTicks = 20;
    enemyKeep.repairActive = true;
    recomputeVisibility(simulation.state, simulation.registry, true);

    const visibleView = simulation.getView(1);
    const visibleEnemy = visibleView.units.find((unit) => unit.id === enemy.id)!;
    expect(visibleEnemy.combatOrigin).toBeUndefined();
    expect(visibleEnemy.suppressedTargetId).toBeUndefined();
    expect(visibleEnemy.suppressedUntilTick).toBeUndefined();
    expect(visibleEnemy.setupProgress).toBe(0);
    expect(visibleEnemy.cooldown).toBe(0);
    expect(visibleEnemy.previousX).toBe(visibleEnemy.x);
    expect(visibleView.map.starts.some((start) => start.id === 'west')).toBe(false);

    const ai = aiPlayer(simulation.state);
    ai.explored[tileIndex(simulation.state.map, 3, 8)] = 1;
    ai.explored[tileIndex(simulation.state.map, enemyKeep.x, enemyKeep.y)] = 1;
    const ghostView = simulation.getView(1);
    const ghost = ghostView.buildings.find((building) => building.id === enemyKeep.id)!;
    expect(ghost.lastSeen).toBe(true);
    expect(ghost.active).toBe(false);
    expect(ghost.gateOpen).toBeUndefined();
    expect(ghost.gateOpenTicks).toBeUndefined();
    expect(ghost.repairActive).toBeUndefined();
    expect(ghostView.map.starts.some((start) => start.id === 'west')).toBe(true);
  });
});
