/**
 * Extended behavioral integration tests (real game data) for team play:
 * shared team vision, AI allied assistance toward a threatened ally, and
 * team-based elimination / draw rules. The plain 1v1 simultaneous-draw case
 * is already covered in simulation.test.ts; these scenarios cover the team
 * variants that were not covered.
 */

import { describe, expect, it } from 'vitest';
import { damageEntity } from '../../src/simulation/combat';
import { tileIndex } from '../../src/simulation/geometry';
import { buildingCenter, spawnUnit } from '../../src/simulation/state';
import type { BuildingEntity, Point } from '../../src/simulation/types';
import { isTileVisible, recomputeVisibility } from '../../src/simulation/visibility';
import { createExtendedSimulation } from './extended-helpers';

const THREE_STARTS: Point[] = [{ x: 2, y: 12 }, { x: 21, y: 12 }, { x: 12, y: 3 }];
const FOUR_STARTS: Point[] = [...THREE_STARTS, { x: 12, y: 21 }];

function keepOf(sim: ReturnType<typeof createExtendedSimulation>, ownerId: number): BuildingEntity {
  const keep = sim.state.buildings.find(
    (building) => building.ownerId === ownerId && sim.registry.getBuilding(building.typeId)?.role === 'keep',
  );
  if (!keep) throw new Error(`Missing keep for player ${ownerId}`);
  return keep;
}

describe('extended teams: shared vision', () => {
  it('shares an ally’s sight and explored tiles with the whole team, but not with enemies', () => {
    const sim = createExtendedSimulation(THREE_STARTS, [
      { faction: 'humans', team: 0, control: 'human' },
      { faction: 'orcs', team: 0 },
      { faction: 'humans', team: 1 },
    ]);
    const enemyCompany = sim.state.units.find((unit) => unit.ownerId === 2 && unit.maxMembers === 10)!;
    const allyScout = sim.state.units.find(
      (unit) => unit.ownerId === 1 && sim.registry.getUnit(unit.typeId)?.role === 'scout',
    )!;
    recomputeVisibility(sim.state, sim.registry, true);

    // Pre-condition: player 0 cannot see the enemy start area on its own,
    // and neither can its ally from the ally's current position.
    expect(isTileVisible(sim.state, 0, { x: 12, y: 3 })).toBe(false);
    expect(isTileVisible(sim.state, 0, { x: enemyCompany.x, y: enemyCompany.y })).toBe(false);

    // The ally scout moves within sight of the enemy company.
    allyScout.x = 12; allyScout.y = 7; allyScout.previousX = 12; allyScout.previousY = 7;
    recomputeVisibility(sim.state, sim.registry, true);

    // Player 0 now sees what only the ally scout can see.
    expect(isTileVisible(sim.state, 0, { x: 12, y: 3 })).toBe(true);
    expect(isTileVisible(sim.state, 0, { x: enemyCompany.x, y: enemyCompany.y })).toBe(true);
    expect(sim.getView(0).units.some((unit) => unit.id === enemyCompany.id)).toBe(true);
    expect(sim.state.players[0].explored[tileIndex(sim.state.map, Math.round(enemyCompany.x), Math.round(enemyCompany.y))]).toBe(1);

    // The enemy keep shows live data (not a stale last-seen ghost) in player 0's view.
    const enemyKeepView = sim.getView(0).buildings.find((building) => building.ownerId === 2);
    expect(enemyKeepView).toBeDefined();
    expect(enemyKeepView!.lastSeen).toBeUndefined();
    expect(enemyKeepView!.health).toBe(enemyKeepView!.maxHealth);

    // Vision is shared mutually inside the team...
    expect(isTileVisible(sim.state, 1, { x: 2, y: 12 })).toBe(true);

    // ...but never leaks to the opposing team. Player 0's mobile units move
    // to the far southwest corner, outside every enemy sight radius.
    const ownUnits = sim.state.units.filter((unit) => unit.ownerId === 0);
    ownUnits.forEach((unit, index) => {
      unit.x = index; unit.y = 20 + index; unit.previousX = unit.x; unit.previousY = unit.y;
    });
    recomputeVisibility(sim.state, sim.registry, true);
    expect(isTileVisible(sim.state, 2, { x: 2, y: 12 })).toBe(false);
    for (const unit of ownUnits) {
      expect(isTileVisible(sim.state, 2, unit)).toBe(false);
    }
    expect(sim.getView(2).units.every((unit) => unit.ownerId !== 0)).toBe(true);
  });
});

describe('extended teams: AI allied assistance', () => {
  function assistSimulation() {
    const sim = createExtendedSimulation(THREE_STARTS, [
      { faction: 'humans', team: 0, control: 'human' },
      { faction: 'orcs', team: 0 },
      { faction: 'orcs', team: 1 },
    ]);
    sim.state.units = [];
    const helperKeep = keepOf(sim, 1);
    const axe1 = spawnUnit(sim.state, sim.registry, 1, 'axe-mob', buildingCenter(helperKeep));
    const axe2 = spawnUnit(sim.state, sim.registry, 1, 'axe-mob', buildingCenter(helperKeep));
    return { sim, axe1, axe2 };
  }

  it('sends part of its army against enemies threatening an allied keep', () => {
    const { sim, axe1, axe2 } = assistSimulation();
    const threatNearAlly = spawnUnit(sim.state, sim.registry, 2, 'wolf-scout', { x: 5, y: 12 });
    spawnUnit(sim.state, sim.registry, 2, 'wolf-scout', { x: 6, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);

    // Only the helper AI thinks; the enemy AI stays frozen.
    sim.state.players[1].ai.nextThinkTick = 0;
    sim.tick();

    expect(sim.state.players[1].ai.nextThinkTick).toBeGreaterThan(0);
    // Exactly half of the helper's army (rounded down, minimum one) is sent,
    // targeted at the threat closest to the allied keep, not at its own keep.
    expect(axe1.orders[0]?.type).toBe('attack');
    expect(axe1.orders[0]?.targetId).toBe(threatNearAlly.id);
    expect(axe2.orders).toHaveLength(0);
  });

  it('does not send help when no ally is threatened (and the AI still runs its economy)', () => {
    const { sim, axe1, axe2 } = assistSimulation();
    recomputeVisibility(sim.state, sim.registry, true);

    sim.state.players[1].ai.nextThinkTick = 0;
    sim.tick();

    expect(sim.state.players[1].ai.nextThinkTick).toBeGreaterThan(0);
    expect(sim.state.players[1].buildQueue.length).toBeGreaterThan(0);
    expect(axe1.orders).toHaveLength(0);
    expect(axe2.orders).toHaveLength(0);
  });

  it('prefers defending its own keep over assisting the ally', () => {
    const { sim, axe1, axe2 } = assistSimulation();
    const threatNearAlly = spawnUnit(sim.state, sim.registry, 2, 'wolf-scout', { x: 5, y: 12 });
    const threatNearOwn = spawnUnit(sim.state, sim.registry, 2, 'wolf-scout', { x: 18, y: 12 });
    recomputeVisibility(sim.state, sim.registry, true);

    sim.state.players[1].ai.nextThinkTick = 0;
    sim.tick();

    for (const axe of [axe1, axe2]) {
      expect(axe.orders[0]?.type).toBe('attack');
      expect(axe.orders[0]?.targetId).toBe(threatNearOwn.id);
      expect(axe.orders[0]?.targetId).not.toBe(threatNearAlly.id);
    }
  });
});

describe('extended teams: elimination and draw rules', () => {
  function teamSimulation() {
    return createExtendedSimulation(FOUR_STARTS, [
      { faction: 'humans', team: 0, control: 'human' },
      { faction: 'orcs', team: 0 },
      { faction: 'elves', team: 1 },
      { faction: 'orcs', team: 1 },
    ]);
  }

  it('ends the match with the surviving team when the last keeps of the opposing team fall together', () => {
    const sim = teamSimulation();
    damageEntity(sim.state, sim.registry, 0, keepOf(sim, 2), 10_000);
    damageEntity(sim.state, sim.registry, 0, keepOf(sim, 3), 10_000);
    const events = sim.tick();

    expect(sim.state.players[2].eliminated).toBe(true);
    expect(sim.state.players[3].eliminated).toBe(true);
    expect(sim.state.players[0].eliminated).toBe(false);
    expect(sim.state.players[1].eliminated).toBe(false);
    expect(sim.state.status).toBe('finished');
    expect(sim.state.winningTeam).toBe(0);
    expect(events.some((event) => event.type === 'matchEnd' && event.winningTeam === 0)).toBe(true);
  });

  it('ends in a draw when the last keeps of both teams fall in the same tick', () => {
    const sim = teamSimulation();
    for (const ownerId of [0, 1, 2, 3]) {
      damageEntity(sim.state, sim.registry, 0, keepOf(sim, ownerId), 10_000);
    }
    const events = sim.tick();

    expect(sim.state.players.every((player) => player.eliminated)).toBe(true);
    expect(sim.state.status).toBe('finished');
    expect(sim.state.winningTeam).toBe('draw');
    expect(events.some((event) => event.type === 'matchEnd' && event.winningTeam === 'draw')).toBe(true);
  });

  it('keeps the match running while the eliminated player’s team still has a surviving member', () => {
    const sim = teamSimulation();
    damageEntity(sim.state, sim.registry, 0, keepOf(sim, 2), 10_000);
    sim.tick();

    expect(sim.state.players[2].eliminated).toBe(true);
    expect(sim.state.players[3].eliminated).toBe(false);
    expect(sim.state.status).toBe('playing');
    expect(sim.state.winningTeam).toBeUndefined();
  });
});
