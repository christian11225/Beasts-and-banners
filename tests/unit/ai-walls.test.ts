import { describe, expect, it } from 'vitest';

import { createBuilding, spawnUnit } from '../../src/simulation/state';
import { recomputeVisibility } from '../../src/simulation/visibility';
import { createTestSimulation } from './helpers';

/**
 * AI wall lines: every difficulty builds a straight wall line with a gate in
 * front of its home anchor, but only once a real defense force exists so the
 * opening economy and advanced tech are never delayed.
 */
describe('AI defensive wall lines', () => {
  function setup(difficulty: 'easy' | 'normal' | 'hard', extraCompanies: number) {
    const simulation = createTestSimulation(false);
    const { state, registry } = simulation;
    const ai = state.players[1];
    ai.difficulty = difficulty;
    // Below the 1,500 gold capacity so the refund-debt rule stays inactive.
    ai.gold = 1400;
    ai.ai.nextThinkTick = 0;
    ai.ai.nextWallTick = 0;
    createBuilding(state, registry, 1, 'barracks', { x: 12, y: 4 });
    for (let index = 0; index < extraCompanies; index += 1) {
      spawnUnit(state, registry, 1, 'shieldguard', { x: 11 + index, y: 6 });
    }
    recomputeVisibility(state, registry, true);
    return { simulation, state, registry, ai };
  }

  function passageRoles(state: ReturnType<typeof createTestSimulation>['state'], registry: ReturnType<typeof createTestSimulation>['registry']) {
    return state.buildings
      .filter((building) => building.ownerId === 1)
      .map((building) => registry.getBuilding(building.typeId)?.role)
      .filter((role) => role === 'wall' || role === 'gate');
  }

  it('builds a wall line with a gate for a Normal AI with an established army', () => {
    const { simulation, state, registry } = setup('normal', 5);
    simulation.tick();
    const roles = passageRoles(state, registry);
    expect(roles.filter((role) => role === 'wall')).toHaveLength(6);
    expect(roles.filter((role) => role === 'gate')).toHaveLength(1);
  });

  it('builds a shorter line for Easy and a longer one for Hard', () => {
    const easy = setup('easy', 4);
    easy.simulation.tick();
    const easyRoles = passageRoles(easy.state, easy.registry);
    expect(easyRoles.filter((role) => role === 'wall')).toHaveLength(4);
    expect(easyRoles.filter((role) => role === 'gate')).toHaveLength(1);

    const hard = setup('hard', 5);
    hard.simulation.tick();
    const hardRoles = passageRoles(hard.state, hard.registry);
    expect(hardRoles.filter((role) => role === 'wall')).toHaveLength(8);
    expect(hardRoles.filter((role) => role === 'gate')).toHaveLength(1);
  });

  it('does not build walls before a defense force exists', () => {
    const { simulation, state, registry } = setup('normal', 0);
    simulation.tick();
    expect(passageRoles(state, registry)).toHaveLength(0);
  });

  it('does not rebuild while the planned line still stands', () => {
    const { simulation, state, registry, ai } = setup('normal', 5);
    simulation.tick();
    const before = passageRoles(state, registry).length;
    ai.ai.nextWallTick = 0;
    ai.gold = 1400;
    simulation.tick();
    expect(passageRoles(state, registry).length).toBe(before);
  });
});
