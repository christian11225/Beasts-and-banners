import { describe, expect, it } from 'vitest';

import { createGameRegistry } from '../../src/game-data/adapter';
import { AI_BALANCE } from '../../src/game-data/balance';
import { createBuilding, spawnUnit } from '../../src/simulation/state';
import { Simulation } from '../../src/simulation/simulation';
import type { BuildingEntity, GameState, Point } from '../../src/simulation/types';
import { recomputeVisibility } from '../../src/simulation/visibility';
import { extendedConfig, flatStage } from './extended-helpers';

/**
 * AI wall rings: every difficulty closes its whole home village with a
 * rectangular ring of wall segments plus exactly one gate on the side facing
 * the nearest enemy start. The ring is built one side per wall cooldown from
 * the surplus above the reserve, so the opening economy and advanced tech are
 * never delayed, and destroyed segments are rebuilt.
 */
describe('AI defensive wall rings', () => {
  const starts: Point[] = [{ x: 6, y: 20 }, { x: 30, y: 20 }];

  function setup(difficulty: 'easy' | 'normal' | 'hard', extraCompanies: number) {
    const config = extendedConfig(starts, [
      { faction: 'humans', team: 0, control: 'human' },
      { faction: 'humans', team: 1, control: 'ai' },
    ]);
    config.players[1].difficulty = difficulty;
    const simulation = new Simulation(config, flatStage(starts, 40), createGameRegistry());
    const { state, registry } = simulation;
    const ai = state.players[1];
    ai.gold = 1400;
    ai.ai.nextThinkTick = 0;
    ai.ai.nextWallTick = 0;
    // Barracks inside the future ring; the keep occupies (29..31, 19..21).
    createBuilding(state, registry, 1, 'barracks', { x: 32, y: 18 });
    for (let index = 0; index < extraCompanies; index += 1) {
      spawnUnit(state, registry, 1, 'shieldguard', { x: 28 + index, y: 22 });
    }
    recomputeVisibility(state, registry, true);
    return { simulation, state, registry, ai };
  }

  function passages(state: GameState): BuildingEntity[] {
    return state.buildings.filter((building) => {
      if (building.ownerId !== 1) return false;
      return building.typeId === 'stone-wall' || building.typeId === 'iron-gate';
    });
  }

  /** Bounding box of the established ring: center and radius. */
  function ringBox(state: GameState): { center: Point; radius: number } {
    const own = passages(state);
    const minX = Math.min(...own.map((building) => building.x));
    const maxX = Math.max(...own.map((building) => building.x));
    const minY = Math.min(...own.map((building) => building.y));
    const maxY = Math.max(...own.map((building) => building.y));
    return { center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, radius: (maxX - minX) / 2 };
  }

  function ringTiles(center: Point, radius: number): Point[] {
    const tiles: Point[] = [];
    for (let x = center.x - radius; x <= center.x + radius; x += 1) {
      tiles.push({ x, y: center.y - radius }, { x, y: center.y + radius });
    }
    for (let y = center.y - radius + 1; y <= center.y + radius - 1; y += 1) {
      tiles.push({ x: center.x - radius, y }, { x: center.x + radius, y });
    }
    return tiles;
  }

  /** Runs AI think ticks (with refilled gold) until the ring stops growing. */
  function buildRing(simulation: Simulation, state: GameState, maxRounds = 12): void {
    const ai = state.players[1];
    let previous = -1;
    for (let round = 0; round < maxRounds; round += 1) {
      const count = passages(state).length;
      if (count === previous) return;
      previous = count;
      ai.gold = 1400;
      ai.ai.nextThinkTick = 0;
      ai.ai.nextWallTick = 0;
      simulation.tick();
    }
  }

  it('closes the whole village with a ring and exactly one gate for a Normal AI', () => {
    const { simulation, state } = setup('normal', 4);
    buildRing(simulation, state);
    const own = passages(state);
    expect(own.length).toBeGreaterThanOrEqual(8 * AI_BALANCE.wallRadius.normal);
    expect(own.filter((building) => building.typeId === 'iron-gate')).toHaveLength(1);
    const { center, radius } = ringBox(state);
    // Every perimeter tile of the established ring is walled: no walk-around gap.
    const walled = new Set(own.map((building) => `${building.x},${building.y}`));
    for (const tile of ringTiles(center, radius)) {
      expect(walled.has(`${tile.x},${tile.y}`), `ring tile ${tile.x},${tile.y}`).toBe(true);
    }
    // The Keep is strictly inside the ring.
    const keep = state.buildings.find((building) => building.ownerId === 1 && building.typeId === 'keep')!;
    for (let x = keep.x; x < keep.x + keep.width; x += 1) {
      for (let y = keep.y; y < keep.y + keep.height; y += 1) {
        expect(Math.abs(x - center.x)).toBeLessThan(radius);
        expect(Math.abs(y - center.y)).toBeLessThan(radius);
      }
    }
  });

  it('builds the gate on the side facing the nearest enemy start', () => {
    const { simulation, state } = setup('normal', 4);
    buildRing(simulation, state);
    const gate = passages(state).find((building) => building.typeId === 'iron-gate')!;
    const { center, radius } = ringBox(state);
    // The enemy start is west of the AI base, so the gate sits on the west side.
    expect(gate.x).toBe(center.x - radius);
    expect(Math.abs(gate.y - center.y)).toBeLessThanOrEqual(1);
  });

  it('builds a larger ring for Hard than for Easy', () => {
    const easy = setup('easy', 4);
    buildRing(easy.simulation, easy.state);
    const hard = setup('hard', 4);
    buildRing(hard.simulation, hard.state);
    expect(passages(hard.state).length).toBeGreaterThan(passages(easy.state).length);
  });

  it('does not build walls before a defense force exists', () => {
    const { simulation, state } = setup('normal', 0);
    simulation.tick();
    expect(passages(state)).toHaveLength(0);
  });

  it('does not rebuild while the completed ring still stands', () => {
    const { simulation, state, ai } = setup('normal', 4);
    buildRing(simulation, state);
    const before = passages(state).length;
    ai.gold = 1400;
    ai.ai.nextThinkTick = 0;
    ai.ai.nextWallTick = 0;
    simulation.tick();
    expect(passages(state).length).toBe(before);
  });

  it('rebuilds a destroyed ring segment on the next wall cooldown', () => {
    const { simulation, state, ai } = setup('normal', 4);
    buildRing(simulation, state);
    const before = passages(state).length;
    const victim = passages(state).find((building) => building.typeId === 'stone-wall')!;
    state.buildings.splice(state.buildings.indexOf(victim), 1);
    ai.gold = 1400;
    ai.ai.nextThinkTick = 0;
    ai.ai.nextWallTick = 0;
    simulation.tick();
    expect(passages(state).length).toBe(before);
    expect(passages(state).some((building) => building.x === victim.x && building.y === victim.y)).toBe(true);
  });
});
