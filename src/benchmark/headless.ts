/**
 * Headless verification of the benchmark scenario (Node side).
 *
 * Runs the exact same scenario the browser benchmark uses — same config,
 * same tick-0 pre-population, same director — without a renderer, and
 * records:
 * - determinism hashes (two identical runs must produce identical states),
 * - on-screen soldier sprite counts at the fixed benchmark camera and at the
 *   best scanned camera (proves >= 1,000 sprites fit on one screen),
 * - battle locations (attack events clustered into map regions),
 * - AI activity evidence (AI-trained companies, AI-built buildings, AI
 *   attack events),
 * - director activity (orders issued through the public command API).
 */

import { createGameRegistry, toSimulationMap } from '../game-data/adapter';
import { Simulation } from '../simulation/simulation';
import type { GameEvent, Point } from '../simulation/types';
import {
  battleCellOf,
  bestCameraCenter,
  countSprites,
  hashGameState,
  regionOf,
  totalSoldiersInState,
  type MapRegion,
  type ViewportSize,
} from './metrics';
import {
  BENCHMARK_MAP_ID,
  BENCHMARK_CAMERA_CENTER,
  BENCHMARK_MEASUREMENT_END_TICK,
  BENCHMARK_WARMUP_TICKS,
  BenchmarkDirector,
  benchmarkZoneIdsForAttack,
  createBenchmarkConfig,
  createBenchmarkZoneAttackCounts,
  DEFAULT_VIEWPORT,
  populateBenchmarkScenario,
  type DirectorStats,
  type PopulateReport,
} from './scenario';

export interface HeadlessPlayerSample {
  id: number;
  team: number;
  control: string;
  population: number;
  gold: number;
  companies: number;
  soldiers: number;
  eliminated: boolean;
}

export interface HeadlessSample {
  tick: number;
  status: string;
  totalSoldiers: number;
  viewSoldiers: number;
  viewUnits: number;
  /** Per-member sprites on screen at the fixed benchmark camera center (primary metric). */
  onScreenSoldiers: number;
  /** Center-based sprite count at the fixed camera (secondary metric). */
  centerSoldiers: number;
  /** Per-member on-screen sprites in the central corridor band. */
  corridorSoldiers: number;
  onScreenCompanies: number;
  /** Best scanned camera position and its per-member sprite count. */
  bestOnScreenSoldiers: number;
  bestCenter: Point;
  players: HeadlessPlayerSample[];
  regionAttacksWindow: Partial<Record<MapRegion, number>>;
  zoneAttacksWindow: Record<string, number>;
}

export interface HeadlessRunOptions {
  maxTicks?: number;
  sampleEvery?: number;
  viewport?: ViewportSize;
  /** Fixed camera center used for the on-screen count (default map center). */
  cameraCenter?: Point;
  zoom?: number;
  director?: boolean;
  collectHashes?: boolean;
  bestCameraStep?: number;
}

export interface HeadlessRunResult {
  mapId: string;
  seed: number;
  populate: PopulateReport;
  samples: HeadlessSample[];
  hashes: number[];
  finalHash: number;
  endTick: number;
  status: string;
  winningTeam: number | 'draw' | undefined;
  regionAttacksTotal: Partial<Record<MapRegion, number>>;
  zoneAttacksTotal: Record<string, number>;
  battleCellsTotal: Record<string, number>;
  attackEventsTotal: number;
  aiAttackEvents: number;
  humanAttackEvents: number;
  directorStats: DirectorStats | null;
  aiActivity: Array<{ playerId: number; companiesTrained: number; buildingsConstructed: number; goldMined: number; enemiesDestroyed: number }>;
  maxOnScreenSoldiers: number;
  maxBestOnScreenSoldiers: number;
  minOnScreenSoldiersInMeasurementWindow: number;
}

export const DEFAULT_CAMERA_CENTER: Point = BENCHMARK_CAMERA_CENTER;

export function runHeadlessBenchmark(options: HeadlessRunOptions = {}): HeadlessRunResult {
  const maxTicks = options.maxTicks ?? 12000;
  const sampleEvery = options.sampleEvery ?? 300;
  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  const cameraCenter = options.cameraCenter ?? DEFAULT_CAMERA_CENTER;
  const zoom = options.zoom ?? 1;
  const useDirector = options.director ?? true;
  const bestCameraStep = options.bestCameraStep ?? 4;

  const registry = createGameRegistry();
  const config = createBenchmarkConfig();
  const simulation = new Simulation(config, toSimulationMap(BENCHMARK_MAP_ID), registry);
  const state = simulation.state;
  const populate = populateBenchmarkScenario(state, registry);
  const director = useDirector ? new BenchmarkDirector(0) : null;

  const samples: HeadlessSample[] = [];
  const hashes: number[] = [];
  const regionAttacksTotal: Partial<Record<MapRegion, number>> = {};
  const zoneAttacksTotal = createBenchmarkZoneAttackCounts();
  const battleCellsTotal: Record<string, number> = {};
  let regionAttacksWindow: Partial<Record<MapRegion, number>> = {};
  let zoneAttacksWindow = createBenchmarkZoneAttackCounts();
  let attackEventsTotal = 0;
  let aiAttackEvents = 0;
  let humanAttackEvents = 0;

  const recordEvents = (events: GameEvent[]): void => {
    for (const event of events) {
      if (event.type !== 'attack') continue;
      attackEventsTotal += 1;
      const owner = state.players[event.ownerId];
      if (owner?.control === 'ai') aiAttackEvents += 1;
      else humanAttackEvents += 1;
      const region = regionOf({ x: event.x, y: event.y }, state.map.width, state.map.height);
      regionAttacksTotal[region] = (regionAttacksTotal[region] ?? 0) + 1;
      regionAttacksWindow[region] = (regionAttacksWindow[region] ?? 0) + 1;
      for (const zoneId of benchmarkZoneIdsForAttack(
        { x: event.x, y: event.y },
        { x: event.targetX, y: event.targetY },
      )) {
        zoneAttacksTotal[zoneId] = (zoneAttacksTotal[zoneId] ?? 0) + 1;
        zoneAttacksWindow[zoneId] = (zoneAttacksWindow[zoneId] ?? 0) + 1;
      }
      const cell = battleCellOf({ x: event.x, y: event.y });
      battleCellsTotal[cell] = (battleCellsTotal[cell] ?? 0) + 1;
    }
  };

  const takeSample = (): void => {
    const view = simulation.getView(0);
    const fixed = countSprites(view, { center: cameraCenter, zoom, viewport });
    const best = bestCameraCenter(view, viewport, zoom, bestCameraStep, state.map.width, state.map.height);
    samples.push({
      tick: state.tick,
      status: state.status,
      totalSoldiers: totalSoldiersInState(state),
      viewSoldiers: fixed.viewSoldiers,
      viewUnits: fixed.viewUnits,
      onScreenSoldiers: fixed.memberSprites,
      centerSoldiers: fixed.soldiers,
      corridorSoldiers: fixed.corridorSoldiers,
      onScreenCompanies: fixed.companiesWithMembersOnScreen,
      bestOnScreenSoldiers: best.count.memberSprites,
      bestCenter: best.center,
      players: state.players.map((player) => {
        const units = state.units.filter((unit) => unit.ownerId === player.id);
        return {
          id: player.id,
          team: player.team,
          control: player.control,
          population: player.usedPopulation,
          gold: Math.round(player.gold),
          companies: units.filter((unit) => unit.maxMembers > 1).length,
          soldiers: units.reduce((sum, unit) => sum + (unit.maxMembers > 1 ? unit.members : 0), 0),
          eliminated: player.eliminated,
        };
      }),
      regionAttacksWindow,
      zoneAttacksWindow,
    });
    regionAttacksWindow = {};
    zoneAttacksWindow = createBenchmarkZoneAttackCounts();
    if (options.collectHashes) hashes.push(hashGameState(state));
  };

  takeSample();
  while (state.status === 'playing' && state.tick < maxTicks) {
    director?.update(simulation, registry);
    recordEvents(simulation.tick());
    if (state.tick % sampleEvery === 0) takeSample();
  }
  if (samples[samples.length - 1]?.tick !== state.tick) takeSample();

  const measurementSamples = samples.filter(
    (sample) => sample.tick >= BENCHMARK_WARMUP_TICKS && sample.tick <= BENCHMARK_MEASUREMENT_END_TICK,
  );
  return {
    mapId: BENCHMARK_MAP_ID,
    seed: config.seed,
    populate,
    samples,
    hashes,
    finalHash: hashGameState(state),
    endTick: state.tick,
    status: state.status,
    winningTeam: state.winningTeam,
    regionAttacksTotal,
    zoneAttacksTotal,
    battleCellsTotal,
    attackEventsTotal,
    aiAttackEvents,
    humanAttackEvents,
    directorStats: director ? { ...director.stats } : null,
    aiActivity: state.players
      .filter((player) => player.control === 'ai')
      .map((player) => ({
        playerId: player.id,
        companiesTrained: player.stats.companiesTrained,
        buildingsConstructed: player.stats.buildingsConstructed,
        goldMined: Math.round(player.stats.goldMined),
        enemiesDestroyed: player.stats.enemiesDestroyed,
      })),
    maxOnScreenSoldiers: samples.reduce((max, sample) => Math.max(max, sample.onScreenSoldiers), 0),
    maxBestOnScreenSoldiers: samples.reduce((max, sample) => Math.max(max, sample.bestOnScreenSoldiers), 0),
    minOnScreenSoldiersInMeasurementWindow: measurementSamples.length > 0
      ? measurementSamples.reduce((min, sample) => Math.min(min, sample.onScreenSoldiers), Number.POSITIVE_INFINITY)
      : 0,
  };
}

export interface DeterminismResult {
  equal: boolean;
  ticks: number;
  hashesA: number[];
  hashesB: number[];
  finalHashA: number;
  finalHashB: number;
}

/** Runs the scenario twice with identical inputs and compares state hashes. */
export function verifyDeterminism(ticks = 1200, sampleEvery = 300): DeterminismResult {
  const options: HeadlessRunOptions = { maxTicks: ticks, sampleEvery, collectHashes: true, bestCameraStep: 8 };
  const first = runHeadlessBenchmark(options);
  const second = runHeadlessBenchmark(options);
  const hashesA = [...first.hashes, first.finalHash];
  const hashesB = [...second.hashes, second.finalHash];
  return {
    equal: hashesA.length === hashesB.length && hashesA.every((hash, index) => hash === hashesB[index]),
    ticks,
    hashesA,
    hashesB,
    finalHashA: first.finalHash,
    finalHashB: second.finalHash,
  };
}
