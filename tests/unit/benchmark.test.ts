/**
 * Unit tests for the reproducible Large / The Broken March benchmark scenario.
 * Run with: npx vitest run tests/unit/benchmark.test.ts
 */
import { describe, expect, it } from 'vitest';
import { createGameRegistry, toSimulationMap } from '../../src/game-data/adapter';
import { runHeadlessBenchmark, verifyDeterminism } from '../../src/benchmark/headless';
import {
  battleCellOf,
  countSprites,
  hasStableBacklog,
  hashGameState,
  memberOffset,
  percentile,
  regionOf,
  summarizeFrameTimes,
  tileToWorld,
  worldToTile,
} from '../../src/benchmark/metrics';
import {
  BENCHMARK_CAMERA_CENTER,
  BENCHMARK_HOUSES_PER_PLAYER,
  BENCHMARK_MAP_ID,
  BENCHMARK_SEED,
  BENCHMARK_MEASUREMENT_END_TICK,
  BENCHMARK_WARMUP_TICKS,
  BENCHMARK_ZONES,
  BenchmarkDirector,
  createBenchmarkConfig,
  DEFAULT_VIEWPORT,
  EXTRA_COMPANIES_PER_PLAYER,
  formationPoint,
  MIN_VISIBLE_SOLDIER_SPRITES,
  MIN_ZONE_ATTACKS_PER_MEASUREMENT,
  populateBenchmarkScenario,
} from '../../src/benchmark/scenario';
import { getArmyLimit } from '../../src/simulation/progression';
import { Simulation } from '../../src/simulation/simulation';
import { isTerrainPassable, validateSkirmishConfig } from '../../src/simulation/state';

function createBenchmarkSimulation(): Simulation {
  const registry = createGameRegistry();
  return new Simulation(createBenchmarkConfig(), toSimulationMap(BENCHMARK_MAP_ID), registry);
}

describe('benchmark scenario config', () => {
  it('uses the Large map with all eight slots, one human and two teams of four', () => {
    const map = toSimulationMap(BENCHMARK_MAP_ID);
    expect(map.size).toBe('large');
    expect(map.width).toBe(160);
    expect(map.height).toBe(160);
    expect(map.starts).toHaveLength(8);
    const config = createBenchmarkConfig();
    expect(config.mapId).toBe('the-broken-march');
    expect(config.seed).toBe(BENCHMARK_SEED);
    expect(config.players).toHaveLength(8);
    expect(config.players.filter((player) => player.control === 'human')).toHaveLength(1);
    expect(config.players[0].control).toBe('human');
    const teams = new Set(config.players.map((player) => player.team));
    expect(teams.size).toBe(2);
    for (const team of teams) {
      expect(config.players.filter((player) => player.team === team)).toHaveLength(4);
    }
    expect(config.players.filter((player) => player.control === 'ai').every((player) => player.difficulty === 'hard')).toBe(true);
    expect(new Set(config.players.map((player) => player.slot)).size).toBe(8);
    expect(new Set(config.players.map((player) => player.startPositionId)).size).toBe(8);
    expect(validateSkirmishConfig(config, map)).toBeUndefined();
  });

  it('defines two western-pass battle zones whose cells are distinct battle locations', () => {
    expect(BENCHMARK_ZONES).toHaveLength(2);
    const [zoneA, zoneB] = BENCHMARK_ZONES;
    expect(battleCellOf(zoneA.center)).not.toBe(battleCellOf(zoneB.center));
    for (const zone of BENCHMARK_ZONES) {
      const allPlayers = [...zone.northPlayers, ...zone.southPlayers];
      expect(new Set(allPlayers).size).toBe(4);
      for (const playerId of allPlayers) {
        expect(playerId).toBeGreaterThanOrEqual(0);
        expect(playerId).toBeLessThan(8);
      }
    }
  });
});

describe('benchmark pre-population (deliberate, documented)', () => {
  it('spawns 28 extra real companies per player at tick 0 with normal population accounting', () => {
    const simulation = createBenchmarkSimulation();
    const registry = simulation.registry;
    const report = populateBenchmarkScenario(simulation.state, registry);
    expect(EXTRA_COMPANIES_PER_PLAYER).toBe(28);
    expect(BENCHMARK_HOUSES_PER_PLAYER).toBe(4);
    expect(report.companiesSpawned).toBe(8 * EXTRA_COMPANIES_PER_PLAYER);
    expect(report.soldiersAdded).toBe(8 * EXTRA_COMPANIES_PER_PLAYER * 10);
    expect(report.totalCompanies).toBe(8 * (EXTRA_COMPANIES_PER_PLAYER + 1));
    expect(report.totalSoldiers).toBe(8 * (EXTRA_COMPANIES_PER_PLAYER + 1) * 10);
    // 28 extra + 1 initial company + 1 scout = 30 places with four Houses.
    for (const player of simulation.state.players) {
      expect(player.usedPopulation).toBe(EXTRA_COMPANIES_PER_PLAYER + 2);
      expect(getArmyLimit(simulation.state, registry, player.id)).toBe(30);
      expect(player.usedPopulation).toBeLessThanOrEqual(getArmyLimit(simulation.state, registry, player.id));
      const houses = simulation.state.buildings.filter((building) => (
        building.ownerId === player.id && registry.getBuilding(building.typeId)?.role === 'housing'
      ));
      expect(houses).toHaveLength(BENCHMARK_HOUSES_PER_PLAYER);
      expect(houses.every((building) => building.active && building.constructionRemaining === 0)).toBe(true);
      const companies = simulation.state.units.filter((unit) => unit.ownerId === player.id && unit.maxMembers > 1);
      expect(companies).toHaveLength(EXTRA_COMPANIES_PER_PLAYER + 1);
      const lineCompanyId = { humans: 'royal-pikemen', orcs: 'hook-spears', elves: 'thorn-wardens' }[player.faction];
      expect(companies.filter((company) => company.typeId === lineCompanyId)).toHaveLength(EXTRA_COMPANIES_PER_PLAYER);
      expect(companies.every((company) => company.orders[0]?.type === 'hold')).toBe(true);
      for (const company of companies) {
        expect(company.members).toBe(10);
        expect(company.maxHealth).toBeGreaterThan(0);
      }
    }
    expect(report.perPlayer).toHaveLength(8);
  });

  it('places pre-placed companies inside the two western-pass zones, not at the bases', () => {
    const simulation = createBenchmarkSimulation();
    populateBenchmarkScenario(simulation.state, simulation.registry);
    for (const zone of BENCHMARK_ZONES) {
      for (const playerId of [...zone.northPlayers, ...zone.southPlayers]) {
        const companies = simulation.state.units.filter(
          (unit) => unit.ownerId === playerId && unit.maxMembers > 1 && Math.abs(unit.x - zone.center.x) <= 16 && Math.abs(unit.y - zone.center.y) <= 6,
        );
        expect(companies.length).toBeGreaterThanOrEqual(EXTRA_COMPANIES_PER_PLAYER - 2);
      }
    }
    // The initial companies stay at their distant base keeps.
    for (const player of simulation.state.players) {
      const atBase = simulation.state.units.filter(
        (unit) => unit.ownerId === player.id && unit.maxMembers > 1 && Math.hypot(unit.x - player.start.x, unit.y - player.start.y) <= 8,
      );
      expect(atBase.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('formation points are deterministic, unique and passable', () => {
    const simulation = createBenchmarkSimulation();
    const zone = BENCHMARK_ZONES[0];
    const first = formationPoint(zone, 'north', 0, 0);
    expect(formationPoint(zone, 'north', 0, 0)).toEqual(first);
    expect(formationPoint(zone, 'south', 0, 0).y).toBeGreaterThan(zone.center.y);
    expect(first.y).toBeLessThan(zone.center.y);
    const occupied = new Set<string>();
    for (const candidateZone of BENCHMARK_ZONES) {
      for (const side of ['north', 'south'] as const) {
        for (let playerIndex = 0; playerIndex < 2; playerIndex += 1) {
          for (let companyIndex = 0; companyIndex < EXTRA_COMPANIES_PER_PLAYER; companyIndex += 1) {
            const point = formationPoint(candidateZone, side, playerIndex, companyIndex);
            const x = Math.round(point.x);
            const y = Math.round(point.y);
            expect(point.x).toBeGreaterThanOrEqual(0);
            expect(point.x).toBeLessThan(160);
            expect(point.y).toBeGreaterThanOrEqual(0);
            expect(point.y).toBeLessThan(160);
            expect(isTerrainPassable(simulation.state.map, x, y), `terrain at ${x},${y}`).toBe(true);
            expect(simulation.state.map.goldVeins.some((vein) => vein.amount > 0 && Math.round(vein.x) === x && Math.round(vein.y) === y)).toBe(false);
            const key = `${x},${y}`;
            expect(occupied.has(key), `duplicate formation tile ${key}`).toBe(false);
            occupied.add(key);
          }
        }
      }
    }
    expect(occupied.size).toBe(BENCHMARK_ZONES.length * 4 * EXTRA_COMPANIES_PER_PLAYER);
  });
});

describe('benchmark determinism', () => {
  it('produces identical state hashes for two identical runs', { timeout: 60_000 }, () => {
    const result = verifyDeterminism(600, 300);
    expect(result.equal).toBe(true);
    expect(result.finalHashA).toBe(result.finalHashB);
  });

  it('hashGameState changes when the simulation advances', () => {
    const simulation = createBenchmarkSimulation();
    populateBenchmarkScenario(simulation.state, simulation.registry);
    const before = hashGameState(simulation.state);
    simulation.tick();
    expect(hashGameState(simulation.state)).not.toBe(before);
  });
});

describe('benchmark director', () => {
  it('issues valid public-API commands, retreats wounded and keeps the human alive early on', { timeout: 60_000 }, () => {
    const simulation = createBenchmarkSimulation();
    const registry = simulation.registry;
    populateBenchmarkScenario(simulation.state, registry);
    const director = new BenchmarkDirector(0);
    for (let tick = 0; tick < BENCHMARK_WARMUP_TICKS
      && simulation.state.status === 'playing'
      && director.stats.largestRetreatGroup === 0; tick += 1) {
      director.update(simulation, registry);
      simulation.tick();
    }
    expect(director.stats.ordersIssued).toBeGreaterThan(0);
    expect(director.stats.rejectedOrders).toBe(0);
    expect(director.stats.largestRetreatGroup).toBeGreaterThan(0);
    expect(director.stats.largestRetreatGroup).toBeLessThanOrEqual(7);
    expect(simulation.state.status).toBe('playing');
    expect(simulation.state.players[0].eliminated).toBe(false);
  });
});

describe('benchmark metrics', () => {
  it('round-trips tile/world projection', () => {
    const point = { x: 37.25, y: 91.5 };
    const roundTripped = worldToTile(tileToWorld(point));
    expect(roundTripped.x).toBeCloseTo(point.x, 6);
    expect(roundTripped.y).toBeCloseTo(point.y, 6);
  });

  it('computes per-member formation offsets like the renderer', () => {
    expect(memberOffset(0)).toEqual({ x: -22, y: -4.5 });
    expect(memberOffset(4)).toEqual({ x: 22, y: -4.5 });
    expect(memberOffset(5)).toEqual({ x: -22, y: 4.5 });
    expect(memberOffset(9)).toEqual({ x: 22, y: 4.5 });
    // column % 2 === 1 adds the renderer's 2px stagger.
    expect(memberOffset(6)).toEqual({ x: -11, y: 6.5 });
  });

  it('counts per-member sprites strictly inside the viewport, not at bases or in the margin', () => {
    const simulation = createBenchmarkSimulation();
    populateBenchmarkScenario(simulation.state, simulation.registry);
    const view = simulation.getView(0);
    const central = countSprites(view, { center: BENCHMARK_CAMERA_CENTER, zoom: 1, viewport: DEFAULT_VIEWPORT });
    // Tick 0: the central zones hold 2,240 pre-placed soldiers; fog and screen
    // edges hide some, but the strict per-member count must meet the target.
    expect(central.memberSprites).toBeGreaterThanOrEqual(MIN_VISIBLE_SOLDIER_SPRITES);
    expect(central.memberSprites).toBeLessThanOrEqual(central.viewSoldiers);
    expect(central.corridorSoldiers).toBeLessThanOrEqual(central.memberSprites);
    expect(central.memberSpritesWithMargin).toBeGreaterThanOrEqual(central.memberSprites);
    // A camera at a distant base sees only base units, not the central army.
    const atBase = countSprites(view, { center: simulation.state.players[0].start, zoom: 1, viewport: DEFAULT_VIEWPORT });
    expect(atBase.memberSprites).toBeLessThan(central.memberSprites / 2);
  });

  it('classifies regions and battle cells', () => {
    expect(regionOf({ x: 80, y: 80 }, 160, 160)).toBe('corridor');
    expect(regionOf({ x: 10, y: 10 }, 160, 160)).toBe('NW');
    expect(regionOf({ x: 150, y: 150 }, 160, 160)).toBe('SE');
    expect(battleCellOf(BENCHMARK_ZONES[0].center)).not.toBe(battleCellOf(BENCHMARK_ZONES[1].center));
  });

  it('computes percentiles and frame-time stats', () => {
    expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(percentile([10, 20], 0.95)).toBeCloseTo(19.5, 6);
    const deltas = Array.from({ length: 60 }, () => 1000 / 60);
    const stats = summarizeFrameTimes(deltas, 1);
    expect(stats.frames).toBe(60);
    expect(stats.fps).toBeCloseTo(60, 1);
    expect(stats.p95Ms).toBeCloseTo(1000 / 60, 1);
    expect(stats.over33ms).toBe(0);
  });

  it('rejects substantial backlog drift and accepts only tiny timing noise', () => {
    expect(hasStableBacklog(0.000257, 0.898, 0.236)).toBe(true);
    expect(hasStableBacklog(-0.0025, 0.99, 0.39)).toBe(true);
    expect(hasStableBacklog(0.5, 1, 1)).toBe(false);
    expect(hasStableBacklog(0, 8, 2)).toBe(false);
    expect(hasStableBacklog(0, 1, 8)).toBe(false);
  });
});

describe('headless benchmark scenario (long run)', () => {
  it(
    'keeps the match alive, the AI active, battles in multiple locations and sustains the documented on-screen sprite load',
    { timeout: 240_000 },
    () => {
      const result = runHeadlessBenchmark({ maxTicks: BENCHMARK_MEASUREMENT_END_TICK, sampleEvery: 300, bestCameraStep: 8 });
      expect(result.populate.companiesSpawned).toBe(8 * EXTRA_COMPANIES_PER_PLAYER);
      expect(result.status).toBe('playing');
      // Every designed zone must have sustained real fighting during the exact
      // measurement window, not one incidental coarse-region event.
      expect(result.zoneAttacksTotal).toBeDefined();
      const measurementSamples = result.samples.filter(
        (sample) => sample.tick >= BENCHMARK_WARMUP_TICKS && sample.tick <= BENCHMARK_MEASUREMENT_END_TICK,
      );
      const expectedTicks = Array.from(
        { length: (BENCHMARK_MEASUREMENT_END_TICK - BENCHMARK_WARMUP_TICKS) / 300 + 1 },
        (_, index) => BENCHMARK_WARMUP_TICKS + index * 300,
      );
      expect(measurementSamples.map((sample) => sample.tick)).toEqual(expectedTicks);
      for (const zone of BENCHMARK_ZONES) {
        const attacks = result.samples
          .filter((sample) => sample.tick > BENCHMARK_WARMUP_TICKS && sample.tick <= BENCHMARK_MEASUREMENT_END_TICK)
          .reduce((sum, sample) => sum + (sample.zoneAttacksWindow[zone.id] ?? 0), 0);
        expect(attacks, `${zone.id} attacks during measurement`).toBeGreaterThanOrEqual(MIN_ZONE_ATTACKS_PER_MEASUREMENT);
      }
      // The complete measurement window must sustain the real sprite load;
      // one early peak or a favorable percentile is not enough.
      for (const sample of measurementSamples) {
        expect(sample.onScreenSoldiers, `visible member sprites at tick ${sample.tick}`).toBeGreaterThanOrEqual(MIN_VISIBLE_SOLDIER_SPRITES);
      }
      expect(result.maxOnScreenSoldiers).toBeGreaterThanOrEqual(MIN_VISIBLE_SOLDIER_SPRITES);
      expect(result.minOnScreenSoldiersInMeasurementWindow).toBeGreaterThanOrEqual(MIN_VISIBLE_SOLDIER_SPRITES);
      // Real active AI: every AI slot fought and built during the run.
      expect(result.aiAttackEvents).toBeGreaterThan(0);
      for (const activity of result.aiActivity) {
        expect(activity.buildingsConstructed).toBeGreaterThanOrEqual(1);
      }
      expect(result.aiActivity.some((activity) => activity.companiesTrained > 0)).toBe(true);
      // Keep the independent fine-grained multi-location check as well.
      const activeCells = Object.entries(result.battleCellsTotal).filter(([, count]) => count >= 10);
      expect(activeCells.length).toBeGreaterThanOrEqual(2);
      // The director played the human slot through the public command API.
      expect(result.directorStats?.ordersIssued).toBeGreaterThan(0);
      expect(result.directorStats?.rejectedOrders).toBe(0);
    },
  );
});
