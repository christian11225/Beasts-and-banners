import { issueCommand } from './commands';
import { autoPlaceAiBuilding, hasActiveRole, productionBlockReason } from './economy';
import { distance, distanceSquared, tileIndex } from './geometry';
import type { BuildingRole, RulesRegistry, UnitRole, UnitRules } from './rules';
import { buildingCenter, entityPoint, getBuilding } from './state';
import type { AiDifficulty, BuildingEntity, Entity, GameState, GameView, PlayerState, Point, UnitEntity } from './types';
import { getGameView } from './visibility';

const THINK_INTERVAL: Record<AiDifficulty, number> = { easy: 60, normal: 30, hard: 15 };
const ATTACK_INTERVAL: Record<AiDifficulty, number> = { easy: 240, normal: 140, hard: 90 };
const ARMY_THRESHOLD: Record<AiDifficulty, number> = { easy: 5, normal: 3, hard: 2 };

function ownBuildings(state: GameState, playerId: number, role?: BuildingRole, registry?: RulesRegistry): BuildingEntity[] {
  return state.buildings.filter((building) => {
    if (building.ownerId !== playerId || !building.active || building.constructionRemaining > 0) return false;
    return !role || registry?.getBuilding(building.typeId)?.role === role;
  });
}

function queuedRole(state: GameState, registry: RulesRegistry, player: PlayerState, role: BuildingRole): boolean {
  return player.buildQueue.some((order) => registry.getBuilding(order.buildingTypeId)?.role === role);
}

function ensureBuilding(state: GameState, registry: RulesRegistry, player: PlayerState, role: BuildingRole, reserve = 0): boolean {
  if (ownBuildings(state, player.id, role, registry).length > 0 || queuedRole(state, registry, player, role)) return false;
  const definition = registry.buildingsForFaction(player.faction).find((building) => building.role === role);
  if (!definition || player.gold < definition.cost + reserve) return false;
  const building = ownBuildings(state, player.id, 'keep', registry)[0];
  const result = issueCommand(state, registry, {
    type: 'enqueueBuilding', playerId: player.id, buildingTypeId: definition.id,
  });
  return result.ok && Boolean(building);
}

function militaryUnits(state: GameState, registry: RulesRegistry, playerId: number): UnitEntity[] {
  return state.units.filter((unit) => {
    if (unit.ownerId !== playerId) return false;
    const rules = registry.getUnit(unit.typeId);
    return Boolean(rules?.weapon && rules.role !== 'scout' && rules.role !== 'economy');
  });
}

function enemyTeam(view: GameView, entity: Entity): number | undefined {
  return view.players.find((player) => player.id === entity.ownerId)?.team;
}

function visibleEnemies(view: GameView): Entity[] {
  const ownTeam = view.players.find((player) => player.id === view.playerId)?.team;
  return [...view.units, ...view.buildings].filter((entity) => (
    enemyTeam(view, entity) !== ownTeam && (entity.kind === 'unit' || !view.selectedLastSeen.has(entity.id))
  ));
}

function nearestEntity(from: Point, entities: Entity[]): Entity | undefined {
  return [...entities].sort((a, b) => distanceSquared(from, entityPoint(a)) - distanceSquared(from, entityPoint(b)) || a.id - b.id)[0];
}

function tryDefense(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): boolean {
  const keep = ownBuildings(state, player.id, 'keep', registry)[0];
  if (!keep) return false;
  const center = buildingCenter(keep);
  const threats = visibleEnemies(view).filter((entity) => entity.kind === 'unit' && distance(entityPoint(entity), center) <= 11);
  if (threats.length === 0) return false;
  const defenders = militaryUnits(state, registry, player.id).filter((unit) => distance(unit, center) <= 13);
  if (defenders.length === 0) return false;
  const target = nearestEntity(center, threats);
  if (!target) return false;
  const result = issueCommand(state, registry, {
    type: 'attack', playerId: player.id, unitIds: defenders.map((unit) => unit.id), targetId: target.id,
  });
  return result.ok;
}

function tryScout(state: GameState, registry: RulesRegistry, player: PlayerState): void {
  if (state.tick < player.ai.nextScoutTick) return;
  player.ai.nextScoutTick = state.tick + THINK_INTERVAL[player.difficulty] * 4;
  const scouts = state.units.filter((unit) => unit.ownerId === player.id && registry.getUnit(unit.typeId)?.role === 'scout');
  const scout = scouts.find((unit) => unit.orders.length === 0);
  if (!scout) return;
  const unexploredStarts = state.map.starts.filter((start) => !player.explored[tileIndex(state.map, Math.round(start.x), Math.round(start.y))]);
  const destination = unexploredStarts.sort((a, b) => distanceSquared(scout, a) - distanceSquared(scout, b))[0]
    ?? { x: Math.floor(state.map.width / 2), y: Math.floor(state.map.height / 2) };
  issueCommand(state, registry, { type: 'move', playerId: player.id, unitIds: [scout.id], point: destination });
}

function reserveGold(state: GameState, registry: RulesRegistry, player: PlayerState): number {
  let reserve = 0;
  if (ownBuildings(state, player.id, 'goldYard', registry).length === 0 && !queuedRole(state, registry, player, 'goldYard')) {
    const yard = registry.buildingsForFaction(player.faction).find((building) => building.role === 'goldYard');
    reserve += yard?.cost ?? 250;
  }
  if (ownBuildings(state, player.id, 'barracks', registry).length === 0 && !queuedRole(state, registry, player, 'barracks')) {
    const barracks = registry.buildingsForFaction(player.faction).find((building) => building.role === 'barracks');
    reserve += barracks?.cost ?? 180;
  }
  return reserve;
}

function tryEconomy(state: GameState, registry: RulesRegistry, player: PlayerState): boolean {
  const yards = ownBuildings(state, player.id, 'goldYard', registry);
  if (yards.length === 0 && !queuedRole(state, registry, player, 'goldYard')) return ensureBuilding(state, registry, player, 'goldYard');
  const carts = state.units.filter((unit) => unit.ownerId === player.id && registry.getUnit(unit.typeId)?.canHarvest);
  if (yards.length > 0 && carts.length === 0) {
    const cart = registry.unitsForFaction(player.faction).find((unit) => unit.canHarvest);
    if (cart && player.gold >= cart.cost) {
      return issueCommand(state, registry, { type: 'trainUnit', playerId: player.id, buildingId: yards[0].id, unitTypeId: cart.id }).ok;
    }
  }
  if (ownBuildings(state, player.id, 'barracks', registry).length === 0 && !queuedRole(state, registry, player, 'barracks')) {
    return ensureBuilding(state, registry, player, 'barracks');
  }
  return false;
}

function tryAdvancedBuildings(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  if (!hasActiveRole(state, registry, player.id, 'barracks')) return;
  const armySize = militaryUnits(state, registry, player.id).length;
  const reserve = reserveGold(state, registry, player);
  const visibleWalls = view.buildings.some((building) => {
    const role = registry.getBuilding(building.typeId)?.role;
    return (role === 'wall' || role === 'gate') && enemyTeam(view, building) !== player.team && !view.selectedLastSeen.has(building.id);
  });
  if ((player.difficulty === 'hard' && visibleWalls) || armySize >= 3) {
    ensureBuilding(state, registry, player, 'siegeWorkshop', reserve + 120);
  }
  if (armySize >= (player.difficulty === 'easy' ? 5 : 2)) {
    ensureBuilding(state, registry, player, 'heavy', reserve + 180);
  }
  const outposts = ownBuildings(state, player.id, 'outpost', registry).length;
  if (outposts === 0 && !queuedRole(state, registry, player, 'outpost') && player.gold >= 500 + reserve) {
    ensureBuilding(state, registry, player, 'outpost', reserve);
  }
}

function unitScore(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState, unit: UnitRules): number {
  let score = 1;
  if (unit.role === 'infantry') score += player.difficulty === 'easy' ? 3 : 1.5;
  if (unit.role === 'ranged') score += player.difficulty === 'easy' ? 0.5 : 2;
  if (unit.role === 'cavalry') score += player.difficulty === 'hard' ? 2 : 1;
  if (unit.role === 'siege' || unit.role === 'beast') score += player.difficulty === 'hard' ? 2 : 0.5;
  if (player.difficulty === 'hard' && unit.weapon) {
    const enemies = view.units.filter((entity) => enemyTeam(view, entity) !== player.team);
    for (const enemy of enemies) {
      const armor = registry.getUnit(enemy.typeId)?.armor;
      if (armor) score += (unit.weapon.damageVs?.[armor] ?? 1) * 0.35;
    }
    const needsSiege = view.buildings.some((building) => {
      const role = registry.getBuilding(building.typeId)?.role;
      return (role === 'wall' || role === 'gate') && enemyTeam(view, building) !== player.team;
    });
    if (needsSiege && unit.weapon.targets.some((target) => target === 'wall' || target === 'gate')) score += 5;
  }
  return score;
}

function tryProduction(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): boolean {
  const producers = ownBuildings(state, player.id, undefined, registry).filter((building) => building.queue.length < registry.balance.maxProductionQueue);
  const armySize = militaryUnits(state, registry, player.id).length;
  const advancedRoles: BuildingRole[] = ['heavy', 'siegeWorkshop'];
  let reserve = reserveGold(state, registry, player);
  const advancedArmyThreshold = player.difficulty === 'easy' ? 5 : player.difficulty === 'hard' ? 2 : 3;
  if (armySize >= advancedArmyThreshold) {
    for (const role of advancedRoles) {
      if (hasActiveRole(state, registry, player.id, role) || queuedRole(state, registry, player, role)) continue;
      reserve += registry.buildingsForFaction(player.faction).find((building) => building.role === role)?.cost ?? 0;
    }
  }
  const advancedProduction = advancedRoles.some((role) => (
    hasActiveRole(state, registry, player.id, role) || queuedRole(state, registry, player, role)
  ));
  const reserveAdvancedPlaces = advancedProduction && armySize >= (player.difficulty === 'easy' ? 16 : 12);
  const rotation: readonly UnitRole[][] = [
    ['infantry'],
    ['ranged'],
    ['siege', 'beast', 'infantry'],
    ['cavalry', 'beast'],
  ];
  const preferredRoles = rotation[armySize % rotation.length];
  const candidates = registry.unitsForFaction(player.faction)
    .filter((unit) => !unit.canHarvest && unit.role !== 'scout')
    .filter((unit) => !reserveAdvancedPlaces || unit.producer !== 'barracks')
    .filter((unit) => producers.some((building) => registry.getBuilding(building.typeId)?.role === unit.producer))
    .filter((unit) => player.gold - unit.cost >= reserve)
    .map((unit) => ({
      unit,
      score: unitScore(state, registry, view, player, unit) + (preferredRoles.includes(unit.role) ? 4 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.unit.cost - b.unit.cost || a.unit.id.localeCompare(b.unit.id));
  for (const candidate of candidates.slice(0, 4)) {
    const producer = producers
      .filter((building) => registry.getBuilding(building.typeId)?.role === candidate.unit.producer)
      .sort((a, b) => a.queue.length - b.queue.length || a.id - b.id)[0];
    if (!producer) continue;
    if (productionBlockReason(state, registry, player.id, producer.id, candidate.unit.id)) continue;
    return issueCommand(state, registry, {
      type: 'trainUnit', playerId: player.id, buildingId: producer.id, unitTypeId: candidate.unit.id,
    }).ok;
  }
  return false;
}

function tryAlliedAssist(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): boolean {
  const keep = ownBuildings(state, player.id, 'keep', registry)[0];
  if (!keep) return false;
  const enemies = visibleEnemies(view);
  const ownKeepSafe = !enemies.some((entity) => entity.kind === 'unit' && distance(entityPoint(entity), buildingCenter(keep)) <= 10);
  if (!ownKeepSafe) return false;
  const alliedKeeps = view.buildings.filter((building) => {
    const owner = view.players.find((candidate) => candidate.id === building.ownerId);
    return owner && owner.id !== player.id && owner.team === player.team && registry.getBuilding(building.typeId)?.role === 'keep';
  });
  for (const alliedKeep of alliedKeeps) {
    const threat = nearestEntity(buildingCenter(alliedKeep), enemies.filter((entity) => entity.kind === 'unit' && distance(entityPoint(entity), buildingCenter(alliedKeep)) <= 12));
    if (!threat) continue;
    const army = militaryUnits(state, registry, player.id);
    const helpers = army.slice(0, Math.max(1, Math.floor(army.length / 2)));
    if (helpers.length === 0) return false;
    return issueCommand(state, registry, {
      type: 'attack', playerId: player.id, unitIds: helpers.map((unit) => unit.id), targetId: threat.id,
    }).ok;
  }
  return false;
}

function tryAttack(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): void {
  if (state.tick < player.ai.attackTick) return;
  const army = militaryUnits(state, registry, player.id);
  if (army.length < ARMY_THRESHOLD[player.difficulty]) return;
  const center = army.reduce((sum, unit) => ({ x: sum.x + unit.x / army.length, y: sum.y + unit.y / army.length }), { x: 0, y: 0 });
  const enemies = visibleEnemies(view);
  const target = nearestEntity(center, enemies.filter((entity) => entity.kind !== 'building' || registry.getBuilding(entity.typeId)?.role !== 'wall'));
  const visibleWall = nearestEntity(center, view.buildings.filter((building) => {
    const role = registry.getBuilding(building.typeId)?.role;
    return (role === 'wall' || role === 'gate') && enemyTeam(view, building) !== player.team && !view.selectedLastSeen.has(building.id);
  }));

  if (player.difficulty === 'hard' && visibleWall && distance(entityPoint(visibleWall), center) <= 10) {
    const siege = army.filter((unit) => registry.getUnit(unit.typeId)?.weapon?.targets.some((targetType) => targetType === 'wall' || targetType === 'gate'));
    if (siege.length === 0) {
      const keep = ownBuildings(state, player.id, 'keep', registry)[0];
      if (keep) issueCommand(state, registry, {
        type: 'move', playerId: player.id, unitIds: army.map((unit) => unit.id), point: buildingCenter(keep),
      });
      ensureBuilding(state, registry, player, 'siegeWorkshop', 0);
      player.ai.attackTick = state.tick + 300;
      return;
    }
    const siegeResult = issueCommand(state, registry, {
      type: 'attack', playerId: player.id, unitIds: siege.map((unit) => unit.id), targetId: visibleWall.id,
    });
    if (siegeResult.ok) {
      player.ai.attackTick = state.tick + ATTACK_INTERVAL[player.difficulty];
      return;
    }
  }

  if (target) {
    const result = issueCommand(state, registry, {
      type: 'attack', playerId: player.id, unitIds: army.map((unit) => unit.id), targetId: target.id,
    });
    if (result.ok) {
      player.ai.targetPoint = { ...entityPoint(target) };
      player.ai.attackTick = state.tick + ATTACK_INTERVAL[player.difficulty];
      return;
    }
  }

  const lastSeen = view.buildings.filter((building) => view.selectedLastSeen.has(building.id) && enemyTeam(view, building) !== player.team);
  const remembered = nearestEntity(center, lastSeen);
  const destination = remembered ? entityPoint(remembered) : state.map.starts
    .filter((start) => distance(start, player.start) > 1)
    .sort((a, b) => distanceSquared(center, a) - distanceSquared(center, b))[0];
  if (!destination) return;
  const result = issueCommand(state, registry, {
    type: 'attackMove', playerId: player.id, unitIds: army.map((unit) => unit.id), point: destination,
  });
  if (result.ok) {
    player.ai.targetPoint = { ...destination };
    player.ai.attackTick = state.tick + ATTACK_INTERVAL[player.difficulty];
  }
}

function placementPreference(state: GameState, registry: RulesRegistry, view: GameView, player: PlayerState): Point | undefined {
  const order = player.buildQueue[0];
  if (!order) return undefined;
  const role = registry.getBuilding(order.buildingTypeId)?.role;
  if (role !== 'outpost') return undefined;
  const keep = ownBuildings(state, player.id, 'keep', registry)[0];
  if (!keep) return undefined;
  const center = buildingCenter(keep);
  const vein = view.map.goldVeins.filter((candidate) => candidate.amount !== 0)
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
  tryProduction(state, registry, view, player);
  tryScout(state, registry, player);
  if (!defending && !tryAlliedAssist(state, registry, view, player)) tryAttack(state, registry, view, player);
}

export function updateAi(state: GameState, registry: RulesRegistry): void {
  for (const player of state.players) {
    if (player.control !== 'ai' || player.eliminated || state.tick < player.ai.nextThinkTick) continue;
    player.ai.nextThinkTick = state.tick + THINK_INTERVAL[player.difficulty];
    runAiPlayer(state, registry, player);
  }
}

export function aiProducerForUnit(state: GameState, registry: RulesRegistry, playerId: number, unit: UnitRules): BuildingEntity | undefined {
  const producer = ownBuildings(state, playerId, unit.producer, registry)[0];
  return producer ? getBuilding(state, producer.id) : undefined;
}
