#!/usr/bin/env bash
#
# rollback.sh — roll Beasts & Banners back to a previous release on the LXC
# and restart the systemd service. Run INSIDE the target LXC as root:
#
#   sudo bash scripts/rollback.sh --list
#   sudo bash scripts/rollback.sh                 # previous release
#   sudo bash scripts/rollback.sh <release-id>    # specific release
#
# Releases are directories under /opt/beasts-and-banners/releases named
# <timestamp>-<tarball-base>; the active one is the `current` symlink.
# Secrets and configuration are untouched: /etc/beasts-and-banners/env is
# shared by all releases. Sessions are in-memory, so a restart signs every
# browser out and players simply verify again.

set -euo pipefail

APP_NAME="${APP_NAME:-beasts-and-banners}"
INSTALL_ROOT="${INSTALL_ROOT:-/opt/${APP_NAME}}"
ENV_FILE="${ENV_FILE:-/etc/${APP_NAME}/env}"
RELEASES_DIR="${INSTALL_ROOT}/releases"
CURRENT_LINK="${INSTALL_ROOT}/current"

log() { printf '[rollback] %s\n' "$*"; }
die() { printf '[rollback] ERROR: %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run as root inside the target LXC."
[[ -d "$RELEASES_DIR" ]] || die "No releases found in $RELEASES_DIR. Deploy first with scripts/deploy.sh."

mapfile -t releases < <(find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)
[[ ${#releases[@]} -gt 0 ]] || die "No releases found in $RELEASES_DIR."

if [[ "${1:-}" == "--list" ]]; then
  current="$(basename "$(readlink -f "$CURRENT_LINK")" 2>/dev/null || true)"
  for release in "${releases[@]}"; do
    marker="  "
    [[ "$release" == "$current" ]] && marker="* "
    printf '%s%s\n' "$marker" "$release"
  done
  exit 0
fi

current="$(basename "$(readlink -f "$CURRENT_LINK")" 2>/dev/null || true)"
[[ -n "$current" ]] || die "Cannot determine the active release (missing $CURRENT_LINK symlink)."

if [[ $# -ge 1 ]]; then
  TARGET="$1"
  [[ -d "${RELEASES_DIR}/${TARGET}" ]] || die "Unknown release: $TARGET (use --list)."
else
  TARGET=""
  for (( i=${#releases[@]}-1; i>=0; i-- )); do
    if [[ "${releases[$i]}" == "$current" ]]; then
      [[ $i -gt 0 ]] && TARGET="${releases[$((i-1))]}"
      break
    fi
  done
  [[ -n "$TARGET" ]] || die "Already on the oldest release (${current}); nothing to roll back to."
fi

[[ "$TARGET" != "$current" ]] || die "Release $TARGET is already active."

log "Rolling back from $current to $TARGET"
ln -sfn "${RELEASES_DIR}/${TARGET}" "$CURRENT_LINK"
systemctl restart "${APP_NAME}.service"

APP_PORT="$(grep -E '^PORT=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2)"
APP_HOST="$(grep -E '^HOST=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2)"
APP_PORT="${APP_PORT:-3000}"
APP_HOST="${APP_HOST:-127.0.0.1}"
HEALTH_HOST="$APP_HOST"
if [[ "$APP_HOST" == '0.0.0.0' || "$APP_HOST" == '::' ]]; then
  HEALTH_HOST='127.0.0.1'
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
  die "Health check failed after rollback. See the service output above."
fi

log "Rollback complete: ${APP_NAME}.service now runs $TARGET (healthy)."
