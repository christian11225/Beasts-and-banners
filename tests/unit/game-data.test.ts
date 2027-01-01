/**
 * Behavioral tests for the game-data module: balance constants, factions and
 * bonuses, every unit and building definition (names, costs, member counts,
 * requirements, counters), and the three symmetric maps (sizes, fair mirrored
 * starts, finite gold, connectivity and alternative routes).
 */

import { describe, expect, it } from 'vitest';

import { BALANCE, getDamageTypeMultiplier, getRepairGoldCost } from '../../src/game-data/balance';
import { BUILDINGS, getBuildingByRole, getBuildingsForFaction, getUnitsProducedBy } from '../../src/game-data/buildings';
import {
  FACTIONS,
  getEffectiveSightTiles,
  getEffectiveTrainingTicks,
  getRepairHpPerTick,
  getRepairSpeedMultiplier,
  getTrainingTimeMultiplier,
} from '../../src/game-data/factions';
import {
  MAPS,
  TERRAIN_PROPERTIES,
  applySymmetry,
  blocksSightTerrain,
  buildMapDefinition,
  createGameMap,
  getMapDefinition,
  getMapIds,
  getMapsBySize,
  getRemainingGold,
  getStartSlot,
  getTotalGoldAmount,
  isBuildableTerrain,
  isWalkableTerrain,
  listMapDefinitions,
} from '../../src/game-data/maps';
import {
  formatCounterRef,
  getBuildingTooltip,
  getUnitTooltip,
  resolveCounterRefs,
} from '../../src/game-data/tooltips';
import type {
  BuildingDefinition,
  BuildingRole,
  CounterRef,
  DefinitionId,
  MapDefinition,
  TerrainType,
  UnitDefinition,
} from '../../src/game-data/types';
import { AI_DIFFICULTIES, FACTION_IDS, MAP_IDS } from '../../src/game-data/types';
import {
  UNITS,
  getDefenseMultiplier,
  getUnitDefinition,
  getUnitIds,
  getUnitsForFaction,
  isRegularCompany,
} from '../../src/game-data/units';

// ---------------------------------------------------------------------------
// Helpers.
// ---------------------------------------------------------------------------

const ALL_UNITS = Object.values(UNITS);
const ALL_BUILDINGS = Object.values(BUILDINGS);
const ALL_DEFINITIONS: (UnitDefinition | BuildingDefinition)[] = [...ALL_UNITS, ...ALL_BUILDINGS];

function distance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/** Breadth-first search over walkable terrain. Returns the visited grid. */
function bfs(
  definition: MapDefinition,
  startX: number,
  startY: number,
  terrainOverride?: (readonly (readonly TerrainType[])[]),
): boolean[][] {
  const terrain = terrainOverride ?? definition.terrain;
  const visited = Array.from({ length: definition.height }, () =>
    Array<boolean>(definition.width).fill(false),
  );
  const queue: [number, number][] = [[startX, startY]];
  visited[startY][startX] = true;
  while (queue.length > 0) {
    const [x, y] = queue.shift() as [number, number];
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= definition.width || ny >= definition.height) continue;
      if (visited[ny][nx]) continue;
      if (!isWalkableTerrain(terrain[ny][nx])) continue;
      visited[ny][nx] = true;
      queue.push([nx, ny]);
    }
  }
  return visited;
}

function withTerrainRect(
  definition: MapDefinition,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  terrain: TerrainType,
): TerrainType[][] {
  const copy = definition.terrain.map((row) => [...row]);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      copy[y][x] = terrain;
    }
  }
  return copy;
}

function nearestVeinDistance(
  definition: MapDefinition,
  startX: number,
  startY: number,
  contested: boolean,
): number {
  const veins = definition.goldVeins.filter((vein) => vein.contested === contested);
  return Math.min(...veins.map((vein) => distance(startX, startY, vein.x, vein.y)));
}

// ---------------------------------------------------------------------------
// Balance constants.
// ---------------------------------------------------------------------------

describe('BALANCE constants', () => {
  it('defines the core match rules from the design prompt', () => {
    expect(BALANCE.ticksPerSecond).toBe(20);
    expect(BALANCE.startingGold).toBe(700);
    expect(BALANCE.populationCap).toBe(10);
    expect(BALANCE.maxPopulationCap).toBe(30);
    expect(BALANCE.housingPopulationBonus).toBe(5);
    expect(BALANCE.liquidGoldCapacity).toBe(1500);
    expect(BALANCE.storageCapacityPerBuilding).toBe(1500);
    expect(BALANCE.companySize).toBe(10);
    expect(BALANCE.refundRates.notStarted).toBe(1);
    expect(BALANCE.refundRates.inProgress).toBe(0.75);
    expect(BALANCE.goldCart.replacementPrice).toBe(100);
    expect(BALANCE.goldCart.includedWithGoldYard).toBe(1);
    expect(BALANCE.matchTargetMinutes.min).toBe(15);
    expect(BALANCE.matchTargetMinutes.max).toBe(25);
  });

  it('has a complete, positive damage matrix for every damage type and armor class', () => {
    const damageTypes = ['melee', 'piercing', 'ranged', 'siege'] as const;
    const armorClasses = ['unarmored', 'light', 'heavy', 'structure'] as const;
    for (const damageType of damageTypes) {
      for (const armorClass of armorClasses) {
        const multiplier = getDamageTypeMultiplier(damageType, armorClass);
        expect(multiplier).toBeGreaterThan(0);
        expect(Number.isFinite(multiplier)).toBe(true);
      }
    }
    // Arrows are weak against heavy armor and structures; siege breaks structures.
    expect(getDamageTypeMultiplier('ranged', 'heavy')).toBeLessThan(1);
    expect(getDamageTypeMultiplier('ranged', 'structure')).toBeLessThan(1);
    expect(getDamageTypeMultiplier('siege', 'structure')).toBeGreaterThan(1);
    expect(getDamageTypeMultiplier('piercing', 'heavy')).toBeGreaterThan(1);
  });

  it('charges the same repair gold per hit point for every faction', () => {
    expect(getRepairGoldCost(100)).toBeCloseTo(100 * BALANCE.repair.goldPerHp);
    expect(getRepairGoldCost(0)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Factions and bonuses.
// ---------------------------------------------------------------------------

describe('factions', () => {
  it('defines exactly the three prompt factions with English names', () => {
    expect(FACTION_IDS).toEqual(['humans', 'orcs', 'elves']);
    expect(FACTIONS.humans.name).toBe('The Ironbound Crown');
    expect(FACTIONS.orcs.name).toBe('The Ashvein Clans');
    expect(FACTIONS.elves.name).toBe('The Thornveil Enclave');
    for (const faction of Object.values(FACTIONS)) {
      expect(faction.playstyle.length).toBeGreaterThan(0);
      expect(faction.bonusDescription.length).toBeGreaterThan(0);
    }
  });

  it('defines the AI difficulty presets', () => {
    expect(AI_DIFFICULTIES).toEqual(['easy', 'normal', 'hard']);
  });

  it('applies the orc training bonus only to basic infantry and the Wolf Scout', () => {
    expect(getTrainingTimeMultiplier('orcs', 'axe-mob')).toBe(0.85);
    expect(getTrainingTimeMultiplier('orcs', 'hook-spears')).toBe(0.85);
    expect(getTrainingTimeMultiplier('orcs', 'ash-slingers')).toBe(0.85);
    expect(getTrainingTimeMultiplier('orcs', 'wolf-scout')).toBe(0.85);
    // No discount on price, and no bonus for other units or factions.
    expect(getTrainingTimeMultiplier('orcs', 'boar-riders')).toBe(1);
    expect(getTrainingTimeMultiplier('orcs', 'stone-golem')).toBe(1);
    expect(getTrainingTimeMultiplier('humans', 'axe-mob')).toBe(1);
    expect(getEffectiveTrainingTicks(getUnitDefinition('axe-mob'))).toBe(
      Math.round(160 * 0.85),
    );
    expect(getEffectiveTrainingTicks(getUnitDefinition('wolf-scout'))).toBe(
      Math.round(100 * 0.85),
    );
    expect(getUnitDefinition('axe-mob').price).toBe(105);
  });

  it('applies the human repair bonus to towers and gates, not to the Keep', () => {
    const arrowTower = getBuildingByRole('humans', 'lightTower');
    const boltTower = getBuildingByRole('humans', 'heavyTower');
    const ironGate = getBuildingByRole('humans', 'gate');
    const keep = getBuildingByRole('humans', 'main');
    const barracks = getBuildingByRole('humans', 'basicProduction');
    expect(getRepairSpeedMultiplier(arrowTower)).toBe(1.25);
    expect(getRepairSpeedMultiplier(boltTower)).toBe(1.25);
    expect(getRepairSpeedMultiplier(ironGate)).toBe(1.25);
    expect(getRepairSpeedMultiplier(keep)).toBe(1);
    expect(getRepairSpeedMultiplier(barracks)).toBe(1);
    expect(getRepairHpPerTick(arrowTower)).toBeCloseTo(BALANCE.repair.baseHpPerTick * 1.25);
    expect(getRepairHpPerTick(keep)).toBe(BALANCE.repair.baseHpPerTick);
    // Other factions get no repair bonus.
    expect(getRepairSpeedMultiplier(getBuildingByRole('orcs', 'lightTower'))).toBe(1);
    expect(getRepairSpeedMultiplier(getBuildingByRole('elves', 'gate'))).toBe(1);
  });

  it('applies the elven sight bonus to Glade Scouts and Watchposts only', () => {
    const gladeScout = getUnitDefinition('glade-scout');
    const watchpost = getBuildingByRole('elves', 'expansion');
    const longbow = getUnitDefinition('longbow-company');
    const thornTower = getBuildingByRole('elves', 'lightTower');
    expect(getEffectiveSightTiles(gladeScout)).toBeCloseTo(gladeScout.sightTiles * 1.2);
    expect(getEffectiveSightTiles(watchpost)).toBeCloseTo(watchpost.sightTiles * 1.2);
    expect(getEffectiveSightTiles(longbow)).toBe(longbow.sightTiles);
    expect(getEffectiveSightTiles(thornTower)).toBe(thornTower.sightTiles);
    // Non-elven units are unaffected.
    expect(getEffectiveSightTiles(getUnitDefinition('scout-rider'))).toBe(
      getUnitDefinition('scout-rider').sightTiles,
    );
  });
});

// ---------------------------------------------------------------------------
// Units.
// ---------------------------------------------------------------------------

describe('unit definitions', () => {
  it('defines all 27 units: 8 combat units plus a Gold Cart variant per faction', () => {
    expect(ALL_UNITS).toHaveLength(27);
    for (const faction of FACTION_IDS) {
      expect(getUnitsForFaction(faction)).toHaveLength(9);
    }
    expect(getUnitIds()).toHaveLength(27);
    expect(getUnitIds('humans')).toHaveLength(9);
  });

  it('uses the exact English names from the design prompt', () => {
    const expectedNames: Record<string, string> = {
      shieldguard: 'Shieldguard',
      'royal-pikemen': 'Royal Pikemen',
      'crossbow-company': 'Crossbow Company',
      'iron-knights': 'Iron Knights',
      'scout-rider': 'Scout Rider',
      'siege-ram': 'Siege Ram',
      'field-trebuchet': 'Field Trebuchet',
      'firepot-company': 'Firepot Company',
      'axe-mob': 'Axe Mob',
      'hook-spears': 'Hook Spears',
      'ash-slingers': 'Ash Slingers',
      'boar-riders': 'Boar Riders',
      'wolf-scout': 'Wolf Scout',
      'stone-golem': 'Stone Golem',
      'ironjaw-ram': 'Ironjaw Ram',
      'marrow-ogre': 'Marrow Ogre',
      'grove-blades': 'Grove Blades',
      'thorn-wardens': 'Thorn Wardens',
      'longbow-company': 'Longbow Company',
      'stag-riders': 'Stag Riders',
      'glade-scout': 'Glade Scout',
      'war-elephant': 'War Elephant',
      'thorn-ballista': 'Thorn Ballista',
      'briar-colossus': 'Briar Colossus',
    };
    for (const [id, name] of Object.entries(expectedNames)) {
      expect(getUnitDefinition(id as keyof typeof UNITS).name).toBe(name);
    }
  });

  it('uses the exact gold prices from the design prompt', () => {
    const expectedPrices: Record<string, number> = {
      shieldguard: 130,
      'royal-pikemen': 120,
      'crossbow-company': 150,
      'iron-knights': 260,
      'scout-rider': 70,
      'siege-ram': 210,
      'field-trebuchet': 320,
      'firepot-company': 170,
      'axe-mob': 105,
      'hook-spears': 120,
      'ash-slingers': 125,
      'boar-riders': 205,
      'wolf-scout': 65,
      'stone-golem': 330,
      'ironjaw-ram': 230,
      'marrow-ogre': 240,
      'grove-blades': 115,
      'thorn-wardens': 135,
      'longbow-company': 165,
      'stag-riders': 215,
      'glade-scout': 75,
      'war-elephant': 350,
      'thorn-ballista': 260,
      'briar-colossus': 310,
    };
    for (const [id, price] of Object.entries(expectedPrices)) {
      expect(getUnitDefinition(id as keyof typeof UNITS).price).toBe(price);
    }
  });

  it('fields 10 members for every regular company and 1 for individual units', () => {
    const companies = [
      'shieldguard',
      'royal-pikemen',
      'crossbow-company',
      'firepot-company',
      'iron-knights',
      'axe-mob',
      'hook-spears',
      'ash-slingers',
      'boar-riders',
      'grove-blades',
      'thorn-wardens',
      'longbow-company',
      'stag-riders',
    ];
    const individuals = [
      'scout-rider',
      'siege-ram',
      'field-trebuchet',
      'wolf-scout',
      'stone-golem',
      'ironjaw-ram',
      'marrow-ogre',
      'glade-scout',
      'war-elephant',
      'thorn-ballista',
      'briar-colossus',
      'gold-cart',
      'spoils-cart',
      'gold-wain',
    ];
    for (const id of companies) {
      const definition = getUnitDefinition(id as keyof typeof UNITS);
      expect(definition.memberCount, id).toBe(10);
      expect(isRegularCompany(definition), id).toBe(true);
    }
    for (const id of individuals) {
      const definition = getUnitDefinition(id as keyof typeof UNITS);
      expect(definition.memberCount, id).toBe(1);
      expect(isRegularCompany(definition), id).toBe(false);
    }
  });

  it('charges population correctly: 1 standard, 2 for large beasts, 0 for carts', () => {
    const largeBeasts = new Set(['stone-golem', 'war-elephant', 'marrow-ogre', 'briar-colossus']);
    for (const definition of ALL_UNITS) {
      if (definition.isHarvester) {
        expect(definition.populationCost, definition.id).toBe(0);
      } else if (largeBeasts.has(definition.id)) {
        expect(definition.populationCost, definition.id).toBe(2);
      } else {
        expect(definition.populationCost, definition.id).toBe(1);
      }
    }
  });

  it('has sane positive stats for every unit', () => {
    for (const definition of ALL_UNITS) {
      expect(definition.price, definition.id).toBeGreaterThan(0);
      expect(definition.trainingTicks, definition.id).toBeGreaterThan(0);
      expect(definition.health, definition.id).toBeGreaterThan(0);
      expect(definition.speedTilesPerSecond, definition.id).toBeGreaterThan(0);
      expect(definition.sightTiles, definition.id).toBeGreaterThan(0);
      expect(definition.tooltip.length, definition.id).toBeGreaterThan(0);
      expect(definition.roleDescription.length, definition.id).toBeGreaterThan(0);
      if (definition.weapon) {
        expect(definition.weapon.damage, definition.id).toBeGreaterThan(0);
        expect(definition.weapon.cooldownTicks, definition.id).toBeGreaterThan(0);
        expect(definition.weapon.rangeTiles, definition.id).toBeGreaterThan(0);
        expect(definition.weapon.canAttack.length, definition.id).toBeGreaterThan(0);
      }
    }
  });

  it('assigns every unit to a producer role that exists in its own faction', () => {
    for (const definition of ALL_UNITS) {
      const producer = getBuildingByRole(definition.faction, definition.producedBy);
      expect(producer.faction).toBe(definition.faction);
      expect(producer.produces).toContain(definition.id);
      expect(definition.requiresRoles).toContain(definition.producedBy);
      // The producer's own requirement chain must bottom out at the main building.
      let current: BuildingDefinition = producer;
      const seen = new Set<string>();
      while (current.requiresRoles.length > 0) {
        expect(seen.has(current.id)).toBe(false);
        seen.add(current.id);
        current = getBuildingByRole(definition.faction, current.requiresRoles[0]);
      }
      expect(current.role).toBe('main');
    }
  });

  it('gives the three Gold Cart variants identical economy with different names', () => {
    const carts = ['gold-cart', 'spoils-cart', 'gold-wain'].map((id) =>
      getUnitDefinition(id as keyof typeof UNITS),
    );
    expect(new Set(carts.map((cart) => cart.name)).size).toBe(3);
    expect(new Set(carts.map((cart) => cart.faction)).size).toBe(3);
    const economyKeys = [
      'price',
      'trainingTicks',
      'health',
      'speedTilesPerSecond',
      'sightTiles',
      'populationCost',
      'memberCount',
      'cargoCapacity',
    ] as const;
    for (const key of economyKeys) {
      expect(carts[0][key], key).toBe(carts[1][key]);
      expect(carts[1][key], key).toBe(carts[2][key]);
    }
    for (const cart of carts) {
      expect(cart.isHarvester).toBe(true);
      expect(cart.weapon).toBeNull();
      expect(cart.populationCost).toBe(0);
      expect(cart.price).toBe(BALANCE.goldCart.replacementPrice);
      expect(cart.cargoCapacity).toBe(BALANCE.goldCart.cargoCapacity);
      expect(cart.producedBy).toBe('goldDropOff');
    }
  });

  it('encodes the prompt counter matrix in weapon data', () => {
    // Spear companies get a double bonus against cavalry and beasts.
    for (const id of ['royal-pikemen', 'hook-spears', 'thorn-wardens'] as const) {
      const weapon = getUnitDefinition(id).weapon;
      expect(weapon?.bonusVs.heavyCavalry).toBe(2);
      expect(weapon?.bonusVs.lightCavalry).toBe(2);
      expect(weapon?.bonusVs.beast).toBe(2);
    }
    // Rams can only attack structures, never mobile units.
    for (const id of ['siege-ram', 'ironjaw-ram'] as const) {
      const weapon = getUnitDefinition(id).weapon;
      expect(weapon?.canAttack.every((role) => ['structure', 'wall', 'gate'].includes(role))).toBe(
        true,
      );
    }
    // The Ironjaw Ram demolishes gates faster than the Stone Golem.
    const ironjaw = getUnitDefinition('ironjaw-ram').weapon;
    const golem = getUnitDefinition('stone-golem').weapon;
    expect(ironjaw?.bonusVs.gate).toBeGreaterThan(golem?.bonusVs.gate ?? 0);
    // The Field Trebuchet has the longest range, a minimum range and setup time.
    const trebuchet = getUnitDefinition('field-trebuchet').weapon;
    expect(trebuchet?.rangeTiles).toBe(12);
    expect(trebuchet?.minRangeTiles).toBeGreaterThan(0);
    expect(trebuchet?.setupTicks).toBeGreaterThan(0);
    expect(trebuchet?.canFireWhileMoving).toBe(false);
    for (const definition of ALL_UNITS) {
      if (definition.weapon && definition.id !== 'field-trebuchet') {
        expect(definition.weapon.rangeTiles).toBeLessThanOrEqual(12);
      }
    }
    // Longbow outranges crossbows, which outrange slingers.
    expect(getUnitDefinition('longbow-company').weapon?.rangeTiles).toBeGreaterThan(
      getUnitDefinition('crossbow-company').weapon?.rangeTiles ?? 0,
    );
    expect(getUnitDefinition('crossbow-company').weapon?.rangeTiles).toBeGreaterThan(
      getUnitDefinition('ash-slingers').weapon?.rangeTiles ?? 0,
    );
    // The War Elephant fires while moving; the Thorn Ballista cannot.
    expect(getUnitDefinition('war-elephant').weapon?.canFireWhileMoving).toBe(true);
    expect(getUnitDefinition('thorn-ballista').weapon?.canFireWhileMoving).toBe(false);
    expect(getUnitDefinition('thorn-ballista').weapon?.setupTicks).toBeGreaterThan(0);
    // The Stone Golem resists normal arrows but not armor-piercing bolts.
    const golemDefinition = getUnitDefinition('stone-golem');
    expect(golemDefinition.incomingDamageMultipliers.ranged).toBeLessThan(1);
    expect(golemDefinition.incomingDamageMultipliers.piercing).toBeGreaterThan(1);
    expect(getDefenseMultiplier(golemDefinition, 'ranged')).toBeLessThan(
      getDefenseMultiplier(golemDefinition, 'piercing'),
    );
    // Longbows are bad against walls.
    expect(getUnitDefinition('longbow-company').weapon?.bonusVs.wall).toBeLessThan(1);
  });

  it('keeps strongAgainst/weakAgainst exactly symmetrical across all definitions', () => {
    const weakSets = new Map<DefinitionId, Set<DefinitionId>>();
    for (const definition of ALL_DEFINITIONS) {
      weakSets.set(definition.id, new Set(resolveCounterRefs(definition.weakAgainst)));
    }
    for (const a of ALL_DEFINITIONS) {
      const strongTargets = new Set(resolveCounterRefs(a.strongAgainst));
      for (const b of ALL_DEFINITIONS) {
        if (a.id === b.id) continue;
        const bIsStrongTarget = strongTargets.has(b.id);
        const aIsWeakTarget = weakSets.get(b.id)?.has(a.id) ?? false;
        expect(
          bIsStrongTarget,
          `${a.id} lists ${b.id} as strong target but ${b.id} does not list ${a.id} as weak`,
        ).toBe(aIsWeakTarget);
      }
    }
  });

  it('resolves every counter ref to at least one real definition', () => {
    for (const definition of ALL_DEFINITIONS) {
      for (const ref of [...definition.strongAgainst, ...definition.weakAgainst]) {
        expect(resolveCounterRefs([ref]).length, `${definition.id} -> ${ref}`).toBeGreaterThan(0);
        expect(formatCounterRef(ref).length).toBeGreaterThan(0);
      }
    }
  });

  it('spot-checks the prompt matchups in both directions', () => {
    const strong = (id: keyof typeof UNITS) => new Set(resolveCounterRefs(UNITS[id].strongAgainst));
    const weak = (id: keyof typeof UNITS) => new Set(resolveCounterRefs(UNITS[id].weakAgainst));
    // Pikemen stop Iron Knights; Iron Knights raid shooters and carts.
    expect(strong('royal-pikemen').has('iron-knights')).toBe(true);
    expect(weak('iron-knights').has('royal-pikemen')).toBe(true);
    expect(strong('iron-knights').has('crossbow-company')).toBe(true);
    expect(strong('iron-knights').has('gold-cart')).toBe(true);
    // Boar Riders avoid pikes and towers.
    expect(weak('boar-riders').has('hook-spears')).toBe(true);
    expect(weak('boar-riders').has('arrow-tower')).toBe(true);
    expect(weak('boar-riders').has('spike-tower')).toBe(true);
    expect(weak('boar-riders').has('thorn-tower')).toBe(true);
    // The War Elephant fears pikes, heavy towers and siege projectiles.
    expect(weak('war-elephant').has('thorn-wardens')).toBe(true);
    expect(weak('war-elephant').has('greatbow-tower')).toBe(true);
    expect(weak('war-elephant').has('field-trebuchet')).toBe(true);
    expect(weak('war-elephant').has('thorn-ballista')).toBe(true);
    // The Stone Golem fears armor-piercing shooters and heavy projectiles.
    expect(weak('stone-golem').has('crossbow-company')).toBe(true);
    expect(weak('stone-golem').has('field-trebuchet')).toBe(true);
    // Rams are the answer to walls and gates.
    expect(strong('siege-ram').has('stone-wall')).toBe(true);
    expect(strong('siege-ram').has('iron-gate')).toBe(true);
    expect(strong('ironjaw-ram').has('timber-wall')).toBe(true);
    expect(strong('ironjaw-ram').has('thorn-gate')).toBe(true);
  });

  it('generates tooltips with price, quantity, role and main counters', () => {
    for (const definition of ALL_UNITS) {
      const tooltip = getUnitTooltip(definition);
      expect(tooltip).toContain(String(definition.price));
      expect(tooltip).toContain(String(definition.memberCount));
      expect(tooltip).toContain(definition.roleDescription);
      expect(tooltip).toContain('Strong against:');
      expect(tooltip).toContain('Weak against:');
      if (definition.strongAgainst.length > 0) {
        expect(tooltip).toContain(formatCounterRef(definition.strongAgainst[0]));
      }
    }
    const shieldguardTooltip = getUnitTooltip(getUnitDefinition('shieldguard'));
    expect(shieldguardTooltip).toContain('130');
    expect(shieldguardTooltip).toContain('10 soldiers');
    expect(shieldguardTooltip).toContain('Axe Mob');
  });
});

// ---------------------------------------------------------------------------
// Buildings.
// ---------------------------------------------------------------------------

describe('building definitions', () => {
  it('defines all 36 buildings: twelve shared roles times three factions', () => {
    expect(ALL_BUILDINGS).toHaveLength(36);
    for (const faction of FACTION_IDS) {
      expect(getBuildingsForFaction(faction)).toHaveLength(12);
    }
  });

  it('uses the exact English names from the design prompt', () => {
    const expected: Record<string, [string, string]> = {
      humans: ['Keep', 'Gold Yard'],
      orcs: ['Warhold', 'Spoils Yard'],
      elves: ['Highgrove', 'Gold Exchange'],
    };
    for (const [faction, [mainName, yardName]] of Object.entries(expected)) {
      expect(getBuildingByRole(faction as keyof typeof FACTIONS, 'main').name).toBe(mainName);
      expect(getBuildingByRole(faction as keyof typeof FACTIONS, 'goldDropOff').name).toBe(yardName);
    }
    expect(getBuildingByRole('humans', 'basicProduction').name).toBe('Barracks');
    expect(getBuildingByRole('orcs', 'basicProduction').name).toBe('War Camp');
    expect(getBuildingByRole('elves', 'basicProduction').name).toBe('Warden Hall');
    expect(getBuildingByRole('humans', 'heavyProduction').name).toBe('Royal Stables');
    expect(getBuildingByRole('orcs', 'heavyProduction').name).toBe('Runeforge');
    expect(getBuildingByRole('elves', 'heavyProduction').name).toBe('Beast Grove');
    expect(getBuildingByRole('humans', 'siegeProduction').name).toBe('Siege Workshop');
    expect(getBuildingByRole('orcs', 'siegeProduction').name).toBe('Scrapworks');
    expect(getBuildingByRole('elves', 'siegeProduction').name).toBe('Thornwright Lodge');
    expect(getBuildingByRole('humans', 'expansion').name).toBe('Base Camp');
    expect(getBuildingByRole('orcs', 'expansion').name).toBe('Raid Camp');
    expect(getBuildingByRole('elves', 'expansion').name).toBe('Grove Camp');
    expect(getBuildingByRole('humans', 'housing').name).toBe('House');
    expect(getBuildingByRole('orcs', 'housing').name).toBe('Bone Hut');
    expect(getBuildingByRole('elves', 'housing').name).toBe('Grove Home');
    expect(getBuildingByRole('humans', 'storage').name).toBe('Treasury');
    expect(getBuildingByRole('orcs', 'storage').name).toBe('Spoils Hoard');
    expect(getBuildingByRole('elves', 'storage').name).toBe('Gold Vault');
    expect(getBuildingByRole('humans', 'lightTower').name).toBe('Arrow Tower');
    expect(getBuildingByRole('orcs', 'lightTower').name).toBe('Spike Tower');
    expect(getBuildingByRole('elves', 'lightTower').name).toBe('Thorn Tower');
    expect(getBuildingByRole('humans', 'heavyTower').name).toBe('Bolt Tower');
    expect(getBuildingByRole('orcs', 'heavyTower').name).toBe('Heavy Bolt Tower');
    expect(getBuildingByRole('elves', 'heavyTower').name).toBe('Greatbow Tower');
    expect(getBuildingByRole('humans', 'wall').name).toBe('Stone Wall');
    expect(getBuildingByRole('orcs', 'wall').name).toBe('Timber Wall');
    expect(getBuildingByRole('elves', 'wall').name).toBe('Living Wall');
  });

  it('uses the exact shared role prices from the design prompt', () => {
    const expectedPrices: Record<string, number> = {
      goldDropOff: 250,
      basicProduction: 180,
      heavyProduction: 300,
      siegeProduction: 320,
      expansion: 300,
      housing: 100,
      storage: 225,
      lightTower: 150,
      heavyTower: 280,
      wall: 20,
      gate: 100,
    };
    for (const faction of FACTION_IDS) {
      for (const [role, price] of Object.entries(expectedPrices)) {
        expect(
          getBuildingByRole(faction, role as BuildingRole).price,
          `${faction} ${role}`,
        ).toBe(price);
      }
      expect(getBuildingByRole(faction, 'main').price).toBe(0);
    }
  });

  it('enforces the requirement chain from the design prompt', () => {
    for (const faction of FACTION_IDS) {
      expect(getBuildingByRole(faction, 'main').requiresRoles).toEqual([]);
      expect(getBuildingByRole(faction, 'goldDropOff').requiresRoles).toEqual(['main']);
      expect(getBuildingByRole(faction, 'basicProduction').requiresRoles).toEqual(['main']);
      expect(getBuildingByRole(faction, 'heavyProduction').requiresRoles).toEqual([
        'basicProduction',
      ]);
      expect(getBuildingByRole(faction, 'siegeProduction').requiresRoles).toEqual([
        'basicProduction',
      ]);
      expect(getBuildingByRole(faction, 'expansion').requiresRoles).toEqual([]);
      expect(getBuildingByRole(faction, 'housing').requiresRoles).toEqual(['main']);
      expect(getBuildingByRole(faction, 'storage').requiresRoles).toEqual(['goldDropOff']);
      expect(getBuildingByRole(faction, 'lightTower').requiresRoles).toEqual(['main']);
      expect(getBuildingByRole(faction, 'heavyTower').requiresRoles).toEqual(['siegeProduction']);
      expect(getBuildingByRole(faction, 'wall').requiresRoles).toEqual(['main']);
      expect(getBuildingByRole(faction, 'gate').requiresRoles).toEqual(['main']);
    }
  });

  it('marks the main building as the non-buildable, non-sellable start building', () => {
    for (const faction of FACTION_IDS) {
      const main = getBuildingByRole(faction, 'main');
      expect(main.health).toBe(3000);
      expect(main.isStartingBuilding).toBe(true);
      expect(main.canBeBuilt).toBe(false);
      expect(main.isSellable).toBe(false);
      expect(main.buildRadiusTiles).toBeGreaterThan(0);
      for (const building of getBuildingsForFaction(faction)) {
        if (building.role !== 'main') {
          expect(building.isStartingBuilding).toBe(false);
          expect(building.canBeBuilt).toBe(true);
        }
      }
    }
  });

  it('gives every Gold Yard one included cart and the faction cart in its roster', () => {
    for (const faction of FACTION_IDS) {
      const yard = getBuildingByRole(faction, 'goldDropOff');
      expect(yard.includedHarvesters).toBe(BALANCE.goldCart.includedWithGoldYard);
      const produced = getUnitsProducedBy(yard.id);
      expect(produced).toHaveLength(1);
      expect(produced[0].isHarvester).toBe(true);
      expect(produced[0].faction).toBe(faction);
    }
  });

  it('assigns the correct production rosters per faction', () => {
    expect(getUnitsProducedBy(getBuildingByRole('humans', 'basicProduction').id).map((u) => u.id)).toEqual([
      'shieldguard',
      'royal-pikemen',
      'crossbow-company',
      'firepot-company',
      'scout-rider',
    ]);
    expect(getUnitsProducedBy(getBuildingByRole('humans', 'heavyProduction').id).map((u) => u.id)).toEqual([
      'iron-knights',
    ]);
    expect(getUnitsProducedBy(getBuildingByRole('humans', 'siegeProduction').id).map((u) => u.id)).toEqual([
      'siege-ram',
      'field-trebuchet',
    ]);
    expect(getUnitsProducedBy(getBuildingByRole('orcs', 'basicProduction').id).map((u) => u.id)).toEqual([
      'axe-mob',
      'hook-spears',
      'ash-slingers',
      'wolf-scout',
    ]);
    expect(getUnitsProducedBy(getBuildingByRole('orcs', 'heavyProduction').id).map((u) => u.id)).toEqual([
      'boar-riders',
      'stone-golem',
      'marrow-ogre',
    ]);
    expect(getUnitsProducedBy(getBuildingByRole('orcs', 'siegeProduction').id).map((u) => u.id)).toEqual([
      'ironjaw-ram',
    ]);
    expect(getUnitsProducedBy(getBuildingByRole('elves', 'basicProduction').id).map((u) => u.id)).toEqual([
      'grove-blades',
      'thorn-wardens',
      'longbow-company',
      'glade-scout',
    ]);
    expect(getUnitsProducedBy(getBuildingByRole('elves', 'heavyProduction').id).map((u) => u.id)).toEqual([
      'stag-riders',
      'war-elephant',
      'briar-colossus',
    ]);
    expect(getUnitsProducedBy(getBuildingByRole('elves', 'siegeProduction').id).map((u) => u.id)).toEqual([
      'thorn-ballista',
    ]);
  });

  it('lets Base Camps be placed outside build range with a smaller radius than the Keep', () => {
    for (const faction of FACTION_IDS) {
      const camp = getBuildingByRole(faction, 'expansion');
      const main = getBuildingByRole(faction, 'main');
      expect(camp.ignoresBuildRange).toBe(true);
      expect(camp.price).toBe(300);
      expect(camp.buildRadiusTiles).toBe(8);
      expect(camp.buildRadiusTiles).toBeLessThan(main.buildRadiusTiles);
      expect(main.ignoresBuildRange).toBe(false);
      for (const building of getBuildingsForFaction(faction)) {
        if (building.role !== 'expansion') expect(building.ignoresBuildRange).toBe(false);
      }
    }
  });

  it('gives towers weapons, the expansion none, and walls/gates short build times', () => {
    for (const faction of FACTION_IDS) {
      expect(getBuildingByRole(faction, 'lightTower').weapon).not.toBeNull();
      expect(getBuildingByRole(faction, 'heavyTower').weapon).not.toBeNull();
      expect(getBuildingByRole(faction, 'expansion').weapon).toBeNull();
      expect(getBuildingByRole(faction, 'expansion').buildRadiusTiles).toBeGreaterThan(0);
      expect(getBuildingByRole(faction, 'wall').buildTicks).toBeLessThanOrEqual(60);
      expect(getBuildingByRole(faction, 'gate').buildTicks).toBeLessThanOrEqual(180);
      expect(getBuildingByRole(faction, 'wall').blocksMovement).toBe(true);
      expect(getBuildingByRole(faction, 'gate').blocksMovement).toBe(true);
      expect(getBuildingByRole(faction, 'wall').targetRole).toBe('wall');
      expect(getBuildingByRole(faction, 'gate').targetRole).toBe('gate');
      // Heavy towers outrange light towers but fire slower.
      const light = getBuildingByRole(faction, 'lightTower').weapon;
      const heavy = getBuildingByRole(faction, 'heavyTower').weapon;
      expect(heavy?.rangeTiles).toBeGreaterThan(light?.rangeTiles ?? 0);
      expect(heavy?.cooldownTicks).toBeGreaterThan(light?.cooldownTicks ?? 0);
    }
  });

  it('has sane positive stats and tooltips for every building', () => {
    for (const definition of ALL_BUILDINGS) {
      expect(definition.health, definition.id).toBeGreaterThan(0);
      expect(definition.sightTiles, definition.id).toBeGreaterThan(0);
      expect(definition.buildTicks, definition.id).toBeGreaterThanOrEqual(0);
      expect(definition.footprint.width, definition.id).toBeGreaterThan(0);
      expect(definition.footprint.height, definition.id).toBeGreaterThan(0);
      expect(definition.tooltip.length, definition.id).toBeGreaterThan(0);
      const tooltip = getBuildingTooltip(definition);
      expect(tooltip).toContain(definition.name);
      expect(tooltip).toContain(String(definition.price));
      expect(tooltip).toContain('Strong against:');
      expect(tooltip).toContain('Weak against:');
    }
  });
});

// ---------------------------------------------------------------------------
// Maps.
// ---------------------------------------------------------------------------

describe('map definitions', () => {
  it('ships the three prompt maps with exact names, sizes and slot counts', () => {
    expect(MAP_IDS).toEqual(['ember-crossing', 'hollowwood-basin', 'the-broken-march']);
    expect(getMapIds()).toEqual([...MAP_IDS]);
    const ember = getMapDefinition('ember-crossing');
    const hollowwood = getMapDefinition('hollowwood-basin');
    const march = getMapDefinition('the-broken-march');
    expect(ember.name).toBe('Ember Crossing');
    expect(hollowwood.name).toBe('Hollowwood Basin');
    expect(march.name).toBe('The Broken March');
    expect([ember.width, ember.height, ember.maxSlots]).toEqual([96, 96, 2]);
    expect([hollowwood.width, hollowwood.height, hollowwood.maxSlots]).toEqual([128, 128, 4]);
    expect([march.width, march.height, march.maxSlots]).toEqual([160, 160, 8]);
    expect(ember.size).toBe('small');
    expect(hollowwood.size).toBe('medium');
    expect(march.size).toBe('large');
    expect(listMapDefinitions().map((map) => map.id)).toEqual([...MAP_IDS]);
    expect(getMapsBySize('small').map((map) => map.id)).toEqual(['ember-crossing']);
    expect(getMapsBySize('medium').map((map) => map.id)).toEqual(['hollowwood-basin']);
    expect(getMapsBySize('large').map((map) => map.id)).toEqual(['the-broken-march']);
    for (const map of listMapDefinitions()) {
      expect(map.description.length).toBeGreaterThan(0);
      expect(map.startSlots).toHaveLength(map.maxSlots);
      expect(map.terrain).toHaveLength(map.height);
      for (const row of map.terrain) {
        expect(row).toHaveLength(map.width);
      }
    }
  });

  it('builds deterministically: repeated builds equal the registry', () => {
    for (const mapId of MAP_IDS) {
      expect(buildMapDefinition(mapId)).toEqual(MAPS[mapId]);
      expect(buildMapDefinition(mapId)).toEqual(buildMapDefinition(mapId));
    }
  });

  it('defines terrain properties for readable routes', () => {
    expect(isWalkableTerrain('grass')).toBe(true);
    expect(isBuildableTerrain('grass')).toBe(true);
    expect(isWalkableTerrain('bridge')).toBe(true);
    expect(isBuildableTerrain('bridge')).toBe(false);
    expect(isWalkableTerrain('water')).toBe(false);
    expect(isWalkableTerrain('forest')).toBe(false);
    expect(isWalkableTerrain('rock')).toBe(false);
    expect(blocksSightTerrain('forest')).toBe(true);
    expect(blocksSightTerrain('rock')).toBe(true);
    expect(blocksSightTerrain('water')).toBe(false);
    expect(TERRAIN_PROPERTIES.grass.walkable).toBe(true);
  });

  it('is invariant under every declared symmetry (terrain, starts, veins)', () => {
    for (const definition of listMapDefinitions()) {
      for (const symmetry of definition.symmetry) {
        // Terrain tiles.
        for (let y = 0; y < definition.height; y += 1) {
          for (let x = 0; x < definition.width; x += 1) {
            const transformed = applySymmetry(definition, x, y, symmetry);
            expect(
              definition.terrain[transformed.y][transformed.x],
              `${definition.id} ${symmetry} at ${x},${y}`,
            ).toBe(definition.terrain[y][x]);
          }
        }
        // Start slots map onto start slots.
        const startKeys = new Set(definition.startSlots.map((slot) => `${slot.x},${slot.y}`));
        for (const slot of definition.startSlots) {
          const transformed = applySymmetry(definition, slot.x, slot.y, symmetry);
          expect(startKeys.has(`${transformed.x},${transformed.y}`)).toBe(true);
        }
        // Gold veins map onto equivalent veins (position, amount, contested).
        for (const vein of definition.goldVeins) {
          const transformed = applySymmetry(definition, vein.x, vein.y, symmetry);
          const mirror = definition.goldVeins.find(
            (candidate) =>
              candidate.x === transformed.x &&
              candidate.y === transformed.y &&
              candidate.amount === vein.amount &&
              candidate.contested === vein.contested,
          );
          expect(mirror, `${definition.id} vein ${vein.id} under ${symmetry}`).toBeDefined();
        }
      }
    }
  });

  it('applies symmetry transforms with correct coordinate math', () => {
    const definition = getMapDefinition('ember-crossing');
    expect(applySymmetry(definition, 8, 32, 'mirrorVertical')).toEqual({ x: 87, y: 32 });
    expect(applySymmetry(definition, 8, 32, 'mirrorHorizontal')).toEqual({ x: 8, y: 63 });
    expect(applySymmetry(definition, 8, 32, 'rotate180')).toEqual({ x: 87, y: 63 });
  });

  it('gives every start a grass tile and a clear 3x3 Keep footprint', () => {
    for (const definition of listMapDefinitions()) {
      for (const slot of definition.startSlots) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const x = slot.x + dx;
            const y = slot.y + dy;
            expect(x).toBeGreaterThanOrEqual(0);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThan(definition.width);
            expect(y).toBeLessThan(definition.height);
            expect(
              definition.terrain[y][x],
              `${definition.id} start ${slot.name} footprint at ${x},${y}`,
            ).toBe('grass');
          }
        }
      }
    }
  });

  it('places all gold veins on walkable tiles with finite positive amounts', () => {
    for (const definition of listMapDefinitions()) {
      for (const vein of definition.goldVeins) {
        expect(Number.isFinite(vein.amount), `${definition.id} ${vein.id}`).toBe(true);
        expect(vein.amount).toBeGreaterThan(0);
        expect(isWalkableTerrain(definition.terrain[vein.y][vein.x])).toBe(true);
      }
      expect(getTotalGoldAmount(definition)).toBeGreaterThan(0);
      expect(Number.isFinite(getTotalGoldAmount(definition))).toBe(true);
      // Every map has both base and contested veins.
      expect(definition.goldVeins.some((vein) => !vein.contested)).toBe(true);
      expect(definition.goldVeins.some((vein) => vein.contested)).toBe(true);
    }
  });

  it('has exact finite gold totals per map', () => {
    expect(getTotalGoldAmount(getMapDefinition('ember-crossing'))).toBe(10800);
    expect(getTotalGoldAmount(getMapDefinition('hollowwood-basin'))).toBe(16800);
    expect(getTotalGoldAmount(getMapDefinition('the-broken-march'))).toBe(32000);
  });

  it('gives all starts comparable fair access to base and contested gold', () => {
    const expectations: Record<string, { baseDistance: number; contestedDistance: number; baseAmount: number }> = {
      'ember-crossing': { baseDistance: 9, contestedDistance: 30, baseAmount: 2400 },
      'hollowwood-basin': {
        baseDistance: 11.313708498984761,
        contestedDistance: 48.083261120685236,
        baseAmount: 2400,
      },
      'the-broken-march': {
        baseDistance: 11.313708498984761,
        contestedDistance: 35.35533905932738,
        baseAmount: 2400,
      },
    };
    for (const definition of listMapDefinitions()) {
      const expected = expectations[definition.id];
      const baseAmounts = new Set(
        definition.goldVeins.filter((vein) => !vein.contested).map((vein) => vein.amount),
      );
      expect(baseAmounts.size).toBe(1);
      expect([...baseAmounts][0]).toBe(expected.baseAmount);
      for (const slot of definition.startSlots) {
        const baseDistance = nearestVeinDistance(definition, slot.x, slot.y, false);
        const contestedDistance = nearestVeinDistance(definition, slot.x, slot.y, true);
        expect(baseDistance, `${definition.id} ${slot.name} base distance`).toBeCloseTo(
          expected.baseDistance,
          9,
        );
        expect(contestedDistance, `${definition.id} ${slot.name} contested distance`).toBeCloseTo(
          expected.contestedDistance,
          9,
        );
        // The home vein is always much closer than any contested vein.
        expect(baseDistance).toBeLessThan(contestedDistance);
      }
    }
  });

  it('connects every start to every other start and every gold vein', () => {
    for (const definition of listMapDefinitions()) {
      for (const slot of definition.startSlots) {
        const visited = bfs(definition, slot.x, slot.y);
        for (const other of definition.startSlots) {
          expect(
            visited[other.y][other.x],
            `${definition.id}: ${slot.name} cannot reach ${other.name}`,
          ).toBe(true);
        }
        for (const vein of definition.goldVeins) {
          expect(
            visited[vein.y][vein.x],
            `${definition.id}: ${slot.name} cannot reach ${vein.id}`,
          ).toBe(true);
        }
      }
    }
  });

  it('offers an alternative route when the main crossing is blocked', () => {
    // Ember Crossing: block the north bridge; the south bridge still connects.
    const ember = getMapDefinition('ember-crossing');
    const emberWest = ember.startSlots[0];
    const emberEast = ember.startSlots[1];
    const emberBlocked = withTerrainRect(ember, 45, 27, 50, 32, 'water');
    const emberVisited = bfs(ember, emberWest.x, emberWest.y, emberBlocked);
    expect(emberVisited[emberEast.y][emberEast.x]).toBe(true);

    // Hollowwood Basin: block the northwest start's east pass; the south pass
    // still reaches the contested basin vein.
    const hollowwood = getMapDefinition('hollowwood-basin');
    const hollowwoodStart = hollowwood.startSlots[0];
    const hollowwoodBlocked = withTerrainRect(hollowwood, 40, 27, 44, 31, 'rock');
    const hollowwoodVisited = bfs(hollowwood, hollowwoodStart.x, hollowwoodStart.y, hollowwoodBlocked);
    expect(hollowwoodVisited[53][53]).toBe(true);

    // The Broken March: block the western river bridge; the wall passes and
    // the central corridor still connect the northern starts.
    const march = getMapDefinition('the-broken-march');
    const marchStart = march.startSlots[0];
    const marchTarget = march.startSlots[2];
    const marchBlocked = withTerrainRect(march, 38, 38, 41, 41, 'water');
    const marchVisited = bfs(march, marchStart.x, marchStart.y, marchBlocked);
    expect(marchVisited[marchTarget.y][marchTarget.x]).toBe(true);
  });

  it('has obstacles, bridges and passes on every map', () => {
    for (const definition of listMapDefinitions()) {
      const flat = definition.terrain.flat();
      expect(flat.some((tile) => tile === 'forest' || tile === 'rock')).toBe(true);
      expect(flat.some((tile) => tile === 'water' || tile === 'rock')).toBe(true);
    }
    // Ember Crossing and The Broken March have bridges; Hollowwood has passes.
    expect(getMapDefinition('ember-crossing').terrain.flat()).toContain('bridge');
    expect(getMapDefinition('the-broken-march').terrain.flat()).toContain('bridge');
    expect(getMapDefinition('hollowwood-basin').terrain.flat()).toContain('rock');
  });

  it('returns start slots by index and rejects invalid indices', () => {
    const definition = getMapDefinition('hollowwood-basin');
    expect(getStartSlot(definition, 0).name).toBe('Northwest');
    expect(getStartSlot(definition, 3).name).toBe('Southeast');
    expect(() => getStartSlot(definition, 4)).toThrow(RangeError);
    expect(() => getStartSlot(definition, -1)).toThrow(RangeError);
  });
});

describe('map creation', () => {
  it('creates independent mutable instances with full remaining gold', () => {
    for (const mapId of MAP_IDS) {
      const definition = getMapDefinition(mapId);
      const map = createGameMap(mapId);
      expect(map.definition).toBe(definition);
      expect(map.width).toBe(definition.width);
      expect(map.height).toBe(definition.height);
      expect(map.terrain).toEqual(definition.terrain);
      expect(map.terrain).not.toBe(definition.terrain);
      expect(map.startSlots).toEqual(definition.startSlots);
      expect(map.goldVeins).toHaveLength(definition.goldVeins.length);
      for (const vein of map.goldVeins) {
        expect(vein.remaining).toBe(vein.amount);
      }
      expect(getRemainingGold(map)).toBe(getTotalGoldAmount(definition));
    }
  });

  it('never mutates the registry or other instances when a match map changes', () => {
    const first = createGameMap('ember-crossing');
    const second = createGameMap('ember-crossing');
    first.terrain[0][0] = 'rock';
    first.goldVeins[0].remaining = 0;
    expect(getMapDefinition('ember-crossing').terrain[0][0]).not.toBe('rock');
    expect(second.terrain[0][0]).not.toBe('rock');
    expect(second.goldVeins[0].remaining).toBe(second.goldVeins[0].amount);
    expect(getRemainingGold(second)).toBe(getTotalGoldAmount(getMapDefinition('ember-crossing')));
    expect(getRemainingGold(first)).toBe(
      getTotalGoldAmount(getMapDefinition('ember-crossing')) - first.goldVeins[0].amount,
    );
  });
});

// ---------------------------------------------------------------------------
// Counter refs used in tests must be valid at compile time too.
// ---------------------------------------------------------------------------

describe('counter ref typing', () => {
  it('accepts definition ids, role refs and class refs', () => {
    const refs: CounterRef[] = ['shieldguard', 'keep', 'role:wall', 'class:cavalry'];
    expect(refs).toHaveLength(4);
  });
});

// ---------------------------------------------------------------------------
// Public API entry point (src/game-data/index.ts).
// ---------------------------------------------------------------------------

describe('public API index', () => {
  it('re-exports the registries, constants and creation/lookup helpers', async () => {
    const api = await import('../../src/game-data/index');
    expect(api.BALANCE).toBe(BALANCE);
    expect(api.UNITS).toBe(UNITS);
    expect(api.BUILDINGS).toBe(BUILDINGS);
    expect(api.MAPS).toBe(MAPS);
    expect(api.FACTIONS).toBe(FACTIONS);
    expect(api.FACTION_IDS).toEqual(FACTION_IDS);
    expect(api.MAP_IDS).toEqual(MAP_IDS);
    expect(api.AI_DIFFICULTIES).toEqual(AI_DIFFICULTIES);
    expect(typeof api.createGameMap).toBe('function');
    expect(typeof api.createGameMapFromDefinition).toBe('function');
    expect(typeof api.getMapDefinition).toBe('function');
    expect(typeof api.buildMapDefinition).toBe('function');
    expect(typeof api.getUnitDefinition).toBe('function');
    expect(typeof api.getBuildingByRole).toBe('function');
    expect(typeof api.getEffectiveTrainingTicks).toBe('function');
    expect(typeof api.getUnitTooltip).toBe('function');
    expect(typeof api.resolveCounterRefs).toBe('function');
    // The index entry point is fully functional, not just re-exporting names.
    const map = api.createGameMap('hollowwood-basin');
    expect(map.goldVeins.every((vein) => vein.remaining === vein.amount)).toBe(true);
    expect(api.getUnitDefinition('war-elephant').populationCost).toBe(2);
    expect(api.getBuildingByRole('elves', 'main').name).toBe('Highgrove');
  });
});
