import { distanceSquared, tileIndex } from './geometry';
import type { RulesRegistry } from './rules';
import { sightRange } from './rules';
import type {
  BuildingEntity,
  Entity,
  GameEvent,
  GameState,
  GameView,
  PlayerState,
  Point,
  PublicPlayer,
  UnitEntity,
} from './types';

function centerOf(entity: Entity): Point {
  return entity.kind === 'building'
    ? { x: entity.x + (entity.width - 1) / 2, y: entity.y + (entity.height - 1) / 2 }
    : entity;
}

function blocksSightTerrain(state: GameState, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= state.map.width || y >= state.map.height) return true;
  const terrain = state.map.terrain[tileIndex(state.map, x, y)];
  return terrain === 'forest' || terrain === 'rock';
}

function hasLineOfSight(state: GameState, from: Point, to: Point): boolean {
  const startX = Math.round(from.x);
  const startY = Math.round(from.y);
  const targetX = Math.round(to.x);
  const targetY = Math.round(to.y);
  let x = startX;
  let y = startY;
  const dx = Math.abs(targetX - startX);
  const dy = Math.abs(targetY - startY);
  const stepX = startX < targetX ? 1 : -1;
  const stepY = startY < targetY ? 1 : -1;
  let error = dx - dy;
  while (true) {
    const isStart = x === startX && y === startY;
    const isTarget = x === targetX && y === targetY;
    if (!isStart && !isTarget && blocksSightTerrain(state, x, y)) return false;
    if (isTarget) return true;
    const doubled = error * 2;
    if (doubled > -dy) { error -= dy; x += stepX; }
    if (doubled < dx) { error += dx; y += stepY; }
  }
}

function markCircle(state: GameState, player: PlayerState, center: Point, radius: number): void {
  const map = state.map;
  const minimumX = Math.max(0, Math.floor(center.x - radius));
  const maximumX = Math.min(map.width - 1, Math.ceil(center.x + radius));
  const minimumY = Math.max(0, Math.floor(center.y - radius));
  const maximumY = Math.min(map.height - 1, Math.ceil(center.y + radius));
  const radiusSquared = radius * radius;
  const recipients = state.players.filter((candidate) => candidate.team === player.team && !candidate.eliminated);

  for (let y = minimumY; y <= maximumY; y += 1) {
    for (let x = minimumX; x <= maximumX; x += 1) {
      if (distanceSquared(center, { x, y }) > radiusSquared) continue;
      if (!hasLineOfSight(state, center, { x, y })) continue;
      const index = tileIndex(map, x, y);
      for (const recipient of recipients) {
        recipient.visible[index] = 1;
        recipient.explored[index] = 1;
      }
    }
  }
}

/** Recompute at 10 Hz; rendering and targeting never use unfiltered state for enemies. */
export function recomputeVisibility(state: GameState, registry: RulesRegistry, force = false): void {
  if (!force && state.tick % 2 !== 0) return;
  for (const player of state.players) player.visible.fill(0);

  for (const unit of state.units) {
    const owner = state.players[unit.ownerId];
    if (!owner || owner.eliminated) continue;
    const rules = registry.getUnit(unit.typeId);
    const sight = sightRange(registry, unit.typeId, owner.faction, rules?.sight ?? 5);
    markCircle(state, owner, unit, sight);
  }
  for (const building of state.buildings) {
    const owner = state.players[building.ownerId];
    if (!owner || owner.eliminated || !building.active) continue;
    const rules = registry.getBuilding(building.typeId);
    const sight = sightRange(registry, building.typeId, owner.faction, rules?.sight ?? 6);
    markCircle(state, owner, centerOf(building), sight);
  }
}

export function isTileVisible(state: GameState, playerId: number, point: Point): boolean {
  const player = state.players[playerId];
  const x = Math.max(0, Math.min(state.map.width - 1, Math.round(point.x)));
  const y = Math.max(0, Math.min(state.map.height - 1, Math.round(point.y)));
  return player?.visible[tileIndex(state.map, x, y)] === 1;
}

export function isTileExplored(state: GameState, playerId: number, point: Point): boolean {
  const player = state.players[playerId];
  const x = Math.max(0, Math.min(state.map.width - 1, Math.round(point.x)));
  const y = Math.max(0, Math.min(state.map.height - 1, Math.round(point.y)));
  return player?.explored[tileIndex(state.map, x, y)] === 1;
}

export function areEnemies(state: GameState, firstPlayerId: number, secondPlayerId: number): boolean {
  return state.players[firstPlayerId]?.team !== state.players[secondPlayerId]?.team;
}

export function canSeeEntity(state: GameState, playerId: number, entity: Entity): boolean {
  const viewer = state.players[playerId];
  const owner = state.players[entity.ownerId];
  if (!viewer || !owner) return false;
  return isTileVisible(state, playerId, centerOf(entity));
}

function publicPlayer(player: PlayerState): PublicPlayer {
  return {
    id: player.id,
    slot: player.slot,
    name: player.name,
    faction: player.faction,
    team: player.team,
    control: player.control,
    difficulty: player.difficulty,
    color: player.color,
    emblem: player.emblem,
    eliminated: player.eliminated,
  };
}

function filteredUnit(state: GameState, viewer: PlayerState, unit: UnitEntity): UnitEntity {
  if (unit.ownerId === viewer.id) return unit;
  const previousVisible = isTileVisible(state, viewer.id, { x: unit.previousX, y: unit.previousY });
  return {
    ...unit,
    orders: [],
    path: [],
    targetId: undefined,
    veinId: undefined,
    yardId: undefined,
    lastOrder: undefined,
    carryingGold: 0,
    previousX: previousVisible ? unit.previousX : unit.x,
    previousY: previousVisible ? unit.previousY : unit.y,
    combatOrigin: undefined,
    suppressedTargetId: undefined,
    suppressedUntilTick: undefined,
    setupProgress: 0,
    stuckTicks: 0,
    pathRevision: 0,
    cooldown: 0,
  };
}

function filteredBuilding(state: GameState, viewer: PlayerState, building: BuildingEntity, visible: boolean): BuildingEntity {
  if (building.ownerId === viewer.id) return building;
  if (visible) {
    return {
      ...building,
      queue: [],
      rallyPoint: undefined,
      targetId: undefined,
      cooldown: 0,
    };
  }
  return {
    ...building,
    health: 0,
    queue: [],
    rallyPoint: undefined,
    constructionRemaining: 0,
    constructionTotal: 0,
    targetId: undefined,
    cooldown: 0,
    attackFlash: 0,
    gateOpen: undefined,
    gateOpenTicks: undefined,
    repairActive: undefined,
    storedGold: 0,
    active: false,
    lastSeen: true,
  };
}

function eventVisible(state: GameState, viewer: PlayerState, event: GameEvent): boolean {
  if (event.type === 'matchEnd' || event.type === 'eliminated') return true;
  if ('playerId' in event) return event.playerId === viewer.id;
  if (event.type !== 'attack') return false;
  if (event.ownerId === viewer.id) return true;
  const source = state.units.find((unit) => unit.id === event.sourceId)
    ?? state.buildings.find((building) => building.id === event.sourceId);
  const target = state.units.find((unit) => unit.id === event.targetId)
    ?? state.buildings.find((building) => building.id === event.targetId);
  return (source ? canSeeEntity(state, viewer.id, source) : isTileVisible(state, viewer.id, event))
    || (target ? canSeeEntity(state, viewer.id, target) : isTileVisible(state, viewer.id, { x: event.targetX, y: event.targetY }));
}

export function filterGameEvents(state: GameState, viewer: PlayerState, events: GameEvent[]): GameEvent[] {
  return events.filter((event) => eventVisible(state, viewer, event));
}

export function getGameView(state: GameState, playerId: number): GameView {
  const viewer = state.players[playerId];
  if (!viewer) throw new Error(`Unknown viewing player ${playerId}`);
  const lastSeen = new Set<number>();
  const units = state.units
    .filter((unit) => unit.ownerId === playerId || isTileVisible(state, playerId, unit))
    .map((unit) => filteredUnit(state, viewer, unit));
  const buildings = state.buildings
    .filter((building) => building.ownerId === playerId || isTileExplored(state, playerId, centerOf(building)))
    .map((building) => {
      const visible = building.ownerId === playerId || isTileVisible(state, playerId, centerOf(building));
      if (!visible && building.ownerId !== playerId) lastSeen.add(building.id);
      return filteredBuilding(state, viewer, building, visible);
    });
  const terrain = state.map.terrain.map((terrain, index) => viewer.explored[index] ? terrain : 'unknown' as const);
  const starts = state.map.starts
    .filter((start) => viewer.explored[tileIndex(state.map, Math.round(start.x), Math.round(start.y))])
    .map((start) => ({ ...start }));
  const goldVeins = state.map.goldVeins
    .filter((vein) => viewer.explored[tileIndex(state.map, Math.round(vein.x), Math.round(vein.y))])
    .map((vein) => {
      const visible = isTileVisible(state, playerId, vein);
      return visible ? { ...vein } : { ...vein, amount: -1, maxAmount: 0 };
    });

  return {
    tick: state.tick,
    status: state.status,
    winningTeam: state.winningTeam,
    map: { ...state.map, terrain, goldVeins, starts },
    playerId,
    player: viewer,
    players: state.players.map(publicPlayer),
    units,
    buildings,
    explored: viewer.explored,
    visible: viewer.visible,
    events: state.events.filter((event) => eventVisible(state, viewer, event)),
    selectedLastSeen: lastSeen,
  };
}
