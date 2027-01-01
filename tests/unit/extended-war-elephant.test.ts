/**
 * Extended behavioral integration tests for the War Elephant (real game data):
 * firing while moving versus stationary-only attackers, its target
 * restrictions, and its counters (spear bonus against beasts, siege
 * vulnerability). All damage expectations are derived from the shipped
 * definitions and the central damage matrix.
 */

import { describe, expect, it } from 'vitest';
import { BUILDINGS } from '../../src/game-data/buildings';
import { getUnitDefinition } from '../../src/game-data/units';
import { createBuilding, spawnUnit } from '../../src/simulation/state';
import type { GameEvent, UnitEntity } from '../../src/simulation/types';
import { recomputeVisibility } from '../../src/simulation/visibility';
import {
  duelSimulation,
  expectedBuildingHitDamage,
  expectedUnitHitDamage,
  singleHitDamage,
} from './extended-helpers';

interface TickSample {
  moved: boolean;
  fired: boolean;
  events: GameEvent[];
}

function runSampled(sim: ReturnType<typeof duelSimulation>, unit: UnitEntity, ticks: number): TickSample[] {
  const samples: TickSample[] = [];
  for (let index = 0; index < ticks; index += 1) {
    const events = sim.tick();
    samples.push({
      moved: unit.x !== unit.previousX || unit.y !== unit.previousY,
      fired: events.some((event) => event.type === 'attack' && event.sourceId === unit.id),
      events,
    });
  }
  return samples;
}

describe('extended war elephant: moving and firing', () => {
  it('deals damage on ticks where it is moving (canFireWhileMoving in the real data)', () => {
    const sim = duelSimulation('elves', 'orcs');
    sim.state.units = [];
    const elephant = spawnUnit(sim.state, sim.registry, 0, 'war-elephant', { x: 6, y: 13 });
    const camp = createBuilding(sim.state, sim.registry, 1, 'war-camp', { x: 12, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);

    // The camp starts outside the elephant's weapon range but inside its sight,
    // so the elephant has to move into range before it can fire.
    expect(getUnitDefinition('war-elephant').weapon!.canFireWhileMoving).toBe(true);
    const order = sim.issue({ type: 'attack', playerId: 0, unitIds: [elephant.id], targetId: camp.id });
    expect(order.ok).toBe(true);

    const samples = runSampled(sim, elephant, 60);
    const fireTicks = samples.filter((sample) => sample.fired);
    expect(fireTicks.length).toBeGreaterThan(0);
    expect(samples.some((sample) => sample.moved && sample.fired)).toBe(true);
    expect(elephant.x).toBeGreaterThan(6);

    // Every shot deals exactly the data-derived damage to the structure.
    const perHit = expectedBuildingHitDamage('war-elephant', 'war-camp');
    expect(camp.health).toBeCloseTo(BUILDINGS['war-camp'].health - fireTicks.length * perHit, 10);
  });

  it('contrast: a regular company without canFireWhileMoving only fires on stationary ticks', () => {
    const sim = duelSimulation('humans', 'orcs');
    sim.state.units = [];
    const company = spawnUnit(sim.state, sim.registry, 0, 'shieldguard', { x: 7, y: 13 });
    const camp = createBuilding(sim.state, sim.registry, 1, 'war-camp', { x: 12, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);

    expect(getUnitDefinition('shieldguard').weapon!.canFireWhileMoving).toBe(false);
    const order = sim.issue({ type: 'attack', playerId: 0, unitIds: [company.id], targetId: camp.id });
    expect(order.ok).toBe(true);

    const samples = runSampled(sim, company, 80);
    const fireTicks = samples.filter((sample) => sample.fired);
    expect(fireTicks.length).toBeGreaterThan(0);
    expect(fireTicks.every((sample) => !sample.moved)).toBe(true);

    const perHit = expectedBuildingHitDamage('shieldguard', 'war-camp');
    expect(camp.health).toBeCloseTo(BUILDINGS['war-camp'].health - fireTicks.length * perHit, 10);
  });
});

describe('extended war elephant: target restrictions', () => {
  it('cannot attack heavy cavalry: order rejected and no damage in automatic combat', () => {
    const sim = duelSimulation('elves', 'humans');
    sim.state.units = [];
    const elephant = spawnUnit(sim.state, sim.registry, 0, 'war-elephant', { x: 10, y: 12 });
    const knights = spawnUnit(sim.state, sim.registry, 1, 'iron-knights', { x: 11, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);

    const result = sim.issue({ type: 'attack', playerId: 0, unitIds: [elephant.id], targetId: knights.id });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/cannot attack this target type/i);

    const events: GameEvent[] = [];
    for (let index = 0; index < 50; index += 1) events.push(...sim.tick());
    expect(knights.health).toBe(knights.maxHealth);
    expect(events.some((event) => event.type === 'attack' && event.sourceId === elephant.id)).toBe(false);
  });

  it('cannot attack other beasts: order rejected and no damage in automatic combat', () => {
    const sim = duelSimulation('elves', 'orcs');
    sim.state.units = [];
    const elephant = spawnUnit(sim.state, sim.registry, 0, 'war-elephant', { x: 10, y: 12 });
    const golem = spawnUnit(sim.state, sim.registry, 1, 'stone-golem', { x: 11, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);

    const result = sim.issue({ type: 'attack', playerId: 0, unitIds: [elephant.id], targetId: golem.id });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/cannot attack this target type/i);

    const events: GameEvent[] = [];
    for (let index = 0; index < 50; index += 1) events.push(...sim.tick());
    expect(golem.health).toBe(golem.maxHealth);
    expect(events.some((event) => event.type === 'attack' && event.sourceId === elephant.id)).toBe(false);
  });

  it('can attack light infantry, dealing its data-derived bonus damage', () => {
    const sim = duelSimulation('elves', 'orcs');
    sim.state.units = [];
    const elephant = spawnUnit(sim.state, sim.registry, 0, 'war-elephant', { x: 10, y: 12 });
    const mob = spawnUnit(sim.state, sim.registry, 1, 'axe-mob', { x: 11, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);

    const result = sim.issue({ type: 'attack', playerId: 0, unitIds: [elephant.id], targetId: mob.id });
    expect(result.ok).toBe(true);
    sim.tick();
    expect(mob.health).toBeCloseTo(mob.maxHealth - expectedUnitHitDamage('war-elephant', 'axe-mob'), 10);
  });
});

describe('extended war elephant: counters', () => {
  it('spear companies out-damage sword companies against the beast, per the shipped bonus matrix', () => {
    const spearDamage = singleHitDamage('royal-pikemen', 'humans', 'war-elephant', 'elves');
    const swordDamage = singleHitDamage('shieldguard', 'humans', 'war-elephant', 'elves');
    expect(spearDamage).toBeCloseTo(expectedUnitHitDamage('royal-pikemen', 'war-elephant'), 10);
    expect(swordDamage).toBeCloseTo(expectedUnitHitDamage('shieldguard', 'war-elephant'), 10);
    // Royal Pikemen have lower base damage (10 vs 12) but double damage vs beasts.
    expect(getUnitDefinition('royal-pikemen').weapon!.damage).toBeLessThan(getUnitDefinition('shieldguard').weapon!.damage);
    expect(spearDamage).toBeGreaterThan(swordDamage);
  });

  it('takes 50% extra damage from siege weapons compared to an equivalent heavy target', () => {
    const vsElephant = singleHitDamage('stone-golem', 'orcs', 'war-elephant', 'elves');
    const vsShieldguard = singleHitDamage('stone-golem', 'orcs', 'shieldguard', 'humans');
    expect(vsElephant).toBeCloseTo(expectedUnitHitDamage('stone-golem', 'war-elephant'), 10);
    expect(vsShieldguard).toBeCloseTo(expectedUnitHitDamage('stone-golem', 'shieldguard'), 10);
    expect(getUnitDefinition('war-elephant').incomingDamageMultipliers.siege).toBe(1.5);
    expect(vsElephant / vsShieldguard).toBeCloseTo(1.5, 10);
  });
});
