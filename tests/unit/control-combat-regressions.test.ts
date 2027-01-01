import { describe, expect, it } from 'vitest';
import { resetCombatBudget, updateCombat } from '../../src/simulation/combat';
import { tileIndex } from '../../src/simulation/geometry';
import { applyLocalSeparation, clearOrders } from '../../src/simulation/movement';
import { buildingCenter, spawnUnit } from '../../src/simulation/state';
import type { Simulation } from '../../src/simulation/simulation';
import { canSeeEntity, recomputeVisibility } from '../../src/simulation/visibility';
import { createTestSimulation } from './helpers';

function company(simulation: Simulation, playerId: number) {
  const unit = simulation.state.units.find((candidate) => candidate.ownerId === playerId && candidate.maxMembers === 10);
  if (!unit) throw new Error('Missing company');
  return unit;
}

function isolatedDuel() {
  const simulation = createTestSimulation();
  const attacker = company(simulation, 0);
  const defender = company(simulation, 1);
  simulation.state.units = [attacker, defender];
  simulation.state.buildings = [];
  attacker.x = 3; attacker.y = 3; attacker.previousX = 3; attacker.previousY = 3;
  defender.x = 3; defender.y = 4; defender.previousX = 3; defender.previousY = 4;
  defender.orders = [{ id: 9000, type: 'hold', point: { x: 3, y: 4 } }];
  recomputeVisibility(simulation.state, simulation.registry, true);
  return { simulation, attacker, defender };
}

describe('order stance and target adherence', () => {
  it('plain move ignores a nearby enemy while Attack Move engages it', () => {
    const moving = isolatedDuel();
    expect(moving.simulation.issue({
      type: 'move', playerId: 0, unitIds: [moving.attacker.id], point: { x: 3, y: 8 },
    }).ok).toBe(true);
    moving.simulation.tick();
    expect(moving.attacker.targetId).toBeUndefined();
    expect(moving.defender.health).toBe(moving.defender.maxHealth);

    const attacking = isolatedDuel();
    expect(attacking.simulation.issue({
      type: 'attackMove', playerId: 0, unitIds: [attacking.attacker.id], point: { x: 3, y: 8 },
    }).ok).toBe(true);
    attacking.simulation.advance(3);
    expect(attacking.attacker.targetId).toBe(attacking.defender.id);
    expect(attacking.defender.health).toBeLessThan(attacking.defender.maxHealth);
  });

  it('keeps an explicit attack on its assigned target instead of a closer alternative', () => {
    const simulation = createTestSimulation();
    const attacker = company(simulation, 0);
    const assigned = company(simulation, 1);
    const alternative = spawnUnit(simulation.state, simulation.registry, 1, 'axe-mob', { x: 4, y: 5 });
    simulation.state.units = [attacker, assigned, alternative];
    simulation.state.buildings = [];
    attacker.x = 5; attacker.y = 5; attacker.previousX = 5; attacker.previousY = 5;
    assigned.x = 8; assigned.y = 5; assigned.previousX = 8; assigned.previousY = 5;
    alternative.x = 4; alternative.y = 5; alternative.previousX = 4; alternative.previousY = 5;
    assigned.orders = [{ id: 9001, type: 'hold', point: { x: 8, y: 5 } }];
    alternative.orders = [{ id: 9002, type: 'hold', point: { x: 4, y: 5 } }];
    recomputeVisibility(simulation.state, simulation.registry, true);
    expect(simulation.issue({ type: 'attack', playerId: 0, unitIds: [attacker.id], targetId: assigned.id }).ok).toBe(true);
    resetCombatBudget(simulation.state);
    updateCombat(simulation.state, simulation.registry);
    expect(attacker.targetId).toBe(assigned.id);
    expect(attacker.orders[0].targetId).toBe(assigned.id);
  });

  it('acquires the best unsuppressed target and Stop clears suppression', () => {
    const simulation = createTestSimulation();
    const attacker = company(simulation, 0);
    const nearest = company(simulation, 1);
    const second = spawnUnit(simulation.state, simulation.registry, 1, 'axe-mob', { x: 5.5, y: 5 });
    simulation.state.units = [attacker, nearest, second];
    simulation.state.buildings = [];
    attacker.x = 5; attacker.y = 5; attacker.previousX = 5; attacker.previousY = 5;
    nearest.x = 5; nearest.y = 5.4; nearest.previousX = 5; nearest.previousY = 5.4;
    second.x = 5.5; second.y = 5; second.previousX = 5.5; second.previousY = 5;
    nearest.orders = [{ id: 9003, type: 'hold', point: { x: 5, y: 5.4 } }];
    second.orders = [{ id: 9004, type: 'hold', point: { x: 5.5, y: 5 } }];
    attacker.suppressedTargetId = nearest.id;
    attacker.suppressedUntilTick = simulation.state.tick + 20;
    recomputeVisibility(simulation.state, simulation.registry, true);
    resetCombatBudget(simulation.state);
    updateCombat(simulation.state, simulation.registry);
    expect(attacker.targetId).toBe(second.id);
    clearOrders(attacker);
    expect(attacker.suppressedTargetId).toBeUndefined();
    expect(attacker.suppressedUntilTick).toBeUndefined();
  });

  it('stores a last-seen point on attack orders and centers building destinations', () => {
    const simulation = createTestSimulation();
    const attacker = spawnUnit(simulation.state, simulation.registry, 0, 'crossbow', { x: 10, y: 8 });
    const enemyKeep = simulation.state.buildings.find((building) => building.ownerId === 1)!;
    recomputeVisibility(simulation.state, simulation.registry, true);
    const result = simulation.issue({ type: 'attack', playerId: 0, unitIds: [attacker.id], targetId: enemyKeep.id });
    expect(result.ok).toBe(true);
    expect(attacker.orders[0].type).toBe('attack');
    expect(attacker.orders[0].point).toEqual(buildingCenter(enemyKeep));
  });
});

describe('navigation and automatic engagement regressions', () => {
  it('finishes at a snapped passable goal instead of parking at an impassable click', () => {
    const simulation = createTestSimulation();
    const mover = company(simulation, 0);
    simulation.state.units = [mover];
    simulation.state.buildings = [];
    mover.x = 3; mover.y = 8; mover.previousX = 3; mover.previousY = 8;
    for (let y = 11; y <= 13; y += 1) {
      for (let x = 11; x <= 13; x += 1) simulation.state.map.terrain[tileIndex(simulation.state.map, x, y)] = 'water';
    }
    expect(simulation.issue({ type: 'move', playerId: 0, unitIds: [mover.id], point: { x: 12, y: 12 } }).ok).toBe(true);
    simulation.advance(200);
    expect(mover.orders).toHaveLength(0);
    expect(mover.state).not.toBe('moving');
  });

  it('cancels a genuinely unreachable order instead of draining path budget forever', () => {
    const simulation = createTestSimulation();
    const mover = company(simulation, 0);
    simulation.state.units = [mover];
    simulation.state.buildings = [];
    mover.x = 3; mover.y = 8; mover.previousX = 3; mover.previousY = 8;
    for (let y = 0; y < simulation.state.map.height; y += 1) {
      simulation.state.map.terrain[tileIndex(simulation.state.map, 8, y)] = 'water';
    }
    expect(simulation.issue({ type: 'move', playerId: 0, unitIds: [mover.id], point: { x: 12, y: 8 } }).ok).toBe(true);
    let noticed = false;
    for (let tick = 0; tick < 200; tick += 1) {
      simulation.tick();
      noticed ||= simulation.state.events.some((event) => event.type === 'notice' && event.message.includes('unreachable'));
    }
    expect(mover.orders).toHaveLength(0);
    expect(noticed).toBe(true);
  });

  it('uses a building center for visibility rather than its top-left tile', () => {
    const simulation = createTestSimulation();
    const enemyKeep = simulation.state.buildings.find((building) => building.ownerId === 1)!;
    const center = buildingCenter(enemyKeep);
    simulation.state.players[0].visible.fill(0);
    simulation.state.players[0].visible[tileIndex(simulation.state.map, Math.round(center.x), Math.round(center.y))] = 1;
    expect(canSeeEntity(simulation.state, 0, enemyKeep)).toBe(true);
  });

  it('allows stationary companies to fire after local separation adjustments', () => {
    const simulation = createTestSimulation();
    const first = company(simulation, 0);
    const second = company(simulation, 1);
    simulation.state.units = [first, second];
    simulation.state.buildings = [];
    first.x = 5; first.y = 5; first.previousX = 5; first.previousY = 5;
    second.x = 5.2; second.y = 5; second.previousX = 5.2; second.previousY = 5;
    recomputeVisibility(simulation.state, simulation.registry, true);
    applyLocalSeparation(simulation.state);
    resetCombatBudget(simulation.state);
    updateCombat(simulation.state, simulation.registry);
    expect(simulation.state.events.some((event) => event.type === 'attack')).toBe(true);
  });
});
