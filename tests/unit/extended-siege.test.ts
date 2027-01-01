/**
 * Extended behavioral integration tests for siege warfare, using the real
 * game data (Siege Ram, Stone Golem, walls and gates) on a flat stage.
 *
 * Expectations are derived from the shipped definitions (weapon damage,
 * bonusVs multipliers, the central damage matrix, building health) rather
 * than from the simulation's internal code.
 */

import { describe, expect, it } from 'vitest';
import { BUILDINGS } from '../../src/game-data/buildings';
import { getUnitDefinition } from '../../src/game-data/units';
import { createPathGrid } from '../../src/simulation/movement';
import { findPath } from '../../src/simulation/pathfinding';
import { createBuilding, getBuilding, spawnUnit } from '../../src/simulation/state';
import type { GameEvent } from '../../src/simulation/types';
import { recomputeVisibility } from '../../src/simulation/visibility';
import {
  duelSimulation,
  expectedBuildingHitDamage,
} from './extended-helpers';

function runTicks(sim: ReturnType<typeof duelSimulation>, ticks: number): GameEvent[] {
  const events: GameEvent[] = [];
  for (let index = 0; index < ticks; index += 1) events.push(...sim.tick());
  return events;
}

describe('extended siege: Siege Ram vs a specific gate', () => {
  it('damages only the ordered gate with data-derived damage and destroys it after the expected number of hits', () => {
    const sim = duelSimulation('humans', 'orcs');
    sim.state.units = [];
    const ram = spawnUnit(sim.state, sim.registry, 0, 'siege-ram', { x: 9, y: 11 });
    const gate = createBuilding(sim.state, sim.registry, 1, 'skull-gate', { x: 10, y: 12 });
    const wallNorth = createBuilding(sim.state, sim.registry, 1, 'timber-wall', { x: 10, y: 11 });
    const wallSouth = createBuilding(sim.state, sim.registry, 1, 'timber-wall', { x: 10, y: 13 });
    recomputeVisibility(sim.state, sim.registry, true);

    const order = sim.issue({ type: 'attack', playerId: 0, unitIds: [ram.id], targetId: gate.id });
    expect(order.ok).toBe(true);

    // First hit lands on the first tick; damage follows the shipped data:
    // ram damage x gate bonus x siege-vs-structure matrix entry.
    const perHit = expectedBuildingHitDamage('siege-ram', 'skull-gate');
    const gateMax = BUILDINGS['skull-gate'].health;
    const events: GameEvent[] = [...runTicks(sim, 1)];
    expect(gate.health).toBeCloseTo(gateMax - perHit, 10);
    expect(wallNorth.health).toBe(BUILDINGS['timber-wall'].health);
    expect(wallSouth.health).toBe(BUILDINGS['timber-wall'].health);

    // The ram keeps hitting on its data-derived cooldown until the gate falls.
    const cooldown = getUnitDefinition('siege-ram').weapon!.cooldownTicks;
    const expectedHits = Math.ceil(gateMax / perHit);
    let guard = 0;
    while (getBuilding(sim.state, gate.id) && guard < cooldown * expectedHits + cooldown) {
      events.push(...runTicks(sim, 1));
      guard += 1;
    }
    expect(getBuilding(sim.state, gate.id)).toBeUndefined();
    const hits = events.filter(
      (event) => event.type === 'attack' && event.sourceId === ram.id && event.targetId === gate.id,
    );
    expect(hits).toHaveLength(expectedHits);
    // Hits land exactly one cooldown apart, so destruction needs (hits - 1) cooldowns.
    expect(guard).toBe(cooldown * (expectedHits - 1));

    // Only the ordered gate was damaged; adjacent wall segments are untouched.
    expect(wallNorth.health).toBe(BUILDINGS['timber-wall'].health);
    expect(wallSouth.health).toBe(BUILDINGS['timber-wall'].health);
    expect(sim.state.players[1].stats.buildingsLost).toBe(1);
    expect(sim.state.players[0].stats.buildingsDestroyed).toBe(1);
  });

  it('refuses to attack mobile units: the ram is a structure-only weapon', () => {
    const sim = duelSimulation('humans', 'orcs');
    sim.state.units = [];
    const ram = spawnUnit(sim.state, sim.registry, 0, 'siege-ram', { x: 9, y: 11 });
    const scout = spawnUnit(sim.state, sim.registry, 1, 'wolf-scout', { x: 10, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);
    const result = sim.issue({ type: 'attack', playerId: 0, unitIds: [ram.id], targetId: scout.id });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/cannot attack this target type/i);
  });
});

describe('extended siege: Stone Golem vs a specific wall or gate', () => {
  it('smashes only the ordered wall segment with data-derived damage', () => {
    const sim = duelSimulation('humans', 'orcs');
    sim.state.units = [];
    const golem = spawnUnit(sim.state, sim.registry, 1, 'stone-golem', { x: 9, y: 12 });
    const wall = createBuilding(sim.state, sim.registry, 0, 'stone-wall', { x: 10, y: 12 });
    const bystanderGate = createBuilding(sim.state, sim.registry, 0, 'iron-gate', { x: 10, y: 11 });
    const bystanderWall = createBuilding(sim.state, sim.registry, 0, 'stone-wall', { x: 10, y: 13 });
    recomputeVisibility(sim.state, sim.registry, true);

    const order = sim.issue({ type: 'attack', playerId: 1, unitIds: [golem.id], targetId: wall.id });
    expect(order.ok).toBe(true);

    const perHit = expectedBuildingHitDamage('stone-golem', 'stone-wall');
    const wallMax = BUILDINGS['stone-wall'].health;
    const events: GameEvent[] = [...runTicks(sim, 1)];
    expect(wall.health).toBeCloseTo(wallMax - perHit, 10);
    expect(bystanderGate.health).toBe(BUILDINGS['iron-gate'].health);
    expect(bystanderWall.health).toBe(BUILDINGS['stone-wall'].health);

    const cooldown = getUnitDefinition('stone-golem').weapon!.cooldownTicks;
    const expectedHits = Math.ceil(wallMax / perHit);
    let guard = 0;
    while (getBuilding(sim.state, wall.id) && guard < cooldown * expectedHits + cooldown) {
      events.push(...runTicks(sim, 1));
      guard += 1;
    }
    expect(getBuilding(sim.state, wall.id)).toBeUndefined();
    const hits = events.filter(
      (event) => event.type === 'attack' && event.sourceId === golem.id && event.targetId === wall.id,
    );
    expect(hits).toHaveLength(expectedHits);
    expect(guard).toBe(cooldown * (expectedHits - 1));
    expect(bystanderGate.health).toBe(BUILDINGS['iron-gate'].health);
    expect(bystanderWall.health).toBe(BUILDINGS['stone-wall'].health);
  });

  it('also damages gates, using its own data-derived gate bonus', () => {
    const sim = duelSimulation('humans', 'orcs');
    sim.state.units = [];
    const golem = spawnUnit(sim.state, sim.registry, 1, 'stone-golem', { x: 9, y: 12 });
    const gate = createBuilding(sim.state, sim.registry, 0, 'iron-gate', { x: 10, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);

    const order = sim.issue({ type: 'attack', playerId: 1, unitIds: [golem.id], targetId: gate.id });
    expect(order.ok).toBe(true);
    runTicks(sim, 1);
    const perHit = expectedBuildingHitDamage('stone-golem', 'iron-gate');
    expect(gate.health).toBeCloseTo(BUILDINGS['iron-gate'].health - perHit, 10);
    // Guard against a vacuous expectation: the golem's gate bonus differs from its wall bonus.
    const bonusVs = getUnitDefinition('stone-golem').weapon!.bonusVs;
    expect(bonusVs.gate).not.toBe(bonusVs.wall);
    expect(perHit).not.toBeCloseTo(expectedBuildingHitDamage('stone-golem', 'stone-wall'), 10);
  });
});

describe('extended siege: route replanning after a gate is destroyed', () => {
  it('opens a previously impassable wall line and makes a blocked unit replan through the opening', () => {
    const sim = duelSimulation('humans', 'orcs');
    sim.state.units = [];

    // A full-height timber wall with a single skull gate at (10, 12), held by player 1.
    for (let y = 0; y < sim.state.map.height; y += 1) {
      if (y === 12) createBuilding(sim.state, sim.registry, 1, 'skull-gate', { x: 10, y });
      else createBuilding(sim.state, sim.registry, 1, 'timber-wall', { x: 10, y });
    }
    const gate = sim.state.buildings.find((building) => building.typeId === 'skull-gate')!;
    const scout = spawnUnit(sim.state, sim.registry, 0, 'scout-rider', { x: 8, y: 12 });
    const ram = spawnUnit(sim.state, sim.registry, 0, 'siege-ram', { x: 9, y: 11 });
    recomputeVisibility(sim.state, sim.registry, true);

    // Before the gate falls, the wall line is impassable for player 0.
    const gridBefore = createPathGrid(sim.state, sim.registry, 0);
    expect(gridBefore.isPassable(10, 12)).toBe(false);
    expect(findPath(gridBefore, { x: 8, y: 12 }, { x: 16, y: 12 })).toHaveLength(0);

    expect(sim.issue({ type: 'move', playerId: 0, unitIds: [scout.id], point: { x: 16, y: 12 } }).ok).toBe(true);
    expect(sim.issue({ type: 'attack', playerId: 0, unitIds: [ram.id], targetId: gate.id }).ok).toBe(true);

    // The scout cannot make progress while the gate stands.
    runTicks(sim, 10);
    expect(scout.state).toBe('blocked');
    expect(scout.x).toBe(8);
    expect(scout.y).toBe(12);
    expect(gate.health).toBeLessThan(BUILDINGS['skull-gate'].health);

    // The ram destroys the gate; destruction invalidates navigation.
    const revisionBefore = sim.state.navigationRevision;
    let guard = 0;
    while (getBuilding(sim.state, gate.id) && guard < 400) {
      sim.tick();
      guard += 1;
    }
    expect(getBuilding(sim.state, gate.id)).toBeUndefined();
    expect(sim.state.navigationRevision).toBeGreaterThan(revisionBefore);
    sim.issue({ type: 'stop', playerId: 0, unitIds: [ram.id] });

    // The opening is now passable and the direct route runs through it.
    const gridAfter = createPathGrid(sim.state, sim.registry, 0);
    expect(gridAfter.isPassable(10, 12)).toBe(true);
    const path = findPath(gridAfter, { x: 8, y: 12 }, { x: 16, y: 12 });
    expect(path.length).toBeGreaterThan(0);
    expect(path.every((point) => point.y === 12)).toBe(true);

    // The blocked scout replans on the next movement update and crosses
    // the wall line through the destroyed gate tile.
    sim.tick();
    expect(scout.pathRevision).toBe(sim.state.navigationRevision);
    const positions: Array<{ x: number; y: number }> = [];
    for (let index = 0; index < 60; index += 1) {
      sim.tick();
      positions.push({ x: scout.x, y: scout.y });
    }
    expect(positions.some((point) => point.x > 10 && Math.abs(point.y - 12) < 1.5)).toBe(true);
  });
});
