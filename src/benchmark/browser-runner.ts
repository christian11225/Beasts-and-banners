/**
 * Node-side browser benchmark runner (Playwright + Chromium).
 *
 * Drives the in-page benchmark entry (src/benchmark/browser-entry.ts, served
 * by the Vite dev server) through: start -> warmup -> measurement, performing
 * realistic trusted mouse/keyboard input during the measurement window and
 * collecting frame times, per-member sprite counts, simulation backlog and
 * battle-location statistics.
 *
 * Dev server handling: if the URL is already reachable it is reused and NEVER
 * stopped (it may belong to the user). Only a server this runner started
 * itself is shut down afterwards.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import * as os from 'node:os';
import * as path from 'node:path';
import { chromium, type Page } from 'playwright';
import { MEASUREMENT_SECONDS } from './scenario';
import type { BrowserBenchmarkResult, InputAction, InputActionRecord } from './types';

export interface BrowserRunOptions {
  url?: string;
  /** Window size in CSS pixels; the game viewport is derived from it. */
  windowWidth?: number;
  windowHeight?: number;
  /** Run with a visible window on $DISPLAY (real GPU) instead of headless. */
  headed?: boolean;
  measureSeconds?: number;
  warmup?: { minTicks?: number; maxTicks?: number; targetOnScreenSoldiers?: number };
  inputIntervalMs?: number;
  onLog?: (message: string) => void;
}

export interface BrowserRunOutput {
  result: BrowserBenchmarkResult;
  inputActions: InputActionRecord[];
  serverStartedByRunner: boolean;
  pageErrors: string[];
  log: string[];
}

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

async function isReachable(url: string, timeoutMs = 3000): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureDevServer(url: string, log: (message: string) => void): Promise<{ child?: ChildProcess }> {
  if (await isReachable(url)) {
    log(`Dev server already reachable at ${url}; reusing it (will not stop it).`);
    return {};
  }
  log(`No dev server at ${url}; starting ` + '`npm run dev -- --host 127.0.0.1 --port 5173` myself.');
  const child = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', '5173'], {
    cwd: PROJECT_ROOT,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', () => undefined);
  child.stderr?.on('data', () => undefined);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await isReachable(url)) {
      log('Dev server started by this runner is reachable.');
      return { child };
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  child.kill();
  throw new Error(`Dev server did not become reachable at ${url} within 90s.`);
}

async function performInput(page: Page, action: InputAction): Promise<void> {
  if (action.kind === 'click') {
    await page.mouse.click(action.x, action.y, { button: action.button });
    return;
  }
  if (action.kind === 'key') {
    const modifiers = action.modifiers ?? [];
    for (const modifier of modifiers) await page.keyboard.down(modifier);
    await page.keyboard.press(action.key);
    for (const modifier of [...modifiers].reverse()) await page.keyboard.up(modifier);
    return;
  }
  await page.keyboard.press(action.key);
  await page.mouse.click(action.x, action.y);
}

type BenchWindow = Window & { __BEASTS_BENCH__?: any };

export async function runBrowserBenchmark(options: BrowserRunOptions = {}): Promise<BrowserRunOutput> {
  const url = options.url ?? 'http://127.0.0.1:5173/';
  const windowWidth = options.windowWidth ?? 1920;
  const windowHeight = options.windowHeight ?? 1080;
  const measureSeconds = options.measureSeconds ?? MEASUREMENT_SECONDS;
  const inputIntervalMs = options.inputIntervalMs ?? 3000;
  const log: string[] = [];
  const say = (message: string): void => {
    log.push(message);
    options.onLog?.(message);
  };
  const pageErrors: string[] = [];

  const server = await ensureDevServer(url, say);
  // Headed on a real display gives GPU-accelerated WebGL; headless falls back
  // to software rendering, which is recorded honestly in the environment.
  const headed = options.headed ?? Boolean(process.env.DISPLAY && !process.env.CI);
  say(`Launching Chromium (${headed ? 'headed on ' + (process.env.DISPLAY ?? '?') : 'headless'}), window ${windowWidth}x${windowHeight}.`);
  const browser = await chromium.launch({
    headless: !headed,
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    args: headed
      ? [`--window-size=${windowWidth},${windowHeight}`, '--disable-features=CalculateNativeWinOcclusion']
      : ['--enable-unsafe-swiftshader'],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: windowWidth, height: windowHeight },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.setDefaultTimeout(120_000);
    say(`Opening ${url}`);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#app');
    // Load the dev-only in-page benchmark entry through the Vite dev server.
    const entryPath = '/src/benchmark/browser-entry.ts';
    await page.evaluate((modulePath) => import(/* @vite-ignore */ modulePath), entryPath);
    const started = await page.evaluate(() => (window as BenchWindow).__BEASTS_BENCH__.start());
    say(`Scenario started at tick ${started.tick}; pre-placed ${started.populate.companiesSpawned} companies (${started.populate.soldiersAdded} soldiers).`);

    // Warmup runs in-page; poll status concurrently for progress logging.
    const warmupPromise = page.evaluate(
      (warmupOptions) => (window as BenchWindow).__BEASTS_BENCH__.warmup(warmupOptions),
      options.warmup ?? {},
    );
    let warmupDone = false;
    const warmupPoll = (async () => {
      while (!warmupDone) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        if (warmupDone) break;
        try {
          const status = await page.evaluate(() => (window as BenchWindow).__BEASTS_BENCH__.getStatus());
          if (status.phase === 'warmup' && status.warmupProgress) {
            say(`warmup tick ${status.warmupProgress.tick} on-screen ${status.warmupProgress.onScreenSoldiers}`);
          }
        } catch {
          break;
        }
      }
    })();
    const warmupInfo = await warmupPromise;
    warmupDone = true;
    await warmupPoll;
    say(`Warmup ended at tick ${warmupInfo.endTick} (${warmupInfo.endRule}); camera centered on (${warmupInfo.cameraCenter.x},${warmupInfo.cameraCenter.y}).`);

    if (headed) await page.bringToFront();
    const measureInfo = await page.evaluate(
      (seconds) => (window as BenchWindow).__BEASTS_BENCH__.beginMeasurement(seconds),
      measureSeconds,
    );
    say(`Measurement started at tick ${measureInfo.startTick} for ${measureSeconds}s (projection check max diff ${measureInfo.projectionCheckMaxDiffPx}px).`);

    // Realistic trusted input during the measurement window.
    const inputActions: InputActionRecord[] = [];
    const inputStart = Date.now();
    while (Date.now() - inputStart < measureSeconds * 1000 + 10_000) {
      const status = await page.evaluate(() => (window as BenchWindow).__BEASTS_BENCH__.getStatus());
      if (status.phase === 'done') break;
      const action = (await page.evaluate(() => (window as BenchWindow).__BEASTS_BENCH__.describeNextInput())) as InputAction;
      await performInput(page, action);
      inputActions.push({
        wallSeconds: (Date.now() - inputStart) / 1000,
        kind: action.kind,
        detail: action.detail,
      });
      await page.waitForTimeout(inputIntervalMs);
    }
    const result = (await page.evaluate(() => (window as BenchWindow).__BEASTS_BENCH__.collectResults())) as BrowserBenchmarkResult;
    result.measurement.inputActions = inputActions;
    // Merge Node-side environment facts.
    result.environment.browserVersion = browser.version();
    result.environment.headless = !headed;
    result.environment.platform = `${os.platform()} ${os.release()}`;
    result.environment.osRelease = os.release();
    result.environment.cpuModel = os.cpus()[0]?.model ?? 'unknown';
    result.environment.cpuCount = os.cpus().length;
    say(`Measurement finished: ${result.measurement.frameStats.frames} frames, fps ${result.measurement.frameStats.fps.toFixed(4)}, p95 ${result.measurement.frameStats.p95Ms.toFixed(1)}ms, min on-screen soldiers ${result.measurement.spriteStats.min}.`);
    return { result, inputActions, serverStartedByRunner: Boolean(server.child), pageErrors, log };
  } finally {
    await browser.close();
    if (server.child) {
      say('Stopping the dev server this runner started.');
      server.child.kill();
    }
  }
}
