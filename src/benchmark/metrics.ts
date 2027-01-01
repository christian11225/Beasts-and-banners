/**
 * Shared measurement helpers for the Beasts & Banners benchmark.
 *
 * The projection constants mirror src/rendering/renderer.ts (TILE_WIDTH 64,
 * TILE_HEIGHT 32, isometric tileToWorld). They are duplicated here on purpose:
 * the benchmark must be able to reason about what the renderer shows without
 * importing the Pixi renderer (which cannot run outside a browser).
 *
 * "Visible soldier sprites" are counted conservatively:
 * - only units present in the fog-filtered GameView of the viewing player
 *   (allied units are always present thanks to shared team vision; enemy
 *   units only while their tile is visible),
 * - only company member sprites (units with maxMembers > 1); single-model
 *   units (scouts, siege, carts) are reported separately,
 * - only sprites whose projected position falls inside the viewport rectangle
 *   (the renderer additionally draws a 120 px off-screen margin; that margin
 *   is reported separately and never needed to reach the target).
 */

import type { GameState, GameView, Point, UnitEntity } from '../simulation/types';

/** Isometric tile size in world pixels; mirrors src/rendering/renderer.ts. */
export const TILE_WIDTH = 64;
export const TILE_HEIGHT = 32;

/** Off-screen margin the renderer keeps drawing in; mirrors isOnScreen(world, 120). */
export const RENDER_MARGIN_PX = 120;

export interface ViewportSize {
  width: number;
  height: number;
}

export interface CameraView {
  /** Tile coordinate the camera is centered on. */
  center: Point;
  /** Camera zoom (renderer camera.scale); 1 is the default "normal" zoom. */
  zoom: number;
  viewport: ViewportSize;
}

export function tileToWorld(point: Point): Point {
  return {
    x: (point.x - point.y) * (TILE_WIDTH / 2),
    y: (point.x + point.y) * (TILE_HEIGHT / 2),
  };
}

export function worldToTile(point: Point): Point {
  return {
    x: (point.x / (TILE_WIDTH / 2) + point.y / (TILE_HEIGHT / 2)) / 2,
    y: (point.y / (TILE_HEIGHT / 2) - point.x / (TILE_WIDTH / 2)) / 2,
  };
}

/**
 * Projects a tile position to viewport pixels for a camera centered on
 * `camera.center` at `camera.zoom`. Mirrors GameRenderer.projectEntity /
 * centerOn: screen = world * zoom + camera, with
 * camera = viewport/2 - world(center) * zoom.
 */
export function projectToScreen(point: Point, camera: CameraView): Point {
  const world = tileToWorld(point);
  const centerWorld = tileToWorld(camera.center);
  return {
    x: (world.x - centerWorld.x) * camera.zoom + camera.viewport.width / 2,
    y: (world.y - centerWorld.y) * camera.zoom + camera.viewport.height / 2,
  };
}

export function isOnScreen(point: Point, camera: CameraView, marginPx = 0): boolean {
  const screen = projectToScreen(point, camera);
  return (
    screen.x >= -marginPx &&
    screen.y >= -marginPx &&
    screen.x <= camera.viewport.width + marginPx &&
    screen.y <= camera.viewport.height + marginPx
  );
}

export interface SpriteCount {
  /** Company member sprites inside the viewport, counted per company center (secondary metric). */
  soldiers: number;
  /**
   * Company member sprites inside the viewport counted at their ACTUAL rendered
   * positions (company center + the renderer's per-member formation offsets).
   * This is the primary, conservative metric: strict viewport bounds, no
   * off-screen margin, and only members the renderer actually draws
   * (index < unit.members, container not culled).
   */
  memberSprites: number;
   /** Per-member sprites inside viewport + the renderer's 120px margin (reported only, never used to pass). */
  memberSpritesWithMargin: number;
  /** Center-based sprites inside viewport + margin (reported only). */
  soldiersWithMargin: number;
  /** Single-model unit sprites (scouts, siege, carts) with center inside the viewport. */
  singleSprites: number;
  /** Companies whose center is inside the viewport. */
  companies: number;
  /** Companies with at least one member sprite inside the viewport. */
  companiesWithMembersOnScreen: number;
  /** All units whose center is inside the viewport. */
  units: number;
  /** Per-member sprites inside the viewport belonging to units in the map-scaled central corridor band. */
  corridorSoldiers: number;
  /** Company member sprites in the whole fog-filtered view (any position). */
  viewSoldiers: number;
  /** All units in the whole fog-filtered view (any position). */
  viewUnits: number;
}

/**
 * Per-member formation offsets inside a company container, mirroring
 * GameRenderer.ensureVisual/updateEntityBody: column = index % 5,
 * row = floor(index / 5), x = (column - 2) * 11, y = (row - 0.5) * 9 + (column % 2) * 2.
 * The walking bob (±1.2 px) and attack-flash body shift (±1.5 px) are animated
 * around these static offsets and are intentionally ignored (sub-pixel at
 * viewport scale); the offsets themselves are exact.
 */
export function memberOffset(index: number): Point {
  const column = index % 5;
  const row = Math.floor(index / 5);
  return { x: (column - 2) * 11, y: (row - 0.5) * 9 + (column % 2) * 2 };
}

/** Counts rendered sprite candidates for one fog-filtered view and camera. */
export function countSprites(view: GameView, camera: CameraView): SpriteCount {
  let soldiers = 0;
  let memberSprites = 0;
  let memberSpritesWithMargin = 0;
  let soldiersWithMargin = 0;
  let singleSprites = 0;
  let companies = 0;
  let companiesWithMembersOnScreen = 0;
  let units = 0;
  let corridorSoldiers = 0;
  let viewSoldiers = 0;
  for (const unit of view.units) {
    viewSoldiers += unit.maxMembers > 1 ? unit.members : 0;
    // The renderer culls whole company containers beyond this margin; a culled
    // container renders no member sprites at all.
    const containerRendered = isOnScreen(unit, camera, RENDER_MARGIN_PX);
    const centerInside = isOnScreen(unit, camera);
    if (centerInside) {
      units += 1;
      if (unit.maxMembers > 1) {
        companies += 1;
        soldiers += unit.members;
      } else {
        singleSprites += 1;
      }
    }
    if (!containerRendered) continue;
    soldiersWithMargin += unit.maxMembers > 1 ? unit.members : 1;
    if (unit.maxMembers === 1) continue;
    const centerScreen = projectToScreen(unit, camera);
    let membersInside = 0;
    for (let index = 0; index < unit.members; index += 1) {
      const offset = memberOffset(index);
      const screenX = centerScreen.x + offset.x * camera.zoom;
      const screenY = centerScreen.y + offset.y * camera.zoom;
      const insideMargin =
        screenX >= -RENDER_MARGIN_PX && screenY >= -RENDER_MARGIN_PX &&
        screenX <= camera.viewport.width + RENDER_MARGIN_PX && screenY <= camera.viewport.height + RENDER_MARGIN_PX;
      if (insideMargin) memberSpritesWithMargin += 1;
      if (screenX >= 0 && screenY >= 0 && screenX <= camera.viewport.width && screenY <= camera.viewport.height) {
        membersInside += 1;
        const corridor = corridorBounds(view.map.height);
        if (unit.y >= corridor.minimumY && unit.y <= corridor.maximumY) corridorSoldiers += 1;
      }
    }
    memberSprites += membersInside;
    if (membersInside > 0) companiesWithMembersOnScreen += 1;
  }
  return {
    soldiers,
    memberSprites,
    memberSpritesWithMargin,
    soldiersWithMargin,
    singleSprites,
    companies,
    companiesWithMembersOnScreen,
    units,
    corridorSoldiers,
    viewSoldiers,
    viewUnits: view.units.length,
  };
}

export interface BestCameraResult {
  center: Point;
  count: SpriteCount;
}

/**
 * Scans a grid of candidate camera centers and returns the one that shows the
 * most company member sprites. Used headless to prove the scenario can put
 * >= 1,000 sprites on one screen, and in the browser to aim the camera.
 */
export function bestCameraCenter(
  view: GameView,
  viewport: ViewportSize,
  zoom = 1,
  step = 2,
  mapWidth = view.map.width,
  mapHeight = view.map.height,
): BestCameraResult {
  let best: BestCameraResult = {
    center: { x: Math.floor(mapWidth / 2), y: Math.floor(mapHeight / 2) },
    count: countSprites(view, { center: { x: Math.floor(mapWidth / 2), y: Math.floor(mapHeight / 2) }, zoom, viewport }),
  };
  for (let cy = 2; cy < mapHeight; cy += step) {
    for (let cx = 2; cx < mapWidth; cx += step) {
      const center = { x: cx, y: cy };
      const count = countSprites(view, { center, zoom, viewport });
      if (count.memberSprites > best.count.memberSprites) best = { center, count };
    }
  }
  return best;
}

/** Coarse map regions used to prove battles happen in multiple locations. */
export type MapRegion = 'NW' | 'NE' | 'SW' | 'SE' | 'corridor';

export function corridorBounds(mapHeight = 160): { minimumY: number; maximumY: number } {
  // The source layout uses y 56..71 on a 128-tile map. Scale the same
  // inclusive band for the enlarged 160-tile Broken March (70..89).
  return {
    minimumY: Math.floor(mapHeight * 56 / 128),
    maximumY: Math.ceil(mapHeight * 72 / 128) - 1,
  };
}

export function regionOf(point: Point, mapWidth = 160, mapHeight = mapWidth): MapRegion {
  const corridor = corridorBounds(mapHeight);
  if (point.y >= corridor.minimumY && point.y <= corridor.maximumY) return 'corridor';
  const northSouth = point.y < corridor.minimumY ? 'N' : 'S';
  const westEast = point.x < mapWidth / 2 ? 'W' : 'E';
  return `${northSouth}${westEast}` as MapRegion;
}

/**
 * Fine-grained battle location: a 16x16 tile cell id ("cell-x-y"). Two battles
 * 24 tiles apart (the two benchmark zones) land in different cells, so the
 * cell histogram proves battles happen in multiple distinct locations.
 */
export function battleCellOf(point: Point, cellSize = 16): string {
  return `cell-${Math.floor(point.x / cellSize)}-${Math.floor(point.y / cellSize)}`;
}

/**
 * Deterministic FNV-1a hash of the simulation state, used to prove that two
 * runs with the same seed and the same command schedule are identical.
 * Floating point positions are rounded to 1e-3 to avoid formatting noise.
 */
export function hashGameState(state: GameState): number {
  const parts: string[] = [
    `t${state.tick}`,
    `r${state.rngState}`,
    `n${state.nextId}`,
    `o${state.nextOrderId}`,
    `s${state.status}`,
    `w${state.winningTeam ?? '-'}`,
  ];
  for (const player of state.players) {
    parts.push(
      `p${player.id}:${player.gold.toFixed(3)}:${player.pendingRefund.toFixed(3)}:${player.usedPopulation}:${player.reservedPopulation}:${player.eliminated ? 1 : 0}:${player.stats.companiesTrained}:${player.stats.companiesLost}`,
    );
    for (const order of player.buildQueue) {
      parts.push(`bo${player.id}:${order.id}:${order.buildingTypeId}:${order.cost}:${order.started ? 1 : 0}:${order.remainingTicks}:${order.status}`);
    }
  }
  for (const unit of state.units) {
    parts.push(
      `u${unit.id}:${unit.ownerId}:${unit.typeId}:${unit.x.toFixed(3)}:${unit.y.toFixed(3)}:${unit.health.toFixed(3)}:${unit.members}:${unit.state}:${unit.orders.length}`,
    );
  }
  for (const building of state.buildings) {
    parts.push(
      `b${building.id}:${building.ownerId}:${building.typeId}:${building.x}:${building.y}:${building.health.toFixed(3)}:${building.constructionRemaining}:${building.active ? 1 : 0}:${building.queue.length}:${building.storedGold.toFixed(3)}`,
    );
    for (const order of building.queue) {
      parts.push(`po${building.id}:${order.id}:${order.unitTypeId}:${order.cost}:${order.started ? 1 : 0}:${order.remainingTicks}:${order.population}`);
    }
  }
  let hash = 0x811c9dc5;
  const text = parts.join('|');
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Percentile of a sorted-or-unsorted numeric sample (linear interpolation). */
export function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, fraction * (sorted.length - 1)));
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

export interface FrameTimeStats {
  frames: number;
  durationSeconds: number;
  fps: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  over33ms: number;
}

export function summarizeFrameTimes(deltasMs: number[], durationSeconds: number): FrameTimeStats {
  const frames = deltasMs.length;
  const total = deltasMs.reduce((sum, value) => sum + value, 0);
  return {
    frames,
    durationSeconds,
    fps: durationSeconds > 0 ? frames / durationSeconds : 0,
    meanMs: frames > 0 ? total / frames : 0,
    p50Ms: percentile(deltasMs, 0.5),
    p95Ms: percentile(deltasMs, 0.95),
    p99Ms: percentile(deltasMs, 0.99),
    maxMs: frames > 0 ? Math.max(...deltasMs) : 0,
    over33ms: deltasMs.filter((value) => value > 33).length,
  };
}

/**
 * Strict backlog stability check. Only tiny clock/accumulator noise is allowed:
 * substantial positive drift or a large accumulated lag fails the brief target.
 */
export function hasStableBacklog(slopeTicksPerSecond: number, maxTickLag: number, finalTickLag: number): boolean {
  return slopeTicksPerSecond <= 0.05 && maxTickLag <= 5 && finalTickLag <= 5;
}

/** Total company member sprites across every unit in the raw state. */
export function totalSoldiersInState(state: GameState): number {
  return state.units.reduce((sum: number, unit: UnitEntity) => sum + (unit.maxMembers > 1 ? unit.members : 0), 0);
}
