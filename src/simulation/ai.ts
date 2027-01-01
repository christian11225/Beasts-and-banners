import { AI_BALANCE } from '../game-data/balance';
import { issueCommand } from './commands';
import { autoPlaceAiBuilding, hasActiveRole, productionBlockReason, validatePlacement } from './economy';
import { distance, distanceSquared, tileIndex } from './geometry';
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
 * Builds a straight defensive wall line with a gate in the middle, facing the
 * nearest explored enemy start. Own and allied units pass through the gate, so
 * the line never traps the AI's own army or gold carts. Every tile is
 * validated before any gold is spent; if no distance works the plan is
 * retried later. Hard builds longer lines than Easy.
 */
function tryWalls(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  if (state.tick < player.ai.nextWallTick) return;
  const segments = AI_BALANCE.wallSegments[player.difficulty];
  const existing = activeRoleBuildings(state, registry, player.id, 'wall').length
    + activeRoleBuildings(state, registry, player.id, 'gate').length;
  if (existing >= segments) return;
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
  const totalCost = wall.cost * (segments - 1) + gate.cost;
  if (player.gold < totalCost + reserveGold(state, registry, player)) {
    player.ai.nextWallTick = state.tick + 200;
    return;
  }
  const center = aiAnchorCenter(state, registry, player);
  const toward = view.map.starts
    .filter((start) => distance(start, player.start) > 1)
    .sort((a, b) => distanceSquared(center, a) - distanceSquared(center, b))[0]
    ?? { x: view.map.width / 2, y: view.map.height / 2 };
  const length = Math.max(0.001, distance(center, toward));
  const direction = { x: (toward.x - center.x) / length, y: (toward.y - center.y) / length };
  const perpendicular = { x: -direction.y, y: direction.x };
  const gateIndex = Math.floor(segments / 2);

  for (const distanceFromHome of [4, 5, 6, 7]) {
    const points: Point[] = [];
    for (let index = 0; index < segments; index += 1) {
      const offset = index - (segments - 1) / 2;
      points.push({
        x: Math.round(center.x + direction.x * distanceFromHome + perpendicular.x * offset),
        y: Math.round(center.y + direction.y * distanceFromHome + perpendicular.y * offset),
      });
    }
    if (new Set(points.map((point) => `${point.x},${point.y}`)).size !== points.length) continue;
    const valid = points.every((point, index) => (
      !validatePlacement(state, registry, player.id, index === gateIndex ? gate : wall, point)
    ));
    if (!valid) continue;
    const left = points.slice(0, gateIndex);
    const right = points.slice(gateIndex + 1);
    let built = false;
    if (left.length > 0) built = issueCommand(state, registry, {
      type: 'constructPassage', playerId: player.id, buildingTypeId: wall.id, points: left,
    }).ok || built;
    built = issueCommand(state, registry, {
      type: 'constructPassage', playerId: player.id, buildingTypeId: gate.id, points: [points[gateIndex]],
    }).ok || built;
    if (right.length > 0) built = issueCommand(state, registry, {
      type: 'constructPassage', playerId: player.id, buildingTypeId: wall.id, points: right,
    }).ok || built;
    player.ai.nextWallTick = state.tick + (built ? AI_BALANCE.wallCooldownTicks[player.difficulty] : 300);
    return;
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
