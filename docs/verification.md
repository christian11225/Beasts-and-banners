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
| Browser tests | `npm run test:e2e` | Six Playwright scenarios in Chromium; set `PLAYWRIGHT_FIREFOX=1` to add six in Firefox. |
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
- Movement, formations, attack-move, patrol resumption, hold/stop, queued orders,
  gate behavior and route replanning after wall/gate changes.
- Fog states, last-seen filtering, forest/rock sight blocking and shared team
  vision without current-data leaks.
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
- A complete Normal-AI Conquest match against an idle human.

### Benchmark (`tests/unit/benchmark.test.ts`)

Cover the eight-slot config, real pre-population and population accounting,
formation determinism, director commands, per-member projection/counting,
strict backlog stability, long-headless AI activity and identical replay hashes.
See **[benchmark-results.md](benchmark-results.md)** for measured performance and
the explicit strict 60 FPS miss.

### Server (`tests/server`)

Cover valid/invalid Turnstile responses, wrong hostname/action, timeouts and
network errors, expiring/forged/missing sessions, cookie attributes, rate limits,
request-size limits, protected HTML/scripts/assets, traversal, security headers,
official test-key gating, logout and no-token logging. Entry-point tests cover
symlinked `current` releases. Challenge-page tests require the local callback
script to load before the deferred Cloudflare script, preventing a Success
widget with no callback.

### Browser (`tests/e2e/game.spec.ts`)

Six scenarios run in each browser (12 total executions when both are enabled):

1. Skirmish setup persistence, per-AI Easy/Normal/Hard selection and team presets.
2. WebGL quick match, selection, movement order and pause.
3. UI Gold Yard/Barracks placement, gold mining and a new ten-soldier company.
4. A 2v2 start with independent AI difficulties.
5. Real multi-company canvas orders, distinct formation destinations, patrol,
   control-group recall and minimap camera movement.
6. A real defeat result, Rematch and Back to Skirmish.

## Verified results

The following were run locally on Node **22.24.0**:

- `npm run typecheck` — clean for client/tests and server.
- `npm run lint` — clean.
- `npm test -- --reporter=dot` — **187 tests passed across 15 files**.
- `npm run build` — production client and server outputs produced successfully.
- `npm audit --audit-level=high` — **0 vulnerabilities**.
- `shellcheck scripts/deploy.sh scripts/rollback.sh scripts/test-browsers-nixos.sh` — clean.
- NixOS browser wrapper — **6/6 Chromium + 6/6 Firefox scenarios passed**.
- `npx tsx scripts/headless-smoke.ts` — Normal AI defeated the idle human at tick
  **6,075** (**303 simulated seconds**). This validates a complete rules route;
  it is **not** evidence for the 15–25 minute balance target against an active human.
- Headed hardware-GPU Large benchmark — **59.9788 FPS** (strict 60 FPS miss),
  **16.8 ms p95**, minimum **1,238** on-screen member sprites in all 240 samples,
  and stable backlog (max 0.898, final 0.236, slope +0.000257 ticks/s).

## Production deployment verification

A release was installed on a **new separate unprivileged Debian LXC** and run as
a dedicated non-root systemd user. The production env file is `0600 root:root`.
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
- Automated siege, elephant, patrol, minimap and multi-company checks are not a
  substitute for every manual balance/feel playtest.
- The strict 60 FPS average target was missed; p95, sprite-count and backlog
  targets passed. Software WebGL is not represented as hardware performance.
- Building selling is not implemented even though the data model has an
  `isSellable` flag. The Keep is not sellable, movable or rebuildable.
- Sessions are in memory; a service restart signs browsers out and requires a
  fresh verification. Local singleplayer only; no accounts, multiplayer,
  campaign, map editor, touch controls or mid-match saves in v1.
