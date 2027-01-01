import { distanceSquared } from './geometry';
import { distanceToEntity, weaponCanTarget } from './movement';
import type { ArmorClass, DamageArmor, RulesRegistry, WeaponRules } from './rules';
import { damageAgainst } from './rules';
import {
  buildingCenter,
  entityPoint,
  getEntity,
  eliminatePlayer,
  releaseBuildingQueue,
  removeUnit,
} from './state';
import { invalidateNavigation } from './movement';
import { getFreeGoldCapacity, loseStoredGold, raidStorage } from './progression';
import type { BuildingEntity, Entity, GameState, UnitEntity } from './types';
import { areEnemies, canSeeEntity } from './visibility';

interface PendingDamage {
  sourceId: number;
  sourceOwnerId: number;
  targetId: number;
  amount: number;
  raidGold?: number;
}

interface TargetGrid {
  cellSize: number;
  cells: Map<string, Entity[]>;
}

const acquisitionBudgets = new WeakMap<GameState, number>();

export function resetCombatBudget(state: GameState, acquisitionsPerTick = 32): void {
  acquisitionBudgets.set(state, acquisitionsPerTick);
}

function armorOf(state: GameState, registry: RulesRegistry, entity: Entity): ArmorClass {
  if (entity.kind === 'unit') return registry.getUnit(entity.typeId)?.armor ?? 'light';
  const role = registry.getBuilding(entity.typeId)?.role;
  if (role === 'wall') return 'wall';
  if (role === 'gate') return 'gate';
  return 'structure';
}

function damageArmorOf(registry: RulesRegistry, entity: Entity): DamageArmor {
  if (entity.kind === 'unit') return registry.getUnit(entity.typeId)?.damageArmor ?? 'light';
  return registry.getBuilding(entity.typeId)?.damageArmor ?? 'structure';
}

function incomingMultiplier(registry: RulesRegistry, entity: Entity, weapon: WeaponRules): number {
  if (entity.kind !== 'unit' || !weapon.damageType) return 1;
  return registry.getUnit(entity.typeId)?.incomingDamageMultipliers?.[weapon.damageType] ?? 1;
}

function attackDamage(state: GameState, registry: RulesRegistry, weapon: WeaponRules, target: Entity, memberMultiplier: number): number {
  return damageAgainst(
    weapon,
    armorOf(state, registry, target),
    damageArmorOf(registry, target),
    incomingMultiplier(registry, target, weapon),
  ) * memberMultiplier;
}

export function damageEntity(state: GameState, registry: RulesRegistry, sourceOwnerId: number, target: Entity, amount: number): void {
  if (amount <= 0 || target.health <= 0) return;
  target.health = Math.max(0, target.health - amount);
  if (target.kind === 'unit') {
    target.members = target.health <= 0 ? 0 : Math.max(1, Math.ceil(target.maxMembers * (target.health / target.maxHealth)));
    if (target.health > 0) return;
    removeUnit(state, target, true);
    const attacker = state.players[sourceOwnerId];
    if (attacker && areEnemies(state, sourceOwnerId, target.ownerId)) attacker.stats.enemiesDestroyed += 1;
    return;
  }

  if (target.health > 0) return;
  const owner = state.players[target.ownerId];
  const attacker = state.players[sourceOwnerId];
  const rules = registry.getBuilding(target.typeId);
  if (rules?.role === 'storage' && target.storedGold > 0) loseStoredGold(state, registry, target);
  releaseBuildingQueue(state, registry, target);
  const index = state.buildings.indexOf(target);
  if (index >= 0) state.buildings.splice(index, 1);
  owner.stats.buildingsLost += 1;
  if (attacker && areEnemies(state, sourceOwnerId, target.ownerId)) attacker.stats.buildingsDestroyed += 1;
  invalidateNavigation(state);
  if (rules?.role === 'keep') eliminatePlayer(state, target.ownerId);
}

function buildTargetGrid(state: GameState): TargetGrid {
  const cellSize = 8;
  const cells = new Map<string, Entity[]>();
  const insert = (entity: Entity): void => {
    const point = entityPoint(entity);
    const key = `${Math.floor(point.x / cellSize)},${Math.floor(point.y / cellSize)}`;
    const bucket = cells.get(key) ?? [];
    bucket.push(entity);
    cells.set(key, bucket);
  };
  for (const unit of state.units) insert(unit);
  for (const building of state.buildings) insert(building);
  return { cellSize, cells };
}

function nearestTarget(
  state: GameState,
  registry: RulesRegistry,
  grid: TargetGrid,
  source: Entity,
  weapon: WeaponRules,
  radius: number,
  isSuppressed: (targetId: number) => boolean = () => false,
): Entity | undefined {
  const sourceOwner = state.players[source.ownerId];
  const sourcePoint = entityPoint(source);
  const centerX = Math.floor(sourcePoint.x / grid.cellSize);
  const centerY = Math.floor(sourcePoint.y / grid.cellSize);
  const cellRadius = Math.ceil(radius / grid.cellSize);
  let best: Entity | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let y = centerY - cellRadius; y <= centerY + cellRadius; y += 1) {
    for (let x = centerX - cellRadius; x <= centerX + cellRadius; x += 1) {
      for (const target of grid.cells.get(`${x},${y}`) ?? []) {
        if (target.id === source.id || !areEnemies(state, source.ownerId, target.ownerId)) continue;
        if (isSuppressed(target.id)) continue;
        if (sourceOwner.eliminated || state.players[target.ownerId]?.eliminated && target.kind === 'unit') continue;
        if (!weaponCanTarget(state, registry, weapon, target)) continue;
        if (!canSeeEntity(state, source.ownerId, target)) continue;
        const targetDistance = distanceToEntity(sourcePoint, target);
        if (targetDistance > radius) continue;
        const armor = armorOf(state, registry, target);
        const multiplier = weapon.damageVs?.[armor] ?? 1;
        if (multiplier <= 0) continue;
        const score = targetDistance / Math.max(0.25, multiplier) + distanceSquared(sourcePoint, entityPoint(target)) * 0.0001;
        if (score < bestScore || (score === bestScore && target.id < (best?.id ?? Number.POSITIVE_INFINITY))) {
          best = target;
          bestScore = score;
        }
      }
    }
  }
  return best;
}

function suppressed(state: GameState, unit: UnitEntity, targetId: number): boolean {
  return unit.suppressedTargetId === targetId && (unit.suppressedUntilTick ?? 0) > state.tick;
}

function acquireUnitTarget(state: GameState, registry: RulesRegistry, grid: TargetGrid, unit: UnitEntity, weapon: WeaponRules): void {
  const order = unit.orders[0];
  if (order?.type === 'attack' && order.targetId !== undefined) {
    const target = getEntity(state, order.targetId);
    if (target && canSeeEntity(state, unit.ownerId, target)
      && areEnemies(state, unit.ownerId, target.ownerId)
      && weaponCanTarget(state, registry, weapon, target)) {
      unit.targetId = target.id;
      return;
    }
    // An explicit order may continue toward its last-seen position, but it must
    // never keep a hidden entity as a live target or acquire its current data.
    unit.targetId = undefined;
    unit.combatOrigin = undefined;
    unit.setupProgress = 0;
    return;
  }

  // Plain movement and harvesting never divert into automatic combat. Only
  // idle units, Attack Move, Patrol and Hold acquire targets on their own;
  // explicit attack orders were handled above and keep their assigned target.
  if (order?.type === 'move' || order?.type === 'harvest') {
    unit.targetId = undefined;
    unit.combatOrigin = undefined;
    unit.setupProgress = 0;
    return;
  }

  const current = unit.targetId === undefined ? undefined : getEntity(state, unit.targetId);
  if (current) {
    const visible = canSeeEntity(state, unit.ownerId, current);
    const valid = areEnemies(state, unit.ownerId, current.ownerId) && weaponCanTarget(state, registry, weapon, current);
    const inHoldRange = order?.type !== 'hold' || distanceToEntity(unit, current) <= weapon.range;
    if (visible && valid && inHoldRange && !suppressed(state, unit, current.id)) return;
    unit.targetId = undefined;
    unit.combatOrigin = undefined;
    unit.setupProgress = 0;
  }

  const budget = acquisitionBudgets.get(state) ?? 0;
  if (budget <= 0) return;
  acquisitionBudgets.set(state, budget - 1);
  const radius = order?.type === 'hold' ? weapon.range : Math.max(weapon.range, registry.getUnit(unit.typeId)?.sight ?? weapon.range);
  const target = nearestTarget(
    state, registry, grid, unit, weapon, radius,
    (targetId) => suppressed(state, unit, targetId),
  );
  if (!target) return;
  unit.targetId = target.id;
  unit.combatOrigin = { x: unit.x, y: unit.y };
  unit.setupProgress = 0;
}

function acquireBuildingTarget(state: GameState, registry: RulesRegistry, grid: TargetGrid, building: BuildingEntity, weapon: WeaponRules): void {
  const current = building.targetId === undefined ? undefined : getEntity(state, building.targetId);
  if (current && canSeeEntity(state, building.ownerId, current)
    && areEnemies(state, building.ownerId, current.ownerId)
    && weaponCanTarget(state, registry, weapon, current)
    && distanceToEntity(buildingCenter(building), current) <= weapon.range) return;
  building.targetId = undefined;
  const budget = acquisitionBudgets.get(state) ?? 0;
  if (budget <= 0) return;
  acquisitionBudgets.set(state, budget - 1);
  building.targetId = nearestTarget(state, registry, grid, building, weapon, weapon.range)?.id;
}

function queueAttack(state: GameState, registry: RulesRegistry, source: Entity, weapon: WeaponRules, pending: PendingDamage[]): boolean {
  if (source.kind === 'unit' && source.cooldown > 0 || source.kind === 'building' && source.cooldown > 0) return false;
  const target = getEntity(state, source.targetId ?? -1);
  if (!target || target.health <= 0 || !areEnemies(state, source.ownerId, target.ownerId)) return false;
  if (!canSeeEntity(state, source.ownerId, target) || !weaponCanTarget(state, registry, weapon, target)) return false;
  const sourcePoint = entityPoint(source);
  const targetDistance = distanceToEntity(sourcePoint, target);
  if (targetDistance > weapon.range || targetDistance < (weapon.minimumRange ?? 0)) return false;

  if (source.kind === 'unit') {
    // Local separation may adjust a position after movement, but it is not a
    // movement order and must not continuously suppress stationary attacks.
    const moved = source.state === 'moving' || source.state === 'harvesting';
    if (moved && !weapon.canFireWhileMoving) {
      source.setupProgress = 0;
      return false;
    }
    const setupTicks = weapon.setupTicks ?? 0;
    if (setupTicks > 0) {
      source.setupProgress = (source.setupProgress ?? 0) + 1;
      if ((source.setupProgress ?? 0) < setupTicks) return false;
    }
    source.facing = Math.atan2(entityPoint(target).y - source.y, entityPoint(target).x - source.x);
  }

  const memberMultiplier = source.kind === 'unit' && source.maxMembers > 0 ? source.members / source.maxMembers : 1;
  const raidGold = source.kind === 'unit' && target.kind === 'building'
    && weapon.storageRaidAmount !== undefined
    && registry.getBuilding(target.typeId)?.role === 'storage'
    ? Math.min(weapon.storageRaidAmount, target.storedGold)
    : 0;
  // A raid that cannot fit in the raider's refund-aware free capacity is not
  // an attack: do not consume cooldown, flash, or emit a misleading event.
  if (raidGold > 0 && source.kind === 'unit' && getFreeGoldCapacity(state, registry, source.ownerId) <= 0) return false;
  const amount = raidGold > 0 ? 0 : attackDamage(state, registry, weapon, target, memberMultiplier);
  if (amount <= 0 && raidGold <= 0) return false;
  pending.push({ sourceId: source.id, sourceOwnerId: source.ownerId, targetId: target.id, amount, raidGold: raidGold > 0 ? raidGold : undefined });
  if (raidGold <= 0 && weapon.splashRadius && weapon.splashRadius > 0) {
    const impact = entityPoint(target);
    for (const candidate of [...state.units, ...state.buildings]) {
      if (candidate.id === target.id || !areEnemies(state, source.ownerId, candidate.ownerId)) continue;
      if (!canSeeEntity(state, source.ownerId, candidate) || !weaponCanTarget(state, registry, weapon, candidate)) continue;
      if (distanceSquared(impact, entityPoint(candidate)) > weapon.splashRadius * weapon.splashRadius) continue;
      const splashDamage = attackDamage(state, registry, weapon, candidate, memberMultiplier);
      if (splashDamage > 0) pending.push({ sourceId: source.id, sourceOwnerId: source.ownerId, targetId: candidate.id, amount: splashDamage });
    }
  }
  source.cooldown = Math.max(1, weapon.attackTicks);
  source.attackFlash = 6;
  if (source.kind === 'unit') source.setupProgress = 0;
  state.events.push({
    type: 'attack',
    tick: state.tick,
    ownerId: source.ownerId,
    sourceId: source.id,
    targetId: target.id,
    x: sourcePoint.x,
    y: sourcePoint.y,
    targetX: entityPoint(target).x,
    targetY: entityPoint(target).y,
    kind: weapon.kind,
  });
  return true;
}

export function updateCombat(state: GameState, registry: RulesRegistry): void {
  const pending: PendingDamage[] = [];
  const grid = buildTargetGrid(state);
  for (const unit of [...state.units]) {
    if (!state.units.includes(unit)) continue;
    unit.cooldown = Math.max(0, unit.cooldown - 1);
    unit.attackFlash = Math.max(0, unit.attackFlash - 1);
    const owner = state.players[unit.ownerId];
    if (owner.eliminated) continue;
    const weapon = registry.getUnit(unit.typeId)?.weapon;
    if (!weapon) continue;
    acquireUnitTarget(state, registry, grid, unit, weapon);
    queueAttack(state, registry, unit, weapon, pending);
  }
  for (const building of [...state.buildings]) {
    if (!state.buildings.includes(building)) continue;
    building.cooldown = Math.max(0, building.cooldown - 1);
    building.attackFlash = Math.max(0, building.attackFlash - 1);
    if (!building.active || building.constructionRemaining > 0 || state.players[building.ownerId].eliminated) continue;
    const weapon = registry.getBuilding(building.typeId)?.weapon;
    if (!weapon) continue;
    acquireBuildingTarget(state, registry, grid, building, weapon);
    queueAttack(state, registry, building, weapon, pending);
  }

  pending.sort((a, b) => a.sourceId - b.sourceId || a.targetId - b.targetId);
  for (const damage of pending) {
    const target = getEntity(state, damage.targetId);
    if (!target) continue;
    if (damage.raidGold && target.kind === 'building') {
      const source = getEntity(state, damage.sourceId);
      if (source?.kind === 'unit') raidStorage(state, registry, source, target, damage.raidGold);
      continue;
    }
    damageEntity(state, registry, damage.sourceOwnerId, target, damage.amount);
  }
}

export function suppressPursuit(state: GameState, unit: UnitEntity, targetId: number, ticks = 20): void {
  unit.suppressedTargetId = targetId;
  unit.suppressedUntilTick = state.tick + ticks;
  unit.targetId = undefined;
  unit.combatOrigin = undefined;
}
