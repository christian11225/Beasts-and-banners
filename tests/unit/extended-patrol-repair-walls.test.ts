/**
 * Extended behavioral integration tests (real game data) for:
 * - patrol resumption after combat,
 * - the human 25% tower/gate repair-speed bonus and faction-independent
 *   repair pricing,
 * - occupied-tile deferral of wall construction completion.
 */

import { describe, expect, it } from 'vitest';
import { BALANCE } from '../../src/game-data/balance';
import { BUILDINGS } from '../../src/game-data/buildings';
import type { BuildingId } from '../../src/game-data/types';
import { createPathGrid } from '../../src/simulation/movement';
import { createBuilding, spawnUnit } from '../../src/simulation/state';
import type { BuildingEntity, FactionId } from '../../src/simulation/types';
import { recomputeVisibility } from '../../src/simulation/visibility';
import {
  duelSimulation,
  expectedRepairGoldPerTick,
  expectedRepairHpPerTick,
} from './extended-helpers';

// ---------------------------------------------------------------------------
// Patrol resumption
// ---------------------------------------------------------------------------

describe('extended patrol: resumption after combat', () => {
  it('keeps the same patrol order, finishes the fight, then resumes and loops the route', () => {
    const sim = duelSimulation('humans', 'orcs');
    const company = sim.state.units.find((unit) => unit.ownerId === 0 && unit.maxMembers === 10)!;
    company.x = 4; company.y = 12; company.previousX = 4; company.previousY = 12;
    const enemy = spawnUnit(sim.state, sim.registry, 1, 'axe-mob', { x: 8, y: 12 });
    enemy.health = 10; // one solid hit destroys the company
    sim.state.units = [company, enemy];
    recomputeVisibility(sim.state, sim.registry, true);

    const order = sim.issue({ type: 'patrol', playerId: 0, unitIds: [company.id], point: { x: 12, y: 12 } });
    expect(order.ok).toBe(true);
    expect(company.orders).toHaveLength(1);
    expect(company.orders[0].type).toBe('patrol');
    expect(company.orders[0].waypoints).toHaveLength(2);
    const patrolOrderId = company.orders[0].id;

    const samples: Array<{
      x: number;
      orderType: string | undefined;
      orderId: number | undefined;
      waypointIndex: number | undefined;
      enemyAlive: boolean;
    }> = [];
    for (let tick = 0; tick < 150; tick += 1) {
      sim.tick();
      samples.push({
        x: company.x,
        orderType: company.orders[0]?.type,
        orderId: company.orders[0]?.id,
        waypointIndex: company.orders[0].waypointIndex,
        enemyAlive: sim.state.units.includes(enemy),
      });
    }

    // Combat happened and ended: the weakened enemy company was destroyed.
    expect(samples.some((sample) => !sample.enemyAlive)).toBe(true);
    expect(samples[samples.length - 1].enemyAlive).toBe(false);

    // The patrol order itself was never replaced or removed, not even mid-fight.
    expect(samples.every((sample) => sample.orderType === 'patrol')).toBe(true);
    expect(samples.every((sample) => sample.orderId === patrolOrderId)).toBe(true);

    // After the fight the company resumed the route: it reached the eastern
    // waypoint, flipped to the return leg and headed back west.
    const firstEastArrival = samples.findIndex((sample) => sample.x >= 11.5);
    expect(firstEastArrival).toBeGreaterThan(-1);
    expect(samples.slice(firstEastArrival + 1).some((sample) => sample.x < 10.5)).toBe(true);
    expect(samples.some((sample) => sample.waypointIndex === 0)).toBe(true);
    expect(company.targetId).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Repairs
// ---------------------------------------------------------------------------

function otherFaction(faction: FactionId): FactionId {
  return faction === 'humans' ? 'orcs' : 'humans';
}

function measureSingleRepairTick(buildingTypeId: BuildingId, faction: FactionId) {
  const sim = duelSimulation(faction, otherFaction(faction));
  sim.state.units = [];
  const building = createBuilding(sim.state, sim.registry, 0, buildingTypeId, { x: 10, y: 12 });
  building.health = building.maxHealth - 100;
  const goldBefore = sim.state.players[0].gold;
  const healthBefore = building.health;
  const result = sim.issue({ type: 'repair', playerId: 0, buildingId: building.id });
  expect(result.ok).toBe(true);
  sim.tick();
  return {
    hpDelta: building.health - healthBefore,
    goldDelta: goldBefore - sim.state.players[0].gold,
  };
}

function repairToFull(buildingTypeId: BuildingId, faction: FactionId) {
  const sim = duelSimulation(faction, otherFaction(faction));
  sim.state.units = [];
  const building = createBuilding(sim.state, sim.registry, 0, buildingTypeId, { x: 10, y: 12 });
  building.health = building.maxHealth - 100;
  const goldBefore = sim.state.players[0].gold;
  expect(sim.issue({ type: 'repair', playerId: 0, buildingId: building.id }).ok).toBe(true);
  let ticks = 0;
  while (building.health < building.maxHealth && ticks < 200) {
    sim.tick();
    ticks += 1;
  }
  const goldSpent = goldBefore - sim.state.players[0].gold;
  // Once full, repairs switch off and stop charging gold.
  const goldAtFull = sim.state.players[0].gold;
  for (let index = 0; index < 5; index += 1) sim.tick();
  return {
    ticks,
    goldSpent,
    repairActive: building.repairActive,
    goldAfterExtraTicks: goldAtFull - sim.state.players[0].gold,
    building,
  };
}

describe('extended repairs: human tower/gate 25% speed bonus', () => {
  it('repairs human gates and towers 25% faster per tick than unbonnused buildings', () => {
    const humanGate = measureSingleRepairTick('iron-gate', 'humans');
    const humanTower = measureSingleRepairTick('arrow-tower', 'humans');
    const humanKeep = measureSingleRepairTick('keep', 'humans');
    const orcGate = measureSingleRepairTick('skull-gate', 'orcs');

    expect(humanGate.hpDelta).toBe(expectedRepairHpPerTick('iron-gate'));
    expect(humanTower.hpDelta).toBe(expectedRepairHpPerTick('arrow-tower'));
    expect(humanKeep.hpDelta).toBe(expectedRepairHpPerTick('keep'));
    expect(orcGate.hpDelta).toBe(expectedRepairHpPerTick('skull-gate'));

    // The bonus applies to towers and gates, not to the Keep, and orcs have none.
    expect(humanGate.hpDelta).toBeCloseTo(orcGate.hpDelta * 1.25, 10);
    expect(humanTower.hpDelta).toBeCloseTo(orcGate.hpDelta * 1.25, 10);
    expect(humanKeep.hpDelta).toBe(orcGate.hpDelta);
  });

  it('charges the same gold per hit point for every faction; the bonus only saves time', () => {
    const humanGate = repairToFull('iron-gate', 'humans');
    const orcGate = repairToFull('skull-gate', 'orcs');

    const damage = 100;
    const expectedGold = damage * BALANCE.repair.goldPerHp;
    expect(humanGate.goldSpent).toBeCloseTo(expectedGold, 10);
    expect(orcGate.goldSpent).toBeCloseTo(expectedGold, 10);
    expect(humanGate.goldSpent).toBeCloseTo(orcGate.goldSpent, 10);

    // Same gold, less time: the human gate needs exactly 1/1.25 of the ticks.
    expect(humanGate.ticks).toBe(Math.ceil(damage / expectedRepairHpPerTick('iron-gate')));
    expect(orcGate.ticks).toBe(Math.ceil(damage / expectedRepairHpPerTick('skull-gate')));
    expect(humanGate.ticks).toBeCloseTo(orcGate.ticks / 1.25, 10);

    // Repairs stop automatically at full health and charge nothing afterwards.
    expect(humanGate.building.health).toBe(humanGate.building.maxHealth);
    expect(humanGate.repairActive).toBe(false);
    expect(humanGate.goldAfterExtraTicks).toBe(0);
    expect(orcGate.repairActive).toBe(false);
    expect(orcGate.goldAfterExtraTicks).toBe(0);
  });

  it('charges per-tick gold proportional to the healed hit points', () => {
    const humanGate = measureSingleRepairTick('iron-gate', 'humans');
    expect(humanGate.goldDelta).toBeCloseTo(expectedRepairGoldPerTick('iron-gate'), 10);
    const orcGate = measureSingleRepairTick('skull-gate', 'orcs');
    expect(orcGate.goldDelta).toBeCloseTo(expectedRepairGoldPerTick('skull-gate'), 10);
    // Identical price per hit point across factions.
    expect(humanGate.goldDelta / humanGate.hpDelta).toBeCloseTo(BALANCE.repair.goldPerHp, 10);
    expect(orcGate.goldDelta / orcGate.hpDelta).toBeCloseTo(BALANCE.repair.goldPerHp, 10);
  });

  it('rejects repairs at full health or during construction, and stops when gold runs out', () => {
    const sim = duelSimulation('humans', 'orcs');
    sim.state.units = [];
    const full = createBuilding(sim.state, sim.registry, 0, 'iron-gate', { x: 10, y: 12 });
    expect(sim.issue({ type: 'repair', playerId: 0, buildingId: full.id }).ok).toBe(false);
    expect(sim.issue({ type: 'repair', playerId: 0, buildingId: full.id }).reason).toMatch(/full health/i);

    const unfinished = createBuilding(sim.state, sim.registry, 0, 'stone-wall', { x: 12, y: 12 }, 40);
    const underConstruction = sim.issue({ type: 'repair', playerId: 0, buildingId: unfinished.id });
    expect(underConstruction.ok).toBe(false);
    expect(underConstruction.reason).toMatch(/construction must finish/i);

    const damaged = createBuilding(sim.state, sim.registry, 0, 'arrow-tower', { x: 14, y: 12 });
    damaged.health = damaged.maxHealth - 50;
    sim.state.players[0].gold = 0;
    expect(sim.issue({ type: 'repair', playerId: 0, buildingId: damaged.id }).ok).toBe(true);
    const events = sim.tick();
    expect(damaged.health).toBe(damaged.maxHealth - 50);
    expect(damaged.repairActive).toBe(false);
    expect(events.some((event) => event.type === 'notice' && /not enough gold/i.test(event.message))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Wall construction deferral on occupied tiles
// ---------------------------------------------------------------------------

describe('extended walls: occupied-tile completion deferral', () => {
  it('defers a wall segment while a unit stands on its tile, then completes it once freed', () => {
    const sim = duelSimulation('humans', 'orcs');
    sim.state.units = sim.state.units.filter((unit) => unit.ownerId === 0);
    const company = sim.state.units.find((unit) => unit.maxMembers === 10)!;
    recomputeVisibility(sim.state, sim.registry, true);

    const buildTicks = BUILDINGS['stone-wall'].buildTicks;
    const goldBefore = sim.state.players[0].gold;
    const result = sim.issue({
      type: 'constructPassage',
      playerId: 0,
      buildingTypeId: 'stone-wall',
      points: [{ x: 5, y: 10 }, { x: 5, y: 11 }, { x: 5, y: 12 }],
    });
    expect(result.ok).toBe(true);
    expect(sim.state.players[0].gold).toBe(goldBefore - 3 * BUILDINGS['stone-wall'].price);

    const segments = sim.state.buildings
      .filter((building): building is BuildingEntity => building.typeId === 'stone-wall' && building.ownerId === 0)
      .sort((a, b) => a.y - b.y);
    expect(segments).toHaveLength(3);
    const [north, middle, south] = segments;
    for (const segment of segments) {
      expect(segment.constructionRemaining).toBe(buildTicks);
    }

    // Unfinished wall segments do not block movement yet.
    expect(createPathGrid(sim.state, sim.registry, 0).isPassable(5, 11)).toBe(true);

    // A unit standing on the middle tile defers only that segment.
    company.x = 5; company.y = 11; company.previousX = 5; company.previousY = 11;
    for (let tick = 0; tick < 10; tick += 1) sim.tick();
    expect(middle.constructionRemaining).toBe(buildTicks);
    expect(north.constructionRemaining).toBe(buildTicks - 10);
    expect(south.constructionRemaining).toBe(buildTicks - 10);

    // Once the tile is freed, the deferred segment resumes and finishes later.
    company.x = 3; company.y = 15; company.previousX = 3; company.previousY = 15;
    for (let tick = 0; tick < 30; tick += 1) sim.tick();
    expect(north.constructionRemaining).toBe(0);
    expect(south.constructionRemaining).toBe(0);
    expect(middle.constructionRemaining).toBe(10);
    expect(sim.state.players[0].stats.buildingsConstructed).toBe(2);

    for (let tick = 0; tick < 10; tick += 1) sim.tick();
    expect(middle.constructionRemaining).toBe(0);
    expect(sim.state.players[0].stats.buildingsConstructed).toBe(3);

    // Finished walls block movement.
    expect(createPathGrid(sim.state, sim.registry, 0).isPassable(5, 11)).toBe(false);
  });
});
