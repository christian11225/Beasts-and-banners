import { createGameRegistry, toSimulationMap } from '../src/game-data/adapter';
import { Simulation } from '../src/simulation/simulation';
import type { SkirmishConfig } from '../src/simulation/types';

const registry = createGameRegistry();
const config: SkirmishConfig = {
  mapId: 'ember-crossing',
  seed: 42,
  players: [
    { slot: 0, faction: 'humans', team: 0, control: 'human', difficulty: 'normal', startPositionId: 'start-0', name: 'Idle Human' },
    { slot: 1, faction: 'orcs', team: 1, control: 'ai', difficulty: 'normal', startPositionId: 'start-1', name: 'Normal AI' },
  ],
};
const simulation = new Simulation(config, toSimulationMap('ember-crossing'), registry);
const maximumTicks = 20 * 60 * 25;
for (let tick = 0; tick < maximumTicks && simulation.state.status === 'playing'; tick += 1) {
  simulation.tick();
  if (simulation.state.tick % 1200 === 0) {
    const ai = simulation.state.players[1];
    console.log(JSON.stringify({
      minute: simulation.state.tick / 1200,
      aiGold: ai.gold,
      aiUnits: simulation.state.units.filter((unit) => unit.ownerId === 1).length,
      aiBuildings: simulation.state.buildings.filter((building) => building.ownerId === 1).map((building) => building.typeId),
      humanKeepHealth: simulation.state.buildings.find((building) => building.ownerId === 0 && building.typeId === 'keep')?.health,
      status: simulation.state.status,
    }));
  }
}
console.log(JSON.stringify({
  result: simulation.getMatchSummary(),
  units: simulation.state.units.length,
  buildings: simulation.state.buildings.length,
}, null, 2));
if (simulation.state.status !== 'finished') process.exitCode = 2;
