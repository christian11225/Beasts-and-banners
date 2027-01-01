import { distance, distanceSquared, tileIndex } from './geometry';
import { normalizeSeed } from './random';
import type { RulesRegistry } from './rules';
import type {
  BuildingEntity,
  Entity,
  GameState,
  MatchSummary,
  PlayerState,
  PlayerStats,
  Point,
  SimulationMap,
  SkirmishConfig,
  StartPosition,
  UnitEntity,
} from './types';

export const TEAM_COLORS = ['#4f8ec9', '#c85f55', '#65a30d', '#d4a72c', '#9b59b6', '#38a3a5', '#e67e22', '#ecf0f1'] as const;
const TEAM_EMBLEMS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'] as const;

export function emptyStats(): PlayerStats {
  return {
    goldMined: 0,
    goldSpent: 0,
    goldRaided: 0,
    goldStolen: 0,
    companiesTrained: 0,
    companiesLost: 0,
    unitsTrained: 0,
    unitsLost: 0,
    buildingsConstructed: 0,
    buildingsLost: 0,
    buildingsDestroyed: 0,
    enemiesDestroyed: 0,
  };
}

export function validateSkirmishConfig(config: SkirmishConfig, map: SimulationMap): string | undefined {
  if (config.players.length < 2) return 'Add at least one opponent.';
  if (config.players.length > map.starts.length) return 'The selected map does not have enough start positions.';
  if (config.players.filter((player) => player.control === 'human').length !== 1) return 'Exactly one human player is required.';
  if (new Set(config.players.map((player) => player.slot)).size !== config.players.length) return 'Each player needs a unique slot.';
  if (new Set(config.players.map((player) => player.team)).size < 2) return 'At least two opposing teams are required.';
  const requestedStarts = config.players.map((player) => player.startPositionId).filter(Boolean);
  if (new Set(requestedStarts).size !== requestedStarts.length) return 'Two players cannot use the same start position.';
  for (const player of config.players) {
    if (player.startPositionId && !map.starts.some((start) => start.id === player.startPositionId)) return 'An unknown start position was selected.';
    if (player.team < 0 || !Number.isInteger(player.team)) return 'Teams must be non-negative integers.';
  }
  return undefined;
}

function assignStarts(config: SkirmishConfig, map: SimulationMap): StartPosition[] {
  const ordered = [...config.players].sort((a, b) => a.slot - b.slot);
  const assigned = new Map<number, StartPosition>();
  const used = new Set<string>();

  for (const player of ordered) {
    if (player.startPositionId) {
      const start = map.starts.find((candidate) => candidate.id === player.startPositionId)!;
      assigned.set(player.slot, start);
      used.add(start.id);
    }
  }

  for (const player of ordered) {
    if (assigned.has(player.slot)) continue;
    const available = map.starts.filter((start) => !used.has(start.id));
    const teammates = ordered
      .filter((candidate) => candidate.slot !== player.slot && candidate.team === player.team && assigned.has(candidate.slot))
      .map((candidate) => assigned.get(candidate.slot)!);
    const enemies = ordered
      .filter((candidate) => candidate.team !== player.team && assigned.has(candidate.slot))
      .map((candidate) => assigned.get(candidate.slot)!);
    let best = available[0];
    let bestScore = Number.POSITIVE_INFINITY;
    for (const start of available) {
      let score: number;
      if (teammates.length > 0) {
        score = Math.min(...teammates.map((mate) => distance(start, mate)));
      } else if (enemies.length > 0) {
        score = -Math.min(...enemies.map((enemy) => distance(start, enemy)));
      } else {
        const preferred = map.starts[player.slot % map.starts.length];
        score = start.id === preferred.id ? 0 : distance(start, preferred) + 0.5;
      }
      if (score < bestScore) {
        best = start;
        bestScore = score;
      }
    }
    if (!best) throw new Error('No start position is available.');
    assigned.set(player.slot, best);
    used.add(best.id);
  }
  return ordered.map((player) => assigned.get(player.slot)!);
}

export function createInitialState(config: SkirmishConfig, map: SimulationMap, registry: RulesRegistry): GameState {
  const validationError = validateSkirmishConfig(config, map);
  if (validationError) throw new Error(validationError);
  const ordered = [...config.players].sort((a, b) => a.slot - b.slot);
  const starts = assignStarts(config, map);
  const players: PlayerState[] = ordered.map((player, id) => ({
    id,
    slot: player.slot,
    name: player.name ?? (player.control === 'human' ? 'Commander' : `AI ${player.slot + 1}`),
    faction: player.faction,
    team: player.team,
    control: player.control,
    difficulty: player.difficulty,
    gold: registry.balance.startGold,
    pendingRefund: 0,
    color: TEAM_COLORS[player.team % TEAM_COLORS.length],
    emblem: TEAM_EMBLEMS[player.team % TEAM_EMBLEMS.length],
    start: starts[id],
    eliminated: false,
    usedPopulation: 0,
    reservedPopulation: 0,
    buildQueue: [],
    explored: new Uint8Array(map.width * map.height),
    visible: new Uint8Array(map.width * map.height),
    stats: emptyStats(),
    ai: {
      nextThinkTick: 20 + id * 3,
      nextScoutTick: 40 + id * 5,
      nextProductionTick: 0,
      nextWallTick: 0,
      attackTick: 0,
      lastArmySize: 0,
      stuckTicks: 0,
    },
  }));
  const state: GameState = {
    tick: 0,
    seed: config.seed >>> 0,
    rngState: normalizeSeed(config.seed),
    map: {
      ...map,
      terrain: [...map.terrain],
      starts: map.starts.map((start) => ({ ...start })),
      goldVeins: map.goldVeins.map((vein) => ({ ...vein })),
    },
    players,
    units: [],
    buildings: [],
    nextId: 1,
    nextOrderId: 1,
    navigationRevision: 0,
    status: 'playing',
    events: [],
  };

  for (const player of players) {
    const keep = registry.buildingsForFaction(player.faction).find((building) => building.role === 'keep');
    if (!keep) throw new Error(`Missing Keep definition for ${player.faction}`);
    const building = createBuilding(state, registry, player.id, keep.id, {
      x: player.start.x - Math.floor(keep.width / 2),
      y: player.start.y - Math.floor(keep.height / 2),
    });
    building.constructionRemaining = 0;
    const units = registry.unitsForFaction(player.faction);
    const company = units.find((unit) => unit.members === 10 && unit.role === 'infantry');
    const scout = units.find((unit) => unit.role === 'scout');
    if (company) spawnUnit(state, registry, player.id, company.id, player.start);
    if (scout) spawnUnit(state, registry, player.id, scout.id, player.start);
  }
  return state;
}

export function getUnit(state: GameState, id: number): UnitEntity | undefined {
  return state.units.find((unit) => unit.id === id);
}

export function getBuilding(state: GameState, id: number): BuildingEntity | undefined {
  return state.buildings.find((building) => building.id === id);
}

export function getEntity(state: GameState, id: number): Entity | undefined {
  return getUnit(state, id) ?? getBuilding(state, id);
}

export function buildingCenter(building: BuildingEntity): Point {
  return { x: building.x + (building.width - 1) / 2, y: building.y + (building.height - 1) / 2 };
}

export function entityPoint(entity: Entity): Point {
  return entity.kind === 'building' ? buildingCenter(entity) : entity;
}

export function buildingTiles(building: BuildingEntity): Point[] {
  const tiles: Point[] = [];
  for (let y = 0; y < building.height; y += 1) {
    for (let x = 0; x < building.width; x += 1) tiles.push({ x: building.x + x, y: building.y + y });
  }
  return tiles;
}

export function createBuilding(
  state: GameState,
  registry: RulesRegistry,
  ownerId: number,
  typeId: string,
  point: Point,
  constructionTicks = 0,
): BuildingEntity {
  const rules = registry.getBuilding(typeId);
  if (!rules) throw new Error(`Unknown building type ${typeId}`);
  const building: BuildingEntity = {
    id: state.nextId++,
    kind: 'building',
    typeId,
    ownerId,
    x: Math.round(point.x),
    y: Math.round(point.y),
    width: rules.width,
    height: rules.height,
    health: rules.maxHealth,
    maxHealth: rules.maxHealth,
    constructionRemaining: constructionTicks,
    constructionTotal: constructionTicks,
    active: true,
    queue: [],
    cooldown: 0,
    attackFlash: 0,
    storedGold: 0,
  };
  state.buildings.push(building);
  return building;
}

export function isTerrainPassable(map: SimulationMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const terrain = map.terrain[tileIndex(map, x, y)];
  return terrain !== 'water' && terrain !== 'forest' && terrain !== 'rock' && terrain !== 'unknown';
}

export function isTerrainBuildable(map: SimulationMap, x: number, y: number): boolean {
  if (!isTerrainPassable(map, x, y)) return false;
  return map.terrain[tileIndex(map, x, y)] !== 'bridge';
}

export function isTileOccupiedByBuilding(state: GameState, x: number, y: number): boolean {
  return state.buildings.some((building) => (
    x >= building.x && y >= building.y && x < building.x + building.width && y < building.y + building.height
  ));
}

export function isTileOccupiedByUnit(state: GameState, x: number, y: number, ignoreId?: number): boolean {
  return state.units.some((unit) => unit.id !== ignoreId && Math.round(unit.x) === x && Math.round(unit.y) === y);
}

export function findSpawnPoint(state: GameState, center: Point, radius = 4, ignoreId?: number): Point | undefined {
  const centerX = Math.floor(center.x);
  const centerY = Math.floor(center.y);
  for (let ring = 0; ring <= radius; ring += 1) {
    const candidates: Point[] = [];
    for (let y = centerY - ring; y <= centerY + ring; y += 1) {
      for (let x = centerX - ring; x <= centerX + ring; x += 1) {
        if (Math.max(Math.abs(x - centerX), Math.abs(y - centerY)) !== ring) continue;
        if (!isTerrainPassable(state.map, x, y)) continue;
        if (isTileOccupiedByBuilding(state, x, y) || isTileOccupiedByUnit(state, x, y, ignoreId)) continue;
        candidates.push({ x, y });
      }
    }
    candidates.sort((a, b) => distanceSquared(a, center) - distanceSquared(b, center) || a.y - b.y || a.x - b.x);
    if (candidates[0]) return candidates[0];
  }
  return undefined;
}

export function spawnUnit(
  state: GameState,
  registry: RulesRegistry,
  ownerId: number,
  typeId: string,
  point: Point,
  countPopulation = true,
): UnitEntity {
  const rules = registry.getUnit(typeId);
  if (!rules) throw new Error(`Unknown unit type ${typeId}`);
  const spawn = findSpawnPoint(state, point, 6) ?? { x: Math.round(point.x), y: Math.round(point.y) };
  const unit: UnitEntity = {
    id: state.nextId++,
    kind: 'unit',
    typeId,
    ownerId,
    x: spawn.x,
    y: spawn.y,
    previousX: spawn.x,
    previousY: spawn.y,
    health: rules.maxHealth,
    maxHealth: rules.maxHealth,
    members: rules.members,
    maxMembers: rules.members,
    population: rules.population,
    radius: rules.radius,
    facing: 0,
    orders: [],
    path: [],
    pathIndex: 0,
    cooldown: 0,
    attackFlash: 0,
    state: 'idle',
    carryingGold: 0,
    harvestTimer: 0,
    stuckTicks: 0,
    pathRevision: -1,
  };
  state.units.push(unit);
  if (countPopulation) state.players[ownerId].usedPopulation += rules.population;
  return unit;
}

export function removeUnit(state: GameState, unit: UnitEntity, countAsLoss = true): void {
  const index = state.units.indexOf(unit);
  if (index < 0) return;
  state.units.splice(index, 1);
  const owner = state.players[unit.ownerId];
  owner.usedPopulation = Math.max(0, owner.usedPopulation - unit.population);
  if (countAsLoss) {
    owner.stats.unitsLost += 1;
    if (unit.maxMembers > 1) owner.stats.companiesLost += 1;
  }
}

export function releaseBuildingQueue(state: GameState, registry: RulesRegistry, building: BuildingEntity): void {
  const owner = state.players[building.ownerId];
  for (const order of building.queue) {
    const rules = registry.getUnit(order.unitTypeId);
    owner.reservedPopulation = Math.max(0, owner.reservedPopulation - (rules?.population ?? order.population));
  }
  building.queue = [];
}

/**
 * True while the player still has at least one building that counts for
 * Conquest. Walls and gates are excluded: a player is only eliminated when
 * every other building (including ones still under construction) is gone.
 */
export function hasNonPassageBuildings(state: GameState, registry: RulesRegistry, playerId: number): boolean {
  return state.buildings.some((building) => {
    if (building.ownerId !== playerId) return false;
    const role = registry.getBuilding(building.typeId)?.role;
    return role !== 'wall' && role !== 'gate';
  });
}

export function eliminatePlayer(state: GameState, playerId: number): void {
  const player = state.players[playerId];
  if (!player || player.eliminated) return;
  player.eliminated = true;
  player.gold = 0;
  player.pendingRefund = 0;
  player.buildQueue = [];
  player.reservedPopulation = 0;
  for (const unit of [...state.units]) {
    if (unit.ownerId === playerId) removeUnit(state, unit, false);
  }
  player.usedPopulation = 0;
  for (const building of state.buildings) {
    if (building.ownerId !== playerId) continue;
    building.queue = [];
    building.storedGold = 0;
    building.active = false;
    building.targetId = undefined;
  }
  // Eliminated players leave no structures behind: surviving walls and gates
  // would otherwise keep blocking movement and remain attackable ghosts.
  state.buildings = state.buildings.filter((building) => building.ownerId !== playerId);
  state.navigationRevision += 1;
  state.events.push({ type: 'eliminated', tick: state.tick, playerId });
}

export function checkMatchEnd(state: GameState): void {
  if (state.status !== 'playing') return;
  const survivingTeams = new Set(state.players.filter((player) => !player.eliminated).map((player) => player.team));
  if (survivingTeams.size > 1) return;
  state.status = 'finished';
  state.winningTeam = survivingTeams.size === 0 ? 'draw' : [...survivingTeams][0];
  state.events.push({ type: 'matchEnd', tick: state.tick, winningTeam: state.winningTeam });
}

export function getMatchSummary(state: GameState, ticksPerSecond: number): MatchSummary {
  return {
    tick: state.tick,
    durationSeconds: Math.floor(state.tick / ticksPerSecond),
    winningTeam: state.winningTeam ?? 'draw',
    players: state.players.map((player) => ({
      playerId: player.id,
      name: player.name,
      team: player.team,
      eliminated: player.eliminated,
      stats: { ...player.stats },
    })),
  };
}
