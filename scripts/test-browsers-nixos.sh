#!/usr/bin/env bash
# Run the Playwright suite with NixOS Chromium and Playwright Firefox.
# Usage: nix-shell -p nodejs_22 chromium firefox --run './scripts/test-browsers-nixos.sh'
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

for command_name in node npx firefox chromium ldd; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    printf 'Missing %s. Run this script inside: nix-shell -p nodejs_22 chromium firefox\n' "$command_name" >&2
    exit 1
  fi
done

PLAYWRIGHT_FIREFOX_BIN=$(find "$HOME/.cache/ms-playwright" -type f -path '*/firefox/firefox-bin' 2>/dev/null | sort -V | tail -n 1)
if [[ -z "$PLAYWRIGHT_FIREFOX_BIN" ]]; then
  printf 'Playwright Firefox is missing. Run: npx playwright install firefox\n' >&2
  exit 1
fi

SYSTEM_FIREFOX=$(readlink -f "$(command -v firefox)")
FIREFOX_PREFIX=$(cd "$(dirname "$SYSTEM_FIREFOX")/.." && pwd)
FIREFOX_LIBRARY_DIR="$FIREFOX_PREFIX/lib/firefox"
if [[ ! -d "$FIREFOX_LIBRARY_DIR" ]]; then
  printf 'Cannot locate the Nix Firefox library directory: %s\n' "$FIREFOX_LIBRARY_DIR" >&2
  exit 1
fi

# Playwright's Firefox build needs the Nix GTK/GLib/X11 dependency closure.
# Inspect the executable and every shared object, following Nix symlinks.
mapfile -t FIREFOX_OBJECTS < <(find -L "$FIREFOX_LIBRARY_DIR" -maxdepth 1 \( -type f -o -type l \) \( -name 'firefox-bin' -o -name '*.so' \) | sort -u)
mapfile -t DERIVED_LIBRARY_DIRS < <(
  for object in "$SYSTEM_FIREFOX" "${FIREFOX_OBJECTS[@]}"; do
    ldd "$object" 2>/dev/null || true
  done | awk '/=> \// { print $3 } /^\// { print $1 }' | xargs -r -n 1 dirname | sort -u
)

if [[ ${#DERIVED_LIBRARY_DIRS[@]} -eq 0 ]]; then
  printf 'Could not derive Firefox library paths with ldd.\n' >&2
  exit 1
fi

TEMP_DIR=$(mktemp -d)
trap 'rm -rf "$TEMP_DIR"' EXIT
FIREFOX_WRAPPER="$TEMP_DIR/firefox-playwright"
LIBRARY_PATH=$(IFS=:; printf '%s' "${DERIVED_LIBRARY_DIRS[*]}")
cat >"$FIREFOX_WRAPPER" <<EOF
#!/usr/bin/env bash
export LD_LIBRARY_PATH='$LIBRARY_PATH'\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}
exec -a "\$0" '$PLAYWRIGHT_FIREFOX_BIN' "\$@"
EOF
chmod +x "$FIREFOX_WRAPPER"

CHROMIUM_EXECUTABLE_PATH=$(command -v chromium)
export CHROMIUM_EXECUTABLE_PATH
export FIREFOX_EXECUTABLE_PATH="$FIREFOX_WRAPPER"
export PLAYWRIGHT_FIREFOX=1

npx playwright test --project=chromium --project=firefox "$@"
