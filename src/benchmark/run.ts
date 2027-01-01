/**
 * Benchmark entry point: `npm run benchmark` -> `tsx src/benchmark/run.ts`.
 *
 * Phase 1 (headless, Node): verifies the scenario is reproducible
 * (determinism double-run), that the tick-0 pre-population is correct, that
 * the AI is active, that battles happen in multiple locations, and that
 * >= 1,000 soldier sprites fit on one screen at normal zoom.
 *
 * Phase 2 (browser, Playwright + Chromium against the Vite dev server):
 * runs the real game with real rendering, fast-forwards the warmup, then
 * measures 120 seconds of real animation frames with realistic trusted user
 * input, counting actual rendered member sprite positions.
 *
 * Usage:
 *   npm run benchmark                      # both phases
 *   npm run benchmark -- --headless-only   # phase 1 only
 *   npm run benchmark -- --browser-only    # phase 2 only
 *   npm run benchmark -- --headed          # visible Chromium window (real GPU)
 *   npm run benchmark -- --headless        # headless Chromium (software WebGL)
 *   npm run benchmark -- --out result.json # also write the full JSON report
 *   npm run benchmark -- --strict          # exit 2 when targets are missed
 *
 * On NixOS: nix-shell -p nodejs_22 chromium --run 'CHROMIUM_EXECUTABLE_PATH=$(command -v chromium) npm run benchmark -- --headed'
 */

import { runBrowserBenchmark } from './browser-runner';
import { runHeadlessBenchmark, verifyDeterminism } from './headless';
import { MIN_VISIBLE_SOLDIER_SPRITES, TARGET_FPS, TARGET_P95_FRAME_MS } from './scenario';

interface CliOptions {
  headlessOnly: boolean;
  browserOnly: boolean;
  headed?: boolean;
  out?: string;
  url?: string;
  strict: boolean;
  maxTicks: number;
  measureSeconds?: number;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { headlessOnly: false, browserOnly: false, strict: false, maxTicks: 9000 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--headless-only') options.headlessOnly = true;
    else if (arg === '--browser-only') options.browserOnly = true;
    else if (arg === '--headed') options.headed = true;
    else if (arg === '--headless') options.headed = false;
    else if (arg === '--strict') options.strict = true;
    else if (arg === '--out') options.out = argv[++index];
    else if (arg === '--url') options.url = argv[++index];
    else if (arg === '--max-ticks') options.maxTicks = Number(argv[++index]);
    else if (arg === '--measure-seconds') options.measureSeconds = Number(argv[++index]);
    else if (arg === '--help' || arg === '-h') {
      console.log('See the doc comment at the top of src/benchmark/run.ts for usage.');
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const report: Record<string, unknown> = {
    startedAt: new Date().toISOString(),
    targets: { minVisibleSoldierSprites: MIN_VISIBLE_SOLDIER_SPRITES, targetFps: TARGET_FPS, targetP95FrameMs: TARGET_P95_FRAME_MS },
  };

  if (!options.browserOnly) {
    console.log('=== Phase 1: headless scenario verification ===');
    const determinism = verifyDeterminism(1200, 300);
    console.log(`Determinism (two identical 1200-tick runs): ${determinism.equal ? 'IDENTICAL' : 'MISMATCH'} (final hash ${determinism.finalHashA} vs ${determinism.finalHashB})`);
    const headless = runHeadlessBenchmark({ maxTicks: options.maxTicks, sampleEvery: 300 });
    const populatedSoldiers = headless.populate.soldiersAdded;
    const centralSoldiers = headless.populate.perPlayer.reduce((sum, entry) => sum + entry.soldiers, 0);
    console.log(`Pre-population: ${headless.populate.companiesSpawned} extra companies, ${populatedSoldiers} soldiers added at tick 0 (${centralSoldiers} in the two designed western-pass zones; initial base companies are not on screen).`);
    console.log(`Headless run: ${headless.endTick} ticks, status ${headless.status}, max on-screen member sprites at fixed camera ${headless.maxOnScreenSoldiers}, best camera ${headless.maxBestOnScreenSoldiers}.`);
    console.log(`Battle regions (attack events): ${JSON.stringify(headless.regionAttacksTotal)}`);
    console.log(`Designed-zone attacks: ${JSON.stringify(headless.zoneAttacksTotal)}; minimum on-screen sprites in measurement window ${headless.minOnScreenSoldiersInMeasurementWindow}.`);
    const topCells = Object.entries(headless.battleCellsTotal).sort((a, b) => b[1] - a[1]).slice(0, 6);
    console.log(`Top battle cells: ${JSON.stringify(topCells)}`);
    console.log(`Attack events: ${headless.attackEventsTotal} total, ${headless.aiAttackEvents} by AI, ${headless.humanAttackEvents} by the human director.`);
    console.log(`AI activity: ${JSON.stringify(headless.aiActivity)}`);
    console.log(`Director: ${JSON.stringify(headless.directorStats)}`);
    report.headless = {
      determinism,
      populate: headless.populate,
      endTick: headless.endTick,
      status: headless.status,
      maxOnScreenSoldiers: headless.maxOnScreenSoldiers,
      maxBestOnScreenSoldiers: headless.maxBestOnScreenSoldiers,
      regionAttacksTotal: headless.regionAttacksTotal,
      zoneAttacksTotal: headless.zoneAttacksTotal,
      minOnScreenSoldiersInMeasurementWindow: headless.minOnScreenSoldiersInMeasurementWindow,
      battleCellsTotal: headless.battleCellsTotal,
      attackEventsTotal: headless.attackEventsTotal,
      aiAttackEvents: headless.aiAttackEvents,
      aiActivity: headless.aiActivity,
      directorStats: headless.directorStats,
      samples: headless.samples,
    };
    if (!determinism.equal) {
      console.error('FATAL: scenario is not deterministic.');
      process.exit(1);
    }
  }

  if (!options.headlessOnly) {
    console.log('=== Phase 2: browser measurement ===');
    const browser = await runBrowserBenchmark({
      url: options.url,
      headed: options.headed,
      measureSeconds: options.measureSeconds,
      onLog: (message) => console.log(`  [browser] ${message}`),
    });
    report.browser = browser.result;
    report.browserRun = { serverStartedByRunner: browser.serverStartedByRunner, pageErrors: browser.pageErrors, log: browser.log };
    const { result } = browser;
    const m = result.measurement;
    console.log(`Environment: ${result.environment.browserName} ${result.environment.browserVersion} (${result.environment.headless ? 'headless' : 'headed'}), ${result.environment.platform}, CPU: ${result.environment.cpuModel} x${result.environment.cpuCount}, GPU: ${result.environment.gpuRenderer}`);
    console.log(`Window ${result.environment.windowWidth}x${result.environment.windowHeight}, viewport ${result.environment.viewport.width}x${result.environment.viewport.height}, dpr ${result.environment.devicePixelRatio}, zoom ${result.environment.zoom}.`);
    console.log(`Warmup ended at tick ${result.warmup.endTick} (${result.warmup.endRule}).`);
    console.log(`Measurement: ${m.frameStats.frames} frames in ${m.wallSeconds.toFixed(1)}s -> fps ${m.frameStats.fps.toFixed(2)} (strict target ${TARGET_FPS}), frame ms mean ${m.frameStats.meanMs.toFixed(1)} p50 ${m.frameStats.p50Ms.toFixed(1)} p95 ${m.frameStats.p95Ms.toFixed(1)} (target <= ${TARGET_P95_FRAME_MS}) p99 ${m.frameStats.p99Ms.toFixed(1)} max ${m.frameStats.maxMs.toFixed(1)}.`);
    console.log(`On-screen member sprites: min ${m.spriteStats.min}, p5 ${m.spriteStats.p5.toFixed(0)}, mean ${m.spriteStats.mean.toFixed(0)}, max ${m.spriteStats.max}, >=1000 in ${(m.spriteStats.fractionAtOrAbove1000 * 100).toFixed(1)}% of samples (target >= ${MIN_VISIBLE_SOLDIER_SPRITES}).`);
    console.log(`Simulation backlog: max tick lag ${m.maxTickLag.toFixed(1)}, final ${m.finalTickLag.toFixed(1)}, slope ${m.backlogSlopeTicksPerSecond.toFixed(2)} ticks/s.`);
    console.log(`Battles: ${m.attackEvents} attack events (${m.aiAttackEvents} by AI) in regions ${JSON.stringify(m.regionAttacks)}; designed zones ${JSON.stringify(m.zoneAttacks)}; cells ${JSON.stringify(Object.entries(m.battleCells).sort((a, b) => b[1] - a[1]).slice(0, 6))}.`);
    console.log(`Verdict: ${JSON.stringify(result.verdict)}`);
    if (browser.pageErrors.length > 0) console.log(`Page errors: ${JSON.stringify(browser.pageErrors)}`);
  }

  const json = JSON.stringify(report, null, 2);
  if (options.out) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(options.out, json);
    console.log(`Full report written to ${options.out}`);
  } else {
    console.log('--- full JSON report (also pass --out <file> to save) ---');
    console.log(json);
  }

  if (options.strict && report.browser) {
    const verdict = (report.browser as { verdict: Record<string, boolean> }).verdict;
    const failed = Object.entries(verdict).filter(([, ok]) => !ok).map(([name]) => name);
    if (failed.length > 0) {
      console.error(`STRICT: targets missed: ${failed.join(', ')}`);
      process.exit(2);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
