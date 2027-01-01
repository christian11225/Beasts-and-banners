import type { RulesRegistry } from './rules';
import type { BuildingEntity, GameState, UnitEntity } from './types';

function activeBuildings(state: GameState, registry: RulesRegistry, playerId: number, role: 'housing' | 'storage'): BuildingEntity[] {
  return state.buildings.filter((building) => (
    building.ownerId === playerId
    && building.active
    && building.constructionRemaining <= 0
    && registry.getBuilding(building.typeId)?.role === role
  )).sort((a, b) => a.id - b.id);
}

/** Base places plus every active House, capped by the central maximum. */
export function getArmyLimit(state: GameState, registry: RulesRegistry, playerId: number): number {
  const bonus = activeBuildings(state, registry, playerId, 'housing')
    .reduce((sum, building) => sum + (registry.getBuilding(building.typeId)?.populationBonus ?? 0), 0);
  return Math.min(registry.balance.maxArmyLimit, registry.balance.armyLimit + bonus);
}

export function getStoredGold(state: GameState, registry: RulesRegistry, playerId: number): number {
  return activeBuildings(state, registry, playerId, 'storage')
    .reduce((sum, building) => sum + building.storedGold, 0);
}

export function getStorageCapacity(state: GameState, registry: RulesRegistry, playerId: number): number {
  return activeBuildings(state, registry, playerId, 'storage')
    .reduce((sum, building) => sum + (registry.getBuilding(building.typeId)?.storageCapacity ?? 0), 0);
}

export function getTotalGoldCapacity(state: GameState, registry: RulesRegistry, playerId: number): number {
  return registry.balance.liquidGoldCapacity + getStorageCapacity(state, registry, playerId);
}

export function getLiquidGold(state: GameState, registry: RulesRegistry, playerId: number): number {
  const player = state.players[playerId];
  return player ? Math.max(0, player.gold - getStoredGold(state, registry, playerId)) : 0;
}

/** The refund still owed by an order, using the same rounding as cancellation. */
export function getRefundAmount(registry: RulesRegistry, cost: number, started: boolean): number {
  return Math.floor(cost * (started ? registry.balance.startedRefundRatio : 1));
}

/**
 * Refund liabilities reserve capacity without becoming spendable gold. An
 * unstarted order reserves its full price; a started order reserves 75%.
 * Completing, canceling, or destroying the order removes that liability.
 */
export function getRefundReserve(state: GameState, registry: RulesRegistry, playerId: number): number {
  const player = state.players[playerId];
  if (!player) return 0;
  let reserve = player.buildQueue.reduce((sum, order) => (
    sum + getRefundAmount(registry, order.cost, order.started)
  ), 0);
  for (const building of state.buildings) {
    if (building.ownerId !== playerId) continue;
    for (const order of building.queue) {
      reserve += getRefundAmount(registry, order.cost, order.started);
    }
  }
  return reserve;
}

/** Canceled-order refunds which could not fit when the order was canceled. */
export function getPendingRefund(state: GameState, playerId: number): number {
  return state.players[playerId]?.pendingRefund ?? 0;
}

export function getTotalRefundLiability(state: GameState, registry: RulesRegistry, playerId: number): number {
  return getRefundReserve(state, registry, playerId) + getPendingRefund(state, playerId);
}

/** Capacity available for new income after all refund obligations are accounted for. */
export function getFreeGoldCapacity(state: GameState, registry: RulesRegistry, playerId: number): number {
  const player = state.players[playerId];
  if (!player) return 0;
  return Math.max(0, getTotalGoldCapacity(state, registry, playerId) - player.gold - getTotalRefundLiability(state, registry, playerId));
}

/** True when capacity loss has left refund obligations without physical backing. */
export function hasUnbackedRefundDebt(state: GameState, registry: RulesRegistry, playerId: number): boolean {
  const player = state.players[playerId];
  if (!player) return false;
  if (player.pendingRefund > 0) return true;
  return getRefundReserve(state, registry, playerId) > 0
    && player.gold + getTotalRefundLiability(state, registry, playerId) > getTotalGoldCapacity(state, registry, playerId) + 1e-9;
}

/** Deposit gold into real liquid/storage space, without creating capacity. */
function depositGold(state: GameState, registry: RulesRegistry, playerId: number, amount: number): number {
  const player = state.players[playerId];
  if (!player || !Number.isFinite(amount) || amount <= 0) return 0;
  const capacity = getTotalGoldCapacity(state, registry, playerId);
  let remaining = Math.min(amount, Math.max(0, capacity - player.gold));
  let acceptedTotal = 0;

  const liquidSpace = Math.max(0, Math.min(
    remaining,
    registry.balance.liquidGoldCapacity - getLiquidGold(state, registry, playerId),
  ));
  player.gold += liquidSpace;
  remaining -= liquidSpace;
  acceptedTotal += liquidSpace;

  for (const building of activeBuildings(state, registry, playerId, 'storage')) {
    if (remaining <= 0) break;
    const buildingCapacity = registry.getBuilding(building.typeId)?.storageCapacity ?? 0;
    const accepted = Math.min(
      remaining,
      Math.max(0, buildingCapacity - building.storedGold),
      Math.max(0, capacity - player.gold),
    );
    building.storedGold += accepted;
    player.gold += accepted;
    remaining -= accepted;
    acceptedTotal += accepted;
  }
  return acceptedTotal;
}

/**
 * Pay canceled-order refunds as physical space becomes available. Active
 * order reserves have priority; pending refunds never count as spendable gold.
 */
export function releasePendingRefunds(state: GameState, registry: RulesRegistry, playerId: number): number {
  const player = state.players[playerId];
  if (!player || player.eliminated || player.pendingRefund <= 0) return 0;
  const previousPending = player.pendingRefund;
  const available = Math.max(0,
    getTotalGoldCapacity(state, registry, playerId)
    - player.gold
    - getRefundReserve(state, registry, playerId),
  );
  const paid = depositGold(state, registry, playerId, Math.min(previousPending, available));
  player.pendingRefund = Math.max(0, previousPending - paid);
  if (paid > 0 && player.pendingRefund === 0) {
    state.events.push({
      type: 'notice', tick: state.tick, playerId, tone: 'good',
      message: `Pending refund paid: ${previousPending} gold is available again.`,
    });
  }
  return paid;
}

/** Record a refund owed, then release whatever fits immediately. */
export function refundGold(state: GameState, registry: RulesRegistry, playerId: number, amount: number): number {
  const player = state.players[playerId];
  if (!player || player.eliminated || !Number.isFinite(amount) || amount <= 0) return 0;
  player.pendingRefund += amount;
  const paid = releasePendingRefunds(state, registry, playerId);
  if (player.pendingRefund > 0) {
    state.events.push({
      type: 'notice', tick: state.tick, playerId, tone: 'error',
      message: `${player.pendingRefund} gold refund is pending. Free storage capacity or build more storage; it will be paid automatically.`,
    });
  }
  return paid;
}

/**
 * Adds income to liquid gold first, then to active storage. Pending refunds
 * are released first and all refund obligations count against capacity.
 */
export function addGold(state: GameState, registry: RulesRegistry, playerId: number, amount: number): number {
  const player = state.players[playerId];
  if (!player || player.eliminated || !Number.isFinite(amount) || amount <= 0) return 0;
  releasePendingRefunds(state, registry, playerId);
  const accepted = Math.min(amount, getFreeGoldCapacity(state, registry, playerId));
  return depositGold(state, registry, playerId, accepted);
}

/** Spends liquid gold first and releases stored reserve only when necessary. */
export function spendGold(state: GameState, registry: RulesRegistry, playerId: number, amount: number): boolean {
  const player = state.players[playerId];
  if (!player || !Number.isFinite(amount) || amount < 0 || player.gold + 1e-9 < amount) return false;
  const stored = getStoredGold(state, registry, playerId);
  const liquid = Math.max(0, player.gold - stored);
  let fromStorage = Math.min(stored, Math.max(0, amount - liquid));
  player.gold = Math.max(0, player.gold - amount);

  if (fromStorage > 0) {
    const buildings = activeBuildings(state, registry, playerId, 'storage').sort((a, b) => b.id - a.id);
    for (const building of buildings) {
      if (fromStorage <= 0) break;
      const released = Math.min(building.storedGold, fromStorage);
      building.storedGold -= released;
      fromStorage -= released;
    }
  }
  releasePendingRefunds(state, registry, playerId);
  return true;
}

/** Immediate abstracted scout raid: only gold accepted by the raider moves. */
export function raidStorage(
  state: GameState,
  registry: RulesRegistry,
  source: UnitEntity,
  target: BuildingEntity,
  requestedAmount: number,
): number {
  const rules = registry.getBuilding(target.typeId);
  const victim = state.players[target.ownerId];
  const raider = state.players[source.ownerId];
  if (!rules || rules.role !== 'storage' || !target.active || target.constructionRemaining > 0
    || !victim || !raider || victim.team === raider.team) return 0;
  const requested = Math.min(requestedAmount, target.storedGold, victim.gold);
  if (requested <= 0) return 0;

  const amount = addGold(state, registry, raider.id, requested);
  if (amount <= 0) {
    state.events.push({
      type: 'notice', tick: state.tick, playerId: raider.id, tone: 'error',
      message: 'Your gold storage is full; the scouts could not bring the raid home.',
    });
    return 0;
  }

  target.storedGold -= amount;
  victim.gold -= amount;
  victim.stats.goldStolen += amount;
  raider.stats.goldRaided += amount;
  releasePendingRefunds(state, registry, victim.id);
  state.events.push({
    type: 'notice', tick: state.tick, playerId: victim.id, tone: 'error',
    message: `Enemy scouts stole ${amount} gold from your ${rules.name}.`,
  });
  state.events.push({
    type: 'notice', tick: state.tick, playerId: raider.id, tone: 'good',
    message: amount < requested
      ? `Your scouts raided ${amount} of ${requested} gold; your remaining storage filled up.`
      : `Your scouts raided ${amount} gold from an enemy ${rules.name}.`,
  });
  state.events.push({ type: 'gold', tick: state.tick, playerId: raider.id, amount, x: target.x, y: target.y });
  return amount;
}

/** Destroying storage destroys its registered reserve as well. */
export function loseStoredGold(state: GameState, registry: RulesRegistry, building: BuildingEntity): number {
  const amount = building.storedGold;
  if (amount <= 0) return 0;
  const owner = state.players[building.ownerId];
  const rules = registry.getBuilding(building.typeId);
  building.storedGold = 0;
  if (owner) {
    owner.gold = Math.max(0, owner.gold - amount);
    state.events.push({
      type: 'notice', tick: state.tick, playerId: owner.id, tone: 'error',
      message: `${rules?.name ?? 'Storage'} was destroyed; ${amount} stored gold was lost.`,
    });
  }
  return amount;
}
