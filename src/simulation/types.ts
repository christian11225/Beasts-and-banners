export type FactionId = 'humans' | 'orcs' | 'elves';
export type AiDifficulty = 'easy' | 'normal' | 'hard';
export type PlayerControl = 'human' | 'ai';
export type MapSize = 'small' | 'medium' | 'large';
export type TerrainType = 'unknown' | 'grass' | 'road' | 'forest' | 'water' | 'rock' | 'bridge';

export interface Point {
  x: number;
  y: number;
}

export interface StartPosition extends Point {
  id: string;
  name: string;
}

export interface GoldVein extends Point {
  id: number;
  amount: number;
  maxAmount: number;
}

export interface SimulationMap {
  id: string;
  name: string;
  size: MapSize;
  width: number;
  height: number;
  description: string;
  terrain: TerrainType[];
  starts: StartPosition[];
  goldVeins: GoldVein[];
}

export interface PlayerConfig {
  slot: number;
  faction: FactionId;
  team: number;
  control: PlayerControl;
  difficulty: AiDifficulty;
  startPositionId?: string;
  name?: string;
}

export interface SkirmishConfig {
  mapId: string;
  seed: number;
  players: PlayerConfig[];
}

export interface PlayerStats {
  goldMined: number;
  goldSpent: number;
  goldRaided: number;
  goldStolen: number;
  companiesTrained: number;
  companiesLost: number;
  unitsTrained: number;
  unitsLost: number;
  buildingsConstructed: number;
  buildingsLost: number;
  buildingsDestroyed: number;
  enemiesDestroyed: number;
}

export interface BuildOrder {
  id: number;
  buildingTypeId: string;
  cost: number;
  totalTicks: number;
  remainingTicks: number;
  started: boolean;
  status: 'fabricating' | 'awaitingPlacement';
}

export interface ProductionOrder {
  id: number;
  unitTypeId: string;
  cost: number;
  population: number;
  totalTicks: number;
  remainingTicks: number;
  started: boolean;
  blocked: boolean;
}

export interface AiState {
  nextThinkTick: number;
  nextScoutTick: number;
  nextProductionTick: number;
  nextWallTick: number;
  attackTick: number;
  targetPoint?: Point;
  scoutTarget?: Point;
  targetPlayerId?: number;
  lastArmySize: number;
  stuckTicks: number;
}

export interface PlayerState {
  id: number;
  slot: number;
  name: string;
  faction: FactionId;
  team: number;
  control: PlayerControl;
  difficulty: AiDifficulty;
  gold: number;
  /** Canceled-order refunds waiting for physical gold capacity. */
  pendingRefund: number;
  color: string;
  emblem: string;
  start: StartPosition;
  eliminated: boolean;
  usedPopulation: number;
  reservedPopulation: number;
  buildQueue: BuildOrder[];
  explored: Uint8Array;
  visible: Uint8Array;
  stats: PlayerStats;
  ai: AiState;
}

export type UnitOrderType = 'move' | 'attackMove' | 'attack' | 'patrol' | 'hold' | 'harvest';

export interface UnitOrder {
  id: number;
  type: UnitOrderType;
  point?: Point;
  targetId?: number;
  waypoints?: Point[];
  waypointIndex?: number;
  origin?: Point;
  yardId?: number;
  /** True when the player explicitly clicked a Gold Yard; automatic yards are re-evaluated each trip. */
  yardExplicit?: boolean;
}

export type HarvestPhase = 'toVein' | 'loading' | 'toYard' | 'unloading';

export interface UnitEntity {
  id: number;
  kind: 'unit';
  typeId: string;
  ownerId: number;
  x: number;
  y: number;
  previousX: number;
  previousY: number;
  health: number;
  maxHealth: number;
  members: number;
  maxMembers: number;
  population: number;
  radius: number;
  facing: number;
  orders: UnitOrder[];
  path: Point[];
  pathIndex: number;
  targetId?: number;
  cooldown: number;
  attackFlash: number;
  state: 'idle' | 'moving' | 'attacking' | 'holding' | 'harvesting' | 'blocked';
  carryingGold: number;
  harvestPhase?: HarvestPhase;
  harvestTimer: number;
  veinId?: number;
  yardId?: number;
  lastOrder?: UnitOrder;
  stuckTicks: number;
  combatOrigin?: Point;
  pathRevision: number;
  setupProgress?: number;
  suppressedTargetId?: number;
  suppressedUntilTick?: number;
}

export interface BuildingEntity {
  id: number;
  kind: 'building';
  typeId: string;
  ownerId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  health: number;
  maxHealth: number;
  constructionRemaining: number;
  constructionTotal: number;
  active: boolean;
  queue: ProductionOrder[];
  rallyPoint?: Point;
  cooldown: number;
  attackFlash: number;
  targetId?: number;
  gateOpen?: boolean;
  gateOpenTicks?: number;
  repairActive?: boolean;
  /** Portion of the owner's total gold currently registered in this storage building. */
  storedGold: number;
  /** Set only on filtered views for explored enemy buildings outside current vision. */
  lastSeen?: boolean;
}

export type Entity = UnitEntity | BuildingEntity;

export type GameEvent =
  | { type: 'attack'; tick: number; ownerId: number; sourceId: number; targetId: number; x: number; y: number; targetX: number; targetY: number; kind: 'melee' | 'arrow' | 'bolt' | 'siege' }
  | { type: 'gold'; tick: number; playerId: number; amount: number; x: number; y: number }
  | { type: 'notice'; tick: number; playerId: number; message: string; tone: 'info' | 'good' | 'error' }
  | { type: 'unitReady'; tick: number; playerId: number; unitId: number; unitTypeId: string }
  | { type: 'buildingReady'; tick: number; playerId: number; buildingTypeId: string }
  | { type: 'buildingPlaced'; tick: number; playerId: number; buildingId: number; buildingTypeId: string }
  | { type: 'eliminated'; tick: number; playerId: number }
  | { type: 'keepLost'; tick: number; playerId: number }
  | { type: 'matchEnd'; tick: number; winningTeam: number | 'draw' };

export interface GameState {
  tick: number;
  seed: number;
  rngState: number;
  map: SimulationMap;
  players: PlayerState[];
  units: UnitEntity[];
  buildings: BuildingEntity[];
  nextId: number;
  nextOrderId: number;
  navigationRevision: number;
  status: 'playing' | 'finished';
  winningTeam?: number | 'draw';
  events: GameEvent[];
}

export type GameCommand =
  | { type: 'move' | 'attackMove' | 'patrol'; playerId: number; unitIds: number[]; point: Point; queued?: boolean }
  | { type: 'attack'; playerId: number; unitIds: number[]; targetId: number; queued?: boolean }
  | { type: 'stop' | 'hold'; playerId: number; unitIds: number[]; queued?: boolean }
  | { type: 'harvest'; playerId: number; unitIds: number[]; veinId?: number; yardId?: number; queued?: boolean }
  | { type: 'setRally'; playerId: number; buildingId: number; point: Point }
  | { type: 'trainUnit'; playerId: number; buildingId: number; unitTypeId: string }
  | { type: 'cancelProduction'; playerId: number; buildingId: number; orderId: number }
  | { type: 'enqueueBuilding'; playerId: number; buildingTypeId: string }
  | { type: 'cancelBuilding'; playerId: number; orderId: number }
  | { type: 'placeBuilding'; playerId: number; orderId: number; point: Point }
  | { type: 'constructPassage'; playerId: number; buildingTypeId: string; points: Point[] }
  | { type: 'repair'; playerId: number; buildingId: number };

export interface CommandResult {
  ok: boolean;
  reason?: string;
}

export interface PublicPlayer {
  id: number;
  slot: number;
  name: string;
  faction: FactionId;
  team: number;
  control: PlayerControl;
  difficulty: AiDifficulty;
  color: string;
  emblem: string;
  eliminated: boolean;
}

export interface GameView {
  tick: number;
  status: 'playing' | 'finished';
  winningTeam?: number | 'draw';
  map: SimulationMap;
  playerId: number;
  /** Full private state for the viewing player only. */
  player: PlayerState;
  players: PublicPlayer[];
  units: UnitEntity[];
  buildings: BuildingEntity[];
  explored: Uint8Array;
  visible: Uint8Array;
  events: GameEvent[];
  selectedLastSeen: ReadonlySet<number>;
}

export interface MatchSummary {
  tick: number;
  durationSeconds: number;
  winningTeam: number | 'draw';
  players: Array<{
    playerId: number;
    name: string;
    team: number;
    eliminated: boolean;
    stats: PlayerStats;
  }>;
}
