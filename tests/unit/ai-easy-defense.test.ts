import { describe, expect, it } from 'vitest';

import { AI_BALANCE } from '../../src/game-data/balance';
import { createBuilding, spawnUnit } from '../../src/simulation/state';
import { recomputeVisibility } from '../../src/simulation/visibility';
import { createTestSimulation } from './helpers';

/**
 * Easy AI defense after the feedback round: a preventive light tower, up to
 * three when threatened, heavy production for cavalry, and a population cap
 * of 8. Easy remains defensive: no siege production and no allied assists.
 */
describe('Easy AI base defense', () => {
  function setup(extraCompanies: number) {
    const simulation = createTestSimulation(false);
    const { state, registry } = simulation;
    const ai = state.players[1];
    ai.difficulty = 'easy';
    // Stay below the 1,500 gold capacity: gold plus refund obligations may not
    // exceed capacity, otherwise the refund-debt rule blocks new orders.
    ai.gold = 1400;
    ai.ai.nextThinkTick = 0;
    createBuilding(state, registry, 1, 'barracks', { x: 12, y: 4 });
    for (let index = 0; index < extraCompanies; index += 1) {
      spawnUnit(state, registry, 1, 'shieldguard', { x: 11 + index, y: 6 });
    }
    recomputeVisibility(state, registry, true);
    return { simulation, state, registry, ai };
  }

  it('raises the Easy population cap to 8', () => {
    expect(AI_BALANCE.populationCap.easy).toBe(8);
  });

  it('builds a preventive light tower and heavy production for cavalry', () => {
    const { simulation, ai } = setup(2);
    simulation.tick();
    const queued = ai.buildQueue.map((order) => order.buildingTypeId);
    expect(queued).toContain('arrow-tower');
    expect(queued).toContain('stables');
  });

  it('trains cavalry in the cavalry rotation slot when heavy production exists', () => {
    const { simulation, state, registry, ai } = setup(1);
    const stables = createBuilding(state, registry, 1, 'stables', { x: 13, y: 4 });
    // Two military companies (the starting company plus one spawned) put the
    // Easy rotation [infantry, ranged, cavalry] on its cavalry slot.
    state.tick = 600;
    ai.ai.nextProductionTick = 0;
    ai.ai.nextThinkTick = 0;
    simulation.tick();
    expect(stables.queue.map((order) => order.unitTypeId)).toContain('iron-knights');
  });

  it('builds up to three light towers when threatened and no more beyond that', () => {
    const { simulation, state, registry, ai } = setup(0);
    createBuilding(state, registry, 1, 'arrow-tower', { x: 12, y: 6 });
    spawnUnit(state, registry, 0, 'shieldguard', { x: 11, y: 8 });
    recomputeVisibility(state, registry, true);

    simulation.tick();
    expect(ai.buildQueue.map((order) => order.buildingTypeId)).toContain('arrow-tower');

    createBuilding(state, registry, 1, 'arrow-tower', { x: 10, y: 6 });
    createBuilding(state, registry, 1, 'arrow-tower', { x: 14, y: 6 });
    ai.buildQueue = [];
    ai.ai.nextThinkTick = 0;
    simulation.tick();
    expect(ai.buildQueue.map((order) => order.buildingTypeId)).not.toContain('arrow-tower');
  });
});
