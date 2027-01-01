import { describe, expect, it } from 'vitest';

import { buildBlockReason, enqueueBuilding, placeBuilding, validatePlacement } from '../../src/simulation/economy';
import { spawnUnit } from '../../src/simulation/state';
import { recomputeVisibility } from '../../src/simulation/visibility';
import { createTestSimulation } from './helpers';

/**
 * Base Camps are the expansion tool: they cost 300 gold, grant an 8-tile build
 * radius, may be placed outside every friendly build range (visible tiles
 * only) and satisfy the main-building requirement while the Keep has fallen.
 */
describe('Base Camp expansion rules', () => {
  it('places a Base Camp outside every build range on a visible tile', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    // Keep center is (3,8) with build radius 8; (11,2) is ~10 tiles away but
    // covered by this scout, so only the build-range rule could reject it.
    spawnUnit(state, registry, 0, 'scout-rider', { x: 9, y: 3 }, false);
    recomputeVisibility(state, registry, true);
    const rules = registry.getBuilding('outpost')!;
    expect(rules.ignoresBuildRange).toBe(true);
    expect(rules.buildRadius).toBe(8);
    expect(rules.cost).toBe(300);
    expect(validatePlacement(state, registry, 0, rules, { x: 11, y: 2 })).toBeUndefined();
  });

  it('still requires currently visible territory for a Base Camp', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const rules = registry.getBuilding('outpost')!;
    expect(validatePlacement(state, registry, 0, rules, { x: 15, y: 15 }))
      .toBe('Buildings must be placed inside currently visible territory.');
  });

  it('keeps every other building inside the friendly build range', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    spawnUnit(state, registry, 0, 'scout-rider', { x: 9, y: 3 }, false);
    recomputeVisibility(state, registry, true);
    const house = registry.getBuilding('house')!;
    expect(validatePlacement(state, registry, 0, house, { x: 11, y: 2 }))
      .toBe('Placement is outside your own Keep or Outpost build range.');
  });

  it('grants a new build radius around a camp placed outside the Keep range', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    spawnUnit(state, registry, 0, 'scout-rider', { x: 9, y: 3 }, false);
    recomputeVisibility(state, registry, true);
    const player = state.players[0];

    expect(enqueueBuilding(state, registry, 0, 'outpost').ok).toBe(true);
    expect(player.gold).toBe(400);
    simulation.advance(6);
    const order = player.buildQueue[0];
    expect(order?.status).toBe('awaitingPlacement');
    expect(placeBuilding(state, registry, 0, order.id, { x: 11, y: 2 }).ok).toBe(true);
    recomputeVisibility(state, registry, true);

    // House center (12.5,4.5) is ~10 tiles from the Keep (outside its radius)
    // but ~3 tiles from the new camp (inside its 8-tile radius).
    const house = registry.getBuilding('house')!;
    expect(validatePlacement(state, registry, 0, house, { x: 12, y: 4 })).toBeUndefined();
  });

  it('satisfies the main-building requirement with a camp after the Keep has fallen', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    spawnUnit(state, registry, 0, 'scout-rider', { x: 9, y: 3 }, false);
    state.buildings = state.buildings.filter((building) => (
      building.ownerId !== 0 || registry.getBuilding(building.typeId)?.role !== 'keep'
    ));
    recomputeVisibility(state, registry, true);

    expect(buildBlockReason(state, registry, 0, 'barracks')).toBe('Requires an active Keep or Base Camp.');
    // The camp itself needs no main building, so a first camp can always be placed.
    expect(enqueueBuilding(state, registry, 0, 'outpost').ok).toBe(true);
    simulation.advance(6);
    const order = state.players[0].buildQueue[0];
    expect(placeBuilding(state, registry, 0, order.id, { x: 11, y: 2 }).ok).toBe(true);
    recomputeVisibility(state, registry, true);

    expect(buildBlockReason(state, registry, 0, 'barracks')).toBeUndefined();
    expect(enqueueBuilding(state, registry, 0, 'barracks').ok).toBe(true);
  });
});
