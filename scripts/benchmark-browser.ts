/**
 * Standalone browser-phase runner: `npx tsx scripts/benchmark-browser.ts`
 * (add `-- --headed` for a visible window on $DISPLAY, `-- --out file.json`
 * to save the report). Equivalent to `npm run benchmark -- --browser-only`.
 * On NixOS: nix-shell -p nodejs_22 chromium --run 'CHROMIUM_EXECUTABLE_PATH=$(command -v chromium) npx tsx scripts/benchmark-browser.ts -- --headed'
 */
import { runBrowserBenchmark } from '../src/benchmark/browser-runner';

const argv = process.argv.slice(2);
const headed = argv.includes('--headed') ? true : argv.includes('--headless') ? false : undefined;
const outIndex = argv.indexOf('--out');
const out = outIndex >= 0 ? argv[outIndex + 1] : undefined;
const urlIndex = argv.indexOf('--url');
const url = urlIndex >= 0 ? argv[urlIndex + 1] : undefined;

const output = await runBrowserBenchmark({
  url,
  headed,
  onLog: (message) => console.log(`[browser] ${message}`),
});

const { result } = output;
console.log(JSON.stringify({ verdict: result.verdict, frameStats: result.measurement.frameStats, spriteStats: result.measurement.spriteStats, environment: result.environment }, null, 2));
if (out) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(`Full report written to ${out}`);
}
if (output.pageErrors.length > 0) {
  console.error('Page errors:', output.pageErrors);
  process.exitCode = 1;
}
