import { describe, expect, it } from 'vitest';
import { hashGameState } from '../../src/benchmark/metrics';
import { damageEntity } from '../../src/simulation/combat';
import {
  assignHarvest,
  cancelBuilding,
  cancelProduction,
  enqueueBuilding,
  placeBuilding,
  productionBlockReason,
  trainUnit,
  validatePlacement,
} from '../../src/simulation/economy';
import {
  addGold,
  getArmyLimit,
  getLiquidGold,
  getRefundReserve,
  getStoredGold,
  getStorageCapacity,
  getTotalGoldCapacity,
  raidStorage,
  spendGold,
} from '../../src/simulation/progression';
import { buildingCenter, createBuilding, spawnUnit } from '../../src/simulation/state';
import { recomputeVisibility } from '../../src/simulation/visibility';
import { createTestSimulation } from './helpers';

function storage(simulation: ReturnType<typeof createTestSimulation>, ownerId = 0, point = { x: 1, y: 1 }) {
  const typeId = ownerId === 0 ? 'treasury' : 'spoils-hoard';
  return createBuilding(simulation.state, simulation.registry, ownerId, typeId, point);
}

function house(simulation: ReturnType<typeof createTestSimulation>, ownerId = 0, point = { x: 1, y: 1 }) {
  return createBuilding(simulation.state, simulation.registry, ownerId, ownerId === 0 ? 'house' : 'bone-hut', point);
}

describe('housing progression', () => {
  it('starts at 10 places, adds 5 per active House and stops at 30', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    expect(getArmyLimit(state, registry, 0)).toBe(10);
    const first = house(simulation, 0, { x: 1, y: 1 });
    const second = house(simulation, 0, { x: 4, y: 1 });
    expect(getArmyLimit(state, registry, 0)).toBe(20);
    first.constructionRemaining = 1;
    expect(getArmyLimit(state, registry, 0)).toBe(15);
    first.constructionRemaining = 0;
    for (let index = 0; index < 4; index += 1) house(simulation, 0, { x: 8 + index * 2, y: 1 });
    expect(getArmyLimit(state, registry, 0)).toBe(30);
    expect(second.active).toBe(true);
  });

  it('lowers the cap when a House is destroyed without deleting existing units, and blocks new orders while over cap', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const barracks = createBuilding(state, registry, 0, 'barracks', { x: 6, y: 7 });
    const housing = house(simulation);
    const player = state.players[0];
    player.gold = 1500;
    // Fill the base cap with real entities, then add a House and one more.
    for (let index = 0; index < 8; index += 1) spawnUnit(state, registry, 0, 'shieldguard', { x: 2 + index, y: 12 });
    expect(player.usedPopulation).toBe(10);
    expect(getArmyLimit(state, registry, 0)).toBe(15);
    expect(trainUnit(state, registry, 0, barracks.id, 'shieldguard').ok).toBe(true);
    simulation.advance(10);
    expect(player.usedPopulation).toBe(11);
    damageEntity(state, registry, 1, housing, 10_000);
    expect(getArmyLimit(state, registry, 0)).toBe(10);
    expect(player.usedPopulation).toBe(11);
    expect(state.units.some((unit) => unit.ownerId === 0 && unit.typeId === 'shieldguard')).toBe(true);
    const reason = productionBlockReason(state, registry, 0, barracks.id, 'shieldguard');
    expect(reason).toMatch(/army places/);
    expect(trainUnit(state, registry, 0, barracks.id, 'shieldguard').ok).toBe(false);
  });

  it('counts reserved places across queues after housing changes', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const first = createBuilding(state, registry, 0, 'barracks', { x: 5, y: 6 });
    const second = createBuilding(state, registry, 0, 'barracks-even', { x: 9, y: 6 });
    house(simulation);
    state.players[0].gold = 1500;
    expect(trainUnit(state, registry, 0, first.id, 'shieldguard').ok).toBe(true);
    expect(trainUnit(state, registry, 0, second.id, 'shieldguard').ok).toBe(true);
    expect(state.players[0].reservedPopulation).toBe(2);
    for (let index = 0; index < 11; index += 1) spawnUnit(state, registry, 0, 'shieldguard', { x: 1 + index, y: 14 });
    expect(productionBlockReason(state, registry, 0, first.id, 'shieldguard')).toMatch(/army places/);
  });
});

describe('finite gold storage', () => {
  it('includes stored gold and pending refunds in deterministic state hashes', () => {
    const simulation = createTestSimulation();
    const { state } = simulation;
    const player = state.players[0];
    player.gold = 100;
    const vault = storage(simulation);
    vault.storedGold = 25;
    const initial = hashGameState(state);
    vault.storedGold = 30;
    const storedChanged = hashGameState(state);
    expect(storedChanged).not.toBe(initial);
    player.pendingRefund = 5;
    expect(hashGameState(state)).not.toBe(storedChanged);
  });

  it('has a 1,500 liquid capacity and exactly 1,500 additional capacity per active storage building', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const player = state.players[0];
    player.gold = 0;
    expect(getTotalGoldCapacity(state, registry, 0)).toBe(1500);
    expect(addGold(state, registry, 0, 2000)).toBe(1500);
    expect(player.gold).toBe(1500);
    expect(getLiquidGold(state, registry, 0)).toBe(1500);
    const vault = storage(simulation);
    expect(getStorageCapacity(state, registry, 0)).toBe(1500);
    expect(getTotalGoldCapacity(state, registry, 0)).toBe(3000);
    expect(addGold(state, registry, 0, 2000)).toBe(1500);
    expect(player.gold).toBe(3000);
    expect(vault.storedGold).toBe(1500);
    expect(getStoredGold(state, registry, 0)).toBe(1500);
    expect(addGold(state, registry, 0, 1)).toBe(0);
    vault.constructionRemaining = 1;
    expect(getTotalGoldCapacity(state, registry, 0)).toBe(1500);
  });

  it('spends liquid first, releases registered reserve without duplication, and supports exact refunds', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const player = state.players[0];
    player.gold = 0;
    const vault = storage(simulation);
    expect(addGold(state, registry, 0, 2500)).toBe(2500);
    expect(player.gold).toBe(2500);
    expect(vault.storedGold).toBe(1000);
    expect(spendGold(state, registry, 0, 1200)).toBe(true);
    expect(player.gold).toBe(1300);
    expect(vault.storedGold).toBe(1000);
    expect(getLiquidGold(state, registry, 0)).toBe(300);
    expect(spendGold(state, registry, 0, 500)).toBe(true);
    expect(player.gold).toBe(800);
    expect(vault.storedGold).toBe(800);
    expect(getLiquidGold(state, registry, 0)).toBe(0);
    expect(spendGold(state, registry, 0, 801)).toBe(false);
    expect(player.gold).toBe(800);
    expect(vault.storedGold).toBe(800);
  });

  it('keeps a full cart load on the cart, then unloads after spending or adding storage', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const player = state.players[0];
    player.gold = 1500;
    const yard = createBuilding(state, registry, 0, 'gold-yard', { x: 6, y: 7 });
    const cart = spawnUnit(state, registry, 0, 'gold-cart', buildingCenter(yard), false);
    cart.carryingGold = 75;
    cart.harvestPhase = 'unloading';
    cart.harvestTimer = 1;
    cart.yardId = yard.id;
    cart.veinId = 9001;
    cart.orders = [{ id: 999, type: 'harvest', targetId: 9001, yardId: yard.id }];
    simulation.tick();
    expect(player.gold).toBe(1500);
    expect(cart.carryingGold).toBe(75);
    expect(state.events.some((event) => event.type === 'notice' && /storage is full/i.test(event.message))).toBe(true);
    player.gold = 1400;
    cart.harvestTimer = 1;
    simulation.tick();
    expect(player.gold).toBe(1475);
    expect(cart.carryingGold).toBe(0);
  });

  it('allows a second storage building to accept a retained cart load', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const player = state.players[0];
    player.gold = 1500;
    const yard = createBuilding(state, registry, 0, 'gold-yard', { x: 6, y: 7 });
    const cart = spawnUnit(state, registry, 0, 'gold-cart', buildingCenter(yard), false);
    cart.carryingGold = 75;
    cart.harvestPhase = 'unloading';
    cart.harvestTimer = 1;
    cart.yardId = yard.id;
    cart.veinId = 9001;
    cart.orders = [{ id: 999, type: 'harvest', targetId: 9001, yardId: yard.id }];
    simulation.tick();
    expect(cart.carryingGold).toBe(75);
    const vault = storage(simulation, 0, { x: 1, y: 1 });
    cart.harvestTimer = 1;
    simulation.tick();
    expect(player.gold).toBe(1575);
    expect(vault.storedGold).toBe(75);
    expect(cart.carryingGold).toBe(0);
  });

  it('transfers only the available scout raid amount and cannot raid empty or friendly storage', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const victim = state.players[0];
    const raider = state.players[1];
    victim.gold = 2000;
    raider.gold = 0;
    const vault = storage(simulation, 0, { x: 1, y: 1 });
    vault.storedGold = 100;
    const scout = spawnUnit(state, registry, 1, 'wolf-scout', { x: 12, y: 8 }, false);
    expect(raidStorage(state, registry, scout, vault, 60)).toBe(60);
    expect(vault.storedGold).toBe(40);
    expect(victim.gold).toBe(1940);
    expect(raider.gold).toBe(60);
    expect(victim.stats.goldStolen).toBe(60);
    expect(raider.stats.goldRaided).toBe(60);
    expect(raidStorage(state, registry, scout, vault, 60)).toBe(40);
    expect(raidStorage(state, registry, scout, vault, 60)).toBe(0);
    const friendly = storage(simulation, 1, { x: 4, y: 1 });
    friendly.storedGold = 100;
    raider.gold = 100;
    expect(raidStorage(state, registry, scout, friendly, 60)).toBe(0);
  });

  it('destroys registered reserve with its storage building and does not leak exact last-seen storage', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const player = state.players[0];
    player.gold = 2000;
    const vault = storage(simulation);
    vault.storedGold = 500;
    damageEntity(state, registry, 1, vault, 10_000);
    expect(player.gold).toBe(1500);
    expect(state.buildings.some((building) => building.id === vault.id)).toBe(false);

    const enemyVault = storage(simulation, 1, { x: 12, y: 12 });
    enemyVault.storedGold = 300;
    state.players[1].gold = 300;
    state.players[0].explored.fill(1);
    state.players[0].visible.fill(0);
    recomputeVisibility(state, registry, true);
    // Force the building into explored-but-not-currently-visible territory.
    state.players[0].visible.fill(0);
    const view = simulation.getView(0);
    const remembered = view.buildings.find((building) => building.id === enemyVault.id);
    expect(remembered?.lastSeen).toBe(true);
    expect(remembered?.storedGold).toBe(0);
  });

  it('never creates negative vein gold on a partial final load and rejects depleted harvest orders', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const yard = createBuilding(state, registry, 0, 'gold-yard', { x: 6, y: 7 });
    const cart = spawnUnit(state, registry, 0, 'gold-cart', buildingCenter(yard), false);
    const vein = state.map.goldVeins.find((candidate) => candidate.id === 9001)!;
    vein.amount = 20;
    state.players[0].explored.fill(1);
    recomputeVisibility(state, registry, true);
    expect(assignHarvest(state, registry, cart, vein.id, yard.id).ok).toBe(true);
    cart.x = vein.x;
    cart.y = vein.y;
    cart.harvestPhase = 'loading';
    cart.harvestTimer = 1;
    simulation.tick();
    expect(cart.carryingGold).toBe(20);
    expect(vein.amount).toBe(0);
    expect(assignHarvest(state, registry, cart, vein.id, yard.id).ok).toBe(false);
    expect(simulation.issue({ type: 'harvest', playerId: 0, unitIds: [cart.id], veinId: vein.id, yardId: yard.id }).ok).toBe(false);
  });

  it('reserves capacity for exact refunds instead of letting cancellation overfill storage', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const player = state.players[0];
    state.units = [];
    state.buildings = [];
    player.usedPopulation = 0;
    player.reservedPopulation = 0;
    player.gold = 1500;
    const barracks = createBuilding(state, registry, 0, 'barracks', { x: 6, y: 7 });

    expect(trainUnit(state, registry, 0, barracks.id, 'shieldguard').ok).toBe(true);
    const order = barracks.queue[0];
    expect(player.gold).toBe(1370);
    expect(getRefundReserve(state, registry, 0)).toBe(130);
    expect(addGold(state, registry, 0, 100)).toBe(0);
    expect(player.gold).toBe(1370);

    expect(cancelProduction(state, registry, 0, barracks.id, order.id).ok).toBe(true);
    expect(player.gold).toBe(1500);
    expect(getRefundReserve(state, registry, 0)).toBe(0);
    expect(player.gold).toBeLessThanOrEqual(getTotalGoldCapacity(state, registry, 0));
  });

  it('releases the nonrefundable quarter when an order starts and refunds exactly 75% thereafter', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const player = state.players[0];
    state.units = [];
    state.buildings = [];
    player.gold = 1500;
    expect(enqueueBuilding(state, registry, 0, 'house').ok).toBe(true);
    const order = player.buildQueue[0];
    expect(getRefundReserve(state, registry, 0)).toBe(100);
    expect(addGold(state, registry, 0, 100)).toBe(0);

    simulation.tick();
    expect(order.started).toBe(true);
    expect(getRefundReserve(state, registry, 0)).toBe(75);
    expect(addGold(state, registry, 0, 25)).toBe(25);
    expect(player.gold).toBe(1425);
    expect(cancelBuilding(state, registry, 0, order.id).ok).toBe(true);
    expect(player.gold).toBe(1500);
    expect(getRefundReserve(state, registry, 0)).toBe(0);
  });

  it('frees refund capacity when production completes without creating gold', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const player = state.players[0];
    state.units = [];
    state.buildings = [];
    player.usedPopulation = 0;
    player.reservedPopulation = 0;
    player.gold = 1500;
    const barracks = createBuilding(state, registry, 0, 'barracks', { x: 6, y: 7 });
    expect(trainUnit(state, registry, 0, barracks.id, 'shieldguard').ok).toBe(true);
    expect(addGold(state, registry, 0, 130)).toBe(0);
    simulation.advance(10);
    expect(barracks.queue).toHaveLength(0);
    expect(getRefundReserve(state, registry, 0)).toBe(0);
    expect(player.gold).toBe(1370);
    expect(addGold(state, registry, 0, 130)).toBe(130);
    expect(player.gold).toBe(1500);
  });

  it('never drains a victim for a raid the raider cannot store, and accepts only partial free space', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    const victim = state.players[0];
    const raider = state.players[1];
    const vault = storage(simulation, 0, { x: 1, y: 1 });
    vault.storedGold = 100;
    victim.gold = 1600;
    raider.gold = 1500;
    const scout = spawnUnit(state, registry, 1, 'wolf-scout', { x: 12, y: 8 }, false);

    expect(raidStorage(state, registry, scout, vault, 60)).toBe(0);
    expect(vault.storedGold).toBe(100);
    expect(victim.gold).toBe(1600);
    expect(raider.gold).toBe(1500);

    raider.gold = 1490;
    expect(raidStorage(state, registry, scout, vault, 60)).toBe(10);
    expect(vault.storedGold).toBe(90);
    expect(victim.gold).toBe(1590);
    expect(raider.gold).toBe(1500);
    expect(raidStorage(state, registry, scout, vault, 60)).toBe(0);
    expect(vault.storedGold).toBe(90);

    const raiderVault = storage(simulation, 1, { x: 12, y: 1 });
    expect(raidStorage(state, registry, scout, vault, 60)).toBe(60);
    expect(raiderVault.storedGold).toBe(60);
    expect(raider.gold).toBe(1560);
    expect(vault.storedGold).toBe(30);
    expect(victim.gold).toBe(1530);
  });

  it('applies a real scout attack as a storage raid without damaging the building', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.buildings = [];
    const victim = state.players[0];
    const raider = state.players[1];
    const vault = storage(simulation, 0, { x: 5, y: 5 });
    vault.storedGold = 100;
    victim.gold = 1600;
    raider.gold = 0;
    const scout = spawnUnit(state, registry, 1, 'wolf-scout', { x: 8, y: 5 }, false);
    scout.x = 8;
    scout.y = 5.5;
    scout.previousX = scout.x;
    scout.previousY = scout.y;
    recomputeVisibility(state, registry, true);
    expect(simulation.issue({ type: 'attack', playerId: 1, unitIds: [scout.id], targetId: vault.id }).ok).toBe(true);
    const health = vault.health;
    simulation.tick();
    expect(vault.storedGold).toBe(40);
    expect(victim.gold).toBe(1540);
    expect(raider.gold).toBe(60);
    expect(vault.health).toBe(health);
    expect(raider.stats.goldRaided).toBe(60);
  });

  it('does not consume a scout attack when its own storage cannot accept the raid', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.buildings = [];
    const victim = state.players[0];
    const raider = state.players[1];
    const vault = storage(simulation, 0, { x: 5, y: 5 });
    vault.storedGold = 100;
    victim.gold = 1600;
    raider.gold = 1500;
    const scout = spawnUnit(state, registry, 1, 'wolf-scout', { x: 8, y: 5.5 }, false);
    recomputeVisibility(state, registry, true);
    expect(simulation.issue({ type: 'attack', playerId: 1, unitIds: [scout.id], targetId: vault.id }).ok).toBe(true);

    simulation.tick();
    expect(vault.storedGold).toBe(100);
    expect(victim.gold).toBe(1600);
    expect(raider.gold).toBe(1500);
    expect(scout.cooldown).toBe(0);
    expect(state.events.some((event) => event.type === 'attack' && event.sourceId === scout.id)).toBe(false);

    raider.gold = 1490;
    simulation.tick();
    expect(vault.storedGold).toBe(90);
    expect(victim.gold).toBe(1590);
    expect(raider.gold).toBe(1500);
    expect(scout.cooldown).toBeGreaterThan(0);
  });

  it('conserves a refund when storage destruction removes its reserved capacity', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.buildings = [];
    const player = state.players[0];
    player.gold = 1800;
    player.buildQueue = [];
    // A Keep keeps the player alive when the vault is destroyed: elimination
    // now requires every non-wall building to be gone.
    createBuilding(state, registry, 0, 'keep', { x: 8, y: 8 });
    const vault = storage(simulation, 0, { x: 1, y: 1 });
    vault.storedGold = 300;
    for (let index = 0; index < 4; index += 1) {
      player.buildQueue.push({
        id: 100 + index,
        buildingTypeId: 'stables',
        cost: 300,
        totalTicks: 1000,
        remainingTicks: 1000,
        started: false,
        status: 'fabricating',
      });
    }
    expect(getRefundReserve(state, registry, 0)).toBe(1200);
    expect(getTotalGoldCapacity(state, registry, 0)).toBe(3000);

    damageEntity(state, registry, 1, vault, 10_000);
    expect(player.gold).toBe(1500);
    expect(getTotalGoldCapacity(state, registry, 0)).toBe(1500);
    const order = player.buildQueue[0];
    expect(cancelBuilding(state, registry, 0, order.id).ok).toBe(true);
    expect(player.gold).toBe(1500);
    expect(player.pendingRefund).toBe(300);
    expect(getRefundReserve(state, registry, 0)).toBe(900);

    expect(spendGold(state, registry, 0, 1200)).toBe(true);
    simulation.tick();
    expect(player.pendingRefund).toBe(0);
    expect(player.gold).toBe(600);
    const paidGold = player.gold;
    simulation.tick();
    expect(player.gold).toBe(paidGold);
  });

  it('pays a pending refund exactly once when a new storage building adds capacity', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.buildings = [];
    const player = state.players[0];
    player.gold = 1500;
    player.buildQueue = [{
      id: 500,
      buildingTypeId: 'stables',
      cost: 300,
      totalTicks: 1000,
      remainingTicks: 1000,
      started: false,
      status: 'fabricating',
    }];
    createBuilding(state, registry, 0, 'keep', { x: 8, y: 8 });
    const emptyVault = storage(simulation, 0, { x: 1, y: 1 });
    expect(emptyVault.storedGold).toBe(0);
    damageEntity(state, registry, 1, emptyVault, 10_000);
    expect(cancelBuilding(state, registry, 0, 500).ok).toBe(true);
    expect(player.pendingRefund).toBe(300);
    expect(player.gold).toBe(1500);

    const replacement = storage(simulation, 0, { x: 5, y: 1 });
    simulation.tick();
    expect(player.pendingRefund).toBe(0);
    expect(player.gold).toBe(1800);
    expect(replacement.storedGold).toBe(300);
    simulation.tick();
    expect(player.gold).toBe(1800);
  });

  it('fills and drains multiple storage buildings without losing or duplicating gold', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.buildings = [];
    const player = state.players[0];
    player.gold = 0;
    const first = storage(simulation, 0, { x: 1, y: 1 });
    const second = storage(simulation, 0, { x: 5, y: 1 });

    expect(addGold(state, registry, 0, 4000)).toBe(4000);
    expect(player.gold).toBe(4000);
    expect(first.storedGold).toBe(1500);
    expect(second.storedGold).toBe(1000);
    expect(getLiquidGold(state, registry, 0)).toBe(1500);

    expect(spendGold(state, registry, 0, 2000)).toBe(true);
    expect(player.gold).toBe(2000);
    expect(first.storedGold).toBe(1500);
    expect(second.storedGold).toBe(500);
    expect(addGold(state, registry, 0, 1000)).toBe(1000);
    expect(player.gold).toBe(3000);
    expect(getLiquidGold(state, registry, 0)).toBe(1000);
    expect(getStoredGold(state, registry, 0)).toBe(2000);
  });

  it('does not let a raid consume capacity reserved by the raider’s own refunds', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.buildings = [];
    for (const player of state.players) {
      player.usedPopulation = 0;
      player.reservedPopulation = 0;
      player.buildQueue = [];
      player.pendingRefund = 0;
    }
    const victim = state.players[0];
    const raider = state.players[1];
    victim.gold = 1600;
    raider.gold = 1500;
    const vault = storage(simulation, 0, { x: 1, y: 1 });
    vault.storedGold = 100;
    const barracks = createBuilding(state, registry, 1, 'barracks', { x: 8, y: 8 });
    expect(trainUnit(state, registry, 1, barracks.id, 'shieldguard').ok).toBe(true);
    expect(getRefundReserve(state, registry, 1)).toBe(130);
    const scout = spawnUnit(state, registry, 1, 'wolf-scout', { x: 12, y: 8 }, false);

    expect(raidStorage(state, registry, scout, vault, 60)).toBe(0);
    expect(vault.storedGold).toBe(100);
    expect(victim.gold).toBe(1600);
    expect(spendGold(state, registry, 1, 100)).toBe(true);
    expect(raidStorage(state, registry, scout, vault, 60)).toBe(60);
    expect(vault.storedGold).toBe(40);
    expect(victim.gold).toBe(1540);
    expect(raider.gold).toBe(1330);
  });

  it('allows new storage construction to recover from pending refund debt', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    const player = state.players[0];
    player.gold = 1500;
    player.pendingRefund = 300;
    player.buildQueue = [];
    createBuilding(state, registry, 0, 'gold-yard', { x: 6, y: 7 });

    expect(enqueueBuilding(state, registry, 0, 'house').ok).toBe(false);
    expect(enqueueBuilding(state, registry, 0, 'treasury').ok).toBe(true);
    expect(player.pendingRefund).toBe(75);
    simulation.advance(6);
    const order = player.buildQueue[0];
    expect(order?.status).toBe('awaitingPlacement');
    const rules = registry.getBuilding('treasury')!;
    let spot: { x: number; y: number } | undefined;
    for (let y = 0; y < state.map.height && !spot; y += 1) {
      for (let x = 0; x < state.map.width && !spot; x += 1) {
        if (!validatePlacement(state, registry, 0, rules, { x, y })) spot = { x, y };
      }
    }
    expect(spot).toBeDefined();
    expect(placeBuilding(state, registry, 0, order.id, spot!).ok).toBe(true);
    simulation.tick();
    expect(player.pendingRefund).toBe(0);
    expect(player.gold).toBe(1575);
    expect(getTotalGoldCapacity(state, registry, 0)).toBe(3000);
    expect(player.gold).toBeLessThanOrEqual(getTotalGoldCapacity(state, registry, 0));
  });

  it('keeps a player alive and their gold intact when only the Keep falls', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.buildings = [];
    const player = state.players[0];
    player.gold = 2000;
    player.pendingRefund = 400;
    const vault = storage(simulation, 0, { x: 1, y: 1 });
    vault.storedGold = 500;
    const keep = createBuilding(state, registry, 0, 'keep', { x: 8, y: 8 });

    damageEntity(state, registry, 1, keep, 10_000);
    expect(player.eliminated).toBe(false);
    expect(player.gold).toBe(2000);
    expect(player.pendingRefund).toBe(400);
    expect(vault.active).toBe(true);
    expect(vault.storedGold).toBe(500);
    expect(state.events.some((event) => event.type === 'keepLost' && event.playerId === 0)).toBe(true);
  });

  it('clears stored gold and pending refunds when the last non-wall building falls', () => {
    const simulation = createTestSimulation();
    const { state, registry } = simulation;
    state.units = [];
    state.buildings = [];
    const player = state.players[0];
    player.gold = 2000;
    player.pendingRefund = 400;
    const vault = storage(simulation, 0, { x: 1, y: 1 });
    vault.storedGold = 500;
    const keep = createBuilding(state, registry, 0, 'keep', { x: 8, y: 8 });

    damageEntity(state, registry, 1, keep, 10_000);
    expect(player.eliminated).toBe(false);
    damageEntity(state, registry, 1, vault, 10_000);
    expect(player.eliminated).toBe(true);
    expect(player.gold).toBe(0);
    expect(player.pendingRefund).toBe(0);
    expect(vault.storedGold).toBe(0);
    expect(state.buildings.includes(vault)).toBe(false);
    expect(getStoredGold(state, registry, 0)).toBe(0);
    expect(state.buildings.some((building) => building.ownerId === 0)).toBe(false);
  });
});
