/**
 * Tooltip composition and counter-reference resolution.
 *
 * Tooltips are generated from the data definitions so they always show at
 * least price, quantity, role and the main counters, plus the flavor text.
 */

import { BALANCE } from './balance';
import { BUILDINGS } from './buildings';
import { getEffectiveSightTiles, getEffectiveTrainingTicks } from './factions';
import { UNITS } from './units';
import type {
  BuildingDefinition,
  BuildingRole,
  CounterRef,
  DefinitionId,
  UnitClass,
  UnitDefinition,
} from './types';
import {
  ARMOR_CLASS_LABELS,
  BUILDING_ROLE_LABELS,
  TARGET_ROLE_LABELS,
  UNIT_CLASS_LABELS,
} from './types';

const ROLE_PREFIX = 'role:';
const CLASS_PREFIX = 'class:';

function isRoleRef(ref: CounterRef): ref is `role:${BuildingRole}` {
  return ref.startsWith(ROLE_PREFIX);
}

function isClassRef(ref: CounterRef): ref is `class:${UnitClass}` {
  return ref.startsWith(CLASS_PREFIX);
}

/**
 * Resolves counter refs to the exact definition ids they target.
 * `role:` refs expand to every building with that role, `class:` refs to
 * every unit with that class, plain ids to themselves.
 */
export function resolveCounterRefs(refs: readonly CounterRef[]): DefinitionId[] {
  const resolved = new Set<DefinitionId>();
  for (const ref of refs) {
    if (isRoleRef(ref)) {
      const role = ref.slice(ROLE_PREFIX.length) as BuildingRole;
      for (const building of Object.values(BUILDINGS)) {
        if (building.role === role) {
          resolved.add(building.id);
        }
      }
    } else if (isClassRef(ref)) {
      const unitClass = ref.slice(CLASS_PREFIX.length) as UnitClass;
      for (const unit of Object.values(UNITS)) {
        if (unit.unitClass === unitClass) {
          resolved.add(unit.id);
        }
      }
    } else {
      resolved.add(ref);
    }
  }
  return [...resolved];
}

/** Formats a single counter ref as an English display name. */
export function formatCounterRef(ref: CounterRef): string {
  if (isRoleRef(ref)) {
    const role = ref.slice(ROLE_PREFIX.length) as BuildingRole;
    return BUILDING_ROLE_LABELS[role] ?? ref;
  }
  if (isClassRef(ref)) {
    const unitClass = ref.slice(CLASS_PREFIX.length) as UnitClass;
    return UNIT_CLASS_LABELS[unitClass] ?? ref;
  }
  if (ref in UNITS) {
    return UNITS[ref as keyof typeof UNITS].name;
  }
  if (ref in BUILDINGS) {
    return BUILDINGS[ref as keyof typeof BUILDINGS].name;
  }
  return ref;
}

/** Formats a counter list as a comma-separated English display string. */
export function formatCounterList(refs: readonly CounterRef[]): string {
  if (refs.length === 0) {
    return 'None';
  }
  return refs.map(formatCounterRef).join(', ');
}

function formatTicks(ticks: number): string {
  const seconds = ticks / BALANCE.ticksPerSecond;
  return `${ticks} ticks (${seconds.toFixed(1)}s)`;
}

/**
 * Builds the full English tooltip for a unit: price, quantity, population,
 * role, combat stats, effective training time and sight, counters and flavor.
 */
export function getUnitTooltip(definition: UnitDefinition): string {
  const lines: string[] = [];
  const quantity =
    definition.memberCount > 1
      ? `${definition.memberCount} soldiers per order`
      : '1 individual per order';
  lines.push(
    `${definition.name} — ${definition.price} gold, ${quantity}, ${definition.populationCost} population`,
  );
  lines.push(
    `Role: ${definition.roleDescription} (${TARGET_ROLE_LABELS[definition.targetRole]}, ${ARMOR_CLASS_LABELS[definition.armorClass]})`,
  );
  lines.push(
    `Defense: ${ARMOR_CLASS_LABELS[definition.armorClass]}, ${definition.health} HP; speed ${definition.speedTilesPerSecond} tiles/s; sight ${getEffectiveSightTiles(definition)} tiles`,
  );
  if (definition.weapon) {
    const weapon = definition.weapon;
    lines.push(
      `Attack ${weapon.damage} per ${formatTicks(weapon.cooldownTicks)}, range ${weapon.rangeTiles} tiles` +
        (weapon.minRangeTiles > 0 ? ` (min ${weapon.minRangeTiles})` : '') +
        (weapon.setupTicks > 0 ? `, setup ${formatTicks(weapon.setupTicks)}` : '') +
        (weapon.canFireWhileMoving ? ', can fire while moving' : ''),
    );
  } else {
    lines.push('No weapon.');
  }
  if (definition.weapon?.storageRaidAmount) {
    lines.push(`Storage raid: steals up to ${definition.weapon.storageRaidAmount} gold per attack from an active enemy storage building.`);
  }
  lines.push(`Training: ${formatTicks(getEffectiveTrainingTicks(definition))}`);
  lines.push(`Strong against: ${formatCounterList(definition.strongAgainst)}`);
  lines.push(`Weak against: ${formatCounterList(definition.weakAgainst)}`);
  lines.push(definition.tooltip);
  return lines.join('\n');
}

/**
 * Builds the full English tooltip for a building: price, role, health,
 * requirements, production roster, counters and flavor.
 */
export function getBuildingTooltip(definition: BuildingDefinition): string {
  const lines: string[] = [];
  lines.push(
    `${definition.name} — ${definition.price} gold, ${BUILDING_ROLE_LABELS[definition.role]}`,
  );
  lines.push(
    `Health ${definition.health}, sight ${getEffectiveSightTiles(definition)} tiles, footprint ${definition.footprint.width}x${definition.footprint.height}`,
  );
  if (definition.buildRadiusTiles > 0) {
    lines.push(`Grants build radius of ${definition.buildRadiusTiles} tiles.`);
  }
  if (definition.populationBonus > 0) {
    lines.push(`Army capacity: +${definition.populationBonus} places while active.`);
  }
  if (definition.storageCapacity > 0) {
    lines.push(`Stored gold capacity: +${definition.storageCapacity}. Enemy scouts can raid this reserve.`);
  }
  if (definition.requiresRoles.length > 0) {
    lines.push(
      `Requires: ${definition.requiresRoles.map((role) => BUILDING_ROLE_LABELS[role]).join(', ')}`,
    );
  }
  if (definition.produces.length > 0) {
    lines.push(
      `Produces: ${definition.produces.map((id) => UNITS[id].name).join(', ')}`,
    );
  }
  if (definition.includedHarvesters > 0) {
    lines.push(`Includes ${definition.includedHarvesters} free Gold Cart.`);
  }
  if (definition.weapon) {
    lines.push(
      `Defense: ${definition.weapon.damage} damage per ${formatTicks(definition.weapon.cooldownTicks)}, range ${definition.weapon.rangeTiles} tiles`,
    );
  }
  lines.push(`Strong against: ${formatCounterList(definition.strongAgainst)}`);
  lines.push(`Weak against: ${formatCounterList(definition.weakAgainst)}`);
  lines.push(definition.tooltip);
  return lines.join('\n');
}
