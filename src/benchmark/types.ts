/**
 * Shared result types for the browser benchmark. Pure types only, so both the
 * in-page entry (browser) and the Node runner can import them safely.
 */

import type { FrameTimeStats, ViewportSize } from './metrics';
import type { DirectorStats, PopulateReport } from './scenario';

export interface BenchmarkEnvironment {
  browserName: string;
  browserVersion: string;
  headless: boolean;
  platform: string;
  osRelease: string;
  cpuModel: string;
  cpuCount: number;
  gpuRenderer: string;
  windowWidth: number;
  windowHeight: number;
  /** Size of the #game-viewport element (what the renderer draws into). */
  viewport: ViewportSize;
  devicePixelRatio: number;
  /** Renderer resolution setting (game setting, default 1). */
  renderResolution: number;
  /** Camera zoom during measurement (1 = normal default zoom). */
  zoom: number;
  url: string;
  userAgent: string;
}

export interface SpriteSample {
  /** Seconds since measurement start. */
  wallSeconds: number;
  tick: number;
  /**
   * Company member sprites inside the viewport counted at their actual
   * rendered positions (company center + formation offsets), strict bounds,
   * no off-screen margin. Primary metric.
   */
  soldiers: number;
  /** Per-member sprites inside viewport + the renderer's 120px margin (reported only). */
  soldiersWithMargin: number;
  /** Center-based company sprite count inside the viewport (secondary metric). */
  centerSoldiers: number;
  /** Per-member on-screen sprites in the central corridor band (y 56..71). */
  corridorSoldiers: number;
  singleSprites: number;
  /** Companies with at least one member sprite inside the viewport. */
  companies: number;
  units: number;
  /** Company member sprites in the whole fog-filtered view. */
  viewSoldiers: number;
  viewUnits: number;
  /** Company member sprites in the raw simulation state. */
  totalSoldiers: number;
}

export interface SpriteStats {
  samples: number;
  min: number;
  p5: number;
  mean: number;
  max: number;
  /** Fraction of samples with >= 1,000 on-screen soldier sprites. */
  fractionAtOrAbove1000: number;
}

export interface InputActionRecord {
  wallSeconds: number;
  kind: string;
  detail: string;
}

export interface RecenterRecord {
  wallSeconds: number;
  center: { x: number; y: number };
  soldiersBefore: number;
  soldiersAfter: number;
  reason: string;
}

export interface WarmupSample {
  tick: number;
  wallSeconds: number;
  /** Per-member sprites on screen at the fixed warmup camera center. */
  onScreenSoldiers: number;
  bestOnScreenSoldiers: number;
  bestCenter: { x: number; y: number };
  viewSoldiers: number;
  totalSoldiers: number;
  status: string;
}

export interface MeasurementResult {
  durationSeconds: number;
  wallSeconds: number;
  startTick: number;
  endTick: number;
  /** Simulation ticks that actually elapsed vs wall-clock expectation. */
  expectedTicks: number;
  tickLagSamples: number[];
  maxTickLag: number;
  finalTickLag: number;
  /** Least-squares slope of tick lag vs time (ticks/second); >0 means falling behind. */
  backlogSlopeTicksPerSecond: number;
  /** Max |px| difference between the benchmark projection replica and renderer.projectEntity. */
  projectionCheckMaxDiffPx: number;
  frameStats: FrameTimeStats;
  /** Every Nth frame delta, kept for the record (full array can be large). */
  frameDeltasMs: number[];
  spriteSamples: SpriteSample[];
  spriteStats: SpriteStats;
  regionAttacks: Record<string, number>;
  /** Real attacks with either endpoint inside each designed battle zone. */
  zoneAttacks: Record<string, number>;
  battleCells: Record<string, number>;
  attackEvents: number;
  aiAttackEvents: number;
  inputActions: InputActionRecord[];
  recenters: RecenterRecord[];
  directorStats: DirectorStats;
  status: string;
  matchEndedDuringMeasurement: boolean;
  humanEliminated: boolean;
  /** Per-AI-player activity during the measurement window. */
  aiActivity: Array<{ playerId: number; companiesTrainedDelta: number; buildingsConstructedDelta: number; attackEvents: number }>;
}

export interface BrowserBenchmarkResult {
  environment: BenchmarkEnvironment;
  scenario: {
    mapId: string;
    seed: number;
    extraCompaniesPerPlayer: number;
    zones: Array<{ id: string; name: string; center: { x: number; y: number } }>;
    populate: PopulateReport;
    players: Array<{ id: number; slot: number; name: string; faction: string; team: number; control: string; difficulty: string; start: string }>;
  };
  warmup: {
    endTick: number;
    wallSeconds: number;
    endRule: string;
    samples: WarmupSample[];
  };
  measurement: MeasurementResult;
  targets: {
    minVisibleSoldierSprites: number;
    targetFps: number;
    targetP95FrameMs: number;
    measurementSeconds: number;
  };
  verdict: {
    soldiersSustained: boolean;
    fpsTargetMet: boolean;
    p95TargetMet: boolean;
    noGrowingBacklog: boolean;
    matchStayedAlive: boolean;
    battlesInMultipleLocations: boolean;
    battlesInEachDesignedZone: boolean;
    aiActive: boolean;
  };
}

/** Description of one realistic input action for the Node runner to perform. */
export type InputAction =
  | { kind: 'click'; x: number; y: number; button: 'left' | 'right'; detail: string }
  | { kind: 'key'; key: string; modifiers?: ('Control' | 'Shift' | 'Alt')[]; detail: string }
  | { kind: 'keyThenClick'; key: string; x: number; y: number; detail: string };
