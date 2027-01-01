# Beasts & Banners
# Beasts & Banners

A company-scale isometric fantasy RTS set in **The Stonewild** — an original world
with original procedural artwork. Train ten soldiers with one click, command the whole
company with one order, hold the line, raid the gold road, and break the enemy Keep.

- **Genre:** real-time strategy, local singleplayer skirmish vs AI
- **Factions:** The Ironbound Crown (humans), The Ashvein Clans (orcs), The Thornveil Enclave (elves)
- **Maps:** Ember Crossing (small, 2 slots), Hollowwood Basin (medium, 4), The Broken March (large, 8)
- **Victory:** Conquest — destroy every enemy Keep (main building)
- **Platform:** desktop browser with WebGL, keyboard + mouse

## Quick start

```bash
# Prerequisites: Node.js >= 22
npm ci
npm run dev        # starts the Vite dev server on http://127.0.0.1:5173
```

Open http://127.0.0.1:5173 and press **Quick Start** to jump straight into a 1v1
against a Normal AI on Ember Crossing, or **Skirmish** to configure map, teams,
factions and per-slot AI difficulty.

First match tips (also in the in-game **How to Play** screen):

1. Select your starting company and scout.
2. Build a **Gold Yard** near your Keep — its included Gold Cart harvests automatically. Protect its route.
3. Build a **Barracks**; one training order produces ten visible soldiers.
4. Scout a second vein, expand with an Outpost, and destroy the enemy Keep.

## Requirements

- **Node.js >= 22** (declared in `package.json` `engines`)
- A current **desktop browser with WebGL** (the renderer is PixiJS 8)
- **Keyboard and mouse** — touch controls are not implemented

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Vite dev server with hot reload (client only). |
| `npm run build` | Typecheck, then production build: client → `dist/`, server → `dist-server/`. |
| `npm run typecheck` | TypeScript checks for client, tests and server configs. |
| `npm run lint` | ESLint over the repository. |
| `npm test` / `npm run test:unit` | Vitest unit + server suites (187 tests). |
| `npm run test:e2e` | Playwright browser tests (starts the dev server automatically). |
| `npm run benchmark` | Reproducible eight-slot headless + real-browser Large benchmark. |
| `npm start` | Serve the production build with the Node game server (needs `npm run build` first). |
| `npm run dev:server` | Run the game server from source with `tsx watch`. |

For the browser tests, install Playwright's browser once:

```bash
npx playwright install --with-deps chromium   # Linux; omit --with-deps on macOS/Windows
npm run test:e2e
# Optional Firefox project: PLAYWRIGHT_FIREFOX=1 npm run test:e2e
```

On NixOS, the repository includes a dynamic wrapper that derives the required
Firefox libraries instead of hardcoding a Playwright version:

```bash
nix-shell -p nodejs_22 chromium firefox --run './scripts/test-browsers-nixos.sh'
```

## Running the game server

The repository includes a small **dependency-free Node.js server** (`src/server`) that
serves the production build behind a **Cloudflare Turnstile** human-verification
check. The game simulation, AI and rendering run entirely in the browser; the server
only guards access and serves static files — it runs no matches.

```bash
cp .env.example .env
# Edit .env. For local testing use Cloudflare's official public test keys and
# set NODE_ENV=development (test keys are refused otherwise).
npm run build
npm start          # serves on http://localhost:3000
```

Open http://localhost:3000/challenge, complete the widget, and the game loads.
Sessions are held in memory; a server restart signs every browser out.

See **[docs/deployment.md](docs/deployment.md)** for the full security model, HTTP
API, environment variables, and the reproducible Debian LXC + Cloudflare Tunnel
deployment procedure (`scripts/deploy.sh` / `scripts/rollback.sh`).

## Controls

Summary — full reference in **[docs/controls.md](docs/controls.md)**:

| Input | Action |
|---|---|
| Left click / drag | Select companies (Shift adds/removes, double click selects same type on screen). |
| Right click | Move, attack, harvest, or set a rally point (context-sensitive). |
| A + click / P + click | Attack Move / Patrol. |
| S / H | Stop / Hold position. Shift + order queues it. |
| Arrow keys / middle drag | Pan. Wheel zooms. Minimap click jumps. |
| Ctrl + 1–9, then 1–9 | Assign / recall control groups (double-tap a digit to center). |
| Esc | Cancel placement/targeting, then pause. |

## Skirmish and AI difficulty

The skirmish lobby supports 1v1, 2v2, 4v4 and Free-for-All presets on maps with
enough slots. Each slot has a control type (exactly one **Human** is required; other
active slots are **AI**), faction, team (1–8), start position (Auto or specific) and,
for AI slots, a difficulty:

- **Easy** — reacts slowly (think every 3 s), attacks with a larger army (≥ 5 companies).
- **Normal** — balances production and pressure (think every 1.5 s, attacks at ≥ 3).
- **Hard** — reacts faster (0.75 s), builds counters and withdraws from fortified
  gates to prepare siege (attacks at ≥ 2).

The setup is persisted in browser local storage. Matches are deterministic for a
given seed; the simulation runs at a fixed 20 ticks per second.

## Game systems in brief

- **Economy:** gold is the only resource (700 starting gold). Gold Carts drive
  automatically between a known reachable vein and a friendly drop-off; veins are
  finite. Carts cost no population; the army cap is a fixed 20.
- **Companies:** regular infantry/ranged/cavalry orders field 10 visible members
  sharing one health pool — members fall and damage drops as the company wears down.
- **Counters:** spears ×2 vs cavalry and beasts; armor-piercing bolts vs heavy armor;
  cavalry raids ranged companies, siege and gold carts; rams break gates and walls;
  trebuchets/ballistas need setup time and space. Full numbers: **[docs/balance.md](docs/balance.md)**.
- **Fog of war:** forests and rock block sight; team vision is shared.
- **Repair:** 0.25 gold per hit point; humans repair towers and gates 25% faster.

## Architecture

```
src/
  game-data/    Data-driven content: types, balance constants, factions, units,
                buildings, maps, tooltips, and the adapter to simulation rules.
                All tunable values live here (see docs/balance.md).
  simulation/   Deterministic fixed-tick game simulation (20 ticks/s): state,
                commands, movement, pathfinding, combat, economy, visibility
                (fog of war), rules and the scripted AI. No rendering or DOM.
  rendering/    PixiJS 8 renderer and procedural texture generation.
  ui/           Menu, skirmish setup, HUD, sidebar, minimap, audio, input.
  server/       Dependency-free Node.js server: static hosting of dist/ behind
                Cloudflare Turnstile verification, in-memory sessions, rate
                limiting and security headers.
  benchmark/    Reproducible Large scenario, director, headless verification,
                per-member sprite metrics, and Playwright frame-time runner.
tests/
  unit/         Vitest: game-data integrity and simulation behavior.
  server/       Vitest: server config, Turnstile, sessions, rate limit, app.
  e2e/          Playwright: real-browser UI flows (Chromium; optional Firefox).
scripts/        deploy.sh / rollback.sh, headless-smoke.ts, benchmark-browser.ts,
                test-browsers-nixos.sh.
docs/           deployment.md, balance.md, controls.md, verification.md,
                benchmark-results.md + recorded JSON evidence.
```

The client is built with Vite + TypeScript; the server is compiled separately with
`tsc -p tsconfig.server.json` and runs on plain Node.js with **zero runtime
dependencies** (PixiJS is the only client runtime dependency).

## Tests and CI

- `npm test` runs the Vitest unit and server suites; `npm run test:e2e` runs the
  Playwright browser suite. See **[docs/verification.md](docs/verification.md)** for
  coverage details and the locally verified status.
- GitHub Actions (`.github/workflows/ci.yml`) runs on Node 22: `npm ci`, lint,
  typecheck, unit/server tests, production build, and the Playwright browser tests
  in both Chromium and Firefox on Ubuntu.
- The Large benchmark and its exact recorded conditions are in
  **[docs/benchmark-results.md](docs/benchmark-results.md)**. It deliberately
  pre-populates real companies to exceed 1,000 on-screen sprites; this is not a
  natural-economy claim. The strict 60 FPS average was missed at 59.9788 FPS;
  p95 frame time (16.8 ms), sprite count and backlog-stability targets passed.

## Assets and license

- Code: **MIT License** — see [LICENSE](LICENSE).
- All terrain, buildings, unit silhouettes, emblems, interface ornaments and sound
  effects are **original procedural work** created for this project; no external
  asset packs are used. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Open-source dependencies keep their own licenses; PixiJS is used under the MIT
  license.

## Known limitations

- **Local singleplayer only.** No networked multiplayer; the server gates access to
  the build but runs no matches. AI opponents are scripted, not learning.
- **Desktop only.** Keyboard + mouse and WebGL are required; there are no touch
  controls and no mobile layout.
- **No match saves or replays.** Only the skirmish setup persists (local storage).
- **Sessions are in-memory** on the game server; a restart signs all players out.
- **Benchmark scope.** The Large scenario is deliberately pre-populated, and
  software WebGL is substantially slower than the documented hardware-GPU run.
  The strict 60 FPS average was missed; see the benchmark report for exact data.
- **Building selling is not implemented** — the data model has an `isSellable` flag,
  but no sell command exists in the simulation or UI.
- Balance targets (15–25 minute Normal matches) are design targets, not enforced
  timers, and have not been validated by large-scale playtesting.
- Browser tests need a desktop-class environment with WebGL; they run in CI on
  Ubuntu with Playwright's official browser/dependency install.
