import {
  cancelBuilding,
  cancelProduction,
  constructPassage,
  enqueueBuilding,
  assignHarvest,
  placeBuilding,
  toggleRepair,
  trainUnit,
} from './economy';
import { formationDestinations, inBounds } from './geometry';
import { assignOrder, clearOrders, makeOrder, weaponCanTarget } from './movement';
import type { RulesRegistry } from './rules';
import { buildingCenter, getBuilding, getEntity } from './state';
import type { CommandResult, GameCommand, GameState, Point, UnitEntity } from './types';
import { areEnemies, canSeeEntity, isTileExplored } from './visibility';

function ok(): CommandResult {
  return { ok: true };
}

function fail(reason: string): CommandResult {
  return { ok: false, reason };
}

function ownedUnits(state: GameState, playerId: number, unitIds: number[]): UnitEntity[] {
  const ids = [...new Set(unitIds)].sort((a, b) => a - b);
  return ids
    .map((id) => state.units.find((unit) => unit.id === id))
    .filter((unit): unit is UnitEntity => Boolean(unit && unit.ownerId === playerId));
}

function validOrderPoint(state: GameState, point: Point): string | undefined {
  const rounded = { x: Math.round(point.x), y: Math.round(point.y) };
  if (!inBounds(state.map, rounded.x, rounded.y)) return 'The order destination is outside the map.';
  return undefined;
}

export function issueCommand(state: GameState, registry: RulesRegistry, command: GameCommand): CommandResult {
  if (state.status !== 'playing') return fail('The match has ended.');
  const player = state.players[command.playerId];
  if (!player) return fail('Unknown player.');
  if (player.eliminated) return fail('Eliminated players cannot issue commands.');

  switch (command.type) {
    case 'move':
    case 'attackMove':
    case 'patrol': {
      const units = ownedUnits(state, command.playerId, command.unitIds);
      if (units.length === 0) return fail('Select at least one of your own units.');
      const pointError = validOrderPoint(state, command.point);
      if (pointError) return fail(pointError);
      const destinations = formationDestinations(command.point, units.length);
      units.forEach((unit, index) => {
        assignOrder(state, unit, makeOrder(state, command.type, destinations[index]), command.queued);
      });
      return ok();
    }
    case 'attack': {
      const units = ownedUnits(state, command.playerId, command.unitIds);
      const target = getEntity(state, command.targetId);
      if (units.length === 0) return fail('Select at least one of your own units.');
      if (!target) return fail('The attack target no longer exists.');
      if (!areEnemies(state, command.playerId, target.ownerId)) return fail('That target is friendly.');
      if (!canSeeEntity(state, command.playerId, target)) return fail('The target is not currently visible. Move to its last seen position instead.');
      const capable = units.filter((unit) => {
        const weapon = registry.getUnit(unit.typeId)?.weapon;
        return weapon && weaponCanTarget(state, registry, weapon, target);
      });
      if (capable.length === 0) return fail('The selected units cannot attack this target type.');
      const targetPoint = target.kind === 'building' ? buildingCenter(target) : target;
      const destinations = formationDestinations(targetPoint, units.length);
      units.forEach((unit, index) => {
        if (capable.includes(unit)) {
          // Keep a last-seen point from the moment the order is issued, also
          // when this attack is queued and activates after vision is lost.
          assignOrder(state, unit, makeOrder(state, 'attack', targetPoint, target.id), command.queued);
        } else assignOrder(state, unit, makeOrder(state, 'move', destinations[index]), command.queued);
      });
      return ok();
    }
    case 'stop': {
      const units = ownedUnits(state, command.playerId, command.unitIds);
      if (units.length === 0) return fail('Select at least one of your own units.');
      for (const unit of units) clearOrders(unit);
      return ok();
    }
    case 'hold': {
      const units = ownedUnits(state, command.playerId, command.unitIds);
      if (units.length === 0) return fail('Select at least one of your own units.');
      for (const unit of units) assignOrder(state, unit, makeOrder(state, 'hold', unit), command.queued);
      return ok();
    }
    case 'harvest': {
      const units = ownedUnits(state, command.playerId, command.unitIds);
      const carts = units.filter((unit) => registry.getUnit(unit.typeId)?.canHarvest);
      if (carts.length === 0) return fail('Select at least one of your own Gold Carts.');
      if (command.veinId !== undefined) {
        const vein = state.map.goldVeins.find((candidate) => candidate.id === command.veinId);
        if (!vein || !isTileExplored(state, command.playerId, vein)) return fail('That gold vein is not explored.');
        if (vein.amount <= 0) return fail('That gold vein is depleted. Choose another vein.');
      }
      if (command.yardId !== undefined) {
        const yard = getBuilding(state, command.yardId);
        if (!yard || yard.ownerId !== command.playerId) return fail('Choose one of your own Gold Yards.');
      }
      for (const cart of carts) {
        const result = assignHarvest(state, registry, cart, command.veinId, command.yardId, command.queued);
        if (!result.ok) return result;
      }
      return ok();
    }
    case 'setRally': {
      const building = getBuilding(state, command.buildingId);
      if (!building || building.ownerId !== command.playerId) return fail('Select one of your own buildings.');
      const pointError = validOrderPoint(state, command.point);
      if (pointError) return fail(pointError);
      building.rallyPoint = { ...command.point };
      return ok();
    }
    case 'trainUnit':
      return trainUnit(state, registry, command.playerId, command.buildingId, command.unitTypeId);
    case 'cancelProduction':
      return cancelProduction(state, registry, command.playerId, command.buildingId, command.orderId);
    case 'enqueueBuilding':
      return enqueueBuilding(state, registry, command.playerId, command.buildingTypeId);
    case 'cancelBuilding':
      return cancelBuilding(state, registry, command.playerId, command.orderId);
    case 'placeBuilding':
      return placeBuilding(state, registry, command.playerId, command.orderId, command.point);
    case 'constructPassage':
      if (command.points.length > 128) return fail('A single wall drag is limited to 128 segments.');
      return constructPassage(state, registry, command.playerId, command.buildingTypeId, command.points);
    case 'repair':
      return toggleRepair(state, registry, command.playerId, command.buildingId);
    default:
      return fail('Unsupported command.');
  }
}
