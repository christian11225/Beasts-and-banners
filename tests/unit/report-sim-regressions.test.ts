import { describe, expect, it } from 'vitest';
import { updateAi } from '../../src/simulation/ai';
import { resetCombatBudget, updateCombat } from '../../src/simulation/combat';
import { createPathGrid } from '../../src/simulation/movement';
import { findPath, type PathGrid } from '../../src/simulation/pathfinding';
import { Simulation } from '../../src/simulation/simulation';
import { createBuilding, removeUnit, spawnUnit } from '../../src/simulation/state';
import type { BuildingEntity, GameState, PlayerState, Point, UnitEntity } from '../../src/simulation/types';
import { recomputeVisibility } from '../../src/simulation/visibility';
import { createTestConfig, createTestMap, createTestRegistry, createTestSimulation } from './helpers';

/**
 * Regressions for simulation report items 6-8:
 * 6) combat target-acquisition budget starvation (fixed array order, shared
 *    unit/building budget charged by failing searches),
 * 7) path smoothing cutting diagonal corners that A* forbids,
 * 8) AI planning guards ignoring active under-construction role buildings.
 */

// ---------------------------------------------------------------------------
// Item 6: combat acquisition budget rotation
// ---------------------------------------------------------------------------

interface DecoyScenario {
  simulation: Simulation;
  victim: UnitEntity;
  enemy: UnitEntity;
  tower: BuildingEntity;
}

/**
 * `decoyCount` armed decoys with no enemy inside their acquisition radius
 * (every search fails but still charges the budget), lined up ahead of one
 * victim standing next to a visible, weaponless enemy, plus one arrow tower
 * covering the same enemy. Array order: decoys, victim, enemy.
 */
function decoyScenario(decoyCount: number): DecoyScenario {
  const simulation = createTestSimulation();
  const { state, registry } = simulation;
  state.units = [];
  state.buildings = [];
  for (let index = 0; index < decoyCount; index += 1) {
    spawnUnit(state, registry, 0, 'shieldguard', { x: 1 + (index % 4), y: 1 + Math.floor(index / 4) });
  }
  const victim = spawnUnit(state, registry, 0, 'shieldguard', { x: 12, y: 12 });
  // Weaponless enemy: it is a valid target but never charges acquisition budget.
  const enemy = spawnUnit(state, registry, 1, 'gold-cart', { x: 13, y: 12 }, false);
  const tower = createBuilding(state, registry, 0, 'arrow-tower', { x: 10, y: 10 });
  victim.x = 12; victim.y = 12; victim.previousX = 12; victim.previousY = 12;
  enemy.x = 12.5; enemy.y = 12; enemy.previousX = 12.5; enemy.previousY = 12;
  recomputeVisibility(state, registry, true);
  return { simulation, victim, enemy, tower };
}

function runCombatRounds(simulation: Simulation, rounds: number): void {
  for (let round = 0; round < rounds; round += 1) {
    resetCombatBudget(simulation.state);
    updateCombat(simulation.state, simulation.registry);
  }
}

function attackSourceIds(simulation: Simulation): number[] {
  return simulation.state.events
    .filter((event) => event.type === 'attack')
    .map((event) => event.sourceId);
}

describe('combat acquisition budget rotation (report item 6)', () => {
  it('lets a victim behind 40 failing decoys and a tower both acquire and fire within deterministic rounds', () => {
    const { simulation, victim, enemy, tower } = decoyScenario(40);
    // 42 units total, budget 32 per tick: every unit must get a turn within
    // ceil(42 / 32) = 2 ticks, and the tower must not starve behind units.
    runCombatRounds(simulation, 6);
    expect(victim.targetId).toBe(enemy.id);
    expect(tower.targetId).toBe(enemy.id);
    expect(enemy.health).toBeLessThan(enemy.maxHealth);
    const sourceIds = attackSourceIds(simulation);
    expect(sourceIds).toContain(victim.id);
    expect(sourceIds).toContain(tower.id);
  });

  it('boundary control: 31 failing decoys leave exactly one first-tick search for the victim', () => {
    const { simulation, victim, enemy, tower } = decoyScenario(31);
    resetCombatBudget(simulation.state);
    updateCombat(simulation.state, simulation.registry);
    // 31 decoys + victim + enemy = 33 units; 31 failing searches leave budget
    // for the victim on the very first tick, with or without rotation.
    expect(victim.targetId).toBe(enemy.id);
    runCombatRounds(simulation, 5);
    expect(tower.targetId).toBe(enemy.id);
    const sourceIds = attackSourceIds(simulation);
    expect(sourceIds).toContain(victim.id);
    expect(sourceIds).toContain(tower.id);
  });

  it('initializes acquisition budgets when updateCombat is called directly without a simulation tick', () => {
    const { simulation, victim, enemy, tower } = decoyScenario(0);
    updateCombat(simulation.state, simulation.registry);
    expect(victim.targetId).toBe(enemy.id);
    expect(tower.targetId).toBe(enemy.id);
    expect(attackSourceIds(simulation)).toContain(victim.id);
    expect(attackSourceIds(simulation)).toContain(tower.id);
  });
});

// ---------------------------------------------------------------------------
// Item 7: one corner-step rule for A* and path smoothing
// ---------------------------------------------------------------------------

function gridFromBlocked(width: number, height: number, blocked: Point[]): PathGrid {
  const blockedSet = new Set(blocked.map((point) => `${point.x},${point.y}`));
  return {
    width,
    height,
    isPassable(x, y) {
      return x >= 0 && y >= 0 && x < width && y < height && !blockedSet.has(`${x},${y}`);
    },
  };
}

/**
 * Walks every returned segment with the same integer Bresenham stepping the
 * smoother uses and asserts (a) every visited cell is passable and (b) every
 * diagonal step has both orthogonal corner cells passable — the exact rule A*
 * already enforces.
 */
function expectNoCornerCutting(grid: PathGrid, start: Point, path: Point[]): void {
  let previous = start;
  for (const point of path) {
    let x = Math.round(previous.x);
    let y = Math.round(previous.y);
    const targetX = Math.round(point.x);
    const targetY = Math.round(point.y);
    const dx = Math.abs(targetX - x);
    const dy = Math.abs(targetY - y);
    const sx = x < targetX ? 1 : -1;
    const sy = y < targetY ? 1 : -1;
    let error = dx - dy;
    while (x !== targetX || y !== targetY) {
      expect(grid.isPassable(x, y), `segment cell (${x},${y}) is blocked`).toBe(true);
      const doubled = error * 2;
      const stepX = doubled > -dy;
      const stepY = doubled < dx;
      if (stepX && stepY) {
        expect(grid.isPassable(x + sx, y), `diagonal step from (${x},${y}) cuts blocked corner (${x + sx},${y})`).toBe(true);
        expect(grid.isPassable(x, y + sy), `diagonal step from (${x},${y}) cuts blocked corner (${x},${y + sy})`).toBe(true);
      }
      if (stepX) { error -= dy; x += sx; }
      if (stepY) { error += dx; y += sy; }
    }
    previous = point;
  }
}

describe('path smoothing corner rule (report item 7)', () => {
  it('terrain: blockers (0,0)+(1,1) forbid the smoothed diagonal (0,1)->(1,0)', () => {
    const grid = gridFromBlocked(5, 5, [{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    const start = { x: 0, y: 1 };
    const goal = { x: 1, y: 0 };
    const path = findPath(grid, start, goal);
    expect(path.length).toBeGreaterThan(0);
    expect(path[path.length - 1]).toEqual(goal);
    expectNoCornerCutting(grid, start, path);
  });

  it('walls: equivalent wall coordinates (8,8)+(9,9) forbid the smoothed diagonal (8,9)->(9,8)', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    createBuilding(state, registry, 0, 'stone-wall', { x: 8, y: 8 });
    createBuilding(state, registry, 0, 'stone-wall', { x: 9, y: 9 });
    const grid = createPathGrid(state, registry, 0);
    expect(grid.isPassable(8, 8)).toBe(false);
    expect(grid.isPassable(9, 9)).toBe(false);
    const start = { x: 8, y: 9 };
    const goal = { x: 9, y: 8 };
    const path = findPath(grid, start, goal);
    expect(path.length).toBeGreaterThan(0);
    expect(path[path.length - 1]).toEqual(goal);
    expectNoCornerCutting(grid, start, path);
  });

  it('control: direct diagonals stay allowed when both orthogonal cells are passable', () => {
    const grid = gridFromBlocked(5, 5, []);
    const start = { x: 0, y: 0 };
    const goal = { x: 2, y: 2 };
    const path = findPath(grid, start, goal);
    expect(path.length).toBeGreaterThan(0);
    expect(path[path.length - 1]).toEqual(goal);
    expectNoCornerCutting(grid, start, path);
  });
});

// ---------------------------------------------------------------------------
// Item 8: AI planning guards count active under-construction role buildings
// ---------------------------------------------------------------------------

function orcAiSimulation(): Simulation {
  const config = createTestConfig({
    players: [
      { slot: 0, faction: 'humans', team: 0, control: 'human', difficulty: 'normal', startPositionId: 'west', name: 'Human' },
      { slot: 1, faction: 'orcs', team: 1, control: 'ai', difficulty: 'normal', startPositionId: 'east', name: 'Orc AI' },
    ],
  });
  return new Simulation(config, createTestMap(), createTestRegistry());
}

function prepareAi(state: GameState, gold: number): PlayerState {
  const ai = state.players[1];
  ai.gold = gold;
  ai.buildQueue = [];
  ai.ai.nextThinkTick = 0;
  ai.ai.nextScoutTick = Number.MAX_SAFE_INTEGER;
  ai.ai.nextProductionTick = Number.MAX_SAFE_INTEGER;
  ai.ai.attackTick = Number.MAX_SAFE_INTEGER;
  return ai;
}

describe('AI planned-role guards (report item 8)', () => {
  it('does not enqueue or spend on a second Spoils Yard while an active one is under construction', () => {
    const simulation = orcAiSimulation();
    const { state, registry } = simulation;
    const ai = prepareAi(state, 1000);
    // A completed War Camp keeps the rest of the economy quiet so only the
    // goldYard decision is under test.
    createBuilding(state, registry, 1, 'war-camp', { x: 12, y: 11 });
    // Hand-built active Spoils Yard still under construction, no queue order.
    // Normal placeBuilding currently creates constructionRemaining=0 buildings,
    // so this probes a supported but not currently reachable state.
    const yard = createBuilding(state, registry, 1, 'orc-yard', { x: 9, y: 11 }, 5);
    expect(yard.active).toBe(true);
    expect(yard.constructionRemaining).toBeGreaterThan(0);
    expect(ai.buildQueue).toHaveLength(0);

    updateAi(state, registry);

    const queuedYards = ai.buildQueue.filter((order) => registry.getBuilding(order.buildingTypeId)?.role === 'goldYard');
    expect(queuedYards).toHaveLength(0);
    const yards = state.buildings.filter((building) => (
      building.ownerId === 1 && registry.getBuilding(building.typeId)?.role === 'goldYard'
    ));
    expect(yards).toHaveLength(1);
    expect(ai.gold).toBe(1000);
  });

  it('does not enqueue a second War Camp while an active one is under construction', () => {
    const simulation = orcAiSimulation();
    const { state, registry } = simulation;
    const ai = prepareAi(state, 1000);
    createBuilding(state, registry, 1, 'orc-yard', { x: 9, y: 11 });
    // A harvester already exists so the cart branch of the economy stays quiet.
    spawnUnit(state, registry, 1, 'spoils-cart', { x: 12, y: 10 }, false);
    const camp = createBuilding(state, registry, 1, 'war-camp', { x: 12, y: 11 }, 5);
    expect(camp.active).toBe(true);
    expect(camp.constructionRemaining).toBeGreaterThan(0);

    updateAi(state, registry);

    const queuedBarracks = ai.buildQueue.filter((order) => registry.getBuilding(order.buildingTypeId)?.role === 'barracks');
    expect(queuedBarracks).toHaveLength(0);
    expect(ai.gold).toBe(1000);
  });

  it('reserve companion: an under-construction Spoils Yard no longer reserves its cost, freeing production', () => {
    const simulation = orcAiSimulation();
    const { state, registry } = simulation;
    for (const unit of [...state.units]) removeUnit(state, unit, false);
    for (const player of state.players) {
      player.usedPopulation = 0;
      player.reservedPopulation = 0;
    }
    const ai = prepareAi(state, 205);
    // Past initialProductionTicks.normal (240) but before initialAttackTicks.normal (450).
    state.tick = 300;
    ai.ai.nextProductionTick = 0;
    createBuilding(state, registry, 1, 'war-camp', { x: 12, y: 11 });
    const yard = createBuilding(state, registry, 1, 'orc-yard', { x: 9, y: 11 }, 5);
    expect(yard.constructionRemaining).toBeGreaterThan(0);

    updateAi(state, registry);

    // Gold 205 covers an Axe Mob (105) only when no 250-gold yard reserve is
    // held for the yard that is already being built.
    const camp = state.buildings.find((building) => building.ownerId === 1 && building.typeId === 'war-camp')!;
    expect(camp.queue).toHaveLength(1);
    expect(camp.queue[0].unitTypeId).toBe('axe-mob');
    expect(ai.gold).toBe(100);
    expect(ai.buildQueue).toHaveLength(0);
  });
});
