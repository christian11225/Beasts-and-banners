#!/usr/bin/env bash
#
# deploy.sh — reproducible deployment of Beasts & Banners to a NEW, separate,
# unprivileged Debian LXC. Run INSIDE the target LXC as root:
#
#   sudo bash scripts/deploy.sh <release.tar.gz> [expected-sha256]
#
# Build the release tarball on a dev machine or CI (never on the LXC):
#
#   npm ci
#   npm run build
#   tar -czf beasts-and-banners-<version>.tar.gz dist dist-server package.json
#   sha256sum beasts-and-banners-<version>.tar.gz
#
# Security properties:
#   * The service runs as a dedicated non-root system user under systemd.
#   * Secrets live only in /etc/beasts-and-banners/env (root:root, mode 600).
#     This script contains no secrets and no personal infrastructure values.
#   * Node.js is installed from the official nodejs.org tarball and verified
#     against the published SHASUMS256.txt.
#   * The release tarball checksum is verified before anything is unpacked.
#   * The server binds to 127.0.0.1 by default; only the local cloudflared
#     tunnel can reach it. A remote tunnel requires an explicitly firewalled
#     private-origin address. No router ports are opened by this script.
#   * Official Cloudflare Turnstile test keys are refused when
#     NODE_ENV=production.
#
# Optional environment overrides: APP_NAME, APP_USER, INSTALL_ROOT, ENV_FILE,
# NODE_VERSION, KEEP_RELEASES.

set -euo pipefail

APP_NAME="${APP_NAME:-beasts-and-banners}"
APP_USER="${APP_USER:-beasts}"
INSTALL_ROOT="${INSTALL_ROOT:-/opt/${APP_NAME}}"
ENV_FILE="${ENV_FILE:-/etc/${APP_NAME}/env}"
NODE_VERSION="${NODE_VERSION:-22.24.0}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
SYSTEMD_UNIT="/etc/systemd/system/${APP_NAME}.service"

log() { printf '[deploy] %s\n' "$*"; }
die() { printf '[deploy] ERROR: %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run as root inside the target LXC (sudo bash scripts/deploy.sh ...)."
[[ -f /etc/debian_version ]] || die "This script targets Debian. Run it inside the new Debian LXC."
[[ -d /run/systemd/system ]] || die "systemd is not running. Use a systemd-based Debian LXC."

TARBALL="${1:-}"
EXPECTED_SHA="${2:-}"
[[ -n "$TARBALL" ]] || die "Usage: sudo bash scripts/deploy.sh <release.tar.gz> [expected-sha256]"
[[ -f "$TARBALL" ]] || die "Release tarball not found: $TARBALL"

# ---------------------------------------------------------------- packages --
need_pkgs=()
for cmd in curl tar xz sha256sum systemctl; do
  command -v "$cmd" >/dev/null 2>&1 || need_pkgs+=("$cmd")
done
if [[ ${#need_pkgs[@]} -gt 0 ]]; then
  log "Installing missing packages: ${need_pkgs[*]}"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends \
    curl ca-certificates xz-utils tar coreutils systemd >/dev/null
fi

# ------------------------------------------------------------------- node --
case "$(dpkg --print-architecture)" in
  amd64) NODE_ARCH="x64" ;;
  arm64) NODE_ARCH="arm64" ;;
  *) die "Unsupported CPU architecture: $(dpkg --print-architecture)" ;;
esac

NODE_HOME="${INSTALL_ROOT}/node-v${NODE_VERSION}-linux-${NODE_ARCH}"
if [[ ! -x "${NODE_HOME}/bin/node" ]]; then
  log "Installing Node.js v${NODE_VERSION} (linux-${NODE_ARCH}) from nodejs.org"
  mkdir -p "$INSTALL_ROOT"
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' EXIT
  base_url="https://nodejs.org/dist/v${NODE_VERSION}"
  archive="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  curl -fsSL "${base_url}/${archive}" -o "${tmp_dir}/${archive}"
  curl -fsSL "${base_url}/SHASUMS256.txt" -o "${tmp_dir}/SHASUMS256.txt"
  (cd "$tmp_dir" && grep " ${archive}\$" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "${tmp_dir}/${archive}" -C "$INSTALL_ROOT"
  rm -rf "$tmp_dir"
  trap - EXIT
fi
ln -sfn "$NODE_HOME" "${INSTALL_ROOT}/node"
[[ -x "${INSTALL_ROOT}/node/bin/node" ]] || die "Node.js installation did not produce an executable at ${INSTALL_ROOT}/node/bin/node"
log "Node.js $("${INSTALL_ROOT}/node/bin/node" --version) ready"

# ------------------------------------------------------------------- user --
if ! id "$APP_USER" >/dev/null 2>&1; then
  log "Creating system user ${APP_USER}"
  useradd --system --no-create-home --shell /usr/sbin/nologin \
    --home "/var/lib/${APP_NAME}" "$APP_USER"
fi
mkdir -p "/var/lib/${APP_NAME}"
chown "${APP_USER}:${APP_USER}" "/var/lib/${APP_NAME}"
mkdir -p "${INSTALL_ROOT}/releases" "/etc/${APP_NAME}"
chmod 700 "/etc/${APP_NAME}"

# --------------------------------------------------------------- env file --
write_env_template() {
  cat > "$ENV_FILE" <<'EOF'
# Beasts & Banners server configuration. Root-only file (mode 600).
# Fill in the real values, then re-run scripts/deploy.sh.
# Public HTTPS origin of the game (must match the Turnstile widget hostname).
PUBLIC_ORIGIN=https://play.example.com
# Bind address. Keep 127.0.0.1 so only the local cloudflared tunnel reaches the app.
HOST=127.0.0.1
PORT=3000
# Cloudflare Turnstile credentials for PUBLIC_ORIGIN's hostname.
TURNSTILE_SITE_KEY=CHANGE_ME_SITE_KEY
TURNSTILE_SECRET_KEY=CHANGE_ME_SECRET_KEY
TURNSTILE_ACTION=play
# Session lifetime in seconds (cookie is Secure, HttpOnly, SameSite=Strict).
SESSION_TTL_SECONDS=28800
# 1 only behind the intended HTTPS proxy that sets X-Forwarded-Proto.
TRUST_PROXY=1
# Always production on the LXC. Test keys are refused in production.
NODE_ENV=production
EOF
}

if [[ ! -f "$ENV_FILE" ]]; then
  write_env_template
  chown root:root "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  log "Wrote template $ENV_FILE (root:root, 600)."
  die "Edit $ENV_FILE with the real PUBLIC_ORIGIN and Turnstile keys, then re-run this script."
fi
chown root:root "$ENV_FILE"
chmod 600 "$ENV_FILE"

for key in PUBLIC_ORIGIN HOST PORT TURNSTILE_SITE_KEY TURNSTILE_SECRET_KEY \
           TURNSTILE_ACTION SESSION_TTL_SECONDS TRUST_PROXY NODE_ENV; do
  grep -qE "^${key}=.+$" "$ENV_FILE" || die "$ENV_FILE is missing ${key}. See docs/deployment.md."
done
if grep -qE 'CHANGE_ME|replace-me|TODO' "$ENV_FILE"; then
  die "$ENV_FILE still contains placeholder values. Fill in the real secrets first."
fi
if grep -qE '^NODE_ENV=production' "$ENV_FILE" && \
   grep -qE '^TURNSTILE_SECRET_KEY=[123]x0+AA' "$ENV_FILE"; then
  die "Official Cloudflare test keys are refused in production. Use the real Turnstile secret."
fi
log "Environment file $ENV_FILE validated"

# ---------------------------------------------------------------- release --
if [[ -z "$EXPECTED_SHA" && -f "${TARBALL}.sha256" ]]; then
  EXPECTED_SHA="$(awk '{print $1}' "${TARBALL}.sha256")"
fi
[[ -n "$EXPECTED_SHA" ]] || die "No checksum given. Pass the sha256 as second argument or provide ${TARBALL}.sha256."
echo "${EXPECTED_SHA}  ${TARBALL}" | sha256sum -c - >/dev/null \
  || die "Checksum mismatch for $TARBALL. Aborting."
log "Release tarball checksum verified"

for entry in 'dist/index.html' 'dist-server/server/index.js' 'package.json'; do
  tar -tzf "$TARBALL" | grep -E "(^|/)${entry//./\.}$" >/dev/null \
    || die "Tarball is missing ${entry}. Build it with: tar -czf <file> dist dist-server package.json"
done

base="$(basename "$TARBALL" .tar.gz)"
RELEASE_ID="$(date +%Y%m%d%H%M%S)-${base}"
RELEASE_DIR="${INSTALL_ROOT}/releases/${RELEASE_ID}"
log "Unpacking release ${RELEASE_ID}"
mkdir -p "$RELEASE_DIR"
tar -xzf "$TARBALL" -C "$RELEASE_DIR" --no-same-owner --no-same-permissions
chown -R "${APP_USER}:${APP_USER}" "$RELEASE_DIR"
chmod -R o-w "$RELEASE_DIR"

for entry in 'dist/index.html' 'dist-server/server/index.js' 'package.json'; do
  [[ -f "${RELEASE_DIR}/${entry}" ]] || die "Extracted release is missing ${entry}."
done

ln -sfn "$RELEASE_DIR" "${INSTALL_ROOT}/current"
log "Active release: ${INSTALL_ROOT}/current -> ${RELEASE_ID}"

# ----------------------------------------------------------------- systemd --
unit_tmp="$(mktemp)"
cat > "$unit_tmp" <<EOF
[Unit]
Description=Beasts & Banners game server (Turnstile-protected)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${INSTALL_ROOT}/current
EnvironmentFile=${ENV_FILE}
ExecStart=${INSTALL_ROOT}/node/bin/node ${INSTALL_ROOT}/current/dist-server/server/index.js
Restart=on-failure
RestartSec=3
# Hardening: the service needs no privileges and only reads its release.
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictRealtime=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
LockPersonality=true
CapabilityBoundingSet=
AmbientCapabilities=
UMask=0077

[Install]
WantedBy=multi-user.target
EOF
if [[ ! -f "$SYSTEMD_UNIT" ]] || ! cmp -s "$unit_tmp" "$SYSTEMD_UNIT"; then
  install -m 644 -o root -g root "$unit_tmp" "$SYSTEMD_UNIT"
  log "Wrote $SYSTEMD_UNIT"
fi
rm -f "$unit_tmp"

systemctl daemon-reload
systemctl enable "${APP_NAME}.service" >/dev/null
systemctl restart "${APP_NAME}.service"
log "Service ${APP_NAME}.service restarted"

# ------------------------------------------------------------ health check --
APP_PORT="$(grep -E '^PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2)"
APP_HOST="$(grep -E '^HOST=' "$ENV_FILE" | tail -1 | cut -d= -f2)"
APP_PORT="${APP_PORT:-3000}"
APP_HOST="${APP_HOST:-127.0.0.1}"
HEALTH_HOST="$APP_HOST"
INGRESS_HOST="$APP_HOST"
if [[ "$APP_HOST" == '0.0.0.0' || "$APP_HOST" == '::' ]]; then
  HEALTH_HOST='127.0.0.1'
  INGRESS_HOST='<new-lxc-private-ip>'
fi
healthy=0
for _ in $(seq 1 15); do
  if curl -fsS --max-time 2 "http://${HEALTH_HOST}:${APP_PORT}/api/health" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 1
done
if [[ "$healthy" -ne 1 ]]; then
  systemctl status "${APP_NAME}.service" --no-pager || true
  journalctl -u "${APP_NAME}.service" --no-pager -n 50 || true
  die "Health check failed. See the service output above."
fi
log "Health check passed on http://${HEALTH_HOST}:${APP_PORT}/api/health"

# ------------------------------------------------------------------ prune --
mapfile -t releases < <(find "${INSTALL_ROOT}/releases" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)
if [[ ${#releases[@]} -gt $KEEP_RELEASES ]]; then
  prune_count=$(( ${#releases[@]} - KEEP_RELEASES ))
  for old in "${releases[@]:0:$prune_count}"; do
    [[ "$old" == "$(basename "$(readlink -f "${INSTALL_ROOT}/current")")" ]] && continue
    log "Removing old release $old"
    rm -rf "${INSTALL_ROOT}/releases/${old}"
  done
fi

cat <<EOF
[deploy] Done. Release ${RELEASE_ID} is live behind ${APP_NAME}.service.
[deploy] Next steps (manual, see docs/deployment.md):
[deploy]   1. Point the dedicated subdomain's DNS at the existing Cloudflare Tunnel.
[deploy]   2. Add an ingress rule for that hostname to http://${INGRESS_HOST}:${APP_PORT} in cloudflared.
[deploy]   3. Verify in a clean browser session that / redirects to /challenge and
[deploy]      that game assets return 401 before verification and load after it.
EOF
