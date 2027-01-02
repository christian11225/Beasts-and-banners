# Verification — Beasts & Banners

This document records the automated checks, their coverage, and the distinction
between verified behavior and remaining playtest/deployment limitations.

## Prerequisites

- Node.js **>=22** and dependencies installed with `npm ci`.
- For browser tests: `npx playwright install --with-deps chromium firefox`.
- On NixOS, use the repository's dynamic browser wrapper instead of hardcoding
  a Playwright Firefox version or system library path.

## Checks

| Check | Command | Coverage |
|---|---|---|
| Lint | `npm run lint` | ESLint over client, server, tests and tooling. |
| Typecheck | `npm run typecheck` | Strict client/tests config and separate server config. |
| Unit + server tests | `npm test` / `npm run test:unit` | Vitest behavior, integration, game-data and server suites. |
| Browser tests | `npm run test:e2e` | Twenty-four Playwright scenarios in Chromium; set `PLAYWRIGHT_FIREFOX=1` to add twenty-four in Firefox. |
| NixOS browsers | `nix-shell -p nodejs_22 chromium firefox --run './scripts/test-browsers-nixos.sh'` | Both browser projects with dynamically derived Firefox libraries. |
| Production build | `npm run build` | Typecheck, Vite client build and compiled Node server. |
| Dependency audit | `npm audit --audit-level=high` | Known vulnerabilities in the locked dependency tree. |
| Shell scripts | `shellcheck scripts/deploy.sh scripts/rollback.sh scripts/test-browsers-nixos.sh` | Deploy, rollback and NixOS browser-script static analysis. |
| Large benchmark | `npm run benchmark` | Deterministic eight-slot scenario and real-browser frame/sprite/backlog measurement. |

## Automated coverage

### Game data and simulation (`tests/unit`)

- All factions, units, buildings, prices, requirements, counters, tooltips and
  map symmetry/connectivity/gold access.
- Ten visible soldiers per company order, shared health, casualties and scaled
  damage; population used **and reserved** across queues.
- Gold mining, finite veins, refunds, blocked exits, construction and placement.
- House-aware army caps, liquid/storage capacity, multi-vault fill/drain, retained
  cart cargo, scout raids capped by raider capacity, stored-gold destruction and
  last-seen amount filtering.
- Conserved 100%/75% refunds after capacity loss, exactly-once pending-refund
  payment through spending or new storage, storage-only debt recovery, elimination
  cleanup, raid cooldown suppression and deterministic economy-state hashes.
- Rendered-sprite selection, explicit-target retention, nearby auto-acquisition,
  unreachable-order handling and route replanning across navigation changes.
- Movement, formations, attack-move, patrol resumption, hold/stop, queued orders,
  gate behavior and route replanning after wall/gate changes.
- Fog states, last-seen filtering, forest/rock sight blocking and shared team
  vision without current-data leaks. Unexplored starts are masked, visible enemy
  views strip internal target/timer fields, and last-seen buildings strip live
  gate/repair state.
- Deterministic replay, conquest elimination and simultaneous draws.
- Real-data siege tests: Siege Ram and Stone Golem damage a specific gate/wall,
  adjacent structures remain untouched, and a blocked scout replans through the
  opening after destruction.
- War Elephant firing while moving, target restrictions and spear/siege counters.
- Repair gold/HP, the Human tower/gate speed bonus, insufficient-gold stop and
  occupied-tile wall-completion deferral.
- AI allied assistance, own-Keep priority, team victory and continued play after
  one teammate is eliminated.
- AI difficulty timing without free resources or initial stat bonuses, plus a
  composition regression test that reserves gold/population for advanced units.
- Eight dedicated AI/fog regressions covering production cooldowns, active and
  reserved population caps, defensive Easy behavior, one-company raids, no
  attacks on unexplored starts, explicit-target invalidation after vision loss,
  last-seen-only points and filtered-view data leaks.
- Report regressions for fair rotated unit/tower acquisition budgets (including
  failed searches and direct combat initialization), one shared diagonal-corner
  rule for A* and smoothing, and AI planning guards that count queued and active
  under-construction role buildings without treating them as completed producers.
- A complete Normal-AI Conquest match against an idle human.

### Benchmark (`tests/unit/benchmark.test.ts`)

Cover the eight-slot 160×160 config, 28-company real pre-population and House-aware
population accounting, unique/passable western-pass formations, director commands,
per-member projection/counting, strict backlog stability, identical replay hashes,
real attacks in every designed zone and sustained sprites throughout the fixed
2700–5100 headless measurement window. See **[benchmark-results.md](benchmark-results.md)**
for measured performance, the explicit strict FPS and browser-sprite misses, the
browser/headless fog difference and long-run attrition.

### Server (`tests/server`)

Cover valid/invalid Turnstile responses, wrong hostname/action, timeouts and
network errors, expiring/forged/missing sessions, cookie attributes, rate limits,
request-size limits, protected HTML/scripts/assets, traversal, security headers,
official test-key gating, logout and no-token logging. Entry-point tests cover
symlinked `current` releases. Challenge-page tests require the local callback
script to load before the deferred Cloudflare script, preventing a Success
widget with no callback.

### Browser (`tests/e2e`)

Twenty-two scenarios run in each browser (44 total executions when both are enabled):

1. Skirmish setup persistence, per-AI Easy/Normal/Hard selection and team presets.
2. WebGL quick match, selection, movement order and pause.
3. UI Gold Yard/Barracks placement, gold mining and a new ten-soldier company.
4. A 2v2 start with independent AI difficulties.
5. Real multi-company canvas orders, distinct formation destinations, patrol,
   control-group recall and minimap camera movement.
6. A real combat defeat result, Rematch and Back to Skirmish, isolated from AI
   pacing by a controlled lethal attack; full AI Conquest is covered in Vitest.
7. Real melee combat with frame-difference evidence for sword-swing rendering.
8. A UI-built Gold Yard with frame-difference evidence for Gold Cart loading work.
9. Rendered scout-body and company-edge selection instead of ground-center clicks.
10. Drag-rectangle geometry at the actual cursor inside the game viewport.
11. Rendered sprite hit testing at `deviceScaleFactor: 2`.
12. Actual Pixi build-range bounds, a House raising the cap from 10 to 15, visible
    Speed/Defense/Attack stats, and a real ten-member Firepot Company order.
13. A full 3,000-capacity Treasury requiring a second Treasury, expanding capacity
    to 4,500 and registered storage to 3,000 through the real build/place UI.
14. Storage destruction followed by sidebar cancellation, proving a conserved
    pending refund in both simulation state and the HUD.
15. Cancellation of a ready-to-place building after Escape, with the normal
    refund and immediate release of the shared build queue.
16. Quick Start and Rematch preserving the saved custom Skirmish setup while
    reusing the current match configuration for the rematch.
17. Map shrinking retaining exactly one human, an AI opponent and distinct teams.
18. Pause as an accessible modal with initial focus, Tab trapping, inert
    background, working Escape and focus restoration.
19. Lobby re-rendering preserving the same row/map control focus.
20. Pause, selection and scrollable sidebar remaining usable at 900×520.
21. The same compact-HUD check at 1024×576 (browser-zoom-equivalent).
22. Match and renderer code loading only after the player starts a match.

## Report-fix verification (local pre-publication checks)

The following checks were run locally on Node **22.24.0** before publication.
They are historical test evidence, not by themselves a claim of deployment:

- `npm run typecheck` and `npm run lint` — clean.
- `npm test -- --reporter=dot` — **235/235 tests passed across 19 files**.
- `npm run build` — production client and server builds succeeded without a
  chunk-size warning. The initial menu chunk is **72.07 kB** and the lazy match
  chunk is **446.50 kB** before gzip.
- NixOS browser wrapper — **22/22 Chromium + 22/22 Firefox scenarios passed**
  (**44/44 total**), including every new report regression.
- The Gold Yard/Barracks economy scenario passed **3/3 repeated runs** in
  **16.3 s, 19.0 s and 19.0 s**, using a fixed map/seed/start positions and
  explicit queue/mining/training transitions.
- Lazy-loading menu measurement, five fresh Chromium contexts per version:
  median menu-ready time improved from **70.5 ms to 36.3 ms**; decoded initial
  JavaScript fell from **514,198 to 72,077 bytes** and transfer size from
  **151,527 to 20,887 bytes**. Raw runs are saved in
  `menu-before-lazy-loading-result.json` and `menu-lazy-loading-result.json`.
  A separate production-bundle smoke confirmed no game chunk before Quick Start,
  the game/renderer chunks afterward, one WebGL canvas, a visible match timer and
  no page errors.
- `npm audit --audit-level=high` — **0 vulnerabilities**.
- `nix-shell -p shellcheck --run 'shellcheck scripts/deploy.sh scripts/rollback.sh scripts/test-browsers-nixos.sh'` — clean.
- `npx tsx scripts/headless-smoke.ts` — Normal AI defeated the idle human at tick
  **13,199** (**659 simulated seconds**), with 5 companies trained and 3,000 gold
  mined. This proves a complete rules route, not the 15–25 minute target against
  an active human.
- Headed hardware-GPU Large benchmark — **59.91596 FPS** (strict 60 FPS **miss**),
  **16.8 ms p95**, **min 945 / p5 998.9** on-screen member sprites (**226/240**
  samples at or above 1,000), and stable backlog (max 0.92, final −0.048, slope
  −0.001533 ticks/s). Both designed zones and real AI passed. The strict
  sustained-sprite verdict also **missed**. The complete report is
  `benchmark-headed-result.json`, SHA-256
  `8498bb712b703908c1215c4c84c6af4889e0c5414e0b40a97e1d5c550d17a1d7`.

## Previous local improvement verification (historical)

That earlier improvement pass was also local and unpublished. The following
historical checks were run locally on Node **22.24.0**:

- `npm run typecheck` and `npm run lint` — clean.
- `npm test -- --reporter=dot` — **226/226 tests passed across 18 files**, including
  deterministic replay, finite-storage conservation and the strict late-run
  benchmark scenario.
- `npm run build` — production client and server builds succeeded. Vite reported a
  non-fatal chunk-size warning for the **514.19 kB** main bundle (152.94 kB gzip).
  `dist/assets/index-CznRrFOd.js` is **514,198 bytes**, SHA-256
  `0e8bdcaf3bdad80c0c817de24bab2ca733d03d1c1ba80abd3a556c24dd901a5e`.
- `npm audit --audit-level=high` — **0 vulnerabilities**.
- `shellcheck scripts/deploy.sh scripts/rollback.sh scripts/test-browsers-nixos.sh` — clean.
- NixOS browser wrapper — **14/14 Chromium + 14/14 Firefox scenarios passed**
  (**28/28 total**), including rendered selection, multi-company orders, animation,
  build-range geometry, housing, finite storage and pending refunds.
- `npx tsx scripts/headless-smoke.ts` — Normal AI defeated the idle human at tick
  **13,342** (**667 simulated seconds**), with 5 companies trained and 3,000 gold
  mined. This proves a complete rules route, not the 15–25 minute target against
  an active human.
- Headed hardware-GPU Large benchmark — **59.9307 FPS** (strict 60 FPS **miss**),
  **16.8 ms p95**, minimum **1,101** and p5 **1,109.9** on-screen member sprites
  in all 240 samples, and stable backlog (max 0.768, final 0.444, slope 0.003416
  ticks/s). AI, multiple battle locations and match survival passed. The complete
  report is `docs/benchmark-headed-result.json`, SHA-256
  `3acfd4fe297785a154d6c20b713c6b0e669eb97ace1ad0e66f81c3515dec9523`.

## Previous release verification (historical)

The following results belong to the earlier published release, not the current
unpublished improvement pass. They were run locally on Node **22.24.0**:

- `npm run typecheck` — clean for client/tests and server.
- `npm run lint` — clean.
- `npm test -- --reporter=dot` — **195 tests passed across 16 files**.
- `npm run build` — production client and server outputs produced successfully
  (`index-CgH2EAHB.js`, 497.15 kB before gzip).
- `npm audit --audit-level=high` — **0 vulnerabilities**.
- `shellcheck scripts/deploy.sh scripts/rollback.sh scripts/test-browsers-nixos.sh` — clean.
- NixOS browser wrapper — **8/8 Chromium + 8/8 Firefox scenarios passed**.
- Melee and Gold Cart screenshot pairs were also inspected in Chromium: sword
  lines/trails change during combat, and the stationary cart shows pickaxe,
  sparkle and loading-progress animation.
- `npx tsx scripts/headless-smoke.ts` — Normal AI defeated the idle human at tick
  **13,978** (**698 simulated seconds**), with 9 companies trained and 9,950 gold
  mined. This validates a complete rules route; it is **not** evidence for the
  15–25 minute balance target against an active human.
- Headed hardware-GPU Large benchmark — **59.9574 FPS** (strict 60 FPS miss),
  **16.8 ms p95**, minimum **1,018** and p5 **1,026.95** on-screen member sprites
  in all 240 samples, and stable backlog (max 0.776, final 0.448, slope −0.000027 ticks/s).

## Production deployment verification — previous AI/fog/animation release

The AI, fog and animation changes were verified locally and published on GitHub in
commit `4e85eba99e8fa27a8354a7fe8ab3c162853f171e`; CI run `53136599025` passed.
Commit `165c221a9a52ab74d6a9e42f5967e30cf42edc3e` was built as runtime release
`20270101122109-beasts-and-banners-0.1.0-165c221` and deployed to the dedicated
production origin; CI run `53136892446` passed for that commit.

The deployed service was verified active as its dedicated non-root user, with a
healthy local endpoint and the previous release retained for rollback. Public
production checks then established:

- In a clean session, `/` returned **303** to `/challenge?next=%2F` for an HTML
  request; the new game bundle returned **401 `authentication_required`**. The
  challenge contained Turnstile but no game bundle, and all checked responses
  used `Cache-Control: no-store` and `CDN-Cache-Control: no-store`.
- A human completed Turnstile in a fresh, normal Chromium profile. No automation
  bypass or production test key was used. The session cookie was **Secure**,
  **HttpOnly**, **SameSite=Strict**, with a future expiry; its value was not
  collected.
- The protected bundle returned **200** only after verification: **497,153
  bytes**, SHA-256
  `e5845966e6b0dc0760b7123f3fe4813f117834fc87e3d238d8bdfa482c72a7d4`,
  exactly matching the local build.
- Quick Match produced a real WebGL canvas with **700 gold**, **2/20 places** and
  a **10/10 Shieldguard** company. A right-click produced a move order and pause
  kept match time unchanged. There were no page errors or unexpected bad
  responses, and the saved screenshot was inspected.

The complete melee and Gold Cart animation scenarios were verified in the local
Chromium and Firefox suites. The production smoke test proved the identical
bundle hash and core game route; it did not replay those full scenarios or a
complete production match.

## Production deployment verification — earlier release

The earlier `fb4f6e6` release was installed on a **new separate unprivileged
Debian LXC** and run as a dedicated non-root systemd user. The production env file is `0600 root:root`.
The origin firewall permitted only loopback and the intended tunnel host; a
direct request from the Proxmox host timed out as intended. Every pre-existing
tunnel ingress rule was preserved when the dedicated game rule was added.

The public HTTPS route was then checked in a clean session and a normal desktop
browser:

- `/` returned **303** to `/challenge`; the game bundle returned **401
  `authentication_required`** before verification. Responses used `no-store`.
- The challenge contained the Cloudflare widget and expected action, but no game
  bundle. The dedicated widget's domain, site key and secret matched the server.
- A normal-browser human verification succeeded. Automated Chromium received
  Turnstile error 600010, so no automation bypass was used or claimed.
- The issued session cookie was **Secure**, **HttpOnly**, **SameSite=Strict**,
  with the configured expiry. `/api/session` returned `authenticated: true` and
  the protected bundle returned **200** only in that verified session.
- Quick Start produced a real WebGL canvas with **700 gold**, **2/20 places** and
  a **10/10 Shieldguard** company. A right-click produced a move order; after the
  HUD refresh settled, pause kept match time unchanged. No console errors occurred.

The eval-free Pixi integration and callback-order fix were required by these
production checks; the strict CSP remains enabled.

## Feedback-round verification — 2027-01-01 (local)

Gameplay changes: A + click on a visible enemy now issues an explicit attack on that
exact target with a red target marker and hover highlight; Easy AI fields a
preventive light tower (up to three when threatened), cavalry and 8 military places;
every AI difficulty builds a defensive wall line with a gate once its army is
established; the Keep has 3,000 HP and elimination now requires every non-wall/gate
building to be destroyed, with Keep-less players fighting on from Base Camps;
Base Camps cost 300 gold, have an 8-tile radius and are placeable anywhere visible;
Gold Carts deliver to the yard nearest to their vein and re-evaluate every trip.

- `npm run typecheck` and `npm run lint` — clean.
- `npm test` — **259 tests in 24 files passed**, including new suites
  `basecamp.test.ts` (5), `conquest.test.ts` (4), `harvest-routing.test.ts` (5),
  `ai-walls.test.ts` (4) and `ai-easy-defense.test.ts` (4), and the re-baselined
  headless benchmark (minimum **819** ≥ the new 800 floor, identical determinism
  hashes, director 0 rejected orders, sustained attacks in both designed zones).
- `nix-shell -p nodejs_22 chromium firefox --run './scripts/test-browsers-nixos.sh'`
  — **46/46 Playwright tests passed** in Chromium and Firefox, including the new
  `attack-orders.spec.ts` scenario that proves A + click targets the clicked enemy
  instead of the closest building.
- `npm run build` — clean; `npx tsx scripts/headless-smoke.ts` — completed a real
  headless match with active AI construction and production.
- Headed Large benchmark (Chromium 159 on `:0`) — **59.9548 FPS** (strict 60 FPS
  miss), **16.8 ms p95**, minimum **739** on-screen sprites (below the new 800
  floor), stable backlog (max 0.8, slope 0.00) and sustained attacks in both zones.
  Evidence: `docs/benchmark-headed-result-2027-01-01.json`.
- The sustained-sprite floor was re-baselined from 1,000 to **800** with explicit
  owner approval after isolation measurements showed AI wall lines (~160 sprites)
  and the 300-gold camps (~28) move the scripted battle. Rationale, all measurements
  and the headed miss are documented in `docs/benchmark-results.md`; the floor was
  not lowered further to hide the browser low point.

## Production deployment verification — feedback-round release (2027-01-02)

The feedback-round changes were published in commit
`e93521abc4a863e0f1dca6517a76fa3c00027e01`; CI run `53219791329` passed (lint,
typecheck, unit/server tests, build and the Chromium + Firefox browser suites).
The release was built as `20270102000635-beasts-and-banners-0.1.0` and deployed to
the dedicated production origin (CT 128) with `scripts/deploy.sh` after green CI.

Verified on the origin:

- Tarball checksum verified by the deploy script; active symlink points to
  `20270102000635-beasts-and-banners-0.1.0`; the previous release
  `20270101181513-beasts-and-banners-0.1.0-1772d94` is retained for rollback.
- `beasts-and-banners.service` is active and runs as the dedicated non-root user
  `beasts` (`User=beasts`, `Group=beasts`); `GET /api/health` returns
  `{"status":"ok"}`.
- The served game bundle SHA-256
  `ea7a317e9b835516698afeeca8bd2b98d21c16f6c17b5981af11ce27462c8d12`
  (`game-0pEQG0EW.js`) exactly matches the local build.
- Public clean-session checks over HTTPS: `/` returned **303** to
  `/challenge?next=%2F` with `Cache-Control: no-store` and
  `CDN-Cache-Control: no-store` plus the security headers; the game bundle
  returned **401 `authentication_required`** without leaking contents; `/challenge`
  returned **200** with the Cloudflare Turnstile widget and no game code.

**Not claimed:** the human Turnstile completion, session-cookie inspection and an
in-browser Quick Match on production were **not** performed in this release round.
As with the earlier releases, automated Chromium is refused by Turnstile
(error 600010) and no automation bypass or production test key was used or is
allowed. Those steps require the owner in a fresh, normal browser profile; the
site is therefore deployed and route-protected, but not claimed as fully
human-verified end to end.

## Gameplay feedback round 2 — verification (2027-01-02)

Changes: AI closes its village with a wall ring + one gate (connectivity-checked,
gate first, buildings kept inside the ring); building selection hit-tests the
actual sprite pixels (whole visible sprite clickable, transparent padding no
longer steals clicks); automatic acquisition never targets walls/gates (explicit
orders only); non-siege weapons deal ×0.15 wall / ×0.35 gate damage while
siege-tagged units keep full damage; walls/gates render as connected procedural
segments; replacement Gold Cart 100 → 200 gold; all gold veins +50%.

Checks actually performed this round (NixOS, `nix-shell -p nodejs_22[ chromium]`):

- `npm run typecheck`, `npm run lint`, `npm run build` — all green.
- Vitest unit + server suites: **248 passed** (23 files), including the rewritten
  AI wall-ring tests, new no-auto-wall-acquisition and non-siege wall-damage
  tests, and the Normal-AI Conquest integration match (AI now wins at tick
  12,830 against an idle human).
- `tests/unit/benchmark.test.ts`: **15 passed**, including the long headless
  eight-slot benchmark run with the new AI ring behavior.
- Playwright Chromium: **24 passed** (selection incl. the new whole-building-
  sprite test, attack-orders, game, progression-ui, report-regressions).
- Dev-server probe in real Chromium: wall/gate construction through the public
  command API; `pickEntity` returns the wall for clicks on its rendered body,
  returns the Keep for clicks on its lower and middle body, and returns nothing
  for a click on the Keep sprite's transparent texture corner; screenshots
  confirmed straight and L-shaped wall lines render as one connected
  fortification with the gatehouse inline.
- A 25-minute headless diagnostic (Normal AI vs idle human, Ember Crossing)
  confirmed the AI leaves its ring through the gate, attacks and wins; an
  earlier ring draft that could seal units inside was found this way and fixed
  with the connectivity check before release.

**Not claimed this round:** Firefox e2e, a headed browser benchmark, a human
playtest of the new balance, and production deployment verification (see the
production entries above for what those cover).

## Production deployment verification — feedback-round-2 release (2027-01-02)

The feedback-round-2 changes were published in commit
`aab5a5b38b7f835da850a3a0c39b34cff87925fe`; CI run `53279351939` passed (lint,
typecheck, unit/server tests, build and the Chromium + Firefox browser suites).
The release was built as `20270102094338-beasts-and-banners-0.1.0` and deployed to
the dedicated production origin (CT 128) with `scripts/deploy.sh` after green CI.

Verified on the origin:

- Tarball checksum verified by the deploy script; active symlink points to
  `20270102094338-beasts-and-banners-0.1.0`; the previous release
  `20270102000635-beasts-and-banners-0.1.0` is retained for rollback.
- `beasts-and-banners.service` is active and runs as the dedicated non-root user
  `beasts` (`User=beasts`, `Group=beasts`); `GET /api/health` returns
  `{"status":"ok"}`.
- The served game bundle SHA-256
  `e731f9ac24cdce27913a29161f00530aae1b97751e0a6bad38fbbe7c92ba4450`
  (`game-DOZCAV8A.js`) exactly matches the local build.
- Public clean-session checks over HTTPS: `/` returned **303** to
  `/challenge?next=%2F` with `Cache-Control: no-store` and
  `CDN-Cache-Control: no-store` plus the security headers; the game bundle
  returned **401 `authentication_required`** without leaking contents; `/challenge`
  returned **200** with the Cloudflare Turnstile widget and no game code.

**Not claimed:** the human Turnstile completion, session-cookie inspection and an
in-browser Quick Match on production were **not** performed in this release round.
Automated Chromium is refused by Turnstile and no automation bypass or production
test key was used or is allowed. Those steps require the owner in a fresh, normal
browser profile; the site is deployed and route-protected, but not claimed as fully
human-verified end to end.

## Remaining gaps / not claimed

- No complete human-played 15–25 minute balance match has been performed. AI vs
  an idle human and the pre-populated benchmark do not prove normal match pacing.
- Team lobby setup and AI allied assistance are tested, but a full human + AI
  ally team match has not been played manually from start to finish.
- Automated siege, elephant, patrol, minimap, multi-company and animation checks
  are not a substitute for every manual balance/feel playtest.
- The previous headed benchmark missed strict 60 FPS at **59.91596 FPS** and the
  old sustained-sprite target at **min 945 / p5 998.9**; 226/240 samples reached
  1,000. The 2027-01-01 headed run after the feedback round measured **59.9548 FPS**
  and **min 739** sprites against the re-baselined 800 floor (headless CI minimum
  819). p95, backlog, real AI and both designed zones passed in both runs. Software
  WebGL is not represented as hardware performance. Long attrition eventually lowers
  sprite counts after the measured window; this is documented rather than hidden.
- The local report-fix checks do not imply production verification; only the
  dedicated production entries above describe the releases they actually cover.
- Building selling is not implemented even though the data model has an
  `isSellable` flag. The Keep is not sellable, movable or rebuildable.
- Sessions are in memory; a service restart signs browsers out and requires a
  fresh verification. Local singleplayer only; no accounts, multiplayer,
  campaign, map editor, touch controls or mid-match saves in v1.
- The previous deployment smoke test verified the identical game bundle and core
  route; it did not include a full human-played match or a new production benchmark.
