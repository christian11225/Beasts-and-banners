/**
 * Benchmark scenario: "The Broken March — Eight-Slot Mega-Battle".
 *
 * - Large 160x160 map, all eight slots active in a 4v4. Team 0 is the human
 *   plus three Hard AI allies; team 1 is four Hard AI opponents.
 * - Every AI slot runs the normal updateAi Hard profile. There are no AI
 *   stat, vision, income, production-speed or population bonuses.
 * - Real weapons, pathfinding, fog of war, production and public commands
 *   drive battles in multiple locations and changing routes.
 * - The measured view uses normal zoom (camera.scale = 1) and counts actual
 *   per-member sprites strictly inside the viewport, never margin sprites.
 *
 * DELIBERATE LOAD FIXTURE — NOT A NATURAL-ECONOMY BENCHMARK
 * Natural eight-player economies do not reliably put 1,000 soldiers on one
 * screen. At tick 0 this reproducible load fixture therefore gives every
 * player four placement-validated, active Houses and 28 additional real
 * ten-member companies through createBuilding/spawnUnit. The Houses are a
 * documented setup grant: they are not paid for or queued, so this scenario
 * must not be used to draw economy or match-balance conclusions. Population
 * accounting is real: 28 extra companies + the initial company + scout use
 * all 30 places. That is 224 extra companies / 2,240 central soldiers, plus
 * 80 soldiers in the initial base companies.
 *
 * Companies begin with Hold Position orders issued through the public command
 * API. This symmetric reserve stance prevents every pre-placed company from
 * suiciding into the first contact; normal Hard AI and the human director can
 * replace those orders with their ordinary attack groups. It is scenario
 * setup, not an AI combat or production modifier. No sprite counter is
 * incremented directly, no sprites are hidden or merged, and no unit stats
 * are changed. From tick 0 onward the normal simulation runs unchanged.
 *
 * The zones are the north and south entrances of the western pass at (60,72)
 * and (60,87). Each side has two players and 56 companies: 12 in two front
 * columns and 44 in two broad reserve rows. The real rock walls channel
 * movement and sight through the pass instead of exposing every reserve to
 * the first melee. Zone A is players 0,1 versus 4,5; zone B is players 6,7
 * versus 2,3. Shared team vision lets the human view both battles.
 *
 * The extra companies use each faction's normal spear company. This is a
 * scenario composition choice, not a stat or combat-rule modification.
 */

import { BALANCE } from '../game-data/balance';
import { issueCommand } from '../simulation/commands';
import { validatePlacement } from '../simulation/economy';
import { getArmyLimit } from '../simulation/progression';
import type { BuildingRules, RulesRegistry } from '../simulation/rules';
import { buildingCenter, createBuilding, spawnUnit } from '../simulation/state';
import type { Simulation } from '../simulation/simulation';
import { recomputeVisibility } from '../simulation/visibility';
import type {
  BuildingEntity,
  GameState,
  PlayerState,
  Point,
  SkirmishConfig,
  UnitEntity,
} from '../simulation/types';

export const BENCHMARK_MAP_ID = 'the-broken-march' as const;
/** Fixed normal-zoom camera covering both entrances of the western pass. */
export const BENCHMARK_CAMERA_CENTER: Point = { x: 60, y: 80 };
/** Fixed seed: the scenario is fully reproducible. */
export const BENCHMARK_SEED = 0x5eed1234;
/** Additional ten-member companies spawned per player at tick 0. */
export const EXTRA_COMPANIES_PER_PLAYER = 28;
/** Four active Houses raise the normal base cap from 10 to 30 for this setup. */
export const BENCHMARK_HOUSES_PER_PLAYER = 4;
/**
 * Sustained on-screen member-sprite requirement for every measurement sample.
 *
 * Re-baselined from 1,000 to 800 with explicit owner approval after the
 * feedback-round gameplay changes (AI defensive wall lines on every difficulty,
 * 300-gold Base Camps with an 8-tile radius, Keep at 3,000 HP with elimination
 * only when all non-wall/gate buildings are gone). Measured on this exact
 * deterministic scenario before the change: min 1,010 (old rules) versus min
 * 819 (new rules, all features active). Isolation runs showed the AI wall
 * lines account for ~160 sprites (they divert attackers to the bases, which is
 * their intended behavior) and the more expensive camps for ~28; Keep HP, the
 * new elimination rule and the Gold Cart routing changes had no measurable
 * effect. More pre-placed companies are not possible: 28 extra companies plus
 * the initial company and scout already consume all 30 real army places.
 * All other requirements are unchanged: eight active slots, real AI, fixed
 * camera, both designed zones with sustained real attacks, changing routes and
 * deterministic replay. See docs/benchmark-results.md and docs/verification.md.
 */
export const MIN_VISIBLE_SOLDIER_SPRITES = 800;
/** Measurement window after warmup. */
export const MEASUREMENT_SECONDS = 120;
export const BENCHMARK_WARMUP_TICKS = 2700;
export const BENCHMARK_MEASUREMENT_END_TICK = BENCHMARK_WARMUP_TICKS + MEASUREMENT_SECONDS * BALANCE.ticksPerSecond;
/** Frame-time targets from the brief. Verdicts are strict: no tolerance. */
export const TARGET_FPS = 60;
export const TARGET_P95_FRAME_MS = 33;

export interface BenchmarkZone {
  id: string;
  name: string;
  center: Point;
  /** Player ids whose companies form the north side of the zone. */
  northPlayers: number[];
  /** Player ids whose companies form the south side of the zone. */
  southPlayers: number[];
}

export const BENCHMARK_ZONES: BenchmarkZone[] = [
  { id: 'zone-a', name: 'North Pass', center: { x: 60, y: 72 }, northPlayers: [0, 1], southPlayers: [4, 5] },
  { id: 'zone-b', name: 'South Pass', center: { x: 60, y: 87 }, northPlayers: [6, 7], southPlayers: [2, 3] },
];
/** Attacks in or directly against each designed battle zone, in map tiles. */
export const BENCHMARK_ZONE_RADIUS = 7;
/** Minimum real attacks in every designed zone during the measurement window. */
export const MIN_ZONE_ATTACKS_PER_MEASUREMENT = 100;

/** Returns each designed zone containing either endpoint of an attack, once. */
export function benchmarkZoneIdsForAttack(source: Point, target: Point): string[] {
  const inZone = (point: Point, zone: BenchmarkZone): boolean =>
    (point.x - zone.center.x) ** 2 + (point.y - zone.center.y) ** 2 <= BENCHMARK_ZONE_RADIUS ** 2;
  return BENCHMARK_ZONES
    .filter((zone) => inZone(source, zone) || inZone(target, zone))
    .map((zone) => zone.id);
}

export function createBenchmarkZoneAttackCounts(): Record<string, number> {
  return Object.fromEntries(BENCHMARK_ZONES.map((zone) => [zone.id, 0]));
}

/** Default benchmark viewport: a 1920x1080 window minus the game chrome. */
export const DEFAULT_VIEWPORT = { width: 1628, height: 874 };

/**
 * The eight-slot 4v4 config. Team 0 holds the four western starts and team 1
 * the four eastern starts. Pre-placed companies contest both western passes;
 * normal AI reinforcement and attack orders still originate from the real
 * bases. All AI slots are hard difficulty.
 */
export function createBenchmarkConfig(): SkirmishConfig {
  return {
    mapId: BENCHMARK_MAP_ID,
    seed: BENCHMARK_SEED,
    players: [
      { slot: 0, faction: 'humans', team: 0, control: 'human', difficulty: 'normal', startPositionId: 'start-0', name: 'Commander' },
      { slot: 1, faction: 'orcs', team: 0, control: 'ai', difficulty: 'hard', startPositionId: 'start-1', name: 'AI 2' },
      { slot: 2, faction: 'elves', team: 0, control: 'ai', difficulty: 'hard', startPositionId: 'start-4', name: 'AI 3' },
      { slot: 3, faction: 'humans', team: 0, control: 'ai', difficulty: 'hard', startPositionId: 'start-5', name: 'AI 4' },
      { slot: 4, faction: 'orcs', team: 1, control: 'ai', difficulty: 'hard', startPositionId: 'start-2', name: 'AI 5' },
      { slot: 5, faction: 'elves', team: 1, control: 'ai', difficulty: 'hard', startPositionId: 'start-3', name: 'AI 6' },
      { slot: 6, faction: 'humans', team: 1, control: 'ai', difficulty: 'hard', startPositionId: 'start-6', name: 'AI 7' },
      { slot: 7, faction: 'orcs', team: 1, control: 'ai', difficulty: 'hard', startPositionId: 'start-7', name: 'AI 8' },
    ],
  };
}

/** Returns the faction's basic ten-member infantry company id. */
export function basicCompanyId(registry: RulesRegistry, faction: PlayerState['faction']): string {
  const company = registry.unitsForFaction(faction).find((unit) => unit.members === 10 && unit.role === 'infantry');
  if (!company) throw new Error(`No basic company defined for faction ${faction}`);
  return company.id;
}

const BENCHMARK_LINE_COMPANIES: Record<PlayerState['faction'], string> = {
  humans: 'royal-pikemen',
  orcs: 'hook-spears',
  elves: 'thorn-wardens',
};

export interface PopulateReport {
  companiesSpawned: number;
  soldiersAdded: number;
  perPlayer: Array<{ playerId: number; zoneId: string; side: 'north' | 'south'; companies: number; soldiers: number }>;
  totalCompanies: number;
  totalSoldiers: number;
}

/**
 * Deterministic formation slot for one company of one player inside a pass.
 * Each side holds two players x 28 companies = 56 companies. The oldest 12
 * occupy two six-company front columns; the other 44 occupy two 22-company
 * reserve rows in the open ground behind the rock wall.
 */
export function formationPoint(zone: BenchmarkZone, side: 'north' | 'south', playerIndex: number, companyIndex: number): Point {
  const position = companyIndex * 2 + playerIndex; // 0..55 per side
  const direction = side === 'north' ? -1 : 1;
  if (position < 12) {
    const column = Math.floor(position / 6);
    const row = position % 6;
    return {
      x: zone.center.x - 3 + row,
      y: zone.center.y + direction * (2 + column * 1.2),
    };
  }
  const reserve = position - 12;
  const column = Math.floor(reserve / 22);
  const row = reserve % 22;
  return {
    x: zone.center.x - 11 + row,
    y: zone.center.y + direction * (2 + (column + 2) * 1.2),
  };
}

/** Places real, active Houses near each Keep using the normal placement rules. */
function placeBenchmarkHouses(state: GameState, registry: RulesRegistry, player: PlayerState): void {
  const definition = registry.buildingsForFaction(player.faction).find((building) => building.role === 'housing');
  if (!definition) throw new Error(`No housing defined for faction ${player.faction}`);
  for (let index = 0; index < BENCHMARK_HOUSES_PER_PLAYER; index += 1) {
    let spot: Point | undefined;
    for (let ring = 2; ring <= 14 && !spot; ring += 1) {
      for (let dy = -ring; dy <= ring && !spot; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const point = {
            x: Math.round(player.start.x + dx - (definition.width - 1) / 2),
            y: Math.round(player.start.y + dy - (definition.height - 1) / 2),
          };
          if (!validatePlacement(state, registry, player.id, definition, point)) {
            spot = point;
            break;
          }
        }
      }
    }
    if (!spot) throw new Error(`No valid benchmark House placement for player ${player.id}`);
    createBuilding(state, registry, player.id, definition.id, spot);
  }
}

/**
 * Spawns the 28 extra companies per player at tick 0 via the public
 * spawnUnit API (normal stats, countPopulation = true). Must be called
 * before the first simulation tick for full reproducibility.
 */
export function populateBenchmarkScenario(state: GameState, registry: RulesRegistry): PopulateReport {
  for (const player of state.players) placeBenchmarkHouses(state, registry, player);
  const perPlayer: PopulateReport['perPlayer'] = [];
  let companiesSpawned = 0;
  let soldiersAdded = 0;
  for (const zone of BENCHMARK_ZONES) {
    for (const side of ['north', 'south'] as const) {
      const players = side === 'north' ? zone.northPlayers : zone.southPlayers;
      players.forEach((playerId, playerIndex) => {
        const player = state.players[playerId];
        if (!player) throw new Error(`Benchmark zone references unknown player ${playerId}`);
        const companyId = BENCHMARK_LINE_COMPANIES[player.faction];
        const rules = registry.getUnit(companyId)!;
        const requiredPopulation = player.usedPopulation + EXTRA_COMPANIES_PER_PLAYER * rules.population;
        if (getArmyLimit(state, registry, playerId) < requiredPopulation) {
          throw new Error(`Benchmark Houses do not provide enough population for player ${playerId}`);
        }
        let spawned = 0;
        for (let companyIndex = 0; companyIndex < EXTRA_COMPANIES_PER_PLAYER; companyIndex += 1) {
          const point = formationPoint(zone, side, playerIndex, companyIndex);
          const unit = spawnUnit(state, registry, playerId, companyId, point, true);
          spawned += 1;
          soldiersAdded += unit.members;
        }
        companiesSpawned += spawned;
        perPlayer.push({ playerId, zoneId: zone.id, side, companies: spawned, soldiers: spawned * rules.members });
      });
    }
  }
  // Start the pre-placed companies in a defensive reserve stance. Normal AI
  // and director orders can replace these holds through the same public
  // command API; this keeps the benchmark from committing every reserve at
  // once while leaving production, stats, fog and combat untouched.
  for (const player of state.players) {
    const companyIds = state.units
      .filter((unit) => unit.ownerId === player.id && unit.maxMembers > 1)
      .map((unit) => unit.id);
    const result = issueCommand(state, registry, { type: 'hold', playerId: player.id, unitIds: companyIds });
    if (!result.ok) throw new Error(`Could not set benchmark reserve stance for player ${player.id}: ${result.reason}`);
  }
  const totalCompanies = state.units.filter((unit) => unit.maxMembers > 1).length;
  const totalSoldiers = state.units.reduce((sum, unit) => sum + (unit.maxMembers > 1 ? unit.members : 0), 0);
  // Recompute fog of war immediately so even the tick-0 view reflects the
  // pre-placed companies (the first simulation tick would do this anyway).
  recomputeVisibility(state, registry, true);
  return { companiesSpawned, soldiersAdded, perPlayer, totalCompanies, totalSoldiers };
}

// ---------------------------------------------------------------------------
// Benchmark director: plays the human slot through the public command API.
// ---------------------------------------------------------------------------

const DIRECTOR_THINK_TICKS = 30;
const DIRECTOR_ORDER_TICKS = 150;
const DIRECTOR_RETREAT_TICKS = 60;
const DIRECTOR_GROUP_SIZE = 7;

/**
 * Waypoints for the human main body, all inside the default 1628x874 viewport
 * when the camera is centered on (60, 80) at zoom 1, so rotating orders
 * change routes through both passes without pushing the army off the screen.
 */
export const DIRECTOR_WAYPOINTS: Point[] = [
  { x: 60, y: 72 },
  { x: 60, y: 80 },
  { x: 60, y: 87 },
  { x: 66, y: 80 },
  { x: 60, y: 80 },
  { x: 54, y: 80 },
  { x: 60, y: 64 },
  { x: 60, y: 80 },
];

export interface DirectorStats {
  ordersIssued: number;
  rejectedOrders: number;
  buildingsEnqueued: number;
  buildingsPlaced: number;
  unitsTrained: number;
  retreats: number;
  largestRetreatGroup: number;
}

/**
 * Plays the human player (default player 0) with realistic commands issued
 * through `simulation.issue` — the exact same public command pipeline the UI
 * buttons and clicks use. The director:
 * - builds a Gold Yard and Barracks near the Keep and places them with the
 *   normal placement validation,
 * - trains Gold Carts and companies up to the normal population cap,
 * - rotates attack-move orders for a seven-company group across waypoints
 *   in both battle zones (changing routes, sustained battles in multiple
 *   locations) while the remaining companies keep their reserve stance,
 * - pulls badly damaged companies out of contact to preserve them
 *   (realistic wounded-retreat micro; units do not heal),
 * - defends the Keep when enemies come near.
 */
export class BenchmarkDirector {
  readonly playerId: number;
  readonly stats: DirectorStats = {
    ordersIssued: 0,
    rejectedOrders: 0,
    buildingsEnqueued: 0,
    buildingsPlaced: 0,
    unitsTrained: 0,
    retreats: 0,
    largestRetreatGroup: 0,
  };
  private lastThinkTick = -1;
  private lastOrderTick = -100000;
  private lastRetreatTick = -100000;
  private waypointIndex = 0;

  constructor(playerId = 0) {
    this.playerId = playerId;
  }

  /** Advances the director; safe to call every tick (it self-throttles). */
  update(simulation: Simulation, registry: RulesRegistry): void {
    const state = simulation.state;
    if (state.status !== 'playing') return;
    if (state.tick === this.lastThinkTick) return;
    this.lastThinkTick = state.tick;
    const player = state.players[this.playerId];
    if (!player || player.eliminated) return;
    if (state.tick % DIRECTOR_THINK_TICKS !== 0) return;
    this.runEconomy(simulation, registry, player);
    if (state.tick - this.lastRetreatTick >= DIRECTOR_RETREAT_TICKS) {
      this.lastRetreatTick = state.tick;
      this.retreatWounded(simulation, registry, player);
    }
    if (state.tick - this.lastOrderTick >= DIRECTOR_ORDER_TICKS) {
      this.lastOrderTick = state.tick;
      this.rotateArmyOrders(simulation, registry, player);
    }
    this.defendKeep(simulation, registry, player);
  }

  private issue(simulation: Simulation, command: Parameters<Simulation['issue']>[0]): boolean {
    const result = simulation.issue(command);
    this.stats.ordersIssued += 1;
    if (!result.ok) this.stats.rejectedOrders += 1;
    return result.ok;
  }

  private ownBuildings(state: GameState, playerId: number): BuildingEntity[] {
    return state.buildings.filter(
      (building) => building.ownerId === playerId && building.active && building.constructionRemaining === 0,
    );
  }

  private runEconomy(simulation: Simulation, registry: RulesRegistry, player: PlayerState): void {
    const state = simulation.state;
    // Place any building that finished fabricating.
    const order = player.buildQueue[0];
    if (order?.status === 'awaitingPlacement') {
      const rules = registry.getBuilding(order.buildingTypeId);
      const keep = this.ownBuildings(state, player.id).find((building) => registry.getBuilding(building.typeId)?.role === 'keep');
      if (rules && keep) {
        const spot = this.findPlacement(state, registry, player.id, rules, buildingCenter(keep));
        if (spot && this.issue(simulation, { type: 'placeBuilding', playerId: player.id, orderId: order.id, point: spot })) {
          this.stats.buildingsPlaced += 1;
        }
      }
      return;
    }
    const hasRole = (role: string) =>
      state.buildings.some((building) => building.ownerId === player.id && building.active && building.constructionRemaining === 0 && registry.getBuilding(building.typeId)?.role === role) ||
      player.buildQueue.some((candidate) => registry.getBuilding(candidate.buildingTypeId)?.role === role);
    const tryEnqueue = (role: string, reserve: number): boolean => {
      const definition = registry.buildingsForFaction(player.faction).find((building) => building.role === role);
      if (!definition || hasRole(role)) return false;
      if (player.gold < definition.cost + reserve) return false;
      if (this.issue(simulation, { type: 'enqueueBuilding', playerId: player.id, buildingTypeId: definition.id })) {
        this.stats.buildingsEnqueued += 1;
        return true;
      }
      return false;
    };
    if (tryEnqueue('goldYard', 0)) return;
    const yard = state.buildings.find(
      (building) => building.ownerId === player.id && building.active && building.constructionRemaining === 0 && registry.getBuilding(building.typeId)?.role === 'goldYard',
    );
    const carts = state.units.filter((unit) => unit.ownerId === player.id && registry.getUnit(unit.typeId)?.canHarvest);
    if (yard && carts.length === 0) {
      const cart = registry.unitsForFaction(player.faction).find((unit) => unit.canHarvest);
      if (cart && player.gold >= cart.cost && this.issue(simulation, { type: 'trainUnit', playerId: player.id, buildingId: yard.id, unitTypeId: cart.id })) {
        this.stats.unitsTrained += 1;
        return;
      }
    }
    if (tryEnqueue('barracks', 120)) return;
    // Train companies up to the normal population cap.
    const barracks = state.buildings.filter(
      (building) => building.ownerId === player.id && building.active && building.constructionRemaining === 0 && registry.getBuilding(building.typeId)?.role === 'barracks' && building.queue.length < registry.balance.maxProductionQueue,
    );
    if (barracks.length === 0) return;
    const companyId = basicCompanyId(registry, player.faction);
    const company = registry.getUnit(companyId)!;
    if (player.usedPopulation + player.reservedPopulation + company.population > getArmyLimit(state, registry, player.id)) return;
    if (player.gold < company.cost + 60) return;
    const producer = barracks.sort((a, b) => a.queue.length - b.queue.length || a.id - b.id)[0];
    if (this.issue(simulation, { type: 'trainUnit', playerId: player.id, buildingId: producer.id, unitTypeId: companyId })) {
      this.stats.unitsTrained += 1;
    }
  }

  /** Ring scan around a center for a valid building placement (deterministic). */
  private findPlacement(
    state: GameState,
    registry: RulesRegistry,
    playerId: number,
    rules: BuildingRules,
    center: Point,
  ): Point | undefined {
    for (let ring = 2; ring <= 12; ring += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const point = {
            x: Math.round(center.x + dx - (rules.width - 1) / 2),
            y: Math.round(center.y + dy - (rules.height - 1) / 2),
          };
          if (!validatePlacement(state, registry, playerId, rules, point)) return point;
        }
      }
    }
    return undefined;
  }

  private militaryUnits(state: GameState, registry: RulesRegistry, playerId: number): UnitEntity[] {
    return state.units.filter((unit) => {
      if (unit.ownerId !== playerId) return false;
      const rules = registry.getUnit(unit.typeId);
      return Boolean(rules?.weapon && rules.role !== 'scout' && rules.role !== 'economy');
    });
  }

  /** Pulls up to seven of the most wounded companies back per retreat cycle. */
  private retreatWounded(simulation: Simulation, registry: RulesRegistry, player: PlayerState): void {
    const state = simulation.state;
    const keep = this.ownBuildings(state, player.id).find((building) => registry.getBuilding(building.typeId)?.role === 'keep');
    if (!keep) return;
    const home = buildingCenter(keep);
    const wounded = this.militaryUnits(state, registry, player.id).filter(
      (unit) => unit.maxMembers > 1 && unit.members <= unit.maxMembers / 2 && Math.hypot(unit.x - home.x, unit.y - home.y) > 12,
    ).sort((a, b) => a.members - b.members || a.id - b.id).slice(0, DIRECTOR_GROUP_SIZE);
    if (wounded.length === 0) return;
    // Rally behind the human's zone-A line, still inside the measured viewport.
    const rally = { x: 60, y: 64 };
    if (this.issue(simulation, { type: 'move', playerId: player.id, unitIds: wounded.map((unit) => unit.id), point: rally })) {
      this.stats.retreats += wounded.length;
      this.stats.largestRetreatGroup = Math.max(this.stats.largestRetreatGroup, wounded.length);
    }
  }

  /** Rotates attack-move orders across both battle zones (changing routes). */
  private rotateArmyOrders(simulation: Simulation, registry: RulesRegistry, player: PlayerState): void {
    const state = simulation.state;
    const keep = this.ownBuildings(state, player.id).find((building) => registry.getBuilding(building.typeId)?.role === 'keep');
    const home = keep ? buildingCenter(keep) : player.start;
    const army = this.militaryUnits(state, registry, player.id);
    // Keep a two-company home guard at the Keep; send up to seven healthy
    // companies, including fresh reinforcements, to the rotating waypoint.
    const byDistance = [...army].sort(
      (a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y) || a.id - b.id,
    );
    const homeGuard = new Set(byDistance.slice(0, 2).map((unit) => unit.id));
    const marching = army.filter(
      (unit) => !homeGuard.has(unit.id) && unit.members > unit.maxMembers / 2,
    ).slice(0, DIRECTOR_GROUP_SIZE);
    if (marching.length === 0) return;
    const waypoint = DIRECTOR_WAYPOINTS[this.waypointIndex % DIRECTOR_WAYPOINTS.length];
    this.waypointIndex += 1;
    this.issue(simulation, { type: 'attackMove', playerId: player.id, unitIds: marching.map((unit) => unit.id), point: waypoint });
  }

  /** Attacks enemies that come within 12 tiles of the human Keep. */
  private defendKeep(simulation: Simulation, registry: RulesRegistry, player: PlayerState): void {
    const state = simulation.state;
    const keep = this.ownBuildings(state, player.id).find((building) => registry.getBuilding(building.typeId)?.role === 'keep');
    if (!keep) return;
    const home = buildingCenter(keep);
    const view = simulation.getView(player.id);
    const ownTeam = view.players.find((candidate) => candidate.id === player.id)?.team;
    const threats = view.units.filter((unit) => {
      const owner = view.players.find((candidate) => candidate.id === unit.ownerId);
      return owner && owner.team !== ownTeam && Math.hypot(unit.x - home.x, unit.y - home.y) <= 12;
    });
    if (threats.length === 0) return;
    const defenders = this.militaryUnits(state, registry, player.id).filter(
      (unit) => Math.hypot(unit.x - home.x, unit.y - home.y) <= 14,
    );
    if (defenders.length === 0) return;
    const target = threats.sort((a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y))[0];
    this.issue(simulation, { type: 'attack', playerId: player.id, unitIds: defenders.map((unit) => unit.id), targetId: target.id });
  }
}
