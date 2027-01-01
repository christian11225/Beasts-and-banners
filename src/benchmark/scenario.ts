/**
 * Benchmark scenario: "The Broken March — Eight-Slot Mega-Battle".
 *
 * REQUIREMENTS THIS SCENARIO IS BUILT TO MEET
 * - Large map, all eight slots active: The Broken March (128x128, 8 slots),
 *   4v4 (team 0 = human + 3 hard AI allies, team 1 = 4 hard AI enemies).
 * - Real, active AI: every AI slot runs the normal updateAi Hard profile
 *   (think every 25 ticks, attack orders every 480 ticks), with no benchmark-
 *   only AI buffs, stat changes or disabled production.
 * - At least 1,000 visible soldier sprites simultaneously in the benchmark
 *   view at normal zoom (camera.scale = 1).
 * - Battles in multiple locations and changing routes, driven by the AI and
 *   by a benchmark director that issues realistic orders for the human slot
 *   through the same public command API the UI uses.
 *
 * DELIBERATELY PRE-POPULATED SETUP (documented, reproducible)
 * Natural 8-player economies plateau near ~1,000 soldiers spread over the
 * whole 128x128 map, which cannot put 1,000 sprites on one screen. This
 * scenario therefore pre-populates the match at tick 0 through the public
 * `spawnUnit` API: every player receives 18 additional real ten-member
 * companies (normal stats, normal population accounting: 18 extra + 1 initial
 * company + 1 scout = 20 of the 20 population cap, with reinforcement after
 * casualties) placed in two central battle zones in the Broken March
 * corridor. That is 8 x 18 = 144 pre-placed companies = 1,440 central
 * soldiers at tick 0, plus the 8 initial companies (80 soldiers) that remain
 * at their distant base keeps and are NOT counted as on-screen unless they
 * actually march into view. No sprite counter is incremented directly, no
 * sprites are hidden or merged, no game file is modified, and the AI receives
 * no benchmark-only speed or stat modifier. From tick 0 on, everything runs through the normal
 * simulation: real weapons, real pathfinding, real fog of war with shared
 * team vision, real production and reinforcement.
 *
 * The two battle zones sit in the central corridor at the wall passes and
 * both fit on one 1920x1080 screen at zoom 1:
 * - Zone A "West Pass"  center (53, 64): team 0 players 0,1 (west side) vs
 *   team 1 players 4,5 (east side).
 * - Zone B "East Pass"  center (75, 64): team 1 players 6,7 (west side) vs
 *   team 0 players 2,3 (east side). The sides are flipped relative to zone A
 *   so the two zones do not fight each other across the gap; each zone is an
 *   independent 36v36 company battle, and the human (player 0, team 0) sees
 *   both through shared team vision.
 *
 * Opposing sides start ~4 tiles apart, inside company sight range (6), so
 * the battle starts immediately and the AI always has visible local targets
 * (it never marches the pre-placed companies away to distant enemy starts).
 */

import { validatePlacement } from '../simulation/economy';
import type { BuildingRules, RulesRegistry } from '../simulation/rules';
import { buildingCenter, spawnUnit } from '../simulation/state';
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
/** Fixed seed: the scenario is fully reproducible. */
export const BENCHMARK_SEED = 0x5eed1234;
/** Additional ten-member companies spawned per player at tick 0. */
export const EXTRA_COMPANIES_PER_PLAYER = 18;
/** Hard requirement from the benchmark brief. */
export const MIN_VISIBLE_SOLDIER_SPRITES = 1000;
/** Measurement window after warmup. */
export const MEASUREMENT_SECONDS = 120;
/** Frame-time targets from the brief. Verdicts are strict: no tolerance. */
export const TARGET_FPS = 60;
export const TARGET_P95_FRAME_MS = 33;

export interface BenchmarkZone {
  id: string;
  name: string;
  center: Point;
  /** Player ids whose companies form the west side of the zone. */
  westPlayers: number[];
  /** Player ids whose companies form the east side of the zone. */
  eastPlayers: number[];
}

export const BENCHMARK_ZONES: BenchmarkZone[] = [
  { id: 'zone-a', name: 'West Pass', center: { x: 53, y: 64 }, westPlayers: [0, 1], eastPlayers: [4, 5] },
  { id: 'zone-b', name: 'East Pass', center: { x: 75, y: 64 }, westPlayers: [6, 7], eastPlayers: [2, 3] },
];

/** Default benchmark viewport: a 1920x1080 window minus the game chrome. */
export const DEFAULT_VIEWPORT = { width: 1628, height: 874 };

/**
 * The eight-slot 4v4 config. Team 0 holds the four western starts, team 1
 * the four eastern starts, so AI armies naturally funnel through the central
 * corridor where the battle zones are. All AI slots are hard difficulty.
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

export interface PopulateReport {
  companiesSpawned: number;
  soldiersAdded: number;
  perPlayer: Array<{ playerId: number; zoneId: string; side: 'west' | 'east'; companies: number; soldiers: number }>;
  totalCompanies: number;
  totalSoldiers: number;
}

/**
 * Deterministic formation slot for one company of one player inside a zone.
 * Each side of a zone holds two players x 18 companies = 36 companies in a
 * 9 column x 4 row grid (each player a compact 4.5x4 block); the two sides
 * face each other across a ~4 tile gap (inside sight range 6, so the battle
 * starts immediately).
 */
export function formationPoint(zone: BenchmarkZone, side: 'west' | 'east', playerIndex: number, companyIndex: number): Point {
  const position = playerIndex * EXTRA_COMPANIES_PER_PLAYER + companyIndex; // 0..35 per side
  const column = Math.floor(position / 4); // 0..8
  const row = position % 4; // 0..3
  const direction = side === 'west' ? -1 : 1;
  return {
    x: zone.center.x + direction * (2 + column * 1.4),
    y: zone.center.y - 3 + row * 2,
  };
}

/**
 * Spawns the 18 extra companies per player at tick 0 via the public
 * spawnUnit API (normal stats, countPopulation = true). Must be called
 * before the first simulation tick for full reproducibility.
 */
export function populateBenchmarkScenario(state: GameState, registry: RulesRegistry): PopulateReport {
  const perPlayer: PopulateReport['perPlayer'] = [];
  let companiesSpawned = 0;
  let soldiersAdded = 0;
  for (const zone of BENCHMARK_ZONES) {
    for (const side of ['west', 'east'] as const) {
      const players = side === 'west' ? zone.westPlayers : zone.eastPlayers;
      players.forEach((playerId, playerIndex) => {
        const player = state.players[playerId];
        if (!player) throw new Error(`Benchmark zone references unknown player ${playerId}`);
        const companyId = basicCompanyId(registry, player.faction);
        const rules = registry.getUnit(companyId)!;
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

/**
 * Waypoints for the human main body, all inside the default 1628x874 viewport
 * when the camera is centered on (64, 64) at zoom 1, so rotating orders
 * change routes without pushing the army off the measured screen.
 */
export const DIRECTOR_WAYPOINTS: Point[] = [
  { x: 53, y: 61 },
  { x: 64, y: 64 },
  { x: 75, y: 61 },
  { x: 75, y: 67 },
  { x: 64, y: 64 },
  { x: 53, y: 67 },
  { x: 45, y: 64 },
  { x: 83, y: 64 },
];

export interface DirectorStats {
  ordersIssued: number;
  rejectedOrders: number;
  buildingsEnqueued: number;
  buildingsPlaced: number;
  unitsTrained: number;
  retreats: number;
}

/**
 * Plays the human player (default player 0) with realistic commands issued
 * through `simulation.issue` — the exact same public command pipeline the UI
 * buttons and clicks use. The director:
 * - builds a Gold Yard and Barracks near the Keep and places them with the
 *   normal placement validation,
 * - trains Gold Carts and companies up to the normal population cap,
 * - rotates attack-move orders across waypoints in both battle zones
 *   (changing routes, sustained battles in multiple locations),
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
    if (player.usedPopulation + player.reservedPopulation + company.population > registry.balance.armyLimit) return;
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

  /** Pulls companies below 50% members out of contact to a rear rally point. */
  private retreatWounded(simulation: Simulation, registry: RulesRegistry, player: PlayerState): void {
    const state = simulation.state;
    const keep = this.ownBuildings(state, player.id).find((building) => registry.getBuilding(building.typeId)?.role === 'keep');
    if (!keep) return;
    const home = buildingCenter(keep);
    const wounded = this.militaryUnits(state, registry, player.id).filter(
      (unit) => unit.maxMembers > 1 && unit.members <= unit.maxMembers / 2 && Math.hypot(unit.x - home.x, unit.y - home.y) > 12,
    );
    if (wounded.length === 0) return;
    // Rally behind the human's zone-A line, still inside the measured viewport.
    const rally = { x: 42, y: 64 };
    if (this.issue(simulation, { type: 'move', playerId: player.id, unitIds: wounded.map((unit) => unit.id), point: rally })) {
      this.stats.retreats += wounded.length;
    }
  }

  /** Rotates attack-move orders across both battle zones (changing routes). */
  private rotateArmyOrders(simulation: Simulation, registry: RulesRegistry, player: PlayerState): void {
    const state = simulation.state;
    const keep = this.ownBuildings(state, player.id).find((building) => registry.getBuilding(building.typeId)?.role === 'keep');
    const home = keep ? buildingCenter(keep) : player.start;
    const army = this.militaryUnits(state, registry, player.id);
    // Keep a two-company home guard at the Keep; send everything else,
    // including fresh reinforcements, to the rotating front waypoint.
    const byDistance = [...army].sort(
      (a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y) || a.id - b.id,
    );
    const homeGuard = new Set(byDistance.slice(0, 2).map((unit) => unit.id));
    const marching = army.filter(
      (unit) => !homeGuard.has(unit.id) && unit.members > unit.maxMembers / 2,
    );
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
