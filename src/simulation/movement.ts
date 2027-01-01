import { distance, distanceSquared, tileIndex } from './geometry';
import { findPath, type PathGrid } from './pathfinding';
import type { RulesRegistry, WeaponRules } from './rules';
import {
  buildingCenter,
  entityPoint,
  getEntity,
  isTerrainPassable,
  isTileOccupiedByBuilding,
} from './state';
import type {
  BuildingEntity,
  Entity,
  GameState,
  Point,
  UnitEntity,
  UnitOrder,
  UnitOrderType,
} from './types';
import { canSeeEntity, isTileVisible } from './visibility';

const gridCaches = new WeakMap<GameState, Map<string, PathGrid>>();
const pathBudgets = new WeakMap<GameState, number>();

export function invalidateNavigation(state: GameState): void {
  state.navigationRevision += 1;
  gridCaches.delete(state);
}

export function resetMovementBudget(state: GameState, pathsPerTick = 10): void {
  pathBudgets.set(state, pathsPerTick);
}

export function updateGates(state: GameState, registry: RulesRegistry): void {
  for (const building of state.buildings) {
    const rules = registry.getBuilding(building.typeId);
    if (rules?.role !== 'gate' || building.constructionRemaining > 0 || !building.active) continue;
    const center = buildingCenter(building);
    const owner = state.players[building.ownerId];
    const shouldOpen = state.units.some((unit) => {
      const unitOwner = state.players[unit.ownerId];
      return unitOwner.team === owner.team && distanceSquared(unit, center) <= 5.5;
    });
    if (shouldOpen) {
      if (!building.gateOpen) invalidateNavigation(state);
      building.gateOpen = true;
      building.gateOpenTicks = 20;
    } else if (building.gateOpen) {
      building.gateOpenTicks = Math.max(0, (building.gateOpenTicks ?? 0) - 1);
      if (building.gateOpenTicks === 0) {
        building.gateOpen = false;
        invalidateNavigation(state);
      }
    }
  }
}

export function createPathGrid(state: GameState, registry: RulesRegistry, playerId: number): PathGrid {
  const player = state.players[playerId];
  const key = `${player.team}:${state.navigationRevision}`;
  let cache = gridCaches.get(state);
  if (!cache) {
    cache = new Map();
    gridCaches.set(state, cache);
  }
  const cached = cache.get(key);
  if (cached) return cached;

  const { width, height } = state.map;
  const blocked = new Uint8Array(width * height);
  let hasDynamicBlockers = false;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!isTerrainPassable(state.map, x, y)) blocked[tileIndex(state.map, x, y)] = 1;
    }
  }
  for (const vein of state.map.goldVeins) {
    if (vein.amount <= 0) continue;
    const x = Math.round(vein.x);
    const y = Math.round(vein.y);
    if (x >= 0 && y >= 0 && x < width && y < height) blocked[tileIndex(state.map, x, y)] = 1;
  }
  for (const building of state.buildings) {
    const rules = registry.getBuilding(building.typeId);
    if (!rules?.blocksMovement) continue;
    const unfinishedPassage = building.constructionRemaining > 0 && (rules.role === 'wall' || rules.role === 'gate');
    if (unfinishedPassage) continue;
    if (rules.role === 'gate') {
      const buildingOwner = state.players[building.ownerId];
      if (buildingOwner.team === player.team || building.gateOpen) continue;
    }
    for (let y = building.y; y < building.y + building.height; y += 1) {
      for (let x = building.x; x < building.x + building.width; x += 1) {
        if (x >= 0 && y >= 0 && x < width && y < height) {
          blocked[tileIndex(state.map, x, y)] = 1;
          hasDynamicBlockers = true;
        }
      }
    }
  }

  const grid: PathGrid = {
    width,
    height,
    hasDynamicBlockers,
    isPassable(x, y) {
      return x >= 0 && y >= 0 && x < width && y < height && blocked[y * width + x] === 0;
    },
  };
  if (cache.size > 24) cache.clear();
  cache.set(key, grid);
  return grid;
}

export function makeOrder(state: GameState, type: UnitOrderType, point?: Point, targetId?: number): UnitOrder {
  const order: UnitOrder = { id: state.nextOrderId++, type, point: point ? { ...point } : undefined, targetId };
  if (type === 'patrol' && point) order.waypoints = [{ ...point }];
  return order;
}

export function assignOrder(state: GameState, unit: UnitEntity, order: UnitOrder, queued = false): void {
  if (queued && order.type === 'patrol' && order.point) {
    const existing = [...unit.orders].reverse().find((candidate) => candidate.type === 'patrol');
    if (existing?.waypoints) {
      existing.waypoints.push({ ...order.point });
      existing.point = { ...order.point };
      return;
    }
  }
  if (queued && unit.orders.length > 0) {
    if (order.type === 'patrol' && order.point) {
      const previous = unit.orders[unit.orders.length - 1];
      const origin = previous.point ?? { x: unit.x, y: unit.y };
      order.origin = { ...origin };
      order.waypoints = [{ ...origin }, { ...order.point }];
      order.waypointIndex = 1;
    }
    unit.orders.push(order);
    return;
  }
  if (order.type === 'patrol' && order.point) {
    order.origin = { x: unit.x, y: unit.y };
    order.waypoints = [{ x: unit.x, y: unit.y }, { ...order.point }];
    order.waypointIndex = 1;
  }
  if (order.type !== 'harvest') {
    unit.harvestPhase = undefined;
    unit.harvestTimer = 0;
    unit.veinId = undefined;
    unit.yardId = undefined;
  }
  unit.orders = [order];
  unit.path = [];
  unit.pathIndex = 0;
  unit.pathRevision = -1;
  unit.targetId = order.type === 'attack' ? order.targetId : undefined;
  unit.combatOrigin = undefined;
  unit.stuckTicks = 0;
}

export function clearOrders(unit: UnitEntity): void {
  unit.orders = [];
  unit.path = [];
  unit.pathIndex = 0;
  unit.pathRevision = -1;
  unit.targetId = undefined;
  unit.combatOrigin = undefined;
  unit.harvestPhase = undefined;
  unit.harvestTimer = 0;
  unit.veinId = undefined;
  unit.yardId = undefined;
  unit.suppressedTargetId = undefined;
  unit.suppressedUntilTick = undefined;
  unit.state = 'idle';
}

export function weaponCanTarget(state: GameState, registry: RulesRegistry, weapon: WeaponRules, target: Entity): boolean {
  if (target.kind === 'unit') {
    const targetRole = registry.getUnit(target.typeId)?.armor;
    return weapon.targets.includes('unit') || (targetRole !== undefined && weapon.targets.includes(targetRole));
  }
  const role = registry.getBuilding(target.typeId)?.role;
  if (role === 'storage' && weapon.storageRaidAmount !== undefined) return target.storedGold > 0;
  if (role === 'wall' || role === 'gate') return weapon.targets.includes(role);
  return weapon.targets.includes('building') || weapon.targets.includes('structure');
}

export function distanceToEntity(from: Point, entity: Entity): number {
  const padding = entity.kind === 'building' ? Math.max(entity.width, entity.height) / 2 : entity.radius;
  return Math.max(0, distance(from, entityPoint(entity)) - padding);
}

function moveForAttack(state: GameState, registry: RulesRegistry, unit: UnitEntity, target: Entity, weapon: WeaponRules): void {
  const targetDistance = distanceToEntity(unit, target);
  const minimumRange = weapon.minimumRange ?? 0;
  if (targetDistance < minimumRange) {
    const targetPoint = entityPoint(target);
    const dx = unit.x - targetPoint.x;
    const dy = unit.y - targetPoint.y;
    const length = Math.max(0.001, Math.hypot(dx, dy));
    const retreatDistance = minimumRange - targetDistance + 0.5;
    moveUnitAlongPath(state, registry, unit, {
      x: unit.x + (dx / length) * retreatDistance,
      y: unit.y + (dy / length) * retreatDistance,
    });
    return;
  }
  if (targetDistance <= weapon.range) {
    unit.state = 'attacking';
    return;
  }
  moveUnitAlongPath(state, registry, unit, entityPoint(target));
}

function orderDestination(state: GameState, unit: UnitEntity, order: UnitOrder): Point | undefined {
  if (order.type === 'patrol' && order.waypoints && order.waypoints.length > 0) {
    return order.waypoints[order.waypointIndex ?? 0] ?? order.point;
  }
  if (order.type === 'attack' && order.targetId !== undefined) {
    const target = getEntity(state, order.targetId);
    if (target && canSeeEntity(state, unit.ownerId, target)) {
      const point = entityPoint(target);
      order.point = { x: point.x, y: point.y };
      return order.point;
    }
    return order.point;
  }
  return order.point;
}

export function moveUnitAlongPath(
  state: GameState,
  registry: RulesRegistry,
  unit: UnitEntity,
  destination: Point,
): 'moving' | 'arrived' | 'blocked' {
  if (distanceSquared(unit, destination) < 0.04) return 'arrived';
  const revisionChanged = unit.pathRevision !== state.navigationRevision;
  if (revisionChanged) {
    unit.path = [];
    unit.pathIndex = 0;
    unit.pathRevision = state.navigationRevision;
    // A destroyed gate or a newly completed wall can make a previously
    // impossible route possible (or vice versa). Give the new grid a fresh
    // chance instead of carrying the old obstacle's timeout into it.
    unit.stuckTicks = 0;
  }
  if (unit.pathIndex >= unit.path.length) {
    // Retry a failed route periodically, not on every tick. This keeps a
    // waiting company from consuming the whole group's pathfinding budget.
    if (!revisionChanged && unit.stuckTicks > 0 && unit.stuckTicks % 20 !== 0) {
      unit.state = 'blocked';
      return 'blocked';
    }
    const budget = pathBudgets.get(state) ?? 0;
    if (budget <= 0) {
      unit.state = 'blocked';
      return 'blocked';
    }
    pathBudgets.set(state, budget - 1);
    unit.path = findPath(createPathGrid(state, registry, unit.ownerId), unit, destination);
    unit.pathIndex = 0;
    if (unit.path.length === 0) {
      unit.state = 'blocked';
      return 'blocked';
    }
  }

  const rules = registry.getUnit(unit.typeId);
  let remainingMovement = (rules?.speed ?? 2) / registry.balance.ticksPerSecond;
  unit.state = 'moving';
  unit.stuckTicks = 0;
  while (remainingMovement > 0 && unit.pathIndex < unit.path.length) {
    const waypoint = unit.path[unit.pathIndex];
    const dx = waypoint.x - unit.x;
    const dy = waypoint.y - unit.y;
    const waypointDistance = Math.hypot(dx, dy);
    if (waypointDistance <= remainingMovement || waypointDistance < 0.001) {
      unit.x = waypoint.x;
      unit.y = waypoint.y;
      remainingMovement -= waypointDistance;
      unit.pathIndex += 1;
    } else {
      unit.x += (dx / waypointDistance) * remainingMovement;
      unit.y += (dy / waypointDistance) * remainingMovement;
      unit.facing = Math.atan2(dy, dx);
      remainingMovement = 0;
    }
  }
  if (unit.pathIndex >= unit.path.length) {
    // findPath may snap an impassable clicked tile to its nearest passable
    // goal. Arrive at that actual path goal instead of parking forever within
    // 1.5 tiles of the original, unreachable destination.
    const pathGoal = unit.path[unit.path.length - 1] ?? destination;
    if (distanceSquared(unit, pathGoal) <= 2.25) return 'arrived';
  }
  return 'moving';
}

function finishOrder(unit: UnitEntity): void {
  const finished = unit.orders.shift();
  unit.lastOrder = finished;
  unit.path = [];
  unit.pathIndex = 0;
  unit.pathRevision = -1;
  unit.targetId = undefined;
  unit.combatOrigin = undefined;
  unit.state = 'idle';
}

function updatePatrol(unit: UnitEntity): void {
  const order = unit.orders[0];
  if (order.type !== 'patrol' || !order.waypoints || order.waypoints.length < 2) return;
  order.waypointIndex = ((order.waypointIndex ?? 0) + 1) % order.waypoints.length;
  unit.lastOrder = { ...order };
  unit.path = [];
  unit.pathIndex = 0;
  unit.pathRevision = -1;
  unit.targetId = undefined;
  unit.combatOrigin = undefined;
}

function updateUnitMovement(state: GameState, registry: RulesRegistry, unit: UnitEntity): void {
  const order = unit.orders[0];
  if (!order) {
    unit.state = 'idle';
    const target = unit.targetId === undefined ? undefined : getEntity(state, unit.targetId);
    if (!target || !canSeeEntity(state, unit.ownerId, target)) {
      unit.targetId = undefined;
      unit.combatOrigin = undefined;
      return;
    }
    const rules = registry.getUnit(unit.typeId);
    if (!rules?.weapon || !weaponCanTarget(state, registry, rules.weapon, target)) {
      unit.targetId = undefined;
      return;
    }
    if (unit.combatOrigin && distance(unit, unit.combatOrigin) > 6) {
      unit.suppressedTargetId = target.id;
      unit.suppressedUntilTick = state.tick + 20;
      unit.targetId = undefined;
      unit.combatOrigin = undefined;
      return;
    }
    moveForAttack(state, registry, unit, target, rules.weapon);
    return;
  }

  if (order.type === 'hold') {
    unit.state = 'holding';
    unit.path = [];
    return;
  }
  if (order.type === 'harvest') return;

  const automaticTarget = unit.targetId === undefined ? undefined : getEntity(state, unit.targetId);
  const explicitTarget = order.type === 'attack' && order.targetId === unit.targetId;
  if (automaticTarget && explicitTarget && !canSeeEntity(state, unit.ownerId, automaticTarget)) {
    unit.targetId = undefined;
    unit.combatOrigin = undefined;
    unit.path = [];
    unit.pathRevision = -1;
  }
  if (automaticTarget && !explicitTarget && order.type === 'move') {
    unit.targetId = undefined;
    unit.combatOrigin = undefined;
    unit.path = [];
    unit.pathRevision = -1;
  }
  if (automaticTarget && !explicitTarget && order.type !== 'move') {
    const rules = registry.getUnit(unit.typeId);
    const visible = canSeeEntity(state, unit.ownerId, automaticTarget);
    const beyondLeash = unit.combatOrigin && distance(unit, unit.combatOrigin) > 6;
    if (!visible || beyondLeash || !rules?.weapon || !weaponCanTarget(state, registry, rules.weapon, automaticTarget)) {
      if (beyondLeash) {
        unit.suppressedTargetId = automaticTarget.id;
        unit.suppressedUntilTick = state.tick + 20;
      }
      unit.targetId = undefined;
      unit.combatOrigin = undefined;
      unit.path = [];
      unit.pathRevision = -1;
    } else {
      moveForAttack(state, registry, unit, automaticTarget, rules.weapon);
      return;
    }
  }

  const destination = orderDestination(state, unit, order);
  if (!destination) {
    finishOrder(unit);
    return;
  }
  if (order.type === 'attack' && order.targetId !== undefined) {
    const target = getEntity(state, order.targetId);
    const rules = registry.getUnit(unit.typeId);
    if (target && rules?.weapon && canSeeEntity(state, unit.ownerId, target)) {
      moveForAttack(state, registry, unit, target, rules.weapon);
      return;
    } else if (!target) {
      finishOrder(unit);
      return;
    }
  }

  const result = moveUnitAlongPath(state, registry, unit, destination);
  if (result === 'arrived') {
    if (order.type === 'patrol') updatePatrol(unit);
    else if (order.type === 'attack' && order.targetId !== undefined) {
      const target = getEntity(state, order.targetId);
      if (target && canSeeEntity(state, unit.ownerId, target)) unit.state = 'attacking';
      else finishOrder(unit);
    } else finishOrder(unit);
  } else if (result === 'blocked') {
    unit.stuckTicks += 1;
    const grid = createPathGrid(state, registry, unit.ownerId);
    // Structures can be destroyed or opened, so their blocked orders remain
    // alive and replan as soon as navigationRevision changes. Only a route
    // blocked by static terrain is canceled after the bounded timeout.
    if (unit.stuckTicks >= 40 && !grid.hasDynamicBlockers) {
      state.events.push({
        type: 'notice', tick: state.tick, playerId: unit.ownerId, tone: 'error',
        message: 'Order canceled: the destination is unreachable.',
      });
      finishOrder(unit);
      unit.stuckTicks = 0;
      unit.state = 'blocked';
    }
  }
}

export function updateMovement(state: GameState, registry: RulesRegistry): void {
  for (const unit of [...state.units]) updateUnitMovement(state, registry, unit);
}

/** Small local avoidance pass; formation never overrides walls or narrow passages. */
export function applyLocalSeparation(state: GameState): void {
  const cells = new Map<string, UnitEntity[]>();
  for (const unit of state.units) {
    const key = `${Math.floor(unit.x)},${Math.floor(unit.y)}`;
    const cell = cells.get(key) ?? [];
    cell.push(unit);
    cells.set(key, cell);
  }
  const adjustments = new Map<number, Point>();
  for (const unit of state.units) {
    const cellX = Math.floor(unit.x);
    const cellY = Math.floor(unit.y);
    for (let y = cellY - 1; y <= cellY + 1; y += 1) {
      for (let x = cellX - 1; x <= cellX + 1; x += 1) {
        for (const other of cells.get(`${x},${y}`) ?? []) {
          if (other.id === unit.id) continue;
          const dx = unit.x - other.x;
          const dy = unit.y - other.y;
          const length = Math.hypot(dx, dy);
          const minimum = (unit.radius + other.radius) * 0.72;
          if (length <= 0.001 || length >= minimum) continue;
          const push = (minimum - length) * 0.08;
          const previous = adjustments.get(unit.id) ?? { x: 0, y: 0 };
          previous.x += (dx / length) * push;
          previous.y += (dy / length) * push;
          adjustments.set(unit.id, previous);
        }
      }
    }
  }
  for (const unit of state.units) {
    const adjustment = adjustments.get(unit.id);
    if (!adjustment) continue;
    const x = Math.round(unit.x + adjustment.x);
    const y = Math.round(unit.y + adjustment.y);
    if (!isTerrainPassable(state.map, x, y) || isTileOccupiedByBuilding(state, x, y)) continue;
    unit.x = Math.max(0, Math.min(state.map.width - 1, unit.x + adjustment.x));
    unit.y = Math.max(0, Math.min(state.map.height - 1, unit.y + adjustment.y));
  }
}

export function isDestinationVisible(state: GameState, playerId: number, point: Point): boolean {
  return isTileVisible(state, playerId, point);
}

export function buildingDistance(building: BuildingEntity, point: Point): number {
  return distance(buildingCenter(building), point);
}
