import { distance, distanceSquared } from './geometry';
import { assignOrder, clearOrders, createPathGrid, invalidateNavigation, makeOrder, moveUnitAlongPath, resetMovementBudget } from './movement';
import { findPath, nearestPassable } from './pathfinding';
import { addGold, getArmyLimit, getRefundAmount, hasUnbackedRefundDebt, refundGold, spendGold } from './progression';
import type { BuildingRole, BuildingRules, RulesRegistry, UnitRules } from './rules';
import { trainingTicks } from './rules';
import {
  buildingCenter,
  createBuilding,
  findSpawnPoint,
  getBuilding,
  isTerrainBuildable,
  isTileOccupiedByBuilding,
  isTileOccupiedByUnit,
  spawnUnit,
} from './state';
import type {
  BuildingEntity,
  CommandResult,
  GameState,
  PlayerState,
  Point,
  UnitEntity,
} from './types';
import { isTileExplored, isTileVisible } from './visibility';

function ok(): CommandResult {
  return { ok: true };
}

function fail(reason: string): CommandResult {
  return { ok: false, reason };
}

export function hasActiveRole(state: GameState, registry: RulesRegistry, playerId: number, role: BuildingRole): boolean {
  return state.buildings.some((building) => {
    if (building.ownerId !== playerId || !building.active || building.constructionRemaining > 0) return false;
    return registry.getBuilding(building.typeId)?.role === role;
  });
}

function factionOwnsDefinition(player: PlayerState, faction: string): boolean {
  return faction === 'shared' || faction === player.faction;
}

function requirementError(
  state: GameState,
  registry: RulesRegistry,
  playerId: number,
  single?: BuildingRole,
  multiple: BuildingRole[] = [],
): string | undefined {
  const roles = new Set<BuildingRole>([...multiple, ...(single ? [single] : [])]);
  for (const role of roles) {
    // A Base Camp counts as a main building for construction requirements, so
    // a player whose Keep has fallen can keep building from its camps.
    if (role === 'keep') {
      if (!hasActiveRole(state, registry, playerId, 'keep') && !hasActiveRole(state, registry, playerId, 'outpost')) {
        return 'Requires an active Keep or Base Camp.';
      }
      continue;
    }
    if (!hasActiveRole(state, registry, playerId, role)) return `Requires an active ${role} building.`;
  }
  return undefined;
}

export function buildBlockReason(state: GameState, registry: RulesRegistry, playerId: number, typeId: string): string | undefined {
  const player = state.players[playerId];
  const rules = registry.getBuilding(typeId);
  if (!player || player.eliminated) return 'This player is eliminated.';
  if (!rules) return 'Unknown building.';
  if (!factionOwnsDefinition(player, rules.faction)) return 'This building belongs to another faction.';
  if (rules.role === 'keep') return 'The Keep cannot be rebuilt during a match.';
  if (rules.role === 'housing' && getArmyLimit(state, registry, playerId) >= registry.balance.maxArmyLimit) return 'Army capacity is already at its maximum.';
  if (rules.role === 'wall' || rules.role === 'gate') return 'Place walls and gates directly on the map.';
  if (player.buildQueue.length >= registry.balance.maxBuildQueue) return 'The shared build queue is full.';
  // Storage is the explicit recovery path for refund debt; blocking it would
  // leave a full player unable to add the capacity needed to clear the debt.
  if (rules.role !== 'storage' && hasUnbackedRefundDebt(state, registry, playerId)) return 'Refund debt is awaiting storage capacity. Free capacity or build more storage first.';
  if (player.gold < rules.cost) return `Not enough gold (${rules.cost} required).`;
  return requirementError(state, registry, playerId, rules.requires, rules.requiresRoles);
}

export function enqueueBuilding(state: GameState, registry: RulesRegistry, playerId: number, typeId: string): CommandResult {
  const reason = buildBlockReason(state, registry, playerId, typeId);
  if (reason) return fail(reason);
  const player = state.players[playerId];
  const rules = registry.getBuilding(typeId)!;
  if (!spendGold(state, registry, playerId, rules.cost)) return fail(`Not enough gold (${rules.cost} required).`);
  player.stats.goldSpent += rules.cost;
  player.buildQueue.push({
    id: state.nextOrderId++,
    buildingTypeId: typeId,
    cost: rules.cost,
    totalTicks: rules.buildTicks,
    remainingTicks: rules.buildTicks,
    started: false,
    status: 'fabricating',
  });
  return ok();
}

export function cancelBuilding(state: GameState, registry: RulesRegistry, playerId: number, orderId: number): CommandResult {
  const player = state.players[playerId];
  const index = player?.buildQueue.findIndex((order) => order.id === orderId) ?? -1;
  if (!player || index < 0) return fail('Build order not found.');
  const [order] = player.buildQueue.splice(index, 1);
  const refund = getRefundAmount(registry, order.cost, order.started);
  refundGold(state, registry, player.id, refund);
  return ok();
}

export function updateBuildQueue(state: GameState, registry: RulesRegistry): void {
  for (const player of state.players) {
    if (player.eliminated) continue;
    const order = player.buildQueue[0];
    if (!order || order.status === 'awaitingPlacement') continue;
    order.started = true;
    order.remainingTicks = Math.max(0, order.remainingTicks - 1);
    if (order.remainingTicks === 0) {
      order.status = 'awaitingPlacement';
      const rules = registry.getBuilding(order.buildingTypeId);
      state.events.push({ type: 'buildingReady', tick: state.tick, playerId: player.id, buildingTypeId: order.buildingTypeId });
      state.events.push({
        type: 'notice', tick: state.tick, playerId: player.id, tone: 'good',
        message: `${rules?.name ?? 'Building'} is ready. Choose a placement tile.`,
      });
    }
  }
}

export function validatePlacement(
  state: GameState,
  registry: RulesRegistry,
  playerId: number,
  rules: BuildingRules,
  point: Point,
): string | undefined {
  const player = state.players[playerId];
  if (!player || player.eliminated) return 'This player is eliminated.';
  const center = { x: point.x + (rules.width - 1) / 2, y: point.y + (rules.height - 1) / 2 };
  const tiles = Array.from({ length: rules.width * rules.height }, (_, index) => ({
    x: point.x + (index % rules.width),
    y: point.y + Math.floor(index / rules.width),
  }));
  for (const tile of tiles) {
    if (!isTerrainBuildable(state.map, tile.x, tile.y)) return 'The building footprint is outside the map or on terrain that cannot be built on.';
    if (!isTileVisible(state, playerId, tile)) return 'Buildings must be placed inside currently visible territory.';
    if (isTileOccupiedByBuilding(state, tile.x, tile.y)) return 'The building footprint is already occupied.';
    if (isTileOccupiedByUnit(state, tile.x, tile.y)) return 'A mobile unit is occupying the placement tile.';
    if (state.map.goldVeins.some((vein) => vein.amount > 0 && Math.round(vein.x) === tile.x && Math.round(vein.y) === tile.y)) {
      return 'Buildings cannot be placed on a gold vein.';
    }
  }
  const sources = state.buildings.filter((building) => {
    if (building.ownerId !== playerId || !building.active || building.constructionRemaining > 0) return false;
    return (registry.getBuilding(building.typeId)?.buildRadius ?? 0) > 0;
  });
  const inBuildRange = sources.some((source) => {
    const sourceRules = registry.getBuilding(source.typeId);
    return distance(center, buildingCenter(source)) <= (sourceRules?.buildRadius ?? 0);
  });
  // Base Camps are the expansion tool: they may be placed outside every
  // friendly build range, as long as the tiles are currently visible.
  if (!rules.ignoresBuildRange && !inBuildRange) return 'Placement is outside your own Keep or Outpost build range.';
  return requirementError(state, registry, playerId, rules.requires, rules.requiresRoles);
}

export function placeBuilding(state: GameState, registry: RulesRegistry, playerId: number, orderId: number, point: Point): CommandResult {
  const player = state.players[playerId];
  const order = player?.buildQueue[0];
  if (!player || !order || order.id !== orderId || order.status !== 'awaitingPlacement') return fail('This building is not ready for placement.');
  const rules = registry.getBuilding(order.buildingTypeId);
  if (!rules) return fail('Unknown building.');
  const rounded = { x: Math.round(point.x), y: Math.round(point.y) };
  const reason = validatePlacement(state, registry, playerId, rules, rounded);
  if (reason) return fail(reason);
  const firstGoldYard = rules.role === 'goldYard' && !hasActiveRole(state, registry, playerId, 'goldYard');
  const building = createBuilding(state, registry, playerId, rules.id, rounded);
  player.buildQueue.shift();
  player.stats.buildingsConstructed += 1;
  invalidateNavigation(state);
  state.events.push({ type: 'buildingPlaced', tick: state.tick, playerId, buildingId: building.id, buildingTypeId: rules.id });
  if (firstGoldYard) {
    const cart = registry.unitsForFaction(player.faction).find((unit) => unit.canHarvest);
    for (let index = 0; cart && index < rules.includedHarvesters; index += 1) {
      const unit = spawnUnit(state, registry, playerId, cart.id, buildingCenter(building), false);
      // Automatic assignment: the cart picks the yard nearest to its vein and
      // re-evaluates each trip. Players can lock a cart via right-click on a yard.
      assignHarvest(state, registry, unit);
    }
  }
  return ok();
}

export function constructPassage(state: GameState, registry: RulesRegistry, playerId: number, typeId: string, points: Point[]): CommandResult {
  const player = state.players[playerId];
  const rules = registry.getBuilding(typeId);
  if (!player || player.eliminated) return fail('This player is eliminated.');
  if (!rules || (rules.role !== 'wall' && rules.role !== 'gate')) return fail('Only walls and gates use direct passage construction.');
  if (!factionOwnsDefinition(player, rules.faction)) return fail('This passage belongs to another faction.');
  if (points.length === 0) return fail('Drag a straight wall line or choose a gate tile.');
  if (rules.role === 'gate' && points.length !== 1) return fail('A gate is placed as one segment.');
  const rounded = points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) }));
  if (rounded.length > 1) {
    const firstDelta = { x: Math.sign(rounded[1].x - rounded[0].x), y: Math.sign(rounded[1].y - rounded[0].y) };
    if (firstDelta.x === 0 && firstDelta.y === 0) return fail('Wall segments must be distinct tiles.');
    for (let index = 1; index < rounded.length; index += 1) {
      const delta = { x: Math.sign(rounded[index].x - rounded[index - 1].x), y: Math.sign(rounded[index].y - rounded[index - 1].y) };
      if (delta.x !== firstDelta.x || delta.y !== firstDelta.y) return fail('Wall placement must be one straight line.');
    }
  }
  for (const point of rounded) {
    const reason = validatePlacement(state, registry, playerId, rules, point);
    if (reason) return fail(reason);
  }
  const totalCost = rules.cost * rounded.length;
  if (player.gold < totalCost) return fail(`Not enough gold (${totalCost} required for this line).`);
  if (!spendGold(state, registry, playerId, totalCost)) return fail(`Not enough gold (${totalCost} required for this line).`);
  player.stats.goldSpent += totalCost;
  for (const point of rounded) createBuilding(state, registry, playerId, typeId, point, rules.buildTicks);
  return ok();
}

export function updateConstruction(state: GameState, registry: RulesRegistry): void {
  for (const building of [...state.buildings]) {
    if (building.constructionRemaining <= 0) continue;
    const rules = registry.getBuilding(building.typeId);
    if (!rules) continue;
    if (rules.role === 'wall' || rules.role === 'gate') {
      const occupied = state.units.some((unit) => (
        Math.round(unit.x) >= building.x && Math.round(unit.x) < building.x + building.width
        && Math.round(unit.y) >= building.y && Math.round(unit.y) < building.y + building.height
      ));
      if (occupied) continue;
    }
    building.constructionRemaining -= 1;
    if (building.constructionRemaining === 0) {
      state.players[building.ownerId].stats.buildingsConstructed += 1;
      invalidateNavigation(state);
      state.events.push({
        type: 'notice', tick: state.tick, playerId: building.ownerId, tone: 'good',
        message: `${rules.name} construction completed.`,
      });
    }
  }
}

export function productionBlockReason(
  state: GameState,
  registry: RulesRegistry,
  playerId: number,
  buildingId: number,
  typeId: string,
): string | undefined {
  const player = state.players[playerId];
  const building = getBuilding(state, buildingId);
  const unit = registry.getUnit(typeId);
  if (!player || player.eliminated) return 'This player is eliminated.';
  if (!building || building.ownerId !== playerId) return 'Select one of your own production buildings.';
  if (!building.active || building.constructionRemaining > 0) return 'This producer is not active.';
  if (!unit) return 'Unknown unit.';
  if (!factionOwnsDefinition(player, unit.faction)) return 'This unit belongs to another faction.';
  const buildingRules = registry.getBuilding(building.typeId);
  if (buildingRules?.role !== unit.producer) return `${unit.name} requires a ${unit.producer} producer.`;
  const missingRequirement = requirementError(state, registry, playerId, unit.requires, unit.requiresRoles);
  if (missingRequirement) return missingRequirement;
  if (building.queue.length >= registry.balance.maxProductionQueue) return 'This production queue is full.';
  if (hasUnbackedRefundDebt(state, registry, playerId)) return 'Refund debt is awaiting storage capacity. Free capacity or build more storage first.';
  if (player.gold < unit.cost) return `Not enough gold (${unit.cost} required).`;
  if (player.usedPopulation + player.reservedPopulation + unit.population > getArmyLimit(state, registry, playerId)) return 'Not enough army places (including reservations). Build a House to increase the cap.';
  return undefined;
}

export function trainUnit(state: GameState, registry: RulesRegistry, playerId: number, buildingId: number, typeId: string): CommandResult {
  const reason = productionBlockReason(state, registry, playerId, buildingId, typeId);
  if (reason) return fail(reason);
  const player = state.players[playerId];
  const building = getBuilding(state, buildingId)!;
  const unit = registry.getUnit(typeId)!;
  const ticks = trainingTicks(registry, unit, player.faction);
  if (!spendGold(state, registry, playerId, unit.cost)) return fail(`Not enough gold (${unit.cost} required).`);
  player.stats.goldSpent += unit.cost;
  player.reservedPopulation += unit.population;
  building.queue.push({
    id: state.nextOrderId++,
    unitTypeId: typeId,
    cost: unit.cost,
    population: unit.population,
    totalTicks: ticks,
    remainingTicks: ticks,
    started: false,
    blocked: false,
  });
  return ok();
}

export function cancelProduction(state: GameState, registry: RulesRegistry, playerId: number, buildingId: number, orderId: number): CommandResult {
  const building = getBuilding(state, buildingId);
  if (!building || building.ownerId !== playerId) return fail('Production order not found.');
  const index = building.queue.findIndex((order) => order.id === orderId);
  if (index < 0) return fail('Production order not found.');
  const [order] = building.queue.splice(index, 1);
  const player = state.players[playerId];
  player.reservedPopulation = Math.max(0, player.reservedPopulation - order.population);
  refundGold(state, registry, player.id, getRefundAmount(registry, order.cost, order.started));
  return ok();
}

export function updateProduction(state: GameState, registry: RulesRegistry): void {
  for (const building of state.buildings) {
    if (!building.active || building.constructionRemaining > 0) continue;
    const order = building.queue[0];
    if (!order) continue;
    const player = state.players[building.ownerId];
    if (player.eliminated) continue;
    if (order.remainingTicks > 0) {
      order.started = true;
      order.remainingTicks -= 1;
    }
    if (order.remainingTicks > 0) continue;
    const unitRules = registry.getUnit(order.unitTypeId);
    if (!unitRules) continue;
    const spawn = findSpawnPoint(state, buildingCenter(building), Math.max(building.width, building.height) + 3);
    if (!spawn) {
      if (!order.blocked) {
        state.events.push({
          type: 'notice', tick: state.tick, playerId: player.id, tone: 'error',
          message: `${unitRules.name} is complete, but its exit is blocked. The order is being held.`,
        });
      }
      order.blocked = true;
      continue;
    }
    const unit = spawnUnit(state, registry, player.id, order.unitTypeId, spawn);
    player.reservedPopulation = Math.max(0, player.reservedPopulation - order.population);
    player.stats.unitsTrained += 1;
    if (unit.maxMembers > 1) player.stats.companiesTrained += 1;
    building.queue.shift();
    state.events.push({ type: 'unitReady', tick: state.tick, playerId: player.id, unitId: unit.id, unitTypeId: unit.typeId });
    if (unitRules.canHarvest) assignHarvest(state, registry, unit);
    else if (building.rallyPoint) assignOrder(state, unit, makeOrder(state, 'move', building.rallyPoint));
  }
}

export function toggleRepair(state: GameState, registry: RulesRegistry, playerId: number, buildingId: number): CommandResult {
  const building = getBuilding(state, buildingId);
  if (!building || building.ownerId !== playerId || !building.active) return fail('Select one of your own active buildings.');
  if (building.constructionRemaining > 0) return fail('Construction must finish before repairs.');
  if (building.health >= building.maxHealth) return fail('This building is already at full health.');
  building.repairActive = !building.repairActive;
  return ok();
}

export function updateRepairs(state: GameState, registry: RulesRegistry): void {
  for (const building of state.buildings) {
    if (!building.repairActive || !building.active) continue;
    const player = state.players[building.ownerId];
    if (player.eliminated || building.health >= building.maxHealth) {
      building.repairActive = false;
      continue;
    }
    const rules = registry.getBuilding(building.typeId);
    const faction = registry.getFaction(player.faction);
    const multiplier = rules ? faction.repairSpeedMultiplier?.[rules.role] ?? 1 : 1;
    const healing = Math.min(
      building.maxHealth - building.health,
      Math.max(1, Math.round(registry.balance.repairHealthPerTick * multiplier)),
    );
    const cost = healing * registry.balance.repairGoldPerHealth;
    if (player.gold < cost) {
      building.repairActive = false;
      state.events.push({ type: 'notice', tick: state.tick, playerId: player.id, tone: 'error', message: 'Repairs stopped: not enough gold.' });
      continue;
    }
    if (!spendGold(state, registry, building.ownerId, cost)) {
      building.repairActive = false;
      continue;
    }
    player.stats.goldSpent += cost;
    building.health += healing;
    if (building.health >= building.maxHealth) building.repairActive = false;
  }
}

function knownVeins(state: GameState, playerId: number): GameState['map']['goldVeins'] {
  return state.map.goldVeins.filter((vein) => (
    vein.amount > 0 && isTileExplored(state, playerId, vein)
  ));
}

function reachableVein(state: GameState, registry: RulesRegistry, unit: UnitEntity, excludedId?: number): GameState['map']['goldVeins'][number] | undefined {
  const candidates = knownVeins(state, unit.ownerId)
    .filter((vein) => vein.id !== excludedId)
    .sort((a, b) => distanceSquared(unit, a) - distanceSquared(unit, b) || a.id - b.id);
  const grid = createPathGrid(state, registry, unit.ownerId);
  for (const vein of candidates) {
    const destination = nearestPassable(grid, vein, 4);
    if (!destination) continue;
    if (distanceSquared(unit, destination) <= 2.25) return vein;
    // Reachability is checked only when assigning or replacing a route, not per soldier or tick.
    const path = findPathForHarvest(grid, unit, destination);
    if (path) return vein;
  }
  return undefined;
}

/**
 * Picks the active drop-off yard nearest to the gold vein the cart is working,
 * so a newly built yard closer to the gold actually shortens the route. Ties
 * break on the lower building id for deterministic play.
 */
function pickDropoffYard(state: GameState, registry: RulesRegistry, unit: UnitEntity, vein?: Point): BuildingEntity | undefined {
  const reference = vein ?? unit;
  return state.buildings
    .filter((building) => {
      if (building.ownerId !== unit.ownerId || !building.active || building.constructionRemaining > 0) return false;
      return registry.getBuilding(building.typeId)?.role === 'goldYard';
    })
    .sort((a, b) => (
      distanceSquared(buildingCenter(a), reference) - distanceSquared(buildingCenter(b), reference) || a.id - b.id
    ))[0];
}

function findPathForHarvest(grid: ReturnType<typeof createPathGrid>, from: Point, to: Point): boolean {
  return findPath(grid, from, to).length > 0;
}

function harvestDestination(state: GameState, registry: RulesRegistry, unit: UnitEntity, point: Point): Point {
  return nearestPassable(createPathGrid(state, registry, unit.ownerId), point, 6) ?? point;
}

export function assignHarvest(
  state: GameState,
  registry: RulesRegistry,
  unit: UnitEntity,
  veinId?: number,
  yardId?: number,
  queued = false,
): CommandResult {
  const rules = registry.getUnit(unit.typeId);
  if (!rules?.canHarvest || unit.ownerId === undefined) return fail('Only Gold Carts can harvest.');
  const player = state.players[unit.ownerId];
  const yards = state.buildings.filter((building) => {
    if (building.ownerId !== unit.ownerId || !building.active || building.constructionRemaining > 0) return false;
    return registry.getBuilding(building.typeId)?.role === 'goldYard';
  });
  if (yards.length === 0) return fail('Build a Gold Yard before assigning a Gold Cart.');
  const requested = veinId === undefined ? undefined : state.map.goldVeins.find((vein) => vein.id === veinId);
  if (requested && (!isTileExplored(state, player.id, requested) || requested.amount <= 0)) return fail('That gold vein is unknown or depleted.');
  const vein = requested ?? reachableVein(state, registry, unit);
  if (!vein) return fail('No known reachable gold vein. Scout or expand toward a new vein.');
  // An explicitly clicked yard stays authoritative; otherwise the cart uses
  // the yard nearest to the vein rather than the first or nearest-to-cart one.
  const yard = yards.find((candidate) => candidate.id === yardId) ?? pickDropoffYard(state, registry, unit, vein);
  if (!yard) return fail('Build a Gold Yard before assigning a Gold Cart.');
  if (queued && unit.orders.length > 0) {
    const order = makeOrder(state, 'harvest', vein);
    order.targetId = vein.id;
    order.yardId = yard.id;
    order.yardExplicit = yardId !== undefined;
    unit.orders.push(order);
    return ok();
  }
  clearOrders(unit);
  unit.yardId = yard.id;
  unit.veinId = vein.id;
  unit.harvestPhase = unit.carryingGold > 0 ? 'toYard' : 'toVein';
  unit.harvestTimer = 0;
  unit.state = 'harvesting';
  unit.stuckTicks = 0;
  const order = makeOrder(state, 'harvest', vein);
  order.targetId = vein.id;
  order.yardId = yard.id;
  order.yardExplicit = yardId !== undefined;
  unit.orders = [order];
  unit.pathRevision = -1;
  return ok();
}

function notifyHarvestProblem(state: GameState, unit: UnitEntity, message: string): void {
  // Report the first blocked attempt immediately, then throttle repeated
  // warnings. In particular, a full vault must be visible on the first load.
  if (unit.stuckTicks !== 1 && unit.stuckTicks % 100 !== 0) return;
  state.events.push({ type: 'notice', tick: state.tick, playerId: unit.ownerId, tone: 'error', message });
}

export function updateHarvest(state: GameState, registry: RulesRegistry): void {
  for (const unit of [...state.units]) {
    const rules = registry.getUnit(unit.typeId);
    if (!rules?.canHarvest) continue;
    const player = state.players[unit.ownerId];
    if (player.eliminated) continue;
    if (!unit.harvestPhase) {
      const activeOrder = unit.orders[0];
      if (activeOrder?.type === 'harvest') {
        const remaining = unit.orders.slice(1);
        const result = assignHarvest(state, registry, unit, activeOrder.targetId, activeOrder.yardExplicit ? activeOrder.yardId : undefined);
        if (result.ok) unit.orders.push(...remaining);
        else {
          unit.orders.shift();
          unit.stuckTicks += 1;
          notifyHarvestProblem(state, unit, result.reason ?? 'The harvest order cannot start.');
        }
      } else if (unit.orders.length === 0) {
        const result = assignHarvest(state, registry, unit);
        if (!result.ok) {
          unit.stuckTicks += 1;
          notifyHarvestProblem(state, unit, result.reason ?? 'Automatic harvesting is unavailable.');
        }
      }
      if (!unit.harvestPhase) continue;
    }
    let yard = getBuilding(state, unit.yardId ?? -1);
    if (!yard || !yard.active || registry.getBuilding(yard.typeId)?.role !== 'goldYard') {
      const currentVein = state.map.goldVeins.find((candidate) => candidate.id === unit.veinId);
      const replacement = pickDropoffYard(state, registry, unit, currentVein);
      if (!replacement) {
        unit.harvestPhase = undefined;
        clearOrders(unit);
        continue;
      }
      yard = replacement;
      unit.yardId = yard.id;
      unit.pathRevision = -1;
    }
    let vein = state.map.goldVeins.find((candidate) => candidate.id === unit.veinId);
    if (!vein || vein.amount <= 0) {
      const alternative = reachableVein(state, registry, unit, vein?.id);
      if (!alternative) {
        unit.stuckTicks += 1;
        unit.state = 'blocked';
        notifyHarvestProblem(state, unit, 'No known reachable gold vein. Scout or expand toward a new vein.');
        continue;
      }
      vein = alternative;
      unit.veinId = vein.id;
      unit.harvestPhase = unit.carryingGold > 0 ? 'toYard' : 'toVein';
      unit.pathRevision = -1;
    }

    if (unit.harvestPhase === 'toVein') {
      const result = moveUnitAlongPath(state, registry, unit, harvestDestination(state, registry, unit, vein));
      unit.state = 'harvesting';
      if (result === 'arrived') {
        unit.harvestPhase = 'loading';
        unit.harvestTimer = registry.balance.cartLoadTicks;
        unit.path = [];
      } else if (result === 'blocked') {
        unit.stuckTicks += 1;
        if (unit.stuckTicks >= 20) {
          const alternative = reachableVein(state, registry, unit, vein.id);
          if (alternative) {
            unit.veinId = alternative.id;
            unit.pathRevision = -1;
            unit.stuckTicks = 0;
          } else notifyHarvestProblem(state, unit, 'The gold route is blocked. Choose another vein or clear the route.');
        }
      }
    } else if (unit.harvestPhase === 'loading') {
      unit.state = 'harvesting';
      unit.harvestTimer -= 1;
      if (unit.harvestTimer <= 0) {
        unit.carryingGold = Math.min(rules.cargoCapacity ?? registry.balance.cartCapacity, vein.amount);
        vein.amount -= unit.carryingGold;
        // Reconsider the drop-off for the new trip unless the player explicitly
        // locked this cart to a yard: a yard built closer to the vein should
        // shorten the route immediately instead of staying on the first yard.
        const activeOrder = unit.orders[0];
        if (activeOrder?.type !== 'harvest' || !activeOrder.yardExplicit) {
          const best = pickDropoffYard(state, registry, unit, vein);
          if (best && best.id !== yard.id) {
            // The next tick reads the yard back via unit.yardId.
            unit.yardId = best.id;
            if (activeOrder?.type === 'harvest') activeOrder.yardId = best.id;
          }
        }
        unit.harvestPhase = 'toYard';
        unit.pathRevision = -1;
      }
    } else if (unit.harvestPhase === 'toYard') {
      const result = moveUnitAlongPath(state, registry, unit, harvestDestination(state, registry, unit, buildingCenter(yard)));
      unit.state = 'harvesting';
      if (result === 'arrived') {
        unit.harvestPhase = 'unloading';
        unit.harvestTimer = registry.balance.cartUnloadTicks;
        unit.path = [];
      }
    } else if (unit.harvestPhase === 'unloading') {
      unit.harvestTimer -= 1;
      if (unit.harvestTimer <= 0) {
        const amount = unit.carryingGold;
        const accepted = addGold(state, registry, player.id, amount);
        unit.carryingGold = amount - accepted;
        if (accepted > 0) {
          player.stats.goldMined += accepted;
          state.events.push({ type: 'gold', tick: state.tick, playerId: player.id, amount: accepted, x: yard.x, y: yard.y });
        }
        if (unit.carryingGold > 0) {
          unit.stuckTicks += 1;
          unit.harvestTimer = registry.balance.cartUnloadTicks;
          notifyHarvestProblem(state, unit, `Gold storage is full; ${unit.carryingGold} gold remains on the cart. Spend gold or build another storage building.`);
          continue;
        }
        unit.stuckTicks = 0;
        if (unit.orders.length > 1) {
          unit.orders.shift();
          unit.harvestPhase = undefined;
          unit.harvestTimer = 0;
          unit.veinId = undefined;
          unit.yardId = undefined;
          unit.path = [];
          unit.pathIndex = 0;
          unit.pathRevision = -1;
          unit.state = 'idle';
          continue;
        }
        unit.harvestPhase = 'toVein';
        unit.pathRevision = -1;
        if (vein.amount <= 0) {
          const alternative = reachableVein(state, registry, unit, vein.id);
          if (alternative) unit.veinId = alternative.id;
        }
      }
    }
  }
}

export function autoPlaceAiBuilding(state: GameState, registry: RulesRegistry, playerId: number, preferred?: Point): CommandResult {
  const player = state.players[playerId];
  const order = player.buildQueue[0];
  if (!order || order.status !== 'awaitingPlacement') return fail('No building is awaiting placement.');
  const rules = registry.getBuilding(order.buildingTypeId)!;
  // Anchor on the Keep, or on a Base Camp when the Keep has fallen; the start
  // position is the last resort so a Keep-less player can still expand.
  const anchor = state.buildings.find((building) => building.ownerId === playerId && building.active
    && (registry.getBuilding(building.typeId)?.role === 'keep' || registry.getBuilding(building.typeId)?.role === 'outpost'));
  const center = preferred ?? (anchor ? buildingCenter(anchor) : player.start);
  const centerX = Math.floor(center.x);
  const centerY = Math.floor(center.y);

  // Wall-ring discipline: once the AI owns wall or gate segments, standard
  // buildings must stay strictly inside the established ring and may never
  // block a gate approach. Otherwise new buildings would land on the planned
  // ring tiles or seal the gate, the ring plan would shift, and concentric
  // fragments could trap the AI's own army and gold carts. Forward Base Camps
  // (outposts) stay unrestricted: they are expansion tools by design.
  const passages = state.buildings.filter((building) => {
    if (building.ownerId !== playerId) return false;
    const role = registry.getBuilding(building.typeId)?.role;
    return role === 'wall' || role === 'gate';
  });
  const gates = passages.filter((building) => registry.getBuilding(building.typeId)?.role === 'gate');
  const anchorCenter = anchor ? buildingCenter(anchor) : player.start;
  let ringCenter: Point | undefined;
  let ringRadius = 0;
  let maxChebyshev = Number.POSITIVE_INFINITY;
  if (passages.length > 0 && rules.role !== 'outpost') {
    const minX = Math.min(...passages.map((building) => building.x));
    const maxX = Math.max(...passages.map((building) => building.x));
    const minY = Math.min(...passages.map((building) => building.y));
    const maxY = Math.max(...passages.map((building) => building.y));
    if (maxX > minX && maxX - minX === maxY - minY && (maxX - minX) % 2 === 0) {
      ringCenter = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
      ringRadius = (maxX - minX) / 2;
    } else {
      maxChebyshev = Math.min(...passages.map((building) => Math.max(
        Math.abs(building.x - anchorCenter.x),
        Math.abs(building.y - anchorCenter.y),
      ))) - 1;
    }
  }
  const placementRestricted = (point: Point): boolean => {
    if (passages.length === 0 || rules.role === 'outpost') return false;
    for (let ty = point.y; ty < point.y + rules.height; ty += 1) {
      for (let tx = point.x; tx < point.x + rules.width; tx += 1) {
        // Gate approach tiles stay clear so own units can always path out.
        for (const gate of gates) {
          if (Math.max(Math.abs(tx - gate.x), Math.abs(ty - gate.y)) <= 1) return true;
        }
        if (ringCenter) {
          if (Math.max(Math.abs(tx - ringCenter.x), Math.abs(ty - ringCenter.y)) >= ringRadius) return true;
        } else if (Math.max(Math.abs(tx - anchorCenter.x), Math.abs(ty - anchorCenter.y)) > maxChebyshev) {
          return true;
        }
      }
    }
    return false;
  };

  for (let radius = 0; radius <= 10; radius += 1) {
    for (let y = centerY - radius; y <= centerY + radius; y += 1) {
      for (let x = centerX - radius; x <= centerX + radius; x += 1) {
        if (Math.max(Math.abs(x - centerX), Math.abs(y - centerY)) !== radius) continue;
        const point = { x: x - Math.floor(rules.width / 2), y: y - Math.floor(rules.height / 2) };
        if (placementRestricted(point)) continue;
        if (!validatePlacement(state, registry, playerId, rules, point)) return placeBuilding(state, registry, playerId, order.id, point);
      }
    }
  }
  return fail('No valid building placement is available.');
}

export function describeProduction(unit: UnitRules): string {
  return `${unit.members > 1 ? `${unit.members} soldiers` : '1 unit'} · ${unit.cost} gold · ${unit.role}`;
}

export function resetEconomyPathBudget(state: GameState): void {
  resetMovementBudget(state);
}
