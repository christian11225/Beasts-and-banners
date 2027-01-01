/**
 * In-page benchmark entry point (dev only).
 *
 * Loaded into the Vite dev page by the Node runner:
 *   await page.evaluate(() => import('/src/benchmark/browser-entry.ts'))
 * which attaches `window.__BEASTS_BENCH__`. The runner then drives:
 *   start() -> warmup() -> beginMeasurement(seconds) -> collectResults()
 *
 * The entry creates a real GameSession (the same class the UI uses) with the
 * benchmark config, pauses it before the first tick, pre-populates the
 * scenario at tick 0, fast-forwards the warmup with the benchmark director
 * issuing one command schedule per tick, then unpauses and measures real
 * animation frames for the measurement window while the game's own rAF loop
 * runs the simulation in real time.
 *
 * Instrumentation notes (no game file is modified):
 * - `simulation.tick` is wrapped on the instance to observe attack events.
 * - The GameSession's renderer is private; the benchmark reads it through a
 *   typed cast to call its PUBLIC methods (projectEntity, getVisibleTileBounds,
 *   centerOn, zoom) so sprite counts match exactly what the renderer draws.
 * - Realistic user input during measurement is performed by the Node runner
 *   with trusted Playwright mouse/keyboard events; this module only computes
 *   where those clicks should land (describeNextInput).
 */

import { createGameRegistry, toSimulationMap } from '../game-data/adapter';
import type { GameRenderer } from '../rendering/renderer';
import type { RulesRegistry } from '../simulation/rules';
import type { Simulation } from '../simulation/simulation';
import type { GameEvent, Point } from '../simulation/types';
import { GameSession } from '../ui/game';
import {
  battleCellOf,
  bestCameraCenter,
  countSprites,
  hasStableBacklog,
  memberOffset,
  percentile,
  regionOf,
  summarizeFrameTimes,
  totalSoldiersInState,
  type ViewportSize,
} from './metrics';
import {
  BENCHMARK_MAP_ID,
  BENCHMARK_CAMERA_CENTER,
  BENCHMARK_SEED,
  BENCHMARK_ZONES,
  BenchmarkDirector,
  createBenchmarkConfig,
  DEFAULT_VIEWPORT,
  EXTRA_COMPANIES_PER_PLAYER,
  MEASUREMENT_SECONDS,
  MIN_VISIBLE_SOLDIER_SPRITES,
  populateBenchmarkScenario,
  TARGET_FPS,
  TARGET_P95_FRAME_MS,
  type PopulateReport,
} from './scenario';
import type {
  BenchmarkEnvironment,
  BrowserBenchmarkResult,
  InputAction,
  MeasurementResult,
  RecenterRecord,
  SpriteSample,
  WarmupSample,
} from './types';

declare global {
  interface Window {
    __BEASTS_BENCH__?: BenchmarkBenchApi;
  }
}

export interface BenchStartOptions {
  viewport?: ViewportSize;
}

export interface BenchWarmupOptions {
  minTicks?: number;
  maxTicks?: number;
  targetOnScreenSoldiers?: number;
  sampleEvery?: number;
  chunkTicks?: number;
  cameraCenter?: Point;
}

export interface BenchStatus {
  phase: 'idle' | 'ready' | 'warmup' | 'measuring' | 'done';
  tick: number;
  status: string;
  visibilityState: string;
  warmupProgress?: { tick: number; maxTicks: number; onScreenSoldiers: number };
  measurementProgress?: { wallSeconds: number; durationSeconds: number; frames: number };
}

export interface BenchmarkBenchApi {
  start(options?: BenchStartOptions): Promise<unknown>;
  warmup(options?: BenchWarmupOptions): Promise<unknown>;
  beginMeasurement(durationSeconds?: number): Promise<unknown>;
  endMeasurement(): unknown;
  getStatus(): BenchStatus;
  describeNextInput(): InputAction;
  collectResults(): BrowserBenchmarkResult;
}

interface BenchState {
  phase: BenchStatus['phase'];
  session: GameSession | null;
  simulation: Simulation | null;
  registry: RulesRegistry | null;
  director: BenchmarkDirector | null;
  populate: PopulateReport | null;
  environment: BenchmarkEnvironment | null;
  viewportElement: HTMLElement | null;
  viewport: ViewportSize;
  cameraCenter: Point;
  warmupSamples: WarmupSample[];
  warmupWallStart: number;
  warmupEndTick: number;
  warmupEndRule: string;
  warmupMaxTicks: number;
  measurement: MeasurementState | null;
  lastResult: BrowserBenchmarkResult | null;
  inputIndex: number;
}

interface MeasurementState {
  active: boolean;
  durationSeconds: number;
  startWall: number;
  endedWall: number;
  startTick: number;
  frames: number[];
  lastFrameTime: number;
  firstFrame: boolean;
  lastSampleWall: number;
  spriteSamples: SpriteSample[];
  tickLagSamples: number[];
  recenters: RecenterRecord[];
  lastRecenterWall: number;
  regionAttacks: Record<string, number>;
  battleCells: Record<string, number>;
  attackEvents: number;
  aiAttackEvents: number;
  attackEventsByPlayer: Map<number, number>;
  aiStartStats: Map<number, { companiesTrained: number; buildingsConstructed: number }>;
  projectionCheckMaxDiffPx: number;
  rafId: number;
}

const state: BenchState = {
  phase: 'idle',
  session: null,
  simulation: null,
  registry: null,
  director: null,
  populate: null,
  environment: null,
  viewportElement: null,
  viewport: DEFAULT_VIEWPORT,
  cameraCenter: BENCHMARK_CAMERA_CENTER,
  warmupSamples: [],
  warmupWallStart: 0,
  warmupEndTick: 0,
  warmupEndRule: '',
  warmupMaxTicks: 9000,
  measurement: null,
  lastResult: null,
  inputIndex: 0,
};

/** Read-only access to the session's renderer (see module docstring). */
function getRenderer(session: GameSession): GameRenderer {
  return (session as unknown as { renderer: GameRenderer }).renderer;
}

function detectGpuRenderer(): string {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return 'no-webgl-context';
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return String(renderer);
  } catch {
    return 'unknown';
  }
}

function dispatchEscape(): void {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

function currentCamera(viewport: ViewportSize): { center: Point; zoom: number; viewport: ViewportSize } {
  const session = state.session!;
  const renderer = getRenderer(session);
  const bounds = renderer.getVisibleTileBounds();
  return {
    // worldToTile is affine and the viewport corners are symmetric around the
    // screen center, so the midpoint of the visible tile bounds is exactly the
    // camera center tile.
    center: { x: (bounds.minimumX + bounds.maximumX) / 2, y: (bounds.minimumY + bounds.maximumY) / 2 },
    zoom: renderer.zoom,
    viewport,
  };
}

function recordAttackEvents(events: GameEvent[]): void {
  const measurement = state.measurement;
  for (const event of events) {
    if (event.type !== 'attack') continue;
    if (measurement?.active) {
      measurement.attackEvents += 1;
      const owner = state.simulation!.state.players[event.ownerId];
      if (owner?.control === 'ai') measurement.aiAttackEvents += 1;
      measurement.attackEventsByPlayer.set(event.ownerId, (measurement.attackEventsByPlayer.get(event.ownerId) ?? 0) + 1);
      const region = regionOf(
        { x: event.x, y: event.y },
        state.simulation!.state.map.width,
        state.simulation!.state.map.height,
      );
      measurement.regionAttacks[region] = (measurement.regionAttacks[region] ?? 0) + 1;
      const cell = battleCellOf({ x: event.x, y: event.y });
      measurement.battleCells[cell] = (measurement.battleCells[cell] ?? 0) + 1;
    }
  }
}

async function start(options: BenchStartOptions = {}): Promise<unknown> {
  if (state.session) return { error: 'Benchmark already started.' };
  const root = document.querySelector<HTMLElement>('#app');
  if (!root) throw new Error('Missing #app root element.');
  const config = createBenchmarkConfig();
  const registry = createGameRegistry();
  const session = new GameSession(root, config, toSimulationMap(BENCHMARK_MAP_ID), registry, {
    onExit: () => undefined,
    onRematch: () => undefined,
  });
  state.session = session;
  state.simulation = session.simulation;
  state.registry = registry;
  state.director = new BenchmarkDirector(0);
  // Pause before the first tick so pre-population happens exactly at tick 0.
  dispatchEscape();
  await session.start();
  state.viewportElement = document.querySelector<HTMLElement>('#game-viewport');
  const viewport: ViewportSize = state.viewportElement
    ? { width: state.viewportElement.clientWidth, height: state.viewportElement.clientHeight }
    : (options.viewport ?? DEFAULT_VIEWPORT);
  state.viewport = viewport;
  state.populate = populateBenchmarkScenario(session.simulation.state, registry);
  // Wrap tick on the instance to observe attack events (instrumentation only).
  const simulation = session.simulation;
  const originalTick = simulation.tick.bind(simulation);
  simulation.tick = (): GameEvent[] => {
    const events = originalTick();
    recordAttackEvents(events);
    return events;
  };
  const renderer = getRenderer(session);
  state.environment = {
    browserName: 'chromium',
    browserVersion: '',
    headless: false,
    platform: navigator.platform,
    osRelease: '',
    cpuModel: '',
    cpuCount: navigator.hardwareConcurrency || 0,
    gpuRenderer: detectGpuRenderer(),
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
    viewport,
    devicePixelRatio: window.devicePixelRatio || 1,
    renderResolution: renderer.app.renderer.resolution,
    zoom: renderer.zoom,
    url: location.href,
    userAgent: navigator.userAgent,
  };
  state.phase = 'ready';
  return {
    populate: state.populate,
    environment: state.environment,
    players: session.simulation.state.players.map((player) => ({
      id: player.id,
      slot: player.slot,
      name: player.name,
      faction: player.faction,
      team: player.team,
      control: player.control,
      difficulty: player.difficulty,
      start: `${player.start.x},${player.start.y}`,
    })),
    tick: session.simulation.state.tick,
    paused: true,
  };
}

async function warmup(options: BenchWarmupOptions = {}): Promise<unknown> {
  const simulation = state.simulation;
  const registry = state.registry;
  const director = state.director;
  if (!simulation || !registry || !director || !state.session) throw new Error('Benchmark not started.');
  const minTicks = options.minTicks ?? 2700;
  const maxTicks = options.maxTicks ?? 9000;
  const target = options.targetOnScreenSoldiers ?? 1150;
  const sampleEvery = options.sampleEvery ?? 300;
  const chunkTicks = options.chunkTicks ?? 150;
  const cameraCenter = options.cameraCenter ?? BENCHMARK_CAMERA_CENTER;
  state.phase = 'warmup';
  state.warmupWallStart = performance.now();
  state.warmupSamples = [];
  state.warmupMaxTicks = maxTicks;
  const gameState = simulation.state;

  const sample = (): void => {
    const view = simulation.getView(0);
    const fixed = countSprites(view, { center: cameraCenter, zoom: 1, viewport: state.viewport });
    const best = bestCameraCenter(view, state.viewport, 1, 4, gameState.map.width, gameState.map.height);
    state.warmupSamples.push({
      tick: gameState.tick,
      wallSeconds: (performance.now() - state.warmupWallStart) / 1000,
      onScreenSoldiers: fixed.memberSprites,
      bestOnScreenSoldiers: best.count.memberSprites,
      bestCenter: best.center,
      viewSoldiers: fixed.viewSoldiers,
      totalSoldiers: totalSoldiersInState(gameState),
      status: gameState.status,
    });
  };

  sample();
  while (gameState.status === 'playing' && gameState.tick < maxTicks) {
    for (let index = 0; index < chunkTicks && gameState.status === 'playing'; index += 1) {
      director.update(simulation, registry);
      simulation.tick();
    }
    // Yield so the paused game loop can render and the page stays responsive.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (gameState.tick % sampleEvery < chunkTicks) sample();
    const last = state.warmupSamples[state.warmupSamples.length - 1];
    if (gameState.tick >= minTicks && last && last.onScreenSoldiers >= target) {
      state.warmupEndRule = `tick >= ${minTicks} and on-screen soldiers ${last.onScreenSoldiers} >= ${target}`;
      break;
    }
  }
  if (!state.warmupEndRule) {
    state.warmupEndRule = gameState.status !== 'playing' ? 'match ended during warmup' : `reached maxTicks ${maxTicks}`;
  }
  sample();
  state.warmupEndTick = gameState.tick;
  // Aim the camera at the densest battle for the measurement.
  const last = state.warmupSamples[state.warmupSamples.length - 1];
  const center = last && last.bestOnScreenSoldiers > 0 ? last.bestCenter : cameraCenter;
  getRenderer(state.session).centerOn(center);
  state.cameraCenter = center;
  state.phase = 'ready';
  return {
    endTick: state.warmupEndTick,
    endRule: state.warmupEndRule,
    wallSeconds: (performance.now() - state.warmupWallStart) / 1000,
    cameraCenter: center,
    samples: state.warmupSamples,
    status: gameState.status,
  };
}

function sampleSprites(measurement: MeasurementState, wallSeconds: number): void {
  const simulation = state.simulation!;
  const view = simulation.getView(0);
  const camera = currentCamera(state.viewport);
  const count = countSprites(view, camera);
  measurement.spriteSamples.push({
    wallSeconds,
    tick: simulation.state.tick,
    soldiers: count.memberSprites,
    soldiersWithMargin: count.memberSpritesWithMargin,
    centerSoldiers: count.soldiers,
    corridorSoldiers: count.corridorSoldiers,
    singleSprites: count.singleSprites,
    companies: count.companiesWithMembersOnScreen,
    units: count.units,
    viewSoldiers: count.viewSoldiers,
    viewUnits: count.viewUnits,
    totalSoldiers: totalSoldiersInState(simulation.state),
  });
}

function maybeRecenter(measurement: MeasurementState, wallSeconds: number): void {
  const simulation = state.simulation!;
  const session = state.session!;
  const lastSample = measurement.spriteSamples[measurement.spriteSamples.length - 1];
  if (!lastSample) return;
  if (lastSample.soldiers >= MIN_VISIBLE_SOLDIER_SPRITES) return;
  if (wallSeconds - measurement.lastRecenterWall < 15) return;
  const view = simulation.getView(0);
  const camera = currentCamera(state.viewport);
  const best = bestCameraCenter(view, state.viewport, camera.zoom, 4, simulation.state.map.width, simulation.state.map.height);
  if (best.count.memberSprites <= lastSample.soldiers + 100) return;
  measurement.lastRecenterWall = wallSeconds;
  getRenderer(session).centerOn(best.center);
  measurement.recenters.push({
    wallSeconds,
    center: best.center,
    soldiersBefore: lastSample.soldiers,
    soldiersAfter: best.count.memberSprites,
    reason: `on-screen soldiers ${lastSample.soldiers} < ${MIN_VISIBLE_SOLDIER_SPRITES}; re-centered on densest battle`,
  });
}

async function beginMeasurement(durationSeconds = MEASUREMENT_SECONDS): Promise<unknown> {
  const simulation = state.simulation;
  const session = state.session;
  const director = state.director;
  const registry = state.registry;
  if (!simulation || !session || !director || !registry) throw new Error('Benchmark not started.');
  if (state.measurement?.active) return { error: 'Measurement already running.' };
  // Unpause the game so its own rAF loop runs the simulation in real time.
  dispatchEscape();
  const gameState = simulation.state;
  const measurement: MeasurementState = {
    active: true,
    durationSeconds,
    startWall: performance.now(),
    endedWall: 0,
    startTick: gameState.tick,
    frames: [],
    lastFrameTime: 0,
    firstFrame: true,
    lastSampleWall: 0,
    spriteSamples: [],
    tickLagSamples: [],
    recenters: [],
    lastRecenterWall: -1000,
    regionAttacks: {},
    battleCells: {},
    attackEvents: 0,
    aiAttackEvents: 0,
    attackEventsByPlayer: new Map(),
    aiStartStats: new Map(
      gameState.players
        .filter((player) => player.control === 'ai')
        .map((player) => [player.id, { companiesTrained: player.stats.companiesTrained, buildingsConstructed: player.stats.buildingsConstructed }]),
    ),
    projectionCheckMaxDiffPx: 0,
    rafId: 0,
  };
  state.measurement = measurement;
  state.phase = 'measuring';
  // Validate that our projection replica matches the renderer exactly.
  const renderer = getRenderer(session);
  const view = simulation.getView(0);
  const camera = currentCamera(state.viewport);
  let maxDiff = 0;
  for (const unit of view.units.slice(0, 25)) {
    const expected = renderer.projectEntity(unit);
    const world = { x: (unit.x - unit.y) * 32, y: (unit.x + unit.y) * 16 };
    const centerWorld = { x: (camera.center.x - camera.center.y) * 32, y: (camera.center.x + camera.center.y) * 16 };
    const replica = {
      x: (world.x - centerWorld.x) * camera.zoom + state.viewport.width / 2,
      y: (world.y - centerWorld.y) * camera.zoom + state.viewport.height / 2,
    };
    maxDiff = Math.max(maxDiff, Math.abs(expected.x - replica.x), Math.abs(expected.y - replica.y));
  }
  measurement.projectionCheckMaxDiffPx = maxDiff;
  sampleSprites(measurement, 0);

  const ticksPerSecond = registry.balance.ticksPerSecond;
  const loop = (now: number): void => {
    if (!measurement.active) return;
    if (measurement.firstFrame) {
      measurement.firstFrame = false;
      measurement.lastFrameTime = now;
    } else {
      const delta = now - measurement.lastFrameTime;
      measurement.lastFrameTime = now;
      if (delta > 0) measurement.frames.push(delta);
    }
    director.update(simulation, registry);
    const wallSeconds = (now - measurement.startWall) / 1000;
    if (wallSeconds - measurement.lastSampleWall >= 0.5) {
      measurement.lastSampleWall = wallSeconds;
      sampleSprites(measurement, wallSeconds);
      const expectedTicks = wallSeconds * ticksPerSecond;
      const actualTicks = gameState.tick - measurement.startTick;
      measurement.tickLagSamples.push(expectedTicks - actualTicks);
      maybeRecenter(measurement, wallSeconds);
    }
    if (wallSeconds >= measurement.durationSeconds || gameState.status !== 'playing') {
      endMeasurement();
      return;
    }
    measurement.rafId = requestAnimationFrame(loop);
  };
  measurement.rafId = requestAnimationFrame(loop);
  return { started: true, startTick: measurement.startTick, durationSeconds, projectionCheckMaxDiffPx: maxDiff };
}

function endMeasurement(): unknown {
  const measurement = state.measurement;
  if (!measurement || !measurement.active) return { error: 'No active measurement.' };
  measurement.active = false;
  measurement.endedWall = performance.now();
  cancelAnimationFrame(measurement.rafId);
  state.phase = 'done';
  return collectResults();
}

function computeSpriteStats(samples: SpriteSample[]): MeasurementResult['spriteStats'] {
  const soldiers = samples.map((sample) => sample.soldiers);
  const mean = soldiers.length > 0 ? soldiers.reduce((sum, value) => sum + value, 0) / soldiers.length : 0;
  return {
    samples: soldiers.length,
    min: soldiers.length > 0 ? Math.min(...soldiers) : 0,
    p5: percentile(soldiers, 0.05),
    mean,
    max: soldiers.length > 0 ? Math.max(...soldiers) : 0,
    fractionAtOrAbove1000: soldiers.length > 0 ? soldiers.filter((value) => value >= MIN_VISIBLE_SOLDIER_SPRITES).length / soldiers.length : 0,
  };
}

function collectResults(): BrowserBenchmarkResult {
  const simulation = state.simulation!;
  const session = state.session!;
  const measurement = state.measurement;
  const gameState = simulation.state;
  const environment = state.environment!;
  const renderer = getRenderer(session);
  environment.zoom = renderer.zoom;
  if (!measurement) throw new Error('No measurement has been run.');
  const wallSeconds = ((measurement.endedWall || performance.now()) - measurement.startWall) / 1000;
  const frameStats = summarizeFrameTimes(measurement.frames, wallSeconds);
  const spriteStats = computeSpriteStats(measurement.spriteSamples);
  const tickLagSamples = measurement.tickLagSamples;
  const maxTickLag = tickLagSamples.length > 0 ? Math.max(...tickLagSamples) : 0;
  const finalTickLag = tickLagSamples.length > 0 ? tickLagSamples[tickLagSamples.length - 1] : 0;
  // Backlog trend: least-squares slope of tick lag vs sample index (samples are
  // ~0.5 s apart). A persistently growing backlog shows a clearly positive slope.
  let slope = 0;
  if (tickLagSamples.length > 2) {
    const n = tickLagSamples.length;
    const meanX = (n - 1) / 2;
    const meanY = tickLagSamples.reduce((sum, value) => sum + value, 0) / n;
    let numerator = 0;
    let denominator = 0;
    tickLagSamples.forEach((value, index) => {
      numerator += (index - meanX) * (value - meanY);
      denominator += (index - meanX) ** 2;
    });
    slope = denominator > 0 ? numerator / denominator / 0.5 : 0; // ticks per second
  }
  const aiActivity = gameState.players
    .filter((player) => player.control === 'ai')
    .map((player) => {
      const startStats = measurement.aiStartStats.get(player.id) ?? { companiesTrained: 0, buildingsConstructed: 0 };
      return {
        playerId: player.id,
        companiesTrainedDelta: player.stats.companiesTrained - startStats.companiesTrained,
        buildingsConstructedDelta: player.stats.buildingsConstructed - startStats.buildingsConstructed,
        attackEvents: measurement.attackEventsByPlayer.get(player.id) ?? 0,
      };
    });
  const battleCellsWithBattles = Object.entries(measurement.battleCells).filter(([, count]) => count >= 10);
  const measurementResult: MeasurementResult = {
    durationSeconds: measurement.durationSeconds,
    wallSeconds,
    startTick: measurement.startTick,
    endTick: gameState.tick,
    expectedTicks: wallSeconds * state.registry!.balance.ticksPerSecond,
    tickLagSamples,
    maxTickLag,
    finalTickLag,
    frameStats,
    frameDeltasMs: measurement.frames.filter((_, index) => index % 10 === 0),
    spriteSamples: measurement.spriteSamples,
    spriteStats,
    regionAttacks: measurement.regionAttacks,
    battleCells: measurement.battleCells,
    attackEvents: measurement.attackEvents,
    aiAttackEvents: measurement.aiAttackEvents,
    inputActions: [],
    recenters: measurement.recenters,
    directorStats: { ...state.director!.stats },
    status: gameState.status,
    matchEndedDuringMeasurement: gameState.status !== 'playing',
    humanEliminated: gameState.players[0]?.eliminated ?? false,
    aiActivity,
    backlogSlopeTicksPerSecond: slope,
    projectionCheckMaxDiffPx: measurement.projectionCheckMaxDiffPx,
  };
  const result: BrowserBenchmarkResult = {
    environment,
    scenario: {
      mapId: BENCHMARK_MAP_ID,
      seed: BENCHMARK_SEED,
      extraCompaniesPerPlayer: EXTRA_COMPANIES_PER_PLAYER,
      zones: BENCHMARK_ZONES.map((zone) => ({ id: zone.id, name: zone.name, center: zone.center })),
      populate: state.populate!,
      players: gameState.players.map((player) => ({
        id: player.id,
        slot: player.slot,
        name: player.name,
        faction: player.faction,
        team: player.team,
        control: player.control,
        difficulty: player.difficulty,
        start: `${player.start.x},${player.start.y}`,
      })),
    },
    warmup: {
      endTick: state.warmupEndTick,
      wallSeconds: state.warmupSamples.length > 0 ? state.warmupSamples[state.warmupSamples.length - 1].wallSeconds : 0,
      endRule: state.warmupEndRule,
      samples: state.warmupSamples,
    },
    measurement: measurementResult,
    targets: {
      minVisibleSoldierSprites: MIN_VISIBLE_SOLDIER_SPRITES,
      targetFps: TARGET_FPS,
      targetP95FrameMs: TARGET_P95_FRAME_MS,
      measurementSeconds: measurement.durationSeconds,
    },
    verdict: {
      soldiersSustained: spriteStats.p5 >= MIN_VISIBLE_SOLDIER_SPRITES,
      // Strict brief target: no tolerance is applied to any verdict.
      fpsTargetMet: frameStats.fps >= TARGET_FPS,
      p95TargetMet: frameStats.p95Ms <= TARGET_P95_FRAME_MS,
      noGrowingBacklog: hasStableBacklog(slope, measurementResult.maxTickLag, measurementResult.finalTickLag),
      matchStayedAlive: !measurementResult.matchEndedDuringMeasurement && !measurementResult.humanEliminated,
      battlesInMultipleLocations: battleCellsWithBattles.length >= 2,
      aiActive: measurement.aiAttackEvents > 0 && aiActivity.some((activity) => activity.companiesTrainedDelta > 0),
    },
  };
  state.lastResult = result;
  return result;
}

function getStatus(): BenchStatus {
  const simulation = state.simulation;
  const measurement = state.measurement;
  return {
    phase: state.phase,
    tick: simulation?.state.tick ?? 0,
    status: simulation?.state.status ?? 'none',
    visibilityState: document.visibilityState,
    warmupProgress:
      state.phase === 'warmup' && simulation
        ? {
            tick: simulation.state.tick,
            maxTicks: state.warmupMaxTicks,
            onScreenSoldiers: state.warmupSamples[state.warmupSamples.length - 1]?.onScreenSoldiers ?? 0,
          }
        : undefined,
    measurementProgress:
      measurement?.active
        ? {
            wallSeconds: (performance.now() - measurement.startWall) / 1000,
            durationSeconds: measurement.durationSeconds,
            frames: measurement.frames.length,
          }
        : undefined,
  };
}

/**
 * Computes the next realistic user input for the Node runner to perform with
 * trusted Playwright events. Rotates through selection, move orders,
 * attack-move, control groups and stop/hold — all inside the central viewport
 * area so overlay elements never intercept the clicks.
 */
function describeNextInput(): InputAction {
  const simulation = state.simulation!;
  const session = state.session!;
  const renderer = getRenderer(session);
  const viewportElement = state.viewportElement!;
  const rect = viewportElement.getBoundingClientRect();
  const view = simulation.getView(0);
  const humanId = view.playerId;
  const own = view.units.filter((unit) => unit.ownerId === humanId && unit.maxMembers > 1);
  const inSafeRegion = (point: { x: number; y: number }): boolean =>
    point.x > rect.width * 0.2 && point.x < rect.width * 0.75 && point.y > rect.height * 0.1 && point.y < rect.height * 0.6;
  const onScreen = own.filter((unit) => inSafeRegion(renderer.projectRenderedEntity(unit)));
  const index = state.inputIndex;
  state.inputIndex += 1;
  const pick = onScreen.length > 0 ? onScreen[index % onScreen.length] : own[index % Math.max(1, own.length)];
  const center = pick ? renderer.projectRenderedEntity(pick) : { x: rect.width / 2, y: rect.height / 2 };
  const zoom = currentCamera(state.viewport).zoom;
  const ownTeam = view.players.find((player) => player.id === humanId)?.team;
  const clampX = (x: number): number => Math.min(rect.width * 0.75, Math.max(rect.width * 0.2, x));
  const clampY = (y: number): number => Math.min(rect.height * 0.6, Math.max(rect.height * 0.1, y));
  const client = (point: Point): { x: number; y: number } => ({
    x: rect.left + clampX(point.x),
    y: rect.top + clampY(point.y),
  });
  const selectPick = (): { point: Point; detail: string } => {
    if (!pick) return { point: client(center), detail: 'left-click select company none' };
    for (let member = 0; member < pick.members; member += 1) {
      const rendered = renderer.projectRenderedEntity(pick);
      const offset = memberOffset(member);
      const point = client({ x: rendered.x + offset.x * zoom, y: rendered.y + offset.y * zoom });
      if (renderer.pickEntity(view, point.x, point.y)?.id === pick.id) {
        return { point, detail: `left-click select company ${pick.id} via rendered member ${member}` };
      }
    }
    return { point: client(center), detail: `left-click select company ${pick.id}; no direct member hit found` };
  };
  const moveDestination = (candidate: Point): { point: Point; detail: string } => {
    const offsets = [[0, 0], [48, 0], [-48, 0], [0, 48], [0, -48], [72, 72], [-72, -72], [96, 0], [-96, 0]];
    for (const [dx, dy] of offsets) {
      const point = client({ x: candidate.x + dx, y: candidate.y + dy });
      const hit = renderer.pickEntity(view, point.x, point.y);
      const owner = hit ? view.players.find((player) => player.id === hit.ownerId) : undefined;
      const enemy = hit && owner && owner.team !== ownTeam && !view.selectedLastSeen.has(hit.id);
      if (!enemy) {
        return { point, detail: `right-click move order; ${hit ? `friendly ${hit.kind} ${hit.id}` : 'verified empty terrain'}` };
      }
    }
    return { point: client(candidate), detail: 'right-click move order; no verified non-enemy destination found' };
  };
  switch (index % 6) {
    case 0: {
      const target = selectPick();
      return { kind: 'click', x: target.point.x, y: target.point.y, button: 'left', detail: target.detail };
    }
    case 1: {
      const target = moveDestination({ x: center.x + 130, y: center.y + 70 });
      return { kind: 'click', x: target.point.x, y: target.point.y, button: 'right', detail: target.detail };
    }
    case 2: {
      const target = client({ x: center.x - 150, y: center.y - 50 });
      return { kind: 'keyThenClick', key: 'a', x: target.x, y: target.y, detail: 'A + click attack-move order' };
    }
    case 3:
      return { kind: 'key', key: '1', modifiers: ['Control'], detail: 'Ctrl+1 assign control group 1' };
    case 4:
      return { kind: 'key', key: '1', detail: '1 recall control group 1' };
    default:
      return index % 12 < 6
        ? { kind: 'key', key: 's', detail: 'S stop order' }
        : { kind: 'key', key: 'h', detail: 'H hold position order' };
  }
}

const api: BenchmarkBenchApi = {
  start,
  warmup,
  beginMeasurement,
  endMeasurement,
  getStatus,
  describeNextInput,
  collectResults,
};

window.__BEASTS_BENCH__ = api;

export { api as benchmarkBenchApi };
