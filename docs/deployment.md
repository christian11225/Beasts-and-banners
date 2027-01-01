# Deployment & Operations — Beasts & Banners Server

This document describes the small dependency-free Node.js server that serves
the Vite production build behind a Cloudflare Turnstile human-verification
check, how to run it locally, and how to deploy it reproducibly to a **new,
separate, unprivileged Debian LXC** with a non-root systemd service.

All example values use placeholders (`play.example.com`,
`<tunnel-id>`, …). Replace them with your own values at deploy time; no
personal infrastructure values belong in this repository.

---

## 1. Architecture

```
Browser
  │  HTTPS (dedicated subdomain, e.g. https://play.example.com)
  ▼
Cloudflare Tunnel (existing tunnel, local or over a restricted private network)
  │  plain HTTP, loopback or a firewall-restricted origin address
  ▼
Node.js server (this repo, src/server)  — non-root systemd service, port 3000
  │  ├─ public:  /challenge (+ .js/.css), /api/verify, /api/session,
  │  │           /api/logout, /api/health
  │  ├─ protected (valid session cookie required): game HTML, JS, CSS, assets
  │  └─ server-side: POST https://challenges.cloudflare.com/turnstile/v0/siteverify
  ▼
Vite production build (dist/) and compiled server (dist-server/)
```

* The game simulation, AI and rendering run **entirely in the browser**. The
  server only guards access and serves static files; it runs no matches.
* Sessions are held **in memory** on the server. A restart signs every browser
  out; players simply complete the challenge again. No database is needed.
* The runtime has **zero npm dependencies**: only Node.js (>= 22) and the
  compiled `dist-server/` plus `dist/` and `package.json` (for `"type":
  "module"`) are required on the LXC.

## 2. Security model

* **Public challenge page.** `/challenge` renders the Turnstile widget with
  the configured site key and action. It contains no game code.
* **Protected game content.** Every other route (game HTML, JS, CSS, assets)
  requires a valid session. Browser navigations without a session get a `303`
  redirect to `/challenge?next=…`; other requests get `401` JSON. A hidden
  client-side button is not the protection — the server checks the session on
  every request.
* **Server-side verification.** `POST /api/verify` sends the token to
  Cloudflare siteverify and accepts only `success: true` **plus** an exact
  match of the configured hostname (derived from `PUBLIC_ORIGIN`) and action
  (`TURNSTILE_ACTION`). Timeouts, network errors and malformed responses fail
  closed (no session).
* **Session cookie.** `bb_session` with `Secure` (when the public origin is
  HTTPS, or when a trusted proxy reports `X-Forwarded-Proto: https`),
  `HttpOnly`, `SameSite=Strict`, `Path=/` and `Max-Age` from
  `SESSION_TTL_SECONDS`. The id is 32 random bytes (base64url); the server
  stores only the id and expiry.
* **Bounded verification traffic.** Per-client-IP fixed-window rate limit on
  `/api/verify` (default 20 per 10 minutes, `429` + `Retry-After` when
  exceeded), a hard request-body limit (default 8 KiB, `413` when exceeded)
  and a siteverify timeout (default 5 s, `504` on timeout, `502` on network
  failure).
* **No shared caching.** Every response carries `Cache-Control: no-store`
  and `CDN-Cache-Control: no-store`, so Cloudflare or any other shared cache
  never stores protected responses.
* **Security headers.** `Content-Security-Policy` (distinct policies for the
  challenge page, the game and the API), `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-origin` and a restrictive
  `Permissions-Policy` on all responses.
* **No token logging.** Turnstile tokens, session ids, cookies and request
  bodies are never logged. Only route outcomes and Cloudflare error *codes*
  appear in the log.
* **Test keys are not a production bypass.** Official Cloudflare test keys
  are refused at startup unless `NODE_ENV` is exactly `development` or
  `test`. In that explicit non-production mode only, the server also accepts
  Cloudflare's documented dummy siteverify response (fixed hostname, no
  action) **when an official test secret is configured**. Real secrets always
  require the strict hostname + action match. Automated tests use injected
  fetch/clock/session doubles and never touch the network.
* **Origin exposure.** The server binds to `127.0.0.1` by default, so only a
  local `cloudflared` process can reach it. When the existing tunnel runs on a
  different host, the origin may instead listen on its private LAN address (or
  `0.0.0.0` for the deployment script's loopback health check) **only** with a
  host firewall that permits port 3000 exclusively from the tunnel/proxy IP and
  local health checks. No router ports are opened in either topology.

## 3. HTTP API

| Route | Auth | Description |
|---|---|---|
| `GET /challenge` | public | Turnstile challenge page. `303` to `/` (or a sanitized `next`) when already authenticated. |
| `GET /challenge.js`, `GET /challenge.css` | public | Challenge page assets. |
| `POST /api/verify` | public, rate-limited | Body `{"token": "<turnstile token>"}` (JSON, ≤ 8 KiB). On success: `200 {"ok": true, "expiresAt": …}` + `Set-Cookie`. |
| `GET /api/session` | public | `{"authenticated": false}` or `{"authenticated": true, "expiresAt": "<ISO>"}`. |
| `POST /api/logout` | public | Destroys the session and clears the cookie (`Max-Age=0`). |
| `GET /api/health` | public | `{"status": "ok"}` for load-balancer/systemd checks. |
| `GET /favicon.ico` | public | `204` without a session (avoids console noise). |
| `GET /…` (anything else) | **session required** | Serves the Vite build from `dist/`; `/` → `index.html`, extensionless paths fall back to `index.html`. |

Error responses are JSON for `/api/*` and plain text otherwise:
`{"error": "<code>", "message": "<English message>"}`. Codes:
`authentication_required` (401), `verification_failed` /
`hostname_mismatch` / `action_mismatch` (403), `rate_limited` (429, with
`Retry-After`), `body_too_large` (413), `invalid_json` / `invalid_request`
(400), `unsupported_media_type` (415), `method_not_allowed` (405, with
`Allow`), `verification_unavailable` (502), `verification_timeout` (504),
`not_found` (404), `internal_error` (500). All verification errors include a
retry hint; the challenge page shows the message and a **Try again** button
that resets the widget.

## 4. Prerequisites

* A **new, separate, unprivileged Debian 12 LXC** created for this game. Do
  **not** install on an existing application container. Creating the LXC
  (VMID, storage, network) is a manual Proxmox step and is deliberately **not**
  automated by these scripts.
* Root SSH access to that LXC only.
* An existing Cloudflare account with a Tunnel and `cloudflared` installed on
  the LXC (or another host that can reach the LXC over loopback/private net).
* A **dedicated subdomain** for the game, e.g. `play.example.com`. Confirm the
  exact hostname before publishing.
* A Cloudflare Turnstile widget configured for that hostname; note the site
  key and secret key. Choose an action name (default `play`) and use the same
  value in `TURNSTILE_ACTION`.
* Outbound HTTPS (TCP 443) from the LXC to `challenges.cloudflare.com` for
  siteverify.
* A build machine (dev PC or CI) with Node.js >= 22 and the repository
  checked out.

## 5. Build a release

On the build machine, from the repository root:

```bash
npm ci
npm run build          # typecheck + vite build (dist/) + tsc -p tsconfig.server.json (dist-server/)
npm test               # unit + server tests
tar -czf beasts-and-banners-0.1.0.tar.gz dist dist-server package.json
sha256sum beasts-and-banners-0.1.0.tar.gz | tee beasts-and-banners-0.1.0.tar.gz.sha256
```

Copy the tarball and its `.sha256` to the LXC (e.g. `scp`).

## 6. Deploy to the LXC

```bash
# inside the NEW Debian LXC, as root:
sudo bash scripts/deploy.sh /root/beasts-and-banners-0.1.0.tar.gz
```

The script is idempotent and performs these steps:

1. Validates the platform (root, Debian, systemd) and installs missing
   packages (`curl`, `ca-certificates`, `xz-utils`, `tar`, `coreutils`).
2. Downloads Node.js v22.24.0 (override with `NODE_VERSION`) from
   nodejs.org for the LXC's architecture and **verifies it against the
   official SHASUMS256.txt** before installing to `/opt/beasts-and-banners`.
3. Creates the non-root system user `beasts` (nologin shell).
4. On first run, writes `/etc/beasts-and-banners/env` (root:root, mode 600)
   as a **template** and stops. Edit it with the real values, then re-run the
   script. The script refuses to proceed while placeholders remain and
   refuses official Turnstile test keys when `NODE_ENV=production`.
5. Verifies the release tarball checksum (second argument, or the
   `<tarball>.sha256` sidecar) and checks the tarball contains `dist/`,
   `dist-server/` and `package.json`.
6. Unpacks into `/opt/beasts-and-banners/releases/<timestamp>-<name>` and
   points the `current` symlink at it (atomic switch; previous releases are
   kept for rollback, newest 5 by default).
7. Installs `/etc/systemd/system/beasts-and-banners.service` (user `beasts`,
   `EnvironmentFile=/etc/beasts-and-banners/env`, hardening:
   `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`,
   no capabilities, restricted address families), then `daemon-reload`,
   `enable` and `restart`.
8. Waits for `GET http://127.0.0.1:3000/api/health` to succeed and prints the
   remaining manual steps.

### Environment file reference (`/etc/beasts-and-banners/env`)

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `PUBLIC_ORIGIN` | yes | `http://localhost:<port>` | Public HTTPS origin, e.g. `https://play.example.com`. Its hostname must match the Turnstile widget hostname; HTTPS also makes the session cookie `Secure`. No path/query allowed. |
| `HOST` | no | `127.0.0.1` | Bind address. Keep loopback for a local tunnel. For a remote tunnel, use its restricted private-origin topology and allow port 3000 only from the tunnel/proxy IP and local health checks. |
| `PORT` | no | `3000` | Listen port. |
| `TURNSTILE_SITE_KEY` | yes | — | Public widget site key (rendered into `/challenge`). |
| `TURNSTILE_SECRET_KEY` | yes | — | **Secret.** Server-side siteverify credential. Never commit it. |
| `TURNSTILE_ACTION` | no | `play` | Must equal the widget's `data-action` (1–32 chars of `a-z A-Z 0-9 _ -`). |
| `SESSION_TTL_SECONDS` | no | `28800` | Session/cookie lifetime, 60…604800. |
| `TRUST_PROXY` | no | `0` | Set to `1` only behind the intended HTTPS proxy that sets `X-Forwarded-Proto` / `X-Forwarded-For`. |
| `NODE_ENV` | no | `production` | `production` refuses official test keys. `development`/`test` enable the explicit test mode. |
| `DIST_DIR` | no | `dist` | Location of the Vite build, relative to the working directory unless absolute. |
| `TURNSTILE_VERIFY_TIMEOUT_MS` | no | `5000` | siteverify timeout (250…30000). |
| `MAX_BODY_BYTES` | no | `8192` | Hard limit for `/api/verify` bodies (512…65536). |
| `RATE_LIMIT_WINDOW_MS` | no | `600000` | Verification rate-limit window. |
| `RATE_LIMIT_MAX` | no | `20` | Max verification attempts per client IP per window. |

The systemd unit reads this file as root before dropping privileges, so the
file can stay `root:root` mode `600`; the `beasts` user never needs to read
the secrets directly.

## 7. Cloudflare Tunnel and DNS (manual steps)

These steps are intentionally **not** scripted: they touch shared
infrastructure. Make only the additions below and keep every existing rule.

1. **DNS**: create a CNAME for the dedicated subdomain to the tunnel, e.g.
   `play.example.com CNAME <tunnel-id>.cfargotunnel.com` (Cloudflare
   dashboard → DNS). Use the proxy (orange cloud) as usual for tunnels.
2. **Tunnel ingress** (`cloudflared` config on the LXC): add one rule for the
   new hostname *above* the catch-all, leaving all other rules untouched:

   ```yaml
   ingress:
     - hostname: play.example.com          # new, dedicated to the game
       service: http://127.0.0.1:3000      # the app binds loopback only
     # ... all pre-existing hostname rules stay exactly as they were ...
     - service: http_status:404
   ```

3. Restart `cloudflared` (`systemctl restart cloudflared`) and confirm the
   tunnel shows the new hostname as healthy.
4. Do **not** open any router/firewall ports for the origin; the only path in
   is the tunnel.

### Remotely managed tunnel on another host

For a dashboard-managed tunnel, add the same single ingress rule in **Zero
Trust → Networks → Tunnels → your tunnel → Public Hostnames**, above the
catch-all. The service is `http://<new-lxc-private-ip>:3000`, not loopback.
Restrict the new LXC's port 3000 to the tunnel host's private IP with nftables
or an equivalent host firewall; allow loopback for local health checks.

The equivalent API resource is
`GET/PUT /accounts/<account-id>/cfd_tunnel/<tunnel-id>/configurations`.
Always GET and back up the complete current configuration, insert exactly one
rule before the final `{"service":"http_status:404"}` rule, and PUT the complete
preserved configuration plus that rule. Never PUT a new configuration containing
only the game rule. Remotely managed connectors receive the update without
editing their local token or service command. Roll back by restoring the saved
configuration (or removing only the added rule) and removing the dedicated DNS
record; leave every other hostname and service unchanged.

## 8. Verify the deployment

From the LXC:

```bash
curl -fsS http://127.0.0.1:3000/api/health     # {"status":"ok"}
```

From any machine, before verification:

```bash
curl -sI -H 'Accept: text/html' https://play.example.com/
# expect 303 -> /challenge?next=%2F (HTML requests redirect; asset/API requests return 401)
curl -s  https://play.example.com/assets/<some-game-file>.js
# expect 401 {"error":"authentication_required", ...} — never the file contents
curl -s  https://play.example.com/challenge | head   # expect the challenge HTML
```

In a **clean browser session** (no cookies):

1. Open `https://play.example.com/` → redirected to the challenge page.
2. Complete the Turnstile widget → the game loads.
3. DevTools → Application → Cookies: `bb_session` is `Secure`, `HttpOnly`,
   `SameSite=Strict` and has an expiry.
4. `GET /api/session` returns `{"authenticated": true, …}`.
5. `POST /api/logout` (or clearing cookies) → game routes are protected again.

Only claim the site is live after these HTTPS + Turnstile + game checks have
passed in a real browser.

## 9. Rollback

```bash
sudo bash scripts/rollback.sh --list           # list releases, * = active
sudo bash scripts/rollback.sh                  # switch to the previous release
sudo bash scripts/rollback.sh <release-id>     # switch to a specific release
```

The script repoints the `current` symlink, restarts
`beasts-and-banners.service` and re-runs the health check. Configuration and
secrets are shared across releases and are not modified. To roll forward
again, re-run `scripts/deploy.sh` with a newer tarball (or roll back to the
newer release id explicitly).

## 10. Day-2 operations

* **Logs**: `journalctl -u beasts-and-banners -f`. The server logs startup,
  verification outcomes (never tokens) and shutdowns.
* **Restart**: `systemctl restart beasts-and-banners`. Sessions are in-memory,
  so all players re-verify after a restart.
* **Update**: build a new tarball (section 5) and re-run `scripts/deploy.sh`.
  Old releases are pruned automatically (keep newest 5; override with
  `KEEP_RELEASES`).
* **Backup**: back up `/etc/beasts-and-banners/env` (contains secrets) and the
  Turnstile widget configuration in the Cloudflare dashboard. No other state
  exists on the LXC.
* **Secrets rotation**: edit `/etc/beasts-and-banners/env`, then
  `systemctl restart beasts-and-banners`.

## 11. Local development

```bash
npm install
cp .env.example .env
# Edit .env. For local testing use Cloudflare's official *public* test keys:
#   TURNSTILE_SITE_KEY=1x00000000000000000000AA
#   TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
#   NODE_ENV=development     # required — test keys are refused otherwise
npm run build                # dist/ + dist-server/ (needs the game client sources)
npm start                    # serves on http://localhost:3000
# or during development: npm run dev:server   (tsx watch, no build needed for the server)
```

Open `http://localhost:3000/challenge`. Notes:

* With the official test keys, Cloudflare siteverify returns a fixed dummy
  response (hostname `example.com`, no `action`). The server accepts that
  documented dummy response **only** when `NODE_ENV` is `development`/`test`
  **and** an official test secret is configured. With real keys the hostname
  and action must match exactly.
* On a plain-HTTP localhost origin the cookie is issued without `Secure`
  (browsers reject `Secure` cookies over plain HTTP except on localhost).
  Production must use an HTTPS `PUBLIC_ORIGIN`, which always yields `Secure`.
* `POST /api/verify` expects `Content-Type: application/json` with body
  `{"token": "…"}` — exactly what the challenge page sends.

### Running the server tests

```bash
npx vitest run tests/server     # or: npm run test:unit
```

The suites cover valid/invalid verification, wrong hostname/action, expired
and missing sessions, forged cookies, protected assets, path traversal,
oversize bodies (Content-Length and chunked), rate limiting (including
per-forwarded-IP buckets behind `TRUST_PROXY`), timeouts, logout, session
status, security headers, test-key gating and a no-token-in-logs check. All
network, clock and session-store dependencies are injected doubles; the tests
never contact Cloudflare.

## 12. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `403 hostname_mismatch` | `PUBLIC_ORIGIN` hostname ≠ Turnstile widget hostname (or test keys used outside test mode) | Align `PUBLIC_ORIGIN` with the widget hostname; for local test keys set `NODE_ENV=development`. |
| `403 action_mismatch` | `TURNSTILE_ACTION` ≠ widget `data-action` | Set both to the same value (default `play`). |
| `502 verification_unavailable` | LXC cannot reach `challenges.cloudflare.com:443`, DNS or TLS failure | Check outbound connectivity and the LXC clock (TLS). |
| `504 verification_timeout` | siteverify slower than `TURNSTILE_VERIFY_TIMEOUT_MS` | Increase the timeout modestly; check network quality. |
| `429 rate_limited` | Too many attempts from one IP | Wait for `Retry-After`; raise `RATE_LIMIT_MAX` only if legitimate users share an IP. |
| `413 body_too_large` | Client bug or abuse | The challenge page never sends large bodies; investigate the client. |
| Cookie not stored by browser | `Secure` cookie over plain HTTP on a non-localhost origin | Use an HTTPS `PUBLIC_ORIGIN` (production) or localhost (development). |
| Service fails to start | Bad env file, missing `dist/`, Node path | `journalctl -u beasts-and-banners -n 100`; validate `env`; re-run `deploy.sh`. |
| Game routes `404` after login | `dist/` missing or stale in the active release | Rebuild and redeploy; check `/opt/beasts-and-banners/current/dist/index.html`. |

---

## Scope notes

* `scripts/deploy.sh` and `scripts/rollback.sh` only configure the **game
  service** on the LXC. They do not create LXC/VM resources, do not touch
  Proxmox, and do not modify DNS or tunnel configuration.
* Turnstile is bot protection, not account management: the game source is
  public and the challenge only gates access to the served build.
