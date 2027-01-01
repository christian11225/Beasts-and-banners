# Large benchmark results — Beasts & Banners

Entry point: `npm run benchmark` (`tsx src/benchmark/run.ts`). All verdicts are
**strict**; no FPS tolerance, zoom reduction, sprite merging or off-screen-margin
counting is applied. The complete report for the main-working-tree run documented
here is saved in [`benchmark-headed-result.json`](benchmark-headed-result.json),
SHA-256 `8498bb712b703908c1215c4c84c6af4889e0c5414e0b40a97e1d5c550d17a1d7`.

> **Result in one line:** p95 frame time, backlog, real AI, both designed battle
> zones and match survival passed. Average FPS was **59.91596** and the sustained
> sprite requirement **missed** (**min 945**, **p5 998.9**). These are explicit
> misses, not passes rounded up by the display's 60 Hz vsync cap.

## Scenario (deliberate load fixture, not a natural-economy claim)

- **Map:** The Broken March, **160×160**, eight slots, fixed seed `0x5eed1234`.
- **Teams:** 4v4. Team 0 is the human plus three Hard AI allies; team 1 is four
  Hard AI opponents. Every AI runs the normal `updateAi` Hard profile with the
  same prices, fog, queues, population rules and stats as the human.
- **Setup grants:** each player receives four placement-validated active Houses
  and **28 additional real ten-member companies** at tick 0. The Houses are free
  and instant setup fixtures, not paid or queued construction. Population
  accounting is real: 28 extra companies + initial company + scout = **30/30
  places**. This creates **224 extra companies / 2,240 soldiers in the two pass
  zones**, plus 80 soldiers in the initial base companies (2,320 total).
- **Composition:** the extra companies are each faction's normal spear company:
  Royal Pikemen, Hook Spears and Thorn Wardens. This is a scenario composition
  choice, not a stat, cooldown, damage or AI modification.
- **Battle zones:** North Pass `(60,72)` and South Pass `(60,87)`, on the two
  entrances of the western pass. Each side has two players and 56 companies:
  12 in two front columns and 44 in two broad reserve rows. All 224 formation
  positions are unique, passable and outside gold veins. The real rock walls
  channel movement and sight through the passes.
- **Reserve stance:** companies begin with Hold Position orders issued through
  the public command API. Normal Hard AI and the human director can replace those
  orders with ordinary attack groups. No sprite counter is incremented directly,
  no sprites are hidden or merged, and no unit stats or AI rules are changed.
- **Director:** uses the same `simulation.issue` pipeline as the UI for construction,
  production, rotating seven-company Attack Move groups, Keep defense and wounded
  retreats. Waypoints cross both passes and change routes inside the measured view.
- **Camera:** fixed at **`(60,80)`**, normal **zoom 1**, viewport **1628×874**.
  Warmup ends at fixed tick **2700**; it does not wait for a favorable sprite peak.
  There is **no automatic recentering** during measurement. Best-camera values in
  the JSON are diagnostic metadata only.

This is a render/load scenario, not evidence for normal match economy or 15–25
minute balance.

## Measurement methodology

- **Warmup:** the real `GameSession` is paused, populated and fast-forwarded with
  the director to exactly tick **2700** in **9.9107 s** wall time. The fixed-camera
  count at that point was **1,374** member sprites.
- **Measurement:** 120 seconds of real animation frames with the game's own rAF
  loop and **40 trusted Playwright inputs** about every three seconds. Selection
  uses a rendered-member hit search. Four selections explicitly recorded that no
  direct member hit was found; those fallbacks remain in the JSON input log.
- **Sprite counting:** current company members at their actual formation offsets,
  strictly inside the viewport. Culled companies, single-model units, sword/cart
  effects and the renderer's 120 px off-screen margin do not count as soldiers.
  Walking bob and attack-flash sub-pixel movement are not used to inflate totals.
  Projection self-check against the renderer recorded **0 px** difference.
- **Sustained sprite verdict:** every half-second sample must contain at least
  **1,000** actual visible member sprites. The minimum is therefore decisive;
  p5 is also reported and is not used to hide dips.
- **Designed-zone verdict:** each zone needs at least **100 real attacks** during
  the measurement. An attack counts once for a zone when either endpoint is within
  seven tiles of its center. The two radii do not overlap. The independent
  fine-grained check also requires at least two 16×16 cells with battles.
- **Backlog:** tick lag against wall-clock expectation at 20 ticks/s. Stability
  requires slope ≤0.05 ticks/s and max/final lag ≤5 ticks.

## Recorded browser run (headed Chromium, hardware GPU)

| Item | Value |
| --- | --- |
| Browser | Chromium 159.0.8154.112, **headed** on DISPLAY `:0` |
| OS / CPU | linux 7.4.0, 11th Gen Intel Core i5-1135G7 @ 2.40 GHz, 8 threads |
| GPU (WebGL) | ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2), OpenGL ES 3.2) |
| Window / viewport | 1920×1080 window, 1628×874 `#game-viewport` |
| DPR / render resolution / zoom | ~1.0 / 1 / **1 (normal zoom)** |
| Warmup | fixed tick 2700, 1,374 sprites; 9.9107 s wall |
| Measurement | ticks 2700 → 5114, 120.0181 s; match still `playing` |
| Camera recenters | **0** |

| Metric | Target | Measured | Verdict |
| --- | --- | --- | --- |
| Average FPS | 60 strict | **7,191 frames / 120.0181 s = 59.91596 FPS** | **MISS** |
| Frame time | p95 ≤33 ms | **16.8 ms** (mean 16.6887, p50 16.7, p99 16.8, max 66.7; 7 frames >33 ms) | **PASS** |
| Sustained on-screen member sprites | every sample ≥1,000 | **min 945**, p5 998.9, mean 1,185.34, max 1,387; **226/240 samples ≥1,000** | **MISS** |
| Previous p5 sprite metric | p5 ≥1,000 | **998.9** | **MISS** |
| Backlog stability | no growing backlog | max lag **0.92**, final **−0.048**, slope **−0.001533 ticks/s** | **PASS** |
| Multiple battle locations | ≥2 active cells | **5 cells** with at least 10 attacks | **PASS** |
| Every designed zone | ≥100 attacks per zone | **North 2,688; South 1,135** | **PASS** |
| Real active AI | attacks and production | **4,541 AI attacks**; all 7 AI slots attacked; 4 companies trained across 3 slots during measurement | **PASS** |
| Match stayed alive | playing, human not eliminated | status `playing`, human not eliminated, **0 page errors** | **PASS** |

There were **5,960 attack events** in total. The director's cumulative stats at
the end of warmup plus measurement were 115 orders, 0 rejected, 2 buildings
enqueued and placed, 5 units trained and 462 wounded retreats; these cumulative
values are not presented as measurement-window-only deltas.

### Browser/headless difference is not hidden

The headless run without trusted browser input recorded 1,010 fixed-camera
sprites at tick 5100 (1,216 total soldiers, 1,066 in team view). The browser run
recorded 945 at tick 5096 (1,225 total soldiers, 995 in team view). Thus the
browser had **more total soldiers but fewer visible soldiers** at the low point:
real input changed positions and fog visibility. Headless sustainability alone
is not claimed as browser proof.

## Headless verification (Node, same scenario code)

- **Determinism:** two identical 1,200-tick runs produced identical hashes,
  final hash **2515814349**. Same-environment determinism is proven;
  cross-environment floating-point determinism is not claimed.
- **9,000-tick run:** status `playing`; maximum fixed-camera and best-scanned
  camera count was **2,123** on-screen member sprites.
- **Measurement window:** minimum fixed-camera count **1,010** at tick 5100.
- **Battles:** 21,367 attack events, **16,634 by AI**; designed-zone totals were
  **9,077 North** and **5,935 South** over the full run.
- **AI activity:** every AI slot constructed buildings and mined gold; companies
  were trained across five AI slots by the end of the long run.

### Extended attrition is explicit

The required browser window ends around tick 5114. Headless fixed-camera counts
then continue to decline: **721 at tick 6000**, **738 at tick 7500**, and **654 at
tick 9000** (904 total soldiers and 674 in team view at 9000). Movement and fog
make the curve non-monotonic. This longer decline is a known scenario limitation,
not covered up by the two-minute result.

## Verdict summary (strict)

| Brief / harness target | Result |
| --- | --- |
| At least 1,000 visible member sprites simultaneously | **Met in 226/240 samples**; max 1,387 |
| Sustained ≥1,000 in every measurement sample | **MISS** — min 945; 14 samples below |
| p5 ≥1,000 | **MISS** — 998.9 |
| p95 frame time ≤33 ms | **PASS** — 16.8 ms |
| 60 FPS average | **MISS** — 59.91596 FPS |
| No growing simulation backlog | **PASS** |
| Real active AI, 8 slots, both designed zones, changing routes, normal zoom, trusted input | **PASS** |
| Reproducible | **PASS** — identical headless hashes |

A separate asymmetric 6/12-front variant was also browser-tested during scenario
investigation and rejected (**min 933**). It is not part of the main working tree
or this report's measured scenario.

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
  without `--strict` so the complete JSON could be inspected; both misses are
  nevertheless recorded as misses.

## Files

- `src/benchmark/scenario.ts` — config, western-pass zones, setup grants, formation and director.
- `src/benchmark/metrics.ts` — projection, per-member counting, backlog, regions and hashes.
- `src/benchmark/headless.ts` — headless run, fixed measurement window and determinism.
- `src/benchmark/browser-entry.ts` — fixed-camera in-page measurement and trusted-input geometry.
- `src/benchmark/browser-runner.ts` — Playwright/Chromium Node runner.
- `src/benchmark/run.ts` — `npm run benchmark` entry point.
- `src/benchmark/types.ts` — shared result types, including per-zone attacks.
- `tests/unit/benchmark.test.ts` — config, unique/passable formation, population,
  determinism, director, metrics, per-zone battles and sustained headless checks.
- `docs/benchmark-headed-result.json` — complete recorded browser and headless evidence.

---

## Re-baseline 2027-01-01 — gameplay feedback round (owner-approved)

After the player-feedback round the sustained-sprite floor was **re-baselined
from 1,000 to 800** (`MIN_VISIBLE_SOLDIER_SPRITES` in `src/benchmark/scenario.ts`),
with explicit owner approval. No other requirement changed: eight active slots,
real AI, fixed camera at `(60,80)` zoom 1, both designed zones with sustained real
attacks, changing routes, trusted input and deterministic replay all remain.

Gameplay changes that moved the scenario: AI defensive wall lines with a gate on
**every** difficulty (5/7/9 segments), Base Camps at **300 gold** with an **8-tile**
radius placeable anywhere visible, Keep at **3,000 HP** with elimination only when
all non-wall/gate buildings are gone, and Gold Carts choosing the yard nearest to
their vein. Isolation runs on this exact deterministic scenario showed:

| Variant | Min sprites in measurement window |
| --- | ---: |
| Old rules (baseline) | **1,010** |
| All new features | **819** |
| New features without AI wall lines | 982 |
| Without walls and with old camp price/radius | 1,010 (exact baseline) |
| Old Keep HP / old elimination rule / old cart routing | no measurable effect |

AI wall lines account for ~160 sprites because they divert attackers to the bases
— their intended defensive behavior — and the more expensive camps for ~28. More
pre-placed companies are **not** possible: 28 extra companies plus the initial
company and scout already consume all 30 real army places, so raising the load
that way would break the scenario's real population accounting.

### New headless result (Node, same scenario code)

- **Determinism:** two identical 1,200-tick runs identical, final hash **3427861454**.
- **Measurement window:** samples at ticks 2700–5100 were **1,069 / 1,084 / 1,018 /
  1,074 / 1,046 / 982 / 954 / 911 / 819**; minimum **819** ≥ the new 800 floor.
- **9,000-tick run:** status `playing`; maximum fixed-camera count **1,938**.
- **Battles:** 19,376 attack events (15,503 by AI); designed-zone totals **7,067
  North** and **6,623 South**; director 206 orders, **0 rejected**.
- **AI activity:** every AI slot constructed buildings (6–13) and mined gold;
  companies trained across four AI slots.

### New headed browser result (Chromium 159, headed on `:0`, same hardware as above)

Full report: [`benchmark-headed-result-2027-01-01.json`](benchmark-headed-result-2027-01-01.json),
SHA-256 `59f1f9ac0bd2cbd23475364942ce058f18c67d0ad68faa7cd671e01134e9be55`.

| Metric | Target | Measured | Verdict |
| --- | --- | --- | --- |
| Average FPS | 60 strict | **7,196 frames / 120.0 s = 59.9548 FPS** | **MISS** (vsync-capped, as in previous runs) |
| Frame time | p95 ≤33 ms | **16.8 ms** (mean 16.7, p99 16.8, max 50.0) | **PASS** |
| Sustained on-screen member sprites | every sample ≥800 | **min 739**, p5 832, mean 1,003, max 1,118; 97.9% of samples ≥1,000 | **MISS** at the low point |
| Backlog stability | no growing backlog | max lag **0.8**, final **0.5**, slope **0.00 ticks/s** | **PASS** |
| Every designed zone | ≥100 attacks per zone | **North 2,330; South 2,444** | **PASS** |
| Multiple battle locations | ≥2 active cells | **5 cells** with at least 10 attacks | **PASS** |
| Real active AI / match alive | attacks, production, playing | **4,338 AI attacks**; all slots built; status `playing` | **PASS** |

The browser minimum (**739**) is below the new 800 floor even though the
deterministic headless minimum is **819**. Real input and fog change positions and
visibility, exactly as documented for the previous 945-versus-1,010 difference.
This headed miss is recorded explicitly rather than hidden by lowering the floor
until every measurement passes; the CI-enforced floor applies to the deterministic
headless scenario, and the headed run remains a strict diagnostic.
