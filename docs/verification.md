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
| Browser tests | `npm run test:e2e` | Fourteen Playwright scenarios in Chromium; set `PLAYWRIGHT_FIREFOX=1` to add fourteen in Firefox. |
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
- A complete Normal-AI Conquest match against an idle human.

### Benchmark (`tests/unit/benchmark.test.ts`)

Cover the eight-slot 160×160 config, 28-company real pre-population and House-aware
population accounting, formation determinism, director commands, per-member
projection/counting, strict backlog stability, long-headless AI activity and
identical replay hashes. See **[benchmark-results.md](benchmark-results.md)**
for measured performance, the explicit strict 60 FPS miss and long-run attrition.

### Server (`tests/server`)

Cover valid/invalid Turnstile responses, wrong hostname/action, timeouts and
network errors, expiring/forged/missing sessions, cookie attributes, rate limits,
request-size limits, protected HTML/scripts/assets, traversal, security headers,
official test-key gating, logout and no-token logging. Entry-point tests cover
symlinked `current` releases. Challenge-page tests require the local callback
script to load before the deferred Cloudflare script, preventing a Success
widget with no callback.

### Browser (`tests/e2e`)

Fourteen scenarios run in each browser (28 total executions when both are enabled):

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

## Current local improvement verification (unpublished)

The current improvement pass has **not** been committed, pushed or deployed. The
following checks were run locally on Node **22.24.0**:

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

## Remaining gaps / not claimed

- No complete human-played 15–25 minute balance match has been performed. AI vs
  an idle human and the pre-populated benchmark do not prove normal match pacing.
- Team lobby setup and AI allied assistance are tested, but a full human + AI
  ally team match has not been played manually from start to finish.
- Automated siege, elephant, patrol, minimap, multi-company and animation checks
  are not a substitute for every manual balance/feel playtest.
- The strict 60 FPS average target was missed at **59.9307 FPS** in the current
  local run; p95, sprite-count and backlog targets passed. Software WebGL is not
  represented as hardware performance. Long attrition eventually lowers sprite
  counts after the measured window; this is documented rather than hidden.
- The current improvement pass is **local and unpublished**. No new HTTPS,
  Turnstile or production deployment verification has been performed or claimed.
- Building selling is not implemented even though the data model has an
  `isSellable` flag. The Keep is not sellable, movable or rebuildable.
- Sessions are in memory; a service restart signs browsers out and requires a
  fresh verification. Local singleplayer only; no accounts, multiplayer,
  campaign, map editor, touch controls or mid-match saves in v1.
- The production smoke test verified the identical game bundle and core route;
  it did not include a full human-played match or a new production benchmark.
