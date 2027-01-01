import { describe, expect, it } from 'vitest';
import { damageEntity, resetCombatBudget, updateCombat } from '../../src/simulation/combat';
import { assignHarvest } from '../../src/simulation/economy';
import { findPath } from '../../src/simulation/pathfinding';
import { createPathGrid, resetMovementBudget, updateGates, updateMovement } from '../../src/simulation/movement';
import { runHeadless } from '../../src/simulation/simulation';
import { buildingCenter, createBuilding, getBuilding, spawnUnit } from '../../src/simulation/state';
import { checkMatchEnd } from '../../src/simulation/state';
import { recomputeVisibility } from '../../src/simulation/visibility';
import { createTestConfig, createTestMap, createTestRegistry, createTestSimulation } from './helpers';

function ownCompany(simulation: ReturnType<typeof createTestSimulation>, playerId = 0) {
  const unit = simulation.state.units.find((candidate) => candidate.ownerId === playerId && candidate.maxMembers === 10);
  if (!unit) throw new Error('Missing starting company');
  return unit;
}

function addBarracks(simulation: ReturnType<typeof createTestSimulation>) {
  return createBuilding(simulation.state, simulation.registry, 0, 'barracks', { x: 6, y: 7 });
}

describe('skirmish initialization and validation', () => {
  it('starts with a Keep, one ten-member company, one scout, 700 gold and two used army places', () => {
    const simulation = createTestSimulation();
    const player = simulation.state.players[0];
    expect(player.gold).toBe(700);
    expect(player.usedPopulation).toBe(2);
    expect(player.reservedPopulation).toBe(0);
    expect(simulation.state.buildings.filter((building) => building.ownerId === 0)).toHaveLength(1);
    expect(ownCompany(simulation).members).toBe(10);
    expect(simulation.state.units.filter((unit) => unit.ownerId === 0 && unit.maxMembers === 1)).toHaveLength(1);
  });

  it('rejects a match without an opponent, with two humans, or with duplicate starts', () => {
    const registry = createTestRegistry();
    const map = createTestMap();
    const base = createTestConfig();
    expect(() => runHeadless({ ...base, players: [base.players[0]] }, map, registry, [], 1)).toThrow('opponent');
    expect(() => runHeadless({ ...base, players: [{ ...base.players[0] }, { ...base.players[1], control: 'human' }] }, map, registry, [], 1)).toThrow('Exactly one human');
    expect(() => runHeadless({ ...base, players: [{ ...base.players[0] }, { ...base.players[1], startPositionId: 'west' }] }, map, registry, [], 1)).toThrow('same start');
  });
});

describe('production, population and refunds', () => {
  it('turns one order into one visible ten-soldier company and releases its reservation on spawn', () => {
    const simulation = createTestSimulation();
    const barracks = addBarracks(simulation);
    const before = simulation.state.units.length;
    const result = simulation.issue({ type: 'trainUnit', playerId: 0, buildingId: barracks.id, unitTypeId: 'shieldguard' });
    expect(result).toEqual({ ok: true });
    expect(simulation.state.players[0].gold).toBe(570);
    expect(simulation.state.players[0].reservedPopulation).toBe(1);
    expect(barracks.queue).toHaveLength(1);
    simulation.advance(10);
    const companies = simulation.state.units.filter((unit) => unit.ownerId === 0 && unit.typeId === 'shieldguard' && unit.id > before);
    expect(companies).toHaveLength(1);
    expect(companies[0].members).toBe(10);
    expect(simulation.state.players[0].reservedPopulation).toBe(0);
    expect(simulation.state.players[0].usedPopulation).toBe(3);
    expect(simulation.state.players[0].stats.companiesTrained).toBe(1);
  });

  it('finds an exit around an even-sized production footprint', () => {
    const simulation = createTestSimulation();
    const barracks = createBuilding(simulation.state, simulation.registry, 0, 'barracks-even', { x: 6, y: 7 });
    expect(buildingCenter(barracks)).toEqual({ x: 6.5, y: 7.5 });
    simulation.issue({ type: 'trainUnit', playerId: 0, buildingId: barracks.id, unitTypeId: 'shieldguard' });
    const before = simulation.state.units.length;
    simulation.advance(10);
    expect(barracks.queue).toHaveLength(0);
    expect(simulation.state.units).toHaveLength(before + 1);
  });

  it('refunds an unstarted order fully and a started order at 75 percent', () => {
    const simulation = createTestSimulation();
    const barracks = addBarracks(simulation);
    simulation.issue({ type: 'trainUnit', playerId: 0, buildingId: barracks.id, unitTypeId: 'shieldguard' });
    const unstartedId = barracks.queue[0].id;
    simulation.issue({ type: 'cancelProduction', playerId: 0, buildingId: barracks.id, orderId: unstartedId });
    expect(simulation.state.players[0].gold).toBe(700);
    expect(simulation.state.players[0].reservedPopulation).toBe(0);

    simulation.issue({ type: 'trainUnit', playerId: 0, buildingId: barracks.id, unitTypeId: 'shieldguard' });
    simulation.tick();
    const startedId = barracks.queue[0].id;
    simulation.issue({ type: 'cancelProduction', playerId: 0, buildingId: barracks.id, orderId: startedId });
    expect(simulation.state.players[0].gold).toBe(667);
    expect(simulation.state.players[0].reservedPopulation).toBe(0);
  });

  it('counts reservations across queues against the army cap', () => {
    const simulation = createTestSimulation();
    simulation.registry.balance.armyLimit = 3;
    const barracks = addBarracks(simulation);
    expect(simulation.issue({ type: 'trainUnit', playerId: 0, buildingId: barracks.id, unitTypeId: 'shieldguard' }).ok).toBe(true);
    const second = simulation.issue({ type: 'trainUnit', playerId: 0, buildingId: barracks.id, unitTypeId: 'shieldguard' });
    expect(second.ok).toBe(false);
    expect(second.reason).toMatch(/army places/);
  });

  it('holds a completed order at a blocked exit without loss or duplication', () => {
    const simulation = createTestSimulation();
    const barracks = addBarracks(simulation);
    for (let y = 2; y <= 14; y += 1) {
      for (let x = 1; x <= 13; x += 1) simulation.state.map.terrain[y * 16 + x] = 'water';
    }
    simulation.issue({ type: 'trainUnit', playerId: 0, buildingId: barracks.id, unitTypeId: 'shieldguard' });
    const before = simulation.state.units.length;
    simulation.advance(10);
    expect(barracks.queue).toHaveLength(1);
    expect(barracks.queue[0].blocked).toBe(true);
    expect(barracks.queue[0].remainingTicks).toBe(0);
    expect(simulation.state.units).toHaveLength(before);
    expect(simulation.state.players[0].reservedPopulation).toBe(1);

    simulation.state.map.terrain[2 * 16 + 1] = 'grass';
    simulation.tick();
    expect(barracks.queue).toHaveLength(0);
    expect(simulation.state.units).toHaveLength(before + 1);
    simulation.tick();
    expect(simulation.state.units).toHaveLength(before + 1);
    expect(simulation.state.players[0].reservedPopulation).toBe(0);
  });

  it('releases reserved places without refund when a producer is destroyed', () => {
    const simulation = createTestSimulation();
    const barracks = addBarracks(simulation);
    simulation.issue({ type: 'trainUnit', playerId: 0, buildingId: barracks.id, unitTypeId: 'shieldguard' });
    const gold = simulation.state.players[0].gold;
    damageEntity(simulation.state, simulation.registry, 1, barracks, 10_000);
    expect(simulation.state.players[0].reservedPopulation).toBe(0);
    expect(simulation.state.players[0].gold).toBe(gold);
    expect(getBuilding(simulation.state, barracks.id)).toBeUndefined();
  });
});

describe('company combat', () => {
  it('removes visible members with shared health and scales outgoing damage with survivors', () => {
    const full = createTestSimulation();
    const half = createTestSimulation();
    for (const [simulation, health] of [[full, 100], [half, 50]] as const) {
      const attacker = ownCompany(simulation);
      const target = ownCompany(simulation, 1);
      attacker.x = 5; attacker.y = 5; attacker.previousX = 5; attacker.previousY = 5;
      target.x = 5.5; target.y = 5; target.previousX = 5.5; target.previousY = 5;
      attacker.health = health;
      attacker.members = health === 100 ? 10 : 5;
      attacker.orders = [{ id: 999, type: 'attack', targetId: target.id }];
      attacker.targetId = target.id;
      simulation.state.units = simulation.state.units.filter((unit) => unit.id === attacker.id || unit.id === target.id);
      recomputeVisibility(simulation.state, simulation.registry, true);
      resetCombatBudget(simulation.state);
      updateCombat(simulation.state, simulation.registry);
    }
    const fullTarget = ownCompany(full, 1);
    const halfTarget = ownCompany(half, 1);
    expect(fullTarget.health).toBe(90);
    expect(halfTarget.health).toBe(95);
    damageEntity(half.state, half.registry, 0, halfTarget, 50);
    expect(halfTarget.members).toBe(5);
  });

  it('ends in a draw when the last opposing Keeps are destroyed in the same tick', () => {
    const simulation = createTestSimulation();
    const firstKeep = simulation.state.buildings.find((building) => building.ownerId === 0)!;
    const secondKeep = simulation.state.buildings.find((building) => building.ownerId === 1)!;
    damageEntity(simulation.state, simulation.registry, 1, firstKeep, 10_000);
    damageEntity(simulation.state, simulation.registry, 0, secondKeep, 10_000);
    checkMatchEnd(simulation.state);
    expect(simulation.state.players.every((player) => player.eliminated)).toBe(true);
    expect(simulation.state.status).toBe('finished');
    expect(simulation.state.winningTeam).toBe('draw');
  });
});

describe('fog of war and information filtering', () => {
  it('shows enemy units only in current vision and buildings only as last seen when vision is lost', () => {
    const simulation = createTestSimulation();
    const enemyScout = simulation.state.units.find((unit) => unit.ownerId === 1 && unit.maxMembers === 1)!;
    enemyScout.x = 15; enemyScout.y = 15;
    recomputeVisibility(simulation.state, simulation.registry, true);
    expect(simulation.getView(0).units.some((unit) => unit.id === enemyScout.id)).toBe(false);
    enemyScout.x = 6; enemyScout.y = 8;
    recomputeVisibility(simulation.state, simulation.registry, true);
    expect(simulation.getView(0).units.some((unit) => unit.id === enemyScout.id)).toBe(true);
    enemyScout.x = 12; enemyScout.y = 8;
    simulation.state.players[0].explored.fill(1);
    recomputeVisibility(simulation.state, simulation.registry, true);
    const view = simulation.getView(0);
    expect(view.units.some((unit) => unit.id === enemyScout.id)).toBe(false);
    const rememberedKeep = view.buildings.find((building) => building.ownerId === 1);
    expect(rememberedKeep?.lastSeen).toBe(true);
    expect(rememberedKeep?.health).toBe(0);
    expect(rememberedKeep?.queue).toEqual([]);
    expect(view.map.terrain.some((terrain) => terrain === 'unknown')).toBe(false);
    expect('gold' in view.players[1]).toBe(false);
  });

  it('blocks sight lines through forests and restores vision when the obstacle is removed', () => {
    const simulation = createTestSimulation();
    const company = ownCompany(simulation);
    const enemy = simulation.state.units.find((unit) => unit.ownerId === 1 && unit.maxMembers === 1)!;
    simulation.state.buildings = [];
    simulation.state.units = [company, enemy];
    company.x = 3; company.y = 3;
    enemy.x = 6; enemy.y = 3;
    simulation.state.map.terrain[3 * 16 + 5] = 'forest';
    recomputeVisibility(simulation.state, simulation.registry, true);
    expect(simulation.getView(0).units.some((unit) => unit.id === enemy.id)).toBe(false);
    simulation.state.map.terrain[3 * 16 + 5] = 'grass';
    recomputeVisibility(simulation.state, simulation.registry, true);
    expect(simulation.getView(0).units.some((unit) => unit.id === enemy.id)).toBe(true);
  });
});

describe('orders, patrols and navigation changes', () => {
  it('keeps a patrol order after a bounded pursuit and suppresses immediate reacquisition', () => {
    const simulation = createTestSimulation();
    const company = ownCompany(simulation);
    const enemy = ownCompany(simulation, 1);
    simulation.issue({ type: 'patrol', playerId: 0, unitIds: [company.id], point: { x: 8, y: 8 } });
    enemy.x = company.x + 2; enemy.y = company.y;
    company.targetId = enemy.id;
    company.combatOrigin = { x: company.x - 7, y: company.y };
    resetMovementBudget(simulation.state);
    updateMovement(simulation.state, simulation.registry);
    expect(company.orders[0].type).toBe('patrol');
    expect(company.targetId).toBeUndefined();
    expect(company.suppressedTargetId).toBe(enemy.id);
    expect(company.suppressedUntilTick).toBeGreaterThan(simulation.state.tick);
  });

  it('adds Shift+click waypoints to one patrol loop instead of queueing an unreachable order', () => {
    const simulation = createTestSimulation();
    const company = ownCompany(simulation);
    simulation.issue({ type: 'patrol', playerId: 0, unitIds: [company.id], point: { x: 8, y: 8 } });
    simulation.issue({ type: 'patrol', playerId: 0, unitIds: [company.id], point: { x: 9, y: 9 }, queued: true });
    expect(company.orders).toHaveLength(1);
    expect(company.orders[0].waypoints).toHaveLength(3);
    expect(company.orders[0].waypoints?.[2]).toEqual({ x: 9, y: 9 });
  });

  it('replans existing routes after a wall changes the navigation grid', () => {
    const simulation = createTestSimulation();
    const gridBefore = createPathGrid(simulation.state, simulation.registry, 0);
    const before = findPath(gridBefore, { x: 3, y: 8 }, { x: 12, y: 8 });
    expect(before.length).toBeGreaterThan(0);
    const revision = simulation.state.navigationRevision;
    for (let y = 6; y <= 10; y += 1) createBuilding(simulation.state, simulation.registry, 0, 'stone-wall', { x: 7, y }, 1);
    simulation.state.navigationRevision += 1;
    simulation.advance(1);
    const after = findPath(createPathGrid(simulation.state, simulation.registry, 0), { x: 3, y: 8 }, { x: 12, y: 8 });
    expect(simulation.state.navigationRevision).toBeGreaterThan(revision);
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((point) => point.y < 6 || point.y > 10)).toBe(true);
  });

  it('opens gates for nearby allies and allows enemies through only while physically open', () => {
    const simulation = createTestSimulation();
    const gate = createBuilding(simulation.state, simulation.registry, 0, 'stone-gate', { x: 7, y: 8 });
    const company = ownCompany(simulation);
    company.x = 6; company.y = 8;
    expect(createPathGrid(simulation.state, simulation.registry, 0).isPassable(7, 8)).toBe(true);
    expect(createPathGrid(simulation.state, simulation.registry, 1).isPassable(7, 8)).toBe(false);
    updateGates(simulation.state, simulation.registry);
    expect(gate.gateOpen).toBe(true);
    expect(createPathGrid(simulation.state, simulation.registry, 1).isPassable(7, 8)).toBe(true);
  });
});

describe('automatic gold economy', () => {
  it('runs a cart from a known vein to its Gold Yard and mines finite gold', () => {
    const simulation = createTestSimulation();
    const yard = createBuilding(simulation.state, simulation.registry, 0, 'gold-yard', { x: 6, y: 7 });
    const cart = spawnUnit(simulation.state, simulation.registry, 0, 'gold-cart', buildingCenter(yard), false);
    expect(assignHarvest(simulation.state, simulation.registry, cart, 9001, yard.id).ok).toBe(true);
    const initialVein = simulation.state.map.goldVeins.find((vein) => vein.id === 9001)!.amount;
    simulation.advance(200);
    expect(simulation.state.players[0].stats.goldMined).toBeGreaterThan(0);
    expect(simulation.state.players[0].gold).toBeGreaterThan(700);
    expect(simulation.state.map.goldVeins.find((vein) => vein.id === 9001)!.amount).toBeLessThan(initialVein);
  });

  it('delivers one load before continuing to a queued move order', () => {
    const simulation = createTestSimulation();
    const yard = createBuilding(simulation.state, simulation.registry, 0, 'gold-yard', { x: 6, y: 7 });
    const cart = spawnUnit(simulation.state, simulation.registry, 0, 'gold-cart', buildingCenter(yard), false);
    simulation.issue({ type: 'harvest', playerId: 0, unitIds: [cart.id], veinId: 9001, yardId: yard.id });
    simulation.issue({ type: 'move', playerId: 0, unitIds: [cart.id], point: { x: 12, y: 12 }, queued: true });
    expect(cart.orders.map((order) => order.type)).toEqual(['harvest', 'move']);
    for (let tick = 0; tick < 200 && simulation.state.players[0].stats.goldMined === 0; tick += 1) simulation.tick();
    expect(simulation.state.players[0].stats.goldMined).toBeGreaterThan(0);
    expect(cart.orders[0]?.type).toBe('move');
    expect(cart.harvestPhase).toBeUndefined();
  });

  it('starts a queued harvest only after the active move order completes', () => {
    const simulation = createTestSimulation();
    const yard = createBuilding(simulation.state, simulation.registry, 0, 'gold-yard', { x: 6, y: 7 });
    const cart = spawnUnit(simulation.state, simulation.registry, 0, 'gold-cart', buildingCenter(yard), false);
    simulation.issue({ type: 'move', playerId: 0, unitIds: [cart.id], point: { x: 6, y: 6 } });
    simulation.issue({ type: 'harvest', playerId: 0, unitIds: [cart.id], veinId: 9001, yardId: yard.id, queued: true });
    expect(cart.orders.map((order) => order.type)).toEqual(['move', 'harvest']);
    expect(cart.harvestPhase).toBeUndefined();
    simulation.advance(40);
    expect(cart.orders[0]?.type).toBe('harvest');
    expect(cart.harvestPhase).toBeDefined();
  });
});

describe('deterministic headless replay', () => {
  it('reproduces positions, health, gold and buildings from the same seed and command times', () => {
    const schedule = [
      { tick: 0, command: { type: 'move' as const, playerId: 0, unitIds: [2], point: { x: 8, y: 8 } } },
      { tick: 10, command: { type: 'attackMove' as const, playerId: 0, unitIds: [2], point: { x: 10, y: 8 } } },
    ];
    const first = runHeadless(createTestConfig(), createTestMap(), createTestRegistry(), schedule, 120).state;
    const second = runHeadless(createTestConfig(), createTestMap(), createTestRegistry(), schedule, 120).state;
    const snapshot = (state: typeof first) => ({
      tick: state.tick,
      units: state.units.map((unit) => [unit.id, unit.x, unit.y, unit.health, unit.members]),
      buildings: state.buildings.map((building) => [building.id, building.x, building.y, building.health]),
      players: state.players.map((player) => [player.gold, player.usedPopulation, player.reservedPopulation]),
      status: state.status,
    });
    expect(snapshot(first)).toEqual(snapshot(second));
  });
});
