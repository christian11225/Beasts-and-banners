/**
 * Handcrafted, deterministic, symmetric skirmish maps.
 *
 * Three maps ship with the game:
 * - Ember Crossing   (small,  96x96, 2 slots): a river crossed by two bridges.
 * - Hollowwood Basin (medium, 128x128, 4 slots): rocky ridges with passes around
 *   a forested central basin with a pond.
 * - The Broken March (large, 160x160, 8 slots): a broken wall line with passes
 *   and a central east-west corridor, plus rivers with bridges.
 *
 * Every map starts from a mirrored 64/96/128 source layout, then uses
 * mirror-aware scaling to its final size while preserving playable starts and
 * veins. Terrain, start slots and gold veins remain symmetric by construction. Each start has a finite base vein nearby and equal-distance
 * access to contested finite veins. `createGameMap` produces a mutable
 * per-match copy with remaining gold.
 */

import type {
  GameMap,
  GoldVein,
  MapDefinition,
  MapId,
  MapSize,
  StartSlot,
  SymmetryType,
  TerrainProperties,
  TerrainType,
} from './types';
import { MAP_IDS } from './types';

// ---------------------------------------------------------------------------
// Terrain properties.
// ---------------------------------------------------------------------------

export const TERRAIN_PROPERTIES: Record<TerrainType, TerrainProperties> = {
  grass: { walkable: true, buildable: true, blocksSight: false },
  forest: { walkable: false, buildable: false, blocksSight: true },
  rock: { walkable: false, buildable: false, blocksSight: true },
  water: { walkable: false, buildable: false, blocksSight: false },
  bridge: { walkable: true, buildable: false, blocksSight: false },
};

/** Returns whether units can walk on this terrain type. */
export function isWalkableTerrain(terrain: TerrainType): boolean {
  return TERRAIN_PROPERTIES[terrain].walkable;
}

/** Returns whether buildings can be placed on this terrain type. */
export function isBuildableTerrain(terrain: TerrainType): boolean {
  return TERRAIN_PROPERTIES[terrain].buildable;
}

/** Returns whether this terrain type blocks sight (fog of war). */
export function blocksSightTerrain(terrain: TerrainType): boolean {
  return TERRAIN_PROPERTIES[terrain].blocksSight;
}

// ---------------------------------------------------------------------------
// Deterministic terrain construction helpers.
// ---------------------------------------------------------------------------

class TerrainBuilder {
  private readonly grid: TerrainType[][];

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.grid = Array.from({ length: height }, () =>
      Array<TerrainType>(width).fill('grass'),
    );
  }

  set(x: number, y: number, terrain: TerrainType): void {
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) {
      this.grid[y][x] = terrain;
    }
  }

  /** Fills an inclusive rectangle. */
  fillRect(x0: number, y0: number, x1: number, y1: number, terrain: TerrainType): void {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        this.set(x, y, terrain);
      }
    }
  }

  /** Mirrors the left half onto the right half: x -> width - 1 - x. */
  mirrorVertical(): void {
    for (let y = 0; y < this.height; y += 1) {
      for (let x = Math.ceil(this.width / 2); x < this.width; x += 1) {
        this.grid[y][x] = this.grid[y][this.width - 1 - x];
      }
    }
  }

  /** Mirrors the top half onto the bottom half: y -> height - 1 - y. */
  mirrorHorizontal(): void {
    for (let y = Math.ceil(this.height / 2); y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        this.grid[y][x] = this.grid[this.height - 1 - y][x];
      }
    }
  }

  build(): TerrainType[][] {
    return this.grid.map((row) => [...row]);
  }
}

interface Point {
  x: number;
  y: number;
}

interface VeinSeed extends Point {
  amount: number;
  contested: boolean;
}

function mirrorPointsX(points: readonly Point[], width: number): Point[] {
  return points.map((point) => ({ x: width - 1 - point.x, y: point.y }));
}

function mirrorPointsY(points: readonly Point[], height: number): Point[] {
  return points.map((point) => ({ x: point.x, y: height - 1 - point.y }));
}

function mirrorVeinsX(veins: readonly VeinSeed[], width: number): VeinSeed[] {
  return veins.map((vein) => ({ ...vein, x: width - 1 - vein.x }));
}

function mirrorVeinsY(veins: readonly VeinSeed[], height: number): VeinSeed[] {
  return veins.map((vein) => ({ ...vein, y: height - 1 - vein.y }));
}

function toStartSlots(points: readonly Point[], names: readonly string[]): StartSlot[] {
  return points.map((point, index) => ({
    slot: index,
    x: point.x,
    y: point.y,
    name: names[index] ?? `Slot ${index + 1}`,
  }));
}

function toGoldVeins(veins: readonly VeinSeed[]): GoldVein[] {
  return veins.map((vein, index) => ({
    id: `vein-${index + 1}`,
    x: vein.x,
    y: vein.y,
    amount: vein.amount,
    contested: vein.contested,
  }));
}

// ---------------------------------------------------------------------------
// Map builders. Each writes one half/quadrant, then mirrors everything.
// ---------------------------------------------------------------------------

/**
 * Ember Crossing source layout (64x64, mirrored, then scaled to 96x96).
 * A north-south river splits the map; two four-tile-wide bridges cross it.
 * Forests and rock outcrops shape the approaches on both sides.
 */
function buildEmberCrossing(): MapDefinition {
  const width = 64;
  const height = 64;
  const builder = new TerrainBuilder(width, height);

  // River down the middle (west half written, mirrored to the east half).
  builder.fillRect(30, 0, 31, height - 1, 'water');
  // North and south bridges, four tiles wide after mirroring.
  builder.fillRect(30, 18, 31, 21, 'bridge');
  builder.fillRect(30, 42, 31, 45, 'bridge');

  // Western forests and rock outcrops.
  builder.fillRect(16, 8, 22, 14, 'forest');
  builder.fillRect(16, 49, 22, 55, 'forest');
  builder.fillRect(4, 20, 9, 26, 'forest');
  builder.fillRect(4, 37, 9, 43, 'forest');
  builder.fillRect(24, 8, 27, 12, 'rock');
  builder.fillRect(24, 51, 27, 55, 'rock');

  builder.mirrorVertical();

  const westStarts: Point[] = [{ x: 8, y: 32 }];
  const startPoints = [...westStarts, ...mirrorPointsX(westStarts, width)];

  const westVeins: VeinSeed[] = [
    { x: 14, y: 32, amount: 3600, contested: false },
    { x: 24, y: 19, amount: 2250, contested: true },
    { x: 24, y: 44, amount: 2250, contested: true },
  ];
  const veinSeeds = [...westVeins, ...mirrorVeinsX(westVeins, width)];

  return {
    id: 'ember-crossing',
    name: 'Ember Crossing',
    description:
      'A scorched river crossing with two wide bridges. Fast bridge rushes or a slow squeeze through the southern ford; contested veins sit at both bridgeheads.',
    size: 'small',
    width,
    height,
    maxSlots: 2,
    symmetry: ['mirrorVertical'],
    terrain: builder.build(),
    startSlots: toStartSlots(startPoints, ['West', 'East']),
    goldVeins: toGoldVeins(veinSeeds),
  };
}

/**
 * Hollowwood Basin source layout (96x96, mirrored, then scaled to 128x128).
 * Rocky ridges with four-tile passes surround a central forested basin with a
 * pond. Each corner start has exactly two exits: an east pass and a south
 * pass (mirrored per quadrant).
 */
function buildHollowwoodBasin(): MapDefinition {
  const width = 96;
  const height = 96;
  const builder = new TerrainBuilder(width, height);

  // Top-left quadrant only; both mirrors complete the map.
  // Vertical ridge with a pass at y 20..23.
  builder.fillRect(30, 0, 33, 19, 'rock');
  builder.fillRect(30, 24, 33, 40, 'rock');
  // Horizontal ridge with a pass at x 20..23.
  builder.fillRect(0, 30, 19, 33, 'rock');
  builder.fillRect(24, 30, 40, 33, 'rock');
  // Central pond (quadrant part; mirrors into an 8x8 pond at the center).
  builder.fillRect(44, 44, 47, 47, 'water');
  // Forests.
  builder.fillRect(36, 6, 43, 12, 'forest');
  builder.fillRect(6, 36, 12, 43, 'forest');
  builder.fillRect(4, 18, 9, 24, 'forest');
  builder.fillRect(18, 4, 24, 9, 'forest');
  // Rock outcrop in the basin approach.
  builder.fillRect(36, 24, 39, 27, 'rock');

  builder.mirrorVertical();
  builder.mirrorHorizontal();

  const quadrantStarts: Point[] = [{ x: 14, y: 14 }];
  const withMirrorX = [...quadrantStarts, ...mirrorPointsX(quadrantStarts, width)];
  const startPoints = [...withMirrorX, ...mirrorPointsY(withMirrorX, height)];

  const quadrantVeins: VeinSeed[] = [
    { x: 20, y: 20, amount: 3600, contested: false },
    { x: 40, y: 40, amount: 2700, contested: true },
  ];
  const withMirrorXVeins = [...quadrantVeins, ...mirrorVeinsX(quadrantVeins, width)];
  const veinSeeds = [...withMirrorXVeins, ...mirrorVeinsY(withMirrorXVeins, height)];

  return {
    id: 'hollowwood-basin',
    name: 'Hollowwood Basin',
    description:
      'A forested basin ringed by broken ridges. Each start has two pass exits into the center, where contested veins lie around a cold pond.',
    size: 'medium',
    width,
    height,
    maxSlots: 4,
    symmetry: ['mirrorVertical', 'mirrorHorizontal'],
    terrain: builder.build(),
    startSlots: toStartSlots(startPoints, ['Northwest', 'Northeast', 'Southwest', 'Southeast']),
    goldVeins: toGoldVeins(veinSeeds),
  };
}

/**
 * The Broken March source layout (128x128, mirrored, then scaled to 160x160).
 * Two broken wall lines with wide passes flank a central east-west corridor.
 * Rivers with bridges cross the north and south regions; the corridor itself
 * is a land bridge between the river segments.
 */
function buildTheBrokenMarch(): MapDefinition {
  const width = 128;
  const height = 128;
  const builder = new TerrainBuilder(width, height);

  // Top-left quadrant only; both mirrors complete the map.
  // North wall of the March (y 56..59) with passes at x 20..25 and x 44..49.
  builder.fillRect(0, 56, 19, 59, 'rock');
  builder.fillRect(26, 56, 43, 59, 'rock');
  builder.fillRect(50, 56, 63, 59, 'rock');
  // Western river, ending at the wall, with a bridge at y 30..33.
  builder.fillRect(30, 0, 33, 29, 'water');
  builder.fillRect(30, 30, 33, 33, 'bridge');
  builder.fillRect(30, 34, 33, 55, 'water');
  // Forests.
  builder.fillRect(8, 6, 14, 12, 'forest');
  builder.fillRect(14, 34, 20, 38, 'forest');
  builder.fillRect(38, 10, 44, 16, 'forest');
  builder.fillRect(38, 44, 44, 50, 'forest');
  // Rock outcrops.
  builder.fillRect(52, 20, 55, 26, 'rock');
  builder.fillRect(12, 50, 15, 54, 'rock');

  builder.mirrorVertical();
  builder.mirrorHorizontal();

  const quadrantStarts: Point[] = [
    { x: 16, y: 16 },
    { x: 8, y: 40 },
  ];
  const withMirrorX = [...quadrantStarts, ...mirrorPointsX(quadrantStarts, width)];
  const startPoints = [...withMirrorX, ...mirrorPointsY(withMirrorX, height)];

  const quadrantVeins: VeinSeed[] = [
    { x: 22, y: 22, amount: 3600, contested: false },
    { x: 14, y: 46, amount: 3600, contested: false },
    { x: 36, y: 36, amount: 2400, contested: true },
    { x: 28, y: 60, amount: 2400, contested: true },
  ];
  const withMirrorXVeins = [...quadrantVeins, ...mirrorVeinsX(quadrantVeins, width)];
  const veinSeeds = [...withMirrorXVeins, ...mirrorVeinsY(withMirrorXVeins, height)];

  return {
    id: 'the-broken-march',
    name: 'The Broken March',
    description:
      'A shattered wall line guards a wide central corridor. Cross the rivers by bridge, or slip through the wall passes into the March; contested veins lie along both.',
    size: 'large',
    width,
    height,
    maxSlots: 8,
    symmetry: ['mirrorVertical', 'mirrorHorizontal'],
    terrain: builder.build(),
    startSlots: toStartSlots(startPoints, [
      'Northwest',
      'Westmarch',
      'Northeast',
      'Eastmarch',
      'Southwest',
      'Westwatch',
      'Southeast',
      'Eastwatch',
    ]),
    goldVeins: toGoldVeins(veinSeeds),
  };
}

// ---------------------------------------------------------------------------
// Public registry and creation/lookup helpers.
// ---------------------------------------------------------------------------

/** Scales a handcrafted symmetric map without changing its slot ids or layout. */
function scaleDefinition(definition: MapDefinition, width: number, height: number): MapDefinition {
  const scaleX = width / definition.width;
  const scaleY = height / definition.height;
  const mirrorX = definition.symmetry.includes('mirrorVertical') || definition.symmetry.includes('rotate180');
  const mirrorY = definition.symmetry.includes('mirrorHorizontal') || definition.symmetry.includes('rotate180');
  const sourceX = (x: number): number => {
    if (!mirrorX || x < width / 2) return Math.min(definition.width - 1, Math.floor(x / scaleX));
    return definition.width - 1 - Math.min(definition.width - 1, Math.floor((width - 1 - x) / scaleX));
  };
  const sourceY = (y: number): number => {
    if (!mirrorY || y < height / 2) return Math.min(definition.height - 1, Math.floor(y / scaleY));
    return definition.height - 1 - Math.min(definition.height - 1, Math.floor((height - 1 - y) / scaleY));
  };
  const point = (value: Point): Point => {
    let x = Math.round(value.x * scaleX);
    let y = Math.round(value.y * scaleY);
    if (mirrorX && value.x >= definition.width / 2) x = width - 1 - Math.round((definition.width - 1 - value.x) * scaleX);
    if (mirrorY && value.y >= definition.height / 2) y = height - 1 - Math.round((definition.height - 1 - value.y) * scaleY);
    return {
      x: Math.max(0, Math.min(width - 1, x)),
      y: Math.max(0, Math.min(height - 1, y)),
    };
  };
  const terrain = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => (
    definition.terrain[sourceY(y)][sourceX(x)]
  )));
  const startSlots = definition.startSlots.map((start) => ({ ...start, ...point(start) }));
  const goldVeins = definition.goldVeins.map((vein) => ({ ...vein, ...point(vein) }));
  // Keep every start footprint and resource tile readable and playable after
  // rounding. Mirror-aware source sampling keeps these edits symmetric too.
  for (const start of startSlots) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const x = start.x + dx;
        const y = start.y + dy;
        if (x >= 0 && y >= 0 && x < width && y < height) terrain[y][x] = 'grass';
      }
    }
  }
  for (const vein of goldVeins) terrain[vein.y][vein.x] = 'grass';
  return {
    ...definition,
    width,
    height,
    terrain,
    startSlots,
    goldVeins,
  };
}

function buildSizedMap(mapId: MapId): MapDefinition {
  switch (mapId) {
    case 'ember-crossing': return scaleDefinition(buildEmberCrossing(), 96, 96);
    case 'hollowwood-basin': return scaleDefinition(buildHollowwoodBasin(), 128, 128);
    case 'the-broken-march': return scaleDefinition(buildTheBrokenMarch(), 160, 160);
  }
}

/**
 * Builds a fresh map definition from scratch. Deterministic: repeated calls
 * with the same id return deeply equal definitions.
 */
export function buildMapDefinition(mapId: MapId): MapDefinition {
  return buildSizedMap(mapId);
}

/** Immutable map definitions, keyed by map id. */
export const MAPS: Record<MapId, MapDefinition> = {
  'ember-crossing': buildSizedMap('ember-crossing'),
  'hollowwood-basin': buildSizedMap('hollowwood-basin'),
  'the-broken-march': buildSizedMap('the-broken-march'),
};

/** Returns the immutable definition of a map. */
export function getMapDefinition(mapId: MapId): MapDefinition {
  return MAPS[mapId];
}

/** Returns all map definitions in lobby order (small, medium, large). */
export function listMapDefinitions(): MapDefinition[] {
  return MAP_IDS.map((mapId) => MAPS[mapId]);
}

/** Returns all map ids in lobby order. */
export function getMapIds(): MapId[] {
  return [...MAP_IDS];
}

/** Returns the map definitions of one size class. */
export function getMapsBySize(size: MapSize): MapDefinition[] {
  return listMapDefinitions().filter((definition) => definition.size === size);
}

/** Returns the start slot with the given zero-based slot index. */
export function getStartSlot(definition: MapDefinition, slot: number): StartSlot {
  const startSlot = definition.startSlots[slot];
  if (!startSlot) {
    throw new RangeError(
      `Map ${definition.id} has no start slot ${slot} (max ${definition.maxSlots}).`,
    );
  }
  return startSlot;
}

/**
 * Applies a symmetry transform to a tile coordinate.
 * mirrorVertical: x -> width - 1 - x; mirrorHorizontal: y -> height - 1 - y;
 * rotate180: both.
 */
export function applySymmetry(
  definition: MapDefinition,
  x: number,
  y: number,
  symmetry: SymmetryType,
): { x: number; y: number } {
  switch (symmetry) {
    case 'mirrorVertical':
      return { x: definition.width - 1 - x, y };
    case 'mirrorHorizontal':
      return { x, y: definition.height - 1 - y };
    case 'rotate180':
      return { x: definition.width - 1 - x, y: definition.height - 1 - y };
  }
}

/**
 * Creates a mutable per-match map instance from a definition: terrain and
 * start slots are copied, and every gold vein gets `remaining === amount`.
 * Mutating the instance never affects the definition or other instances.
 */
export function createGameMapFromDefinition(definition: MapDefinition): GameMap {
  return {
    definition,
    width: definition.width,
    height: definition.height,
    terrain: definition.terrain.map((row) => [...row]),
    startSlots: definition.startSlots.map((slot) => ({ ...slot })),
    goldVeins: definition.goldVeins.map((vein) => ({ ...vein, remaining: vein.amount })),
  };
}

/** Creates a mutable per-match map instance for the given map id. */
export function createGameMap(mapId: MapId): GameMap {
  return createGameMapFromDefinition(getMapDefinition(mapId));
}

/** Returns the total gold of all veins in a map definition. */
export function getTotalGoldAmount(definition: MapDefinition): number {
  return definition.goldVeins.reduce((total, vein) => total + vein.amount, 0);
}

/** Returns the total remaining gold of all veins in a live map instance. */
export function getRemainingGold(map: GameMap): number {
  return map.goldVeins.reduce((total, vein) => total + vein.remaining, 0);
}
