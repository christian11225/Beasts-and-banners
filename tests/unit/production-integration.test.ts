import { describe, expect, it } from 'vitest';
import { createGameRegistry, toSimulationMap } from '../../src/game-data/adapter';
import { Simulation } from '../../src/simulation/simulation';
import type { AiDifficulty, SkirmishConfig } from '../../src/simulation/types';

function realConfig(difficulty: AiDifficulty = 'normal'): SkirmishConfig {
  return {
    mapId: 'ember-crossing',
    seed: 42,
    players: [
      { slot: 0, faction: 'humans', team: 0, control: 'human', difficulty: 'normal', startPositionId: 'start-0', name: 'Idle Human' },
      { slot: 1, faction: 'orcs', team: 1, control: 'ai', difficulty, startPositionId: 'start-1', name: `${difficulty} AI` },
    ],
  };
}

describe('production data and AI integration', () => {
  it('changes AI reaction behavior without changing initial stats or giving free resources', () => {
    const simulations = (['easy', 'normal', 'hard'] as const).map((difficulty) => {
      const simulation = new Simulation(realConfig(difficulty), toSimulationMap('ember-crossing'), createGameRegistry());
      const initial = simulation.state.players.map((player) => ({
        gold: player.gold,
        units: simulation.state.units.filter((unit) => unit.ownerId === player.id).map((unit) => [unit.typeId, unit.health]),
        buildings: simulation.state.buildings.filter((building) => building.ownerId === player.id).map((building) => [building.typeId, building.health]),
      }));
      simulation.advance(30);
      return { difficulty, initial, nextThinkTick: simulation.state.players[1].ai.nextThinkTick };
    });
    expect(simulations[0].initial).toEqual(simulations[1].initial);
    expect(simulations[1].initial).toEqual(simulations[2].initial);
    expect(simulations[0].nextThinkTick).toBeGreaterThan(simulations[1].nextThinkTick);
    expect(simulations[1].nextThinkTick).toBeGreaterThan(simulations[2].nextThinkTick);
  });

  it('reserves resources and army places for a varied advanced army', () => {
    const registry = createGameRegistry();
    const simulation = new Simulation(realConfig('normal'), toSimulationMap('ember-crossing'), registry);
    simulation.advance(4500);
    const roles = simulation.state.units
      .filter((unit) => unit.ownerId === 1)
      .map((unit) => registry.getUnit(unit.typeId))
      .filter((unit) => unit?.weapon && unit.role !== 'scout')
      .map((unit) => unit!.role);
    expect(new Set(roles)).toEqual(new Set(['infantry', 'ranged', 'cavalry', 'siege']));
    expect(roles.filter((role) => role === 'ranged').length).toBeLessThan(roles.length / 2);
    const activeRoles = simulation.state.buildings
      .filter((building) => building.ownerId === 1 && building.active)
      .map((building) => registry.getBuilding(building.typeId)?.role);
    expect(activeRoles).toEqual(expect.arrayContaining(['heavy', 'siegeWorkshop']));
  });

  it('lets a Normal AI build, attack and win a real Conquest match against an idle human', () => {
    const simulation = new Simulation(realConfig('normal'), toSimulationMap('ember-crossing'), createGameRegistry());
    simulation.advance(20 * 60 * 25);
    expect(simulation.state.status).toBe('finished');
    expect(simulation.state.winningTeam).toBe(1);
    expect(simulation.state.players[0].eliminated).toBe(true);
    expect(simulation.state.players[1].stats.companiesTrained).toBeGreaterThan(0);
    expect(simulation.state.players[1].stats.goldMined).toBeGreaterThan(0);
    expect(simulation.state.players[1].stats.buildingsDestroyed).toBeGreaterThan(0);
    expect(simulation.state.tick).toBeLessThan(20 * 60 * 25);
  }, 30_000);
});
