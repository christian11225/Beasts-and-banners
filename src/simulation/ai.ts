import { AI_BALANCE } from '../game-data/balance';
import { issueCommand } from './commands';
import { autoPlaceAiBuilding, hasActiveRole, productionBlockReason, validatePlacement } from './economy';
import { distance, distanceSquared, tileIndex } from './geometry';
import { createPathGrid } from './movement';
import type { PathGrid } from './pathfinding';
import { getArmyLimit, getFreeGoldCapacity } from './progression';
import type { BuildingRole, RulesRegistry, UnitRole, UnitRules } from './rules';
import { buildingCenter, entityPoint, getBuilding } from './state';
import type { BuildingEntity, Entity, GameState, GameView, PlayerState, Point, UnitEntity } from './types';
import { getGameView, isTileVisible } from './visibility';

function ownBuildings(state: GameState, playerId: number, role?: BuildingRole, registry?: RulesRegistry): BuildingEntity[] {
  return state.buildings.filter((building) => {
    if (building.ownerId !== playerId || !building.active || building.constructionRemaining > 0) return false;
    return !role || registry?.getBuilding(building.typeId)?.role === role;
  });
}

/**
 * Home anchor for AI decisions: the Keep, or a Base Camp when the Keep has
 * fallen, or the start position as a last resort. Conquest no longer ends a
 * player when the Keep falls, so the AI must keep functioning without one.
 */
function aiAnchorCenter(state: GameState, registry: RulesRegistry, player: PlayerState): Point {
  const anchor = ownBuildings(state, player.id, 'keep', registry)[0]
    ?? ownBuildings(state, player.id, 'outpost', registry)[0];
  return anchor ? buildingCenter(anchor) : player.start;
}

function queuedRole(state: GameState, registry: RulesRegistry, player: PlayerState, role: BuildingRole): boolean {
  return player.buildQueue.some((order) => registry.getBuilding(order.buildingTypeId)?.role === role);
}

/** Active role buildings, including ones still under construction. */
function activeRoleBuildings(state: GameState, registry: RulesRegistry, playerId: number, role: BuildingRole): BuildingEntity[] {
  return state.buildings.filter((building) => (
    building.ownerId === playerId
    && building.active
    && registry.getBuilding(building.typeId)?.role === role
  ));
}

/**
 * Inclusive "already have or planned" guard for planning decisions only: a
 * role counts when it is queued OR when an active role building exists,
 * including one still under construction. ownBuildings intentionally stays
 * completed-only because finished producers are required elsewhere.
 */
function plannedRole(state: GameState, registry: RulesRegistry, player: PlayerState, role: BuildingRole): boolean {
  return queuedRole(state, registry, player, role) || activeRoleBuildings(state, registry, player.id, role).length > 0;
}

function ensureBuilding(state: GameState, registry: RulesRegistry, player: PlayerState, role: BuildingRole, reserve = 0, allowMultiple = false): boolean {
  if (queuedRole(state, registry, player, role)) return false;
  if (!allowMultiple && plannedRole(state, registry, player, role)) return false;
  const definition = registry.buildingsForFaction(player.faction).find((building) => building.role === role);
  if (!definition || player.gold < definition.cost + reserve) return false;
  const anchor = ownBuildings(state, player.id, 'keep', registry)[0]
    ?? ownBuildings(state, player.id, 'outpost', registry)[0];
  const result = issueCommand(state, registry, {
    type: 'enqueueBuilding', playerId: player.id, buildingTypeId: definition.id,
  });
  return result.ok && Boolean(anchor);
}

function militaryUnits(state: GameState, registry: RulesRegistry, playerId: number): UnitEntity[] {
  return state.units.filter((unit) => {
    if (unit.ownerId !== playerId) return false;
    const rules = registry.getUnit(unit.typeId);
    return Boolean(rules?.weapon && rules.role !== 'scout' && rules.role !== 'economy');
  });
}

function militaryOrders(state: GameState, registry: RulesRegistry, playerId: number) {
  return state.buildings
    .filter((building) => building.ownerId === playerId)
    .flatMap((building) => building.queue.filter((order) => {
      const rules = registry.getUnit(order.unitTypeId);
      return Boolean(rules?.weapon && rules.role !== 'scout' && rules.role !== 'economy');
    }));
}

function militaryPopulation(state: GameState, registry: RulesRegistry, playerId: number): number {
  const active = militaryUnits(state, registry, playerId).reduce((sum, unit) => sum + unit.population, 0);
  const reserved = militaryOrders(state, registry, playerId).reduce((sum, order) => {
    const rules = registry.getUnit(order.unitTypeId);
    return sum + (rules?.population ?? order.population);
  }, 0);
  return active + reserved;
}

function enemyTeam(view: GameView, entity: Entity): number | undefined {
  return view.players.find((player) => player.id === entity.ownerId)?.team;
}

/**
 * AI target selection is deliberately restricted to the same current-vision
 * information a human receives. Explored buildings may be remembered separately
 * as last-seen destinations, but never as live units or live health/target data.
 */
function visibleEnemies(state: GameState, view: GameView, player: PlayerState): Entity[] {
  return [...view.units, ...view.buildings].filter((entity) => (
    enemyTeam(view, entity) !== player.team
    && !view.selectedLastSeen.has(entity.id)
    && isTileVisible(state, player.id, entityPoint(entity))
  ));
}

function nearestEntity(from: Point, entities: Entity[]): Entity | undefined {
  return [...entities].sort((a, b) => distanceSquared(from, entityPoint(a)) - distanceSquared(from, entityPoint(b)) || a.id - b.id)[0];
}

function tryDefense(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): boolean {
  const center = aiAnchorCenter(state, registry, player);
  const threats = visibleEnemies(state, view, player).filter((entity) => entity.kind === 'unit' && distance(entityPoint(entity), center) <= 11);
  if (threats.length === 0) return false;
  const defenders = militaryUnits(state, registry, player.id).filter((unit) => distance(unit, center) <= 13);
  if (defenders.length === 0) return false;
  const target = nearestEntity(center, threats);
  if (!target) return false;

  // Easy defends a small area instead of chasing a visible target across the
  // map. Attack-move retains the normal automatic-target leash and resumes the
  // defensive route after combat.
  if (player.difficulty === 'easy') {
    const targetPoint = entityPoint(target);
    const leash = AI_BALANCE.easy.defenseLeashTiles;
    const point = {
      x: center.x + Math.max(-leash, Math.min(leash, targetPoint.x - center.x)),
      y: center.y + Math.max(-leash, Math.min(leash, targetPoint.y - center.y)),
    };
    return issueCommand(state, registry, {
      type: 'attackMove', playerId: player.id, unitIds: defenders.map((unit) => unit.id), point,
    }).ok;
  }

  return issueCommand(state, registry, {
    type: 'attack', playerId: player.id, unitIds: defenders.map((unit) => unit.id), targetId: target.id,
  }).ok;
}

function scoutingDestination(view: GameView, player: PlayerState, scout: UnitEntity): Point {
  const map = view.map;
  const center = { x: map.width / 2, y: map.height / 2 };
  const previous = player.ai.scoutTarget;
  let best: Point | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const index = tileIndex(map, x, y);
      if (!player.explored[index]) continue;
      const terrain = map.terrain[index];
      if (terrain === 'water' || terrain === 'forest' || terrain === 'rock' || terrain === 'unknown') continue;
      const frontier = directions.some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return nx >= 0 && ny >= 0 && nx < map.width && ny < map.height && !player.explored[tileIndex(map, nx, ny)];
      });
      if (!frontier) continue;
      const point = { x, y };
      const backtrack = previous && distanceSquared(point, previous) < 9 ? 1000 : 0;
      const score = distanceSquared(scout, point) * 0.08 + distance(point, center) + backtrack
        + ((x * 13 + y * 7) % 5) * 0.001;
      if (score < bestScore) {
        best = point;
        bestScore = score;
      }
    }
  }
  return best ?? { x: Math.floor(center.x), y: Math.floor(center.y) };
}

function tryStorageRaid(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  if (player.difficulty === 'easy') return;
  const targets = visibleEnemies(state, view, player).filter((entity) => (
    entity.kind === 'building'
    && registry.getBuilding(entity.typeId)?.role === 'storage'
    && entity.storedGold > 0
  ));
  if (targets.length === 0) return;
  const scout = state.units.find((unit) => (
    unit.ownerId === player.id
    && registry.getUnit(unit.typeId)?.role === 'scout'
    && unit.orders.length === 0
  ));
  if (!scout) return;
  const target = nearestEntity(scout, targets);
  if (target) issueCommand(state, registry, {
    type: 'attack', playerId: player.id, unitIds: [scout.id], targetId: target.id,
  });
}

function tryScout(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  if (state.tick < player.ai.nextScoutTick) return;
  const interval = AI_BALANCE.thinkTicks[player.difficulty] * (player.difficulty === 'easy' ? 6 : 4);
  player.ai.nextScoutTick = state.tick + interval;
  const scouts = state.units.filter((unit) => unit.ownerId === player.id && registry.getUnit(unit.typeId)?.role === 'scout');
  const scout = scouts.find((unit) => unit.orders.length === 0);
  if (!scout) return;
  const destination = scoutingDestination(view, player, scout);
  const result = issueCommand(state, registry, { type: 'move', playerId: player.id, unitIds: [scout.id], point: destination });
  if (result.ok) player.ai.scoutTarget = { x: destination.x, y: destination.y };
}

function reserveGold(state: GameState, registry: RulesRegistry, player: PlayerState): number {
  let reserve = 0;
  if (!plannedRole(state, registry, player, 'goldYard')) {
    const yard = registry.buildingsForFaction(player.faction).find((building) => building.role === 'goldYard');
    reserve += yard?.cost ?? 250;
  }
  if (!plannedRole(state, registry, player, 'barracks')) {
    const barracks = registry.buildingsForFaction(player.faction).find((building) => building.role === 'barracks');
    reserve += barracks?.cost ?? 180;
  }
  const effectiveArmyLimit = getArmyLimit(state, registry, player.id);
  if (effectiveArmyLimit < AI_BALANCE.populationCap[player.difficulty]
    && militaryPopulation(state, registry, player.id) >= effectiveArmyLimit - 1) {
    reserve += registry.buildingsForFaction(player.faction).find((building) => building.role === 'housing')?.cost ?? 100;
  }
  if (getFreeGoldCapacity(state, registry, player.id) <= 300) {
    reserve += registry.buildingsForFaction(player.faction).find((building) => building.role === 'storage')?.cost ?? 225;
  }
  return reserve;
}

function tryEconomy(state: GameState, registry: RulesRegistry, player: PlayerState): boolean {
  const yards = ownBuildings(state, player.id, 'goldYard', registry);
  if (yards.length === 0 && !plannedRole(state, registry, player, 'goldYard')) return ensureBuilding(state, registry, player, 'goldYard');
  const carts = state.units.filter((unit) => unit.ownerId === player.id && registry.getUnit(unit.typeId)?.canHarvest);
  if (yards.length > 0 && carts.length === 0) {
    const cart = registry.unitsForFaction(player.faction).find((unit) => unit.canHarvest);
    if (cart && player.gold >= cart.cost) {
      return issueCommand(state, registry, { type: 'trainUnit', playerId: player.id, buildingId: yards[0].id, unitTypeId: cart.id }).ok;
    }
  }
  if (!plannedRole(state, registry, player, 'barracks')) {
    return ensureBuilding(state, registry, player, 'barracks');
  }
  if (getFreeGoldCapacity(state, registry, player.id) <= 300) {
    return ensureBuilding(state, registry, player, 'storage', 0, true);
  }
  return false;
}

function advancedRoleNeeded(
  player: PlayerState,
  role: BuildingRole,
  armySize: number,
  visibleWalls: boolean,
): boolean {
  // Easy also fields cavalry from a heavy production building; only siege
  // production stays reserved for Normal and Hard.
  if (role === 'heavy') return armySize >= 2;
  if (role === 'siegeWorkshop') {
    return player.difficulty !== 'easy' && (armySize >= 2 || (player.difficulty === 'hard' && visibleWalls));
  }
  return false;
}

function tryAdvancedBuildings(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  if (!hasActiveRole(state, registry, player.id, 'barracks')) return;
  const reserve = reserveGold(state, registry, player);

  // Easy stays defensive but fields a real base defense: one preventive light
  // tower, up to three when threatened, and cavalry from heavy production.
  if (player.difficulty === 'easy') {
    const center = aiAnchorCenter(state, registry, player);
    const threatened = visibleEnemies(state, view, player).some((entity) => (
      entity.kind === 'unit' && distance(entityPoint(entity), center) <= 12
    ));
    const towers = activeRoleBuildings(state, registry, player.id, 'lightTower').length
      + (queuedRole(state, registry, player, 'lightTower') ? 1 : 0);
    if (towers < (threatened ? 3 : 1)) ensureBuilding(state, registry, player, 'lightTower', reserve, true);
    if (advancedRoleNeeded(player, 'heavy', militaryUnits(state, registry, player.id).length, false)) {
      ensureBuilding(state, registry, player, 'heavy', reserve);
    }
    return;
  }

  const effectiveArmyLimit = getArmyLimit(state, registry, player.id);
  const desiredArmyLimit = Math.min(AI_BALANCE.populationCap[player.difficulty], registry.balance.maxArmyLimit);
  if (effectiveArmyLimit < desiredArmyLimit
    && militaryPopulation(state, registry, player.id) >= Math.min(effectiveArmyLimit, desiredArmyLimit) - 1) {
    ensureBuilding(state, registry, player, 'housing', reserve, true);
  }

  const armySize = militaryUnits(state, registry, player.id).length;
  const visibleWalls = visibleEnemies(state, view, player).some((building) => {
    const role = registry.getBuilding(building.typeId)?.role;
    return building.kind === 'building' && (role === 'wall' || role === 'gate');
  });
  const advancedRoles: BuildingRole[] = ['siegeWorkshop', 'heavy'];
  // Do not spend the advanced-tech reserve on expansion while a required
  // production building is missing or still being constructed.
  const advancedCommitment = advancedRoles.some((role) => (
    advancedRoleNeeded(player, role, armySize, visibleWalls)
    && !hasActiveRole(state, registry, player.id, role)
  ));
  if (advancedRoleNeeded(player, 'siegeWorkshop', armySize, visibleWalls)) {
    ensureBuilding(state, registry, player, 'siegeWorkshop', reserve);
  }
  if (advancedRoleNeeded(player, 'heavy', armySize, visibleWalls)) {
    ensureBuilding(state, registry, player, 'heavy', reserve);
  }
  // Inclusive planned count (same rule as plannedRole): completed, under-
  // construction and queued outposts all count toward the expansion limit, so
  // a hand-built site is never ordered twice while expansion up to 3 remains.
  const outposts = activeRoleBuildings(state, registry, player.id, 'outpost').length
    + (queuedRole(state, registry, player, 'outpost') ? 1 : 0);
  if (!advancedCommitment && outposts < 3 && player.gold >= 450 + reserve) {
    ensureBuilding(state, registry, player, 'outpost', reserve, true);
  }
}

/**
 * Defensive wall ring: the AI closes its whole home village with a rectangular
 * ring of wall segments plus exactly one gate on the side facing the nearest
 * enemy start. Own and allied units pass through the gate, so the ring never
 * traps the AI's own army or gold carts. The ring is built one side per wall
 * cooldown from the surplus above the reserve; destroyed segments are rebuilt.
 *
 * The ring center may shift a few tiles off the anchor and the radius grows to
 * enclose every own non-passage building (forward Base Camps excluded), so
 * terrain, gold veins and existing buildings cannot leave a walk-around gap.
 * Candidates are evaluated in a deterministic order; a tile blocked only by a
 * mobile unit postpones the build instead of skipping to a different ring.
 */

const RING_SIDE_NORMALS: readonly Point[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

/** Perimeter tiles of an axis-aligned square ring, split into four sides. */
function ringSides(center: Point, radius: number): Point[][] {
  const { x: cx, y: cy } = center;
  const r = radius;
  const north: Point[] = [];
  for (let x = cx - r; x <= cx + r; x += 1) north.push({ x, y: cy - r });
  const east: Point[] = [];
  for (let y = cy - r + 1; y <= cy + r; y += 1) east.push({ x: cx + r, y });
  const south: Point[] = [];
  for (let x = cx + r - 1; x >= cx - r; x -= 1) south.push({ x, y: cy + r });
  const west: Point[] = [];
  for (let y = cy + r - 1; y >= cy - r + 1; y -= 1) west.push({ x: cx - r, y });
  return [north, east, south, west];
}

/** Side whose outward normal best faces the nearest enemy start. */
function gateSideIndex(view: GameView, player: PlayerState, center: Point): number {
  const toward = view.map.starts
    .filter((start) => distance(start, player.start) > 1)
    .sort((a, b) => distanceSquared(center, a) - distanceSquared(center, b))[0]
    ?? { x: view.map.width / 2, y: view.map.height / 2 };
  const direction = { x: toward.x - center.x, y: toward.y - center.y };
  let best = 0;
  let bestDot = Number.NEGATIVE_INFINITY;
  RING_SIDE_NORMALS.forEach((normal, index) => {
    const dot = normal.x * direction.x + normal.y * direction.y;
    if (dot > bestDot) {
      bestDot = dot;
      best = index;
    }
  });
  return best;
}

/** Middle tile of a side: the gate position. */
function gateTileForSide(side: Point[], center: Point, radius: number, sideIndex: number): Point {
  const normal = RING_SIDE_NORMALS[sideIndex];
  const ideal = { x: center.x + normal.x * radius, y: center.y + normal.y * radius };
  return side.reduce((best, tile) => (
    distanceSquared(tile, ideal) < distanceSquared(best, ideal) ? tile : best
  ), side[0]);
}

function tileKey(point: Point): string {
  return `${point.x},${point.y}`;
}

/** Flood fill over passable tiles; returns the set of reached tile keys. */
function reachableTiles(grid: PathGrid, start: Point, width: number, height: number): Set<string> {
  const reached = new Set<string>([tileKey(start)]);
  const stack: Point[] = [start];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const x = current.x + dx;
      const y = current.y + dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const key = `${x},${y}`;
      if (reached.has(key) || !grid.isPassable(x, y)) continue;
      reached.add(key);
      stack.push({ x, y });
    }
  }
  return reached;
}

interface RingCandidate {
  center: Point;
  radius: number;
}

/**
 * Ring candidates in evaluation order. Once own passages form a square
 * bounding box the ring is established: only that derived ring is evaluated
 * so the plan can never silently switch to a different ring shape (which
 * would leave concentric fragments that trap the AI's own units). Before the
 * ring is established, squares around the anchor at increasing shift distance
 * are searched.
 */
function ringCandidates(state: GameState, registry: RulesRegistry, player: PlayerState): { candidates: RingCandidate[]; established: boolean } {
  const passages = state.buildings.filter((building) => {
    if (building.ownerId !== player.id) return false;
    const role = registry.getBuilding(building.typeId)?.role;
    return role === 'wall' || role === 'gate';
  });
  if (passages.length > 0) {
    const minX = Math.min(...passages.map((building) => building.x));
    const maxX = Math.max(...passages.map((building) => building.x));
    const minY = Math.min(...passages.map((building) => building.y));
    const maxY = Math.max(...passages.map((building) => building.y));
    // Only a square bounding box describes an established ring; a single
    // finished side is a line and falls through to the anchor search.
    if (maxX > minX && maxX - minX === maxY - minY && (maxX - minX) % 2 === 0) {
      return {
        candidates: [{
          center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
          radius: (maxX - minX) / 2,
        }],
        established: true,
      };
    }
  }
  const candidates: RingCandidate[] = [];
  const anchor = aiAnchorCenter(state, registry, player);
  const anchorTile = { x: Math.round(anchor.x), y: Math.round(anchor.y) };
  const baseRadius = AI_BALANCE.wallRadius[player.difficulty];
  for (let shift = 0; shift <= AI_BALANCE.wallMaxShift; shift += 1) {
    for (let dx = -shift; dx <= shift; dx += 1) {
      for (let dy = -shift; dy <= shift; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== shift) continue;
        candidates.push({ center: { x: anchorTile.x + dx, y: anchorTile.y + dy }, radius: baseRadius });
      }
    }
  }
  return { candidates, established: false };
}

/**
 * Radius needed to enclose every own non-passage building (forward Base Camps
 * excluded, unless one of them is the anchor after the Keep has fallen). Once
 * the ring is established the radius is fixed: autoPlaceAiBuilding keeps new
 * standard buildings inside the established ring, so the plan stays stable.
 */
function requiredRingRadius(state: GameState, registry: RulesRegistry, player: PlayerState, candidate: RingCandidate, established: boolean): number {
  if (established) return candidate.radius;
  let radius = candidate.radius;
  const anchor = ownBuildings(state, player.id, 'keep', registry)[0]
    ?? ownBuildings(state, player.id, 'outpost', registry)[0];
  for (const building of state.buildings) {
    if (building.ownerId !== player.id) continue;
    const role = registry.getBuilding(building.typeId)?.role;
    if (role === 'wall' || role === 'gate') continue;
    if (role === 'outpost' && building.id !== anchor?.id) continue;
    const farX = Math.max(
      Math.abs(building.x - candidate.center.x),
      Math.abs(building.x + building.width - 1 - candidate.center.x),
    );
    const farY = Math.max(
      Math.abs(building.y - candidate.center.y),
      Math.abs(building.y + building.height - 1 - candidate.center.y),
    );
    radius = Math.max(radius, Math.max(farX, farY) + 1);
  }
  return radius;
}

function tryWalls(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  if (state.tick < player.ai.nextWallTick) return;
  // Walls are a mid-game defensive investment: only once a real defense force
  // exists, never at the expense of the opening economy or the advanced tech.
  const armySize = militaryUnits(state, registry, player.id).length;
  if (!hasActiveRole(state, registry, player.id, 'barracks') || armySize < AI_BALANCE.armyThreshold[player.difficulty] + 2) {
    player.ai.nextWallTick = state.tick + 300;
    return;
  }
  const wall = registry.buildingsForFaction(player.faction).find((building) => building.role === 'wall');
  const gate = registry.buildingsForFaction(player.faction).find((building) => building.role === 'gate');
  if (!wall || !gate) return;
  const ownPassages = new Set(
    state.buildings
      .filter((building) => {
        if (building.ownerId !== player.id) return false;
        const role = registry.getBuilding(building.typeId)?.role;
        return role === 'wall' || role === 'gate';
      })
      .map((building) => tileKey(building)),
  );
  const reserve = reserveGold(state, registry, player);
  const { candidates, established } = ringCandidates(state, registry, player);

  for (const candidate of candidates) {
    const radius = requiredRingRadius(state, registry, player, candidate, established);
    if (radius > AI_BALANCE.wallMaxRadius) continue;
    const sides = ringSides(candidate.center, radius);
    const preferredGateSide = gateSideIndex(view, player, candidate.center);
    const preferredGateTile = gateTileForSide(sides[preferredGateSide], candidate.center, radius, preferredGateSide);
    const statuses = new Map<string, 'own' | 'valid' | 'unit'>();
    let invalid = false;
    let unitBlocked = false;
    for (const side of sides) {
      for (const tile of side) {
        const key = tileKey(tile);
        if (ownPassages.has(key)) {
          statuses.set(key, 'own');
          continue;
        }
        const rules = tile.x === preferredGateTile.x && tile.y === preferredGateTile.y ? gate : wall;
        const reason = validatePlacement(state, registry, player.id, rules, tile);
        if (!reason) {
          statuses.set(key, 'valid');
        } else if (reason === 'A mobile unit is occupying the placement tile.') {
          statuses.set(key, 'unit');
          unitBlocked = true;
        } else {
          invalid = true;
          break;
        }
      }
      if (invalid) break;
    }
    if (invalid) continue;
    // A unit standing on the ring tile is transient: retry soon on the same
    // candidate instead of silently switching to a different ring shape.
    if (unitBlocked) {
      player.ai.nextWallTick = state.tick + 100;
      return;
    }
    const hasUnbuilt = sides.some((side) => side.some((tile) => statuses.get(tileKey(tile)) !== 'own'));
    if (!hasUnbuilt) {
      // The ring is complete; re-check after the cooldown so destroyed
      // segments are rebuilt.
      player.ai.nextWallTick = state.tick + AI_BALANCE.wallCooldownTicks[player.difficulty];
      return;
    }

    // Gate choice with a connectivity guarantee: once the ring closes, every
    // own unit (army and gold carts) must still be able to reach the gate.
    // A flood fill over the planned grid (all unbuilt ring tiles blocked
    // except the gate candidate) verifies this, so buildings inside the base
    // can never seal a pocket of units away from the only exit.
    const baseGrid = createPathGrid(state, registry, player.id);
    const plannedBlocked = new Set<string>();
    for (const side of sides) {
      for (const tile of side) {
        const key = tileKey(tile);
        if (!ownPassages.has(key)) plannedBlocked.add(key);
      }
    }
    const ownGates = state.buildings.filter((building) => (
      building.ownerId === player.id && registry.getBuilding(building.typeId)?.role === 'gate'
    ));
    const gateOptions: Array<{ tile: Point; sideIndex: number }> = [];
    if (ownGates.length > 0) {
      const existing = ownGates[0];
      const tile = { x: existing.x, y: existing.y };
      const sideIndex = sides.findIndex((side) => side.some((candidate2) => candidate2.x === tile.x && candidate2.y === tile.y));
      gateOptions.push({ tile, sideIndex: sideIndex >= 0 ? sideIndex : preferredGateSide });
    } else {
      const sideOrder = [0, 1, 2, 3].map((offset) => (preferredGateSide + offset) % 4);
      for (const sideIndex of sideOrder) {
        const normal = RING_SIDE_NORMALS[sideIndex];
        const ideal = {
          x: candidate.center.x + normal.x * radius,
          y: candidate.center.y + normal.y * radius,
        };
        const ordered = [...sides[sideIndex]].sort((a, b) => distanceSquared(a, ideal) - distanceSquared(b, ideal));
        for (const tile of ordered) {
          if (ownPassages.has(tileKey(tile))) continue;
          gateOptions.push({ tile, sideIndex });
        }
      }
    }
    let chosenGate: { tile: Point; sideIndex: number } | undefined;
    for (const option of gateOptions) {
      const blocked = new Set(plannedBlocked);
      blocked.delete(tileKey(option.tile));
      const grid: PathGrid = {
        ...baseGrid,
        isPassable: (x, y) => baseGrid.isPassable(x, y) && !blocked.has(`${x},${y}`),
      };
      const reached = reachableTiles(grid, option.tile, state.map.width, state.map.height);
      const allReachable = state.units.every((unit) => (
        unit.ownerId !== player.id || reached.has(`${Math.round(unit.x)},${Math.round(unit.y)}`)
      ));
      if (allReachable) {
        chosenGate = option;
        break;
      }
    }
    if (!chosenGate) continue;
    const gateTile = chosenGate.tile;
    const gateSide = chosenGate.sideIndex;

    // Build the first side (gate side first, then clockwise) that still has
    // unbuilt tiles; contiguous runs go out as one straight wall command.
    const sideOrder = [0, 1, 2, 3].map((offset) => (gateSide + offset) % 4);
    for (const sideIndex of sideOrder) {
      const side = sides[sideIndex];
      if (side.every((tile) => statuses.get(tileKey(tile)) === 'own')) continue;
      let built = false;
      // The gate goes first on its side so own units can always leave through
      // it, even while the rest of the ring is still under construction.
      if (ownGates.length === 0 && sideIndex === gateSide && statuses.get(tileKey(gateTile)) !== 'own'
        && player.gold >= gate.cost + reserve) {
        const result = issueCommand(state, registry, {
          type: 'constructPassage', playerId: player.id, buildingTypeId: gate.id, points: [gateTile],
        });
        built = result.ok || built;
      }
      let run: Point[] = [];
      const flush = (): boolean => {
        if (run.length === 0) return true;
        const points = run;
        run = [];
        if (player.gold < wall.cost * points.length + reserve) return false;
        const result = issueCommand(state, registry, {
          type: 'constructPassage', playerId: player.id, buildingTypeId: wall.id, points,
        });
        built = result.ok || built;
        return result.ok;
      };
      let affordable = true;
      for (const tile of side) {
        if (!affordable) break;
        const key = tileKey(tile);
        if (statuses.get(key) === 'own' || (tile.x === gateTile.x && tile.y === gateTile.y)) {
          affordable = flush();
          continue;
        }
        run.push(tile);
      }
      if (affordable) flush();
      player.ai.nextWallTick = state.tick + (built ? AI_BALANCE.wallCooldownTicks[player.difficulty] : 200);
      return;
    }
  }
  player.ai.nextWallTick = state.tick + 300;
}

function unitScore(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState, unit: UnitRules): number {
  let score = 1;
  if (unit.role === 'infantry') score += player.difficulty === 'easy' ? 3 : 1.5;
  if (unit.role === 'ranged') score += player.difficulty === 'easy' ? 0.5 : 2;
  if (unit.role === 'cavalry') score += player.difficulty === 'hard' ? 2 : 1;
  if (unit.role === 'siege' || unit.role === 'beast') score += player.difficulty === 'hard' ? 2 : 0.5;
  if (player.difficulty === 'hard' && unit.weapon) {
    const enemies = visibleEnemies(state, view, player).filter((entity) => entity.kind === 'unit');
    for (const enemy of enemies) {
      const armor = registry.getUnit(enemy.typeId)?.armor;
      if (armor) score += (unit.weapon.damageVs?.[armor] ?? 1) * 0.35;
    }
    const needsSiege = view.buildings.some((building) => {
      const role = registry.getBuilding(building.typeId)?.role;
      return (role === 'wall' || role === 'gate') && enemyTeam(view, building) !== player.team
        && !view.selectedLastSeen.has(building.id);
    });
    if (needsSiege && unit.weapon.targets.some((target) => target === 'wall' || target === 'gate')) score += 5;
  }
  return score;
}

function tryProduction(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): boolean {
  if (state.tick < AI_BALANCE.initialProductionTicks[player.difficulty]) return false;
  if (state.tick < player.ai.nextProductionTick) return false;
  const queuedMilitaryOrders = militaryOrders(state, registry, player.id);
  if (queuedMilitaryOrders.length >= AI_BALANCE.maxQueuedOrders[player.difficulty]) return false;

  const producers = ownBuildings(state, player.id, undefined, registry).filter((building) => building.queue.length < registry.balance.maxProductionQueue);
  const armySize = militaryUnits(state, registry, player.id).length;
  const rotationArmySize = armySize + queuedMilitaryOrders.length;
  const advancedRoles: BuildingRole[] = player.difficulty === 'easy' ? ['heavy'] : ['heavy', 'siegeWorkshop'];
  let reserve = reserveGold(state, registry, player);
  const visibleWalls = visibleEnemies(state, view, player).some((building) => {
    if (building.kind !== 'building') return false;
    const role = registry.getBuilding(building.typeId)?.role;
    return role === 'wall' || role === 'gate';
  });
  for (const role of advancedRoles) {
    if (!advancedRoleNeeded(player, role, armySize, visibleWalls)) continue;
    if (hasActiveRole(state, registry, player.id, role) || queuedRole(state, registry, player, role)) continue;
    reserve += registry.buildingsForFaction(player.faction).find((building) => building.role === role)?.cost ?? 0;
  }
  const advancedProduction = advancedRoles.some((role) => (
    hasActiveRole(state, registry, player.id, role) || queuedRole(state, registry, player, role)
  ));
  const population = militaryPopulation(state, registry, player.id);
  const populationCap = Math.min(AI_BALANCE.populationCap[player.difficulty], getArmyLimit(state, registry, player.id));
  // Reserve places before the cap is reached, so a capped army can still
  // contain advanced units instead of filling every slot with basic infantry.
  const advancedReserve = advancedProduction ? (player.difficulty === 'hard' ? 3 : 2) : 0;
  const rotation: readonly UnitRole[][] = player.difficulty === 'easy'
    ? [['infantry'], ['ranged'], ['cavalry']]
    : [
      ['infantry'],
      ['ranged'],
      ['siege'],
      ['cavalry', 'beast'],
    ];
  const preferredRoles = rotation[rotationArmySize % rotation.length];
  const candidates = registry.unitsForFaction(player.faction)
    .filter((unit) => !unit.canHarvest && unit.role !== 'scout')
    .filter((unit) => player.difficulty !== 'easy' || unit.role === 'infantry' || unit.role === 'ranged' || unit.role === 'cavalry')
    // Normal and Hard save for the current rotation slot instead of spending
    // every income batch on a cheaper basic company outside that slot.
    .filter((unit) => player.difficulty === 'easy' || preferredRoles.includes(unit.role))
    .filter((unit) => {
      const projected = population + unit.population;
      if (projected > populationCap) return false;
      return unit.producer !== 'barracks' || projected <= populationCap - advancedReserve;
    })
    .filter((unit) => producers.some((building) => registry.getBuilding(building.typeId)?.role === unit.producer))
    .filter((unit) => player.gold - unit.cost >= reserve)
    .map((unit) => ({
      unit,
      score: unitScore(state, registry, view, player, unit) + (preferredRoles.includes(unit.role) ? 4 : 0),
    }))
    .sort((a, b) => (
      (player.difficulty === 'easy' ? 0 : preferredRoles.indexOf(a.unit.role) - preferredRoles.indexOf(b.unit.role))
      || b.score - a.score
      || a.unit.cost - b.unit.cost
      || a.unit.id.localeCompare(b.unit.id)
    ));
  for (const candidate of candidates.slice(0, 4)) {
    const producer = producers
      .filter((building) => registry.getBuilding(building.typeId)?.role === candidate.unit.producer)
      .sort((a, b) => a.queue.length - b.queue.length || a.id - b.id)[0];
    if (!producer) continue;
    if (productionBlockReason(state, registry, player.id, producer.id, candidate.unit.id)) continue;
    const result = issueCommand(state, registry, {
      type: 'trainUnit', playerId: player.id, buildingId: producer.id, unitTypeId: candidate.unit.id,
    });
    if (result.ok) player.ai.nextProductionTick = state.tick + AI_BALANCE.productionTicks[player.difficulty];
    return result.ok;
  }
  return false;
}

function tryAlliedAssist(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): boolean {
  if (player.difficulty === 'easy') return false;
  const homeCenter = aiAnchorCenter(state, registry, player);
  const enemies = visibleEnemies(state, view, player);
  const ownKeepSafe = !enemies.some((entity) => entity.kind === 'unit' && distance(entityPoint(entity), homeCenter) <= 10);
  if (!ownKeepSafe) return false;
  const alliedKeeps = view.buildings.filter((building) => {
    const owner = view.players.find((candidate) => candidate.id === building.ownerId);
    return owner && owner.id !== player.id && owner.team === player.team && registry.getBuilding(building.typeId)?.role === 'keep';
  });
  for (const alliedKeep of alliedKeeps) {
    const threat = nearestEntity(buildingCenter(alliedKeep), enemies.filter((entity) => entity.kind === 'unit' && distance(entityPoint(entity), buildingCenter(alliedKeep)) <= 12));
    if (!threat) continue;
    const army = militaryUnits(state, registry, player.id);
    const groupSize = Math.min(
      AI_BALANCE.attackGroupSize[player.difficulty],
      Math.max(1, Math.floor(army.length / 2)),
    );
    const helpers = army.slice(0, groupSize);
    if (helpers.length === 0) return false;
    return issueCommand(state, registry, {
      type: 'attack', playerId: player.id, unitIds: helpers.map((unit) => unit.id), targetId: threat.id,
    }).ok;
  }
  return false;
}

function tryEasyRaid(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  const center = aiAnchorCenter(state, registry, player);
  const army = militaryUnits(state, registry, player.id);
  if (army.length < AI_BALANCE.armyThreshold.easy) return;
  const targets = visibleEnemies(state, view, player).filter((entity) => (
    entity.kind === 'unit' && distance(entityPoint(entity), center) <= AI_BALANCE.easy.raidRangeTiles
  ));
  const target = nearestEntity(center, targets);
  if (!target) return;
  const raid = army
    .filter((unit) => distance(unit, center) <= AI_BALANCE.easy.raidRangeTiles)
    .slice(0, AI_BALANCE.attackGroupSize.easy);
  if (raid.length === 0) return;
  const result = issueCommand(state, registry, {
    type: 'attack', playerId: player.id, unitIds: raid.map((unit) => unit.id), targetId: target.id,
  });
  if (result.ok) {
    const point = entityPoint(target);
    player.ai.targetPoint = { x: point.x, y: point.y };
    player.ai.attackTick = state.tick + AI_BALANCE.attackTicks.easy;
  }
}

function tryAttack(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  if (state.tick < AI_BALANCE.initialAttackTicks[player.difficulty]) return;
  if (state.tick < player.ai.attackTick) return;
  if (player.difficulty === 'easy') {
    tryEasyRaid(state, registry, view, player);
    return;
  }

  const allArmy = militaryUnits(state, registry, player.id);
  if (allArmy.length < AI_BALANCE.armyThreshold[player.difficulty]) return;
  // Keep a reserve at home instead of sending every company on every order.
  const army = allArmy.slice(0, AI_BALANCE.attackGroupSize[player.difficulty]);
  const center = army.reduce((sum, unit) => ({ x: sum.x + unit.x / army.length, y: sum.y + unit.y / army.length }), { x: 0, y: 0 });
  const enemies = visibleEnemies(state, view, player);
  const target = nearestEntity(center, enemies.filter((entity) => entity.kind !== 'building' || registry.getBuilding(entity.typeId)?.role !== 'wall'));
  const visibleWall = nearestEntity(center, enemies.filter((building) => {
    if (building.kind !== 'building') return false;
    const role = registry.getBuilding(building.typeId)?.role;
    return role === 'wall' || role === 'gate';
  }));

  if (player.difficulty === 'hard' && visibleWall && distance(entityPoint(visibleWall), center) <= 10) {
    const siege = army.filter((unit) => registry.getUnit(unit.typeId)?.weapon?.targets.some((targetType) => targetType === 'wall' || targetType === 'gate'));
    if (siege.length === 0) {
      issueCommand(state, registry, {
        type: 'move', playerId: player.id, unitIds: army.map((unit) => unit.id), point: aiAnchorCenter(state, registry, player),
      });
      ensureBuilding(state, registry, player, 'siegeWorkshop', 0);
      player.ai.attackTick = state.tick + 300;
      return;
    }
    const siegeResult = issueCommand(state, registry, {
      type: 'attack', playerId: player.id, unitIds: siege.map((unit) => unit.id), targetId: visibleWall.id,
    });
    if (siegeResult.ok) {
      player.ai.attackTick = state.tick + AI_BALANCE.attackTicks[player.difficulty];
      return;
    }
  }

  if (target) {
    const result = issueCommand(state, registry, {
      type: 'attack', playerId: player.id, unitIds: army.map((unit) => unit.id), targetId: target.id,
    });
    if (result.ok) {
      const point = entityPoint(target);
      player.ai.targetPoint = { x: point.x, y: point.y };
      player.ai.attackTick = state.tick + AI_BALANCE.attackTicks[player.difficulty];
      return;
    }
  }

  const lastSeen = view.buildings.filter((building) => view.selectedLastSeen.has(building.id) && enemyTeam(view, building) !== player.team);
  const remembered = nearestEntity(center, lastSeen);
  // Unknown start locations are not attack destinations. A start becomes a
  // valid destination only after this AI's own (or its team's) fog explored it.
  const exploredStarts = view.map.starts.filter((start) => distance(start, player.start) > 1);
  const destination = remembered ? entityPoint(remembered) : exploredStarts
    .sort((a, b) => distanceSquared(center, a) - distanceSquared(center, b))[0];
  if (!destination) return;
  const result = issueCommand(state, registry, {
    type: 'attackMove', playerId: player.id, unitIds: army.map((unit) => unit.id), point: destination,
  });
  if (result.ok) {
    player.ai.targetPoint = { x: destination.x, y: destination.y };
    player.ai.attackTick = state.tick + AI_BALANCE.attackTicks[player.difficulty];
  }
}

function placementPreference(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): Point | undefined {
  const order = player.buildQueue[0];
  if (!order) return undefined;
  const role = registry.getBuilding(order.buildingTypeId)?.role;
  if (role !== 'outpost') return undefined;
  const center = aiAnchorCenter(state, registry, player);
  const vein = view.map.goldVeins.filter((candidate) => candidate.amount > 0)
    .sort((a, b) => distanceSquared(center, a) - distanceSquared(center, b))[0];
  if (!vein) return undefined;
  const length = Math.max(0.001, distance(center, vein));
  const range = Math.min(7, length / 2);
  return { x: center.x + (vein.x - center.x) / length * range, y: center.y + (vein.y - center.y) / length * range };
}

function runAiPlayer(state: GameState, registry: RulesRegistry, player: PlayerState): void {
  const view = getGameView(state, player.id);
  if (player.buildQueue[0]?.status === 'awaitingPlacement') {
    const result = autoPlaceAiBuilding(state, registry, player.id, placementPreference(state, registry, view, player));
    if (!result.ok) player.ai.stuckTicks += 1;
    else player.ai.stuckTicks = 0;
    if (player.ai.stuckTicks >= 5 && player.buildQueue[0]) {
      issueCommand(state, registry, { type: 'cancelBuilding', playerId: player.id, orderId: player.buildQueue[0].id });
      player.ai.stuckTicks = 0;
    }
  }
  tryEconomy(state, registry, player);
  tryAdvancedBuildings(state, registry, view, player);
  const defending = tryDefense(state, registry, view, player);
  // Production gets gold priority; walls only spend the surplus above the reserve.
  tryProduction(state, registry, view, player);
  tryWalls(state, registry, view, player);
  tryStorageRaid(state, registry, view, player);
  tryScout(state, registry, view, player);
  if (!defending && !tryAlliedAssist(state, registry, view, player)) tryAttack(state, registry, view, player);
}

export function updateAi(state: GameState, registry: RulesRegistry): void {
  for (const player of state.players) {
    if (player.control !== 'ai' || player.eliminated || state.tick < player.ai.nextThinkTick) continue;
    player.ai.nextThinkTick = state.tick + AI_BALANCE.thinkTicks[player.difficulty];
    runAiPlayer(state, registry, player);
  }
}

export function aiProducerForUnit(state: GameState, registry: RulesRegistry, playerId: number, unit: UnitRules): BuildingEntity | undefined {
  const producer = ownBuildings(state, playerId, unit.producer, registry)[0];
  return producer ? getBuilding(state, producer.id) : undefined;
}
