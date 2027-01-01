# Large benchmark results — Beasts & Banners

Entry point: `npm run benchmark` (`tsx src/benchmark/run.ts`). All verdicts are
**strict**; no FPS tolerance or sprite-count relaxation is applied. The complete
report for the run documented here is saved in
[`benchmark-headed-result.json`](benchmark-headed-result.json), SHA-256
`3acfd4fe297785a154d6c20b713c6b0e669eb97ace1ad0e66f81c3515dec9523`.

> **Result in one line:** sprites, p95 frame time, backlog, AI, battle locations and
> match survival passed. Average FPS was **59.9307**, so the strict 60 FPS target
> **missed**. The display is vsync-capped at 60 Hz; that context does not turn the
> measured miss into a pass.

## Scenario (deliberate load fixture, not a natural-economy claim)

- **Map:** The Broken March, **160×160**, eight slots, fixed seed `0x5eed1234`.
- **Teams:** 4v4. Team 0 is the human plus three Hard AI allies; team 1 is four
  Hard AI opponents. Every AI runs the normal `updateAi` Hard profile with the
  same prices, fog, queues, population rules and stats as the human.
- **Setup grants:** each player receives four placement-validated active Houses
  and **28 additional real ten-member companies** at tick 0. The Houses are free
  and instant setup fixtures, not paid or queued construction. Population
  accounting is real: 28 extra companies + initial company + scout = **30/30
  places**. This creates **224 extra companies / 2,240 central soldiers**, plus
  80 soldiers in the initial base companies (2,320 total).
- **Reserve stance:** companies begin with Hold Position orders issued through
  the public command API. Normal Hard AI and the human director can replace those
  orders with their ordinary attack groups. This symmetric setup prevents every
  reserve from suiciding into first contact; it does not change AI stats, income,
  vision, production or combat.
- **Battle zones:** West Pass `(66,80)` and East Pass `(94,80)`, each with two
  players and 56 companies per side in an 8×7 formation. Opposing front lines
  start four tiles apart. Shared team vision covers both zones.
- **Director:** uses the same `simulation.issue` command pipeline as the UI for
  construction, production, rotating Attack Move waypoints, Keep defense and
  wounded retreats. Attack and retreat groups are capped at seven companies; the
  recorded largest retreat group was four.
- No sprite counter is incremented directly, no sprites are hidden or merged, no
  off-screen margin sprites are used to pass, and zoom remains **1**. This is a
  render load scenario, not evidence for normal match economy or 15–25 minute
  balance.

## Measurement methodology

- **Warmup:** the real `GameSession` is paused, populated and fast-forwarded with
  the director. Warmup ends at the first sample with `tick >= 2700` and at least
  1,150 on-screen member sprites (fallback: 9,000 ticks). This run ended at
  **tick 2700 with 1,688 sprites**, in **10.0969 s** wall time. The 1,150 warmup
  margin is separate from the hard 1,000 measurement target.
- **Measurement:** 120 seconds of real animation frames with the game's own rAF
  loop and **40 trusted Playwright inputs** about every three seconds. Selection
  uses a rendered-member hit search. Advertised move orders verify a non-enemy
  destination; Attack Move, Stop/Hold and control-group actions are unchanged.
  Two selection fallbacks that did not find a direct member hit are explicitly
  preserved in the JSON input log rather than hidden.
- **Sprite counting:** current company members at their actual formation offsets,
  strictly inside the 1628×874 viewport. Culled companies, single-model units,
  sword/cart effects and the renderer's 120 px off-screen margin do not count as
  soldiers. Walking bob and attack-flash sub-pixel movement are not used to
  inflate totals. Projection self-check against the renderer recorded **0 px**
  difference.
- **Camera:** normal zoom, initially centered on `(80,80)` at the densest battle.
  **No recentering occurred** during this measurement.
- **Backlog:** tick lag against wall-clock expectation at 20 ticks/s. Stability
  requires slope ≤0.05 ticks/s and max/final lag ≤5 ticks.
- **Sprite verdict:** the harness requires p5 ≥1,000. This run also kept the
  absolute minimum above 1,000, so the result does not depend on that percentile
  choice.

## Recorded browser run (headed Chromium, hardware GPU)

| Item | Value |
| --- | --- |
| Browser | Chromium 159.0.8154.112, **headed** on DISPLAY `:0` |
| OS / CPU | linux 7.4.0, 11th Gen Intel Core i5-1135G7 @ 2.40 GHz, 8 threads |
| GPU (WebGL) | ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2), OpenGL ES 3.2) |
| Window / viewport | 1920×1080 window, 1628×874 `#game-viewport` |
| DPR / render resolution / zoom | ~1.0 / 1 / **1 (normal zoom)** |
| Warmup | tick 2700, 1,688 ≥ 1,150; 10.0969 s wall |
| Measurement | ticks 2700 → 5115, 120.0219 s; match still `playing` |

| Metric | Target | Measured | Verdict |
| --- | --- | --- | --- |
| Average FPS | 60 strict | **7,193 frames / 120.0219 s = 59.9307 FPS** | **MISS** |
| Frame time | p95 ≤33 ms | **16.8 ms** (mean 16.6839, p50 16.7, p99 16.8, max 66.6; 5 frames >33 ms) | **PASS** |
| On-screen member sprites | p5 ≥1,000 | **min 1,101, p5 1,109.9, mean 1,423.69, max 1,688; 240/240 samples ≥1,000** | **PASS** |
| Backlog stability | no growing backlog | max lag **0.768**, final **0.444**, slope **0.003416 ticks/s** | **PASS** |
| Multiple battle locations | ≥2 | **3,707 attacks in 10 cells**; corridor 3,689 / NE 18 | **PASS** |
| Real active AI | yes | **3,116 AI attacks**; all 7 AI slots attacked (268–832 each); 9 companies trained across 2 slots during measurement | **PASS** |
| Match stayed alive | yes | status `playing`, human not eliminated, **0 page errors** | **PASS** |

Additional director evidence for the measurement window: **114 orders, 0
rejected**, 2 buildings enqueued and placed, 5 units trained, 188 wounded
retreats, largest retreat group 4. No camera recenters occurred.

## Headless verification (Node, same scenario code)

`npm run benchmark -- --headed --out /tmp/beasts-benchmark-final.json` also ran
the headless phase:

- **Determinism:** two identical 1,200-tick runs produced identical hashes,
  final hash **2492585536**. Same-environment determinism is proven;
  cross-environment floating-point determinism is not claimed. Browser warmup
  reproduced the headless tick-2700 / 1,688-sprite state.
- **9,000-tick run:** status `playing`; maximum fixed-camera and best-scanned
  camera count was **2,043** on-screen member sprites.
- **Battles:** 13,925 attack events, **11,550 by AI**, in corridor / SW / SE / NE
  regions and many distinct cells.
- **AI activity:** every AI slot constructed buildings (4–8 each) and mined
  1,500–2,475 gold; 24 companies were trained across five AI slots.
- **Director:** 203 orders, 0 rejected, 5 units trained, 458 retreats, largest
  retreat group 4.

### Extended attrition is not hidden

The required browser window ends at tick 5115. Headless fixed-camera counts then
continue to decline: **1,130 at tick 5100**, **1,020 at 6000**, **999 at 6300**,
and **696 at 9000** (best scanned camera 706 at 9000). This longer decline is a
known scenario limitation, not covered up by the two-minute result. Browser and
headless late counts are not expected to be identical because only the browser
run injects the 40 trusted user inputs.

## Verdict summary (strict)

| Brief target | Result |
| --- | --- |
| ≥1,000 visible soldier sprites simultaneously | **PASS** — min 1,101; p5 1,109.9; 100% of samples |
| p95 frame time ≤33 ms | **PASS** — 16.8 ms |
| 60 FPS average | **MISS** — 59.9307 FPS, strict |
| No growing simulation backlog | **PASS** — slope 0.003416; max 0.768, final 0.444 |
| Real active AI, 8 slots, multiple battles, changing routes, normal zoom, trusted input | **PASS** |
| Reproducible | **PASS** — identical headless hashes; browser warmup matched headless |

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
  benchmark completed, 1 on infrastructure failure. This report was produced
  without `--strict` so the complete JSON could be inspected; the FPS miss is
  nevertheless recorded as a miss.

## Files

- `src/benchmark/scenario.ts` — config, zones, setup grants, reserve stance and director.
- `src/benchmark/metrics.ts` — projection, per-member counting, backlog, regions and hashes.
- `src/benchmark/headless.ts` — headless run and determinism verification.
- `src/benchmark/browser-entry.ts` — in-page measurement and trusted-input geometry.
- `src/benchmark/browser-runner.ts` — Playwright/Chromium Node runner.
- `src/benchmark/run.ts` — `npm run benchmark` entry point.
- `src/benchmark/types.ts` — shared result types.
- `tests/unit/benchmark.test.ts` — config, population, determinism, director,
  metrics, retreat bound and long-headless tests.
- `docs/benchmark-headed-result.json` — complete recorded browser and headless evidence.
