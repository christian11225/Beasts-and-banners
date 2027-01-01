import { describe, expect, it } from 'vitest';

import { damageEntity } from '../../src/simulation/combat';
import { checkMatchEnd, createBuilding } from '../../src/simulation/state';
import { createTestSimulation } from './helpers';

/**
 * Conquest since the feedback round: the Keep falling no longer eliminates a
 * player. Elimination happens only when no buildings remain except walls and
 * gates, which never count. Survivors fight on from their other buildings and
 * Base Camps.
 */
describe('Conquest elimination rules', () => {
  it('eliminates a player when only walls and gates remain, and removes those passages', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    const keep = state.buildings.find((building) => building.ownerId === 0)!;
    createBuilding(state, registry, 0, 'stone-wall', { x: 6, y: 6 });
    createBuilding(state, registry, 0, 'stone-gate', { x: 7, y: 6 });

    damageEntity(state, registry, 1, keep, 10_000);

    expect(state.players[0].eliminated).toBe(true);
    expect(state.buildings.some((building) => building.ownerId === 0)).toBe(false);
    expect(state.events.some((event) => event.type === 'eliminated' && event.playerId === 0)).toBe(true);
    expect(state.events.some((event) => event.type === 'keepLost')).toBe(false);
  });

  it('lets a player fight on after the Keep falls and eliminates them with the last other building', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    const keep = state.buildings.find((building) => building.ownerId === 0)!;
    const barracks = createBuilding(state, registry, 0, 'barracks', { x: 6, y: 6 });
    createBuilding(state, registry, 0, 'stone-wall', { x: 6, y: 8 });

    damageEntity(state, registry, 1, keep, 10_000);
    expect(state.players[0].eliminated).toBe(false);
    expect(state.events.some((event) => event.type === 'keepLost' && event.playerId === 0)).toBe(true);
    expect(barracks.active).toBe(true);

    damageEntity(state, registry, 1, barracks, 10_000);
    expect(state.players[0].eliminated).toBe(true);
    // The surviving wall does not count and is cleaned up on elimination.
    expect(state.buildings.some((building) => building.ownerId === 0)).toBe(false);
  });

  it('counts buildings still under construction as remaining', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    const keep = state.buildings.find((building) => building.ownerId === 0)!;
    createBuilding(state, registry, 0, 'outpost', { x: 6, y: 6 }, 5);

    damageEntity(state, registry, 1, keep, 10_000);

    expect(state.players[0].eliminated).toBe(false);
  });

  it('ends the match when the last opposing building falls', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    const enemyKeep = state.buildings.find((building) => building.ownerId === 1)!;

    damageEntity(state, registry, 0, enemyKeep, 10_000);
    checkMatchEnd(state);

    expect(state.players[1].eliminated).toBe(true);
    expect(state.players[0].eliminated).toBe(false);
    expect(state.status).toBe('finished');
    expect(state.winningTeam).toBe(0);
  });
});
