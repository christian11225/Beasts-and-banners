import { describe, expect, it } from 'vitest';

import { assignHarvest, updateHarvest } from '../../src/simulation/economy';
import type { RulesRegistry } from '../../src/simulation/rules';
import { createBuilding, spawnUnit } from '../../src/simulation/state';
import type { BuildingEntity, GameState } from '../../src/simulation/types';
import { createTestSimulation } from './helpers';

/**
 * Gold Cart drop-off routing: without an explicit yard click, the cart uses
 * the active Gold Yard nearest to its gold vein and re-evaluates that choice
 * every trip. Explicit yard orders stay authoritative.
 */
describe('Gold Cart drop-off routing', () => {
  function setup() {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.players[0].explored.fill(1);
    // Vein 9002 sits at (10,11). The old yard is near the cart, the new yard
    // is near the vein.
    const oldYard = createBuilding(state, registry, 0, 'gold-yard', { x: 2, y: 10 });
    const cart = spawnUnit(state, registry, 0, 'gold-cart', { x: 2, y: 10 }, false);
    return { simulation, state, registry, oldYard, cart };
  }

  function newYardNearVein(state: GameState, registry: RulesRegistry): BuildingEntity {
    return createBuilding(state, registry, 0, 'gold-yard', { x: 8, y: 9 });
  }

  it('assigns the yard nearest to the vein instead of the yard nearest to the cart', () => {
    const { state, registry, oldYard, cart } = setup();
    const newYard = newYardNearVein(state, registry);

    const result = assignHarvest(state, registry, cart, 9002);

    expect(result.ok).toBe(true);
    expect(cart.veinId).toBe(9002);
    expect(cart.yardId).toBe(newYard.id);
    expect(cart.yardId).not.toBe(oldYard.id);
    expect(cart.orders[0]?.yardExplicit).toBe(false);
  });

  it('keeps an explicitly clicked yard authoritative', () => {
    const { state, registry, oldYard, cart } = setup();
    newYardNearVein(state, registry);

    const result = assignHarvest(state, registry, cart, 9002, oldYard.id);

    expect(result.ok).toBe(true);
    expect(cart.yardId).toBe(oldYard.id);
    expect(cart.orders[0]?.yardExplicit).toBe(true);
  });

  it('replaces a destroyed yard with the one nearest to the vein, not the first registered', () => {
    const { state, registry, oldYard, cart } = setup();
    const newYard = newYardNearVein(state, registry);
    assignHarvest(state, registry, cart, 9002, oldYard.id);
    expect(cart.yardId).toBe(oldYard.id);

    state.buildings = state.buildings.filter((building) => building.id !== oldYard.id);
    updateHarvest(state, registry);

    expect(cart.yardId).toBe(newYard.id);
  });

  it('switches to a nearer yard on the next trip when the yard was automatic', () => {
    const { state, registry, oldYard, cart } = setup();
    assignHarvest(state, registry, cart, 9002);
    expect(cart.yardId).toBe(oldYard.id);
    const newYard = newYardNearVein(state, registry);

    // Simulate the moment the cart finishes loading at the vein.
    cart.harvestPhase = 'loading';
    cart.harvestTimer = 1;
    updateHarvest(state, registry);

    expect(cart.harvestPhase).toBe('toYard');
    expect(cart.yardId).toBe(newYard.id);
    expect(cart.orders[0]?.yardId).toBe(newYard.id);
  });

  it('does not switch yards mid-route when the player locked the cart to a yard', () => {
    const { state, registry, oldYard, cart } = setup();
    assignHarvest(state, registry, cart, 9002, oldYard.id);
    newYardNearVein(state, registry);

    cart.harvestPhase = 'loading';
    cart.harvestTimer = 1;
    updateHarvest(state, registry);

    expect(cart.harvestPhase).toBe('toYard');
    expect(cart.yardId).toBe(oldYard.id);
  });
});
