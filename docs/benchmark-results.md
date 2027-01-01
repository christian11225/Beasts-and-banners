# Benchmark Results — Large / The Broken March (eight slots)

Reproducible render-performance benchmark for **Beasts & Banners**. Entry point:
`npm run benchmark` (`tsx src/benchmark/run.ts`). All verdicts are **strict**;
no FPS tolerance is applied. The complete recorded browser report is saved in
[`benchmark-headed-result.json`](benchmark-headed-result.json).

> **Measurement integrity:** an earlier draft briefly added a 0.5 FPS tolerance
> after seeing a near-60 result. It was fully reverted. The current harness uses
> `fps >= 60`, and the exact measured miss is preserved below. The backlog check
> requires slope ≤0.05 ticks/s and both max and final lag ≤5 ticks.

## Scenario (deliberately pre-populated — not a natural-economy claim)

- **Map:** The Broken March (Large, 128×128, 8 slots), fixed seed `0x5eed1234`.
- **Slots:** all 8 active, 4v4. Team 0 = human (slot 0) + 3 hard AI allies;
  team 1 = 4 hard AI enemies. Every AI runs the normal `updateAi` Hard profile
  (think every 25 ticks, attack orders every 480 ticks), with no benchmark-only
  AI buffs, stat changes or disabled production.
- **Pre-population:** at tick 0, each player receives **18 additional real
  ten-member companies** through the public `spawnUnit` API with normal stats
  and population accounting. Each player uses **20/20 places** (18 extra + one
  initial company + one scout), so reinforcements occur after casualties. This
  creates 144 central companies / **1,440 central soldiers**. The 8 initial
  companies (80 soldiers) remain at their distant bases and are counted only if
  they actually march into view. The complete starting state has 152 companies
  and 1,520 soldiers.
- **Battle zones:** West Pass (53,64) and East Pass (75,64), independent 36v36
  company battles in the central corridor. Opposing sides begin about 4 tiles
  apart, inside sight range. Team vision is shared.
- **Director:** plays the human slot through the same public `simulation.issue`
  API as the UI: normal building placement, carts/companies, rotating
  attack-move waypoints, wounded retreats and Keep defense.
- No sprite counter is incremented directly; no sprites are hidden or merged;
  no existing game rules or AI are modified for the benchmark. The larger real
  starting formation replaces the earlier 14-company setup after AI production
  was deliberately slowed; it is not a claim about normal match economies.

## Measurement methodology

- **Warmup:** the real `GameSession` is paused before tick 0, pre-populated and
  fast-forwarded with the director. Warmup ends at the first sample with
  `tick >= 2700` and at least 1,150 on-screen member sprites (fallback: 9,000
  ticks). The recorded run ended at **tick 2700 with 1,162 sprites**, matching
  the headless prediction. The 1,150 warmup margin and the hard 1,000 measurement
  requirement are separate; neither was lowered.
- **Measurement:** 120 seconds of real animation frames with the game's own rAF
  loop running in real time, plus 40 trusted Playwright mouse/keyboard actions
  (selection, move, attack-move, control groups, stop/hold) about every 3 seconds.
- **Renderer:** the run includes `pixi.js/unsafe-eval`, Pixi's eval-free
  integration required by the production CSP, plus the new melee sword and Gold
  Cart work effects. The CSP was not weakened.
- **Sprite counting:** per-member sprites at company center + the renderer's
  formation offsets, strictly inside the viewport. No off-screen margin is used
  to pass. Only current members (`index < unit.members`) in non-culled companies
  count. Single-model units are separate. Walking bob (±1.2 px) and attack-flash
  shift (±1.5 px) are ignored; sword/cart effects are not counted as soldiers. A
  projection self-check against `renderer.projectEntity` recorded **0 px** difference.
- **Backlog:** tick lag against wall-clock expectation (20 ticks/s), with
  max/final lag and least-squares slope. The strict stability helper requires
  slope ≤0.05 ticks/s and both max and final lag ≤5 ticks.
- **Camera:** normal zoom (`camera.scale = 1`), centered on the densest battle.
  No recentering occurred during measurement.

## Recorded browser run (headed Chromium, hardware GPU)

| Item | Value |
| --- | --- |
| Browser | Chromium 159.0.8154.112, **headed** on DISPLAY `:0` |
| OS / CPU | linux 7.4.0, 11th Gen Intel Core i5-1135G7 @ 2.40 GHz, 8 threads |
| GPU (WebGL) | ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2), OpenGL ES 3.2) |
| Window / viewport | 1920×1080 window, 1628×874 `#game-viewport` |
| DPR / render resolution / zoom | ~1.0 / 1 / **1 (normal zoom)** |
| Warmup | tick 2700, rule met at 1,162 ≥ 1,150; 6.9262 s wall |
| Measurement | ticks 2700 → 5112 (2,412 ticks in 120.0186 s) |

| Metric | Target | Measured | Verdict |
| --- | --- | --- | --- |
| FPS | 60 (strict) | **7,196 frames / 120.0186 s = 59.9574 FPS** | **MISS** |
| Frame time p95 | ≤33 ms | **16.8 ms** (p50 16.7, p99 16.8, mean 16.6769, max 66.7; 2 frames >33 ms) | **PASS** |
| On-screen member sprites | ≥1,000 | **min 1,018, p5 1,026.95, mean 1,079.72, max 1,162; 240/240 samples ≥1,000** | **PASS** |
| Backlog stability | no growing backlog | max lag **0.776**, final **0.448**, slope **−0.000027 ticks/s**; passes slope ≤0.05 and lag ≤5 | **PASS** |
| Multiple battle locations | ≥2 | 1,861 attacks in 5 cells: cell-3-3: 624, cell-4-4: 554, cell-4-3: 457, cell-3-4: 208, cell-5-3: 18 | **PASS** |
| Real active AI | yes | **1,404 AI attacks**; all 7 AI slots attacked (61–424 each), and 6 companies were trained across 2 AI slots during this window | **PASS** |
| Match stayed alive | yes | status `playing`, human not eliminated, 0 page errors | **PASS** |

Context, **not** a verdict: the display is vsync-capped at 60 Hz. The strict
60 FPS target is nevertheless a **miss at 59.9574 FPS**, not a rounded pass.

Additional details: 40 trusted inputs; director issued 80 orders (0 rejected),
trained 6 units and made 85 wounded retreats; no camera recentering; projection
self-check 0 px. Every tenth frame delta and the full sprite series are in the
saved JSON; aggregate frame statistics cover all frames.

## Headless verification (Node, same scenario code)

`npm run benchmark -- --headless-only --max-ticks 9000`:

- **Determinism:** two identical 1,200-tick runs produce identical state hashes
  (final hash `3075784271`). Same-environment determinism is proven;
  cross-environment floating-point determinism is not claimed. Browser warmup
  reproduced the headless tick-2700 / 1,162-sprite state exactly.
- **9,000-tick run:** status `playing`; max fixed-camera **1,391**, best scanned
  camera **1,391** on-screen member sprites. The measured browser window remains
  above 1,000 through tick 5112. Long attrition eventually reduces the count:
  at tick 9000 the fixed/best counts are 796/819. This longer decline is reported
  explicitly and is not hidden by the two-minute verdict.
- **Battles:** corridor 6,878 / NW 45 / NE 46 attack events; multiple distinct
  battle cells. 5,552 of 6,969 attacks were AI-issued.
- **AI activity:** all 7 AI slots built 5 buildings and mined 4,050–6,450 gold;
  4 trained companies during the full run (0–8 per slot), reflecting the new
  production caps and the deliberately full starting population.
- **Director:** 173 orders, 0 rejected, 6 units trained, 228 retreats.

## Verdict summary (strict)

| Brief target | Result |
| --- | --- |
| ≥1,000 visible soldier sprites simultaneously | **PASS** (min 1,018; 100% of measured samples) |
| p95 frame time ≤33 ms | **PASS** (16.8 ms) |
| 60 FPS | **MISS** (59.9574 FPS, strict) |
| No growing simulation backlog | **PASS** (slope −0.000027; max 0.776, final 0.448) |
| Real active AI, 8 slots, multiple battle locations, changing routes, normal zoom, realistic input | **PASS** |
| Reproducible | **PASS** (identical hashes; browser warmup matched headless) |

## Reproduce

```bash
# NixOS (Node is not on the default PATH; Chromium comes from nix-shell):
nix-shell -p nodejs_22 chromium --run \
  'CHROMIUM_EXECUTABLE_PATH=$(command -v chromium) npm run benchmark -- --headed --out /tmp/benchmark-result.json'

# Headless scenario verification only:
nix-shell -p nodejs_22 --run 'npm run benchmark -- --headless-only'

# Browser only, headless software WebGL (not comparable to the hardware run):
nix-shell -p nodejs_22 chromium --run \
  'CHROMIUM_EXECUTABLE_PATH=$(command -v chromium) npm run benchmark -- --browser-only --headless'
```

- Without `--headed`/`--headless`, the runner uses a headed window when
  `$DISPLAY` is set and headless otherwise; the mode is recorded.
- If no dev server is reachable at `http://127.0.0.1:5173/`, the runner starts
  one and stops only the server it started. An existing server is reused.
- **Do not edit files under `src/` during a browser run.** Vite reloads the page
  on changes and aborts the in-page measurement.
- `--strict` exits 2 when any strict verdict misses. Default exit is 0 when the
  benchmark completed, 1 on infrastructure failure.

## Files

- `src/benchmark/scenario.ts` — config, zones, pre-population and director.
- `src/benchmark/metrics.ts` — projection, per-member counting, strict backlog
  stability, regions, hashes and frame statistics.
- `src/benchmark/headless.ts` — headless run and determinism verification.
- `src/benchmark/browser-entry.ts` — in-page measurement entry.
- `src/benchmark/browser-runner.ts` — Playwright/Chromium Node runner.
- `src/benchmark/run.ts` — `npm run benchmark` entry point.
- `src/benchmark/types.ts` — shared result types.
- `scripts/benchmark-browser.ts` — standalone browser-phase runner.
- `tests/unit/benchmark.test.ts` — config, population, determinism, director,
  metrics, strict backlog and long-headless tests.
- `docs/benchmark-headed-result.json` — complete recorded browser evidence.
