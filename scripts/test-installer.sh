#!/usr/bin/env bash
# Offline, private HOME and no registration with launchd or systemd.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/package-hub.sh
tmp=$(mktemp -d /tmp/ap-inst.XXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/xdg" AGENTPOCKET_RELEASE_DIR="$tmp/release"
unset HC_SOCKET HC_SESSION
mkdir -p "$HOME" "$AGENTPOCKET_RELEASE_DIR"
cp dist/hub/{SHA256SUMS,agentpocket-hub-*} "$AGENTPOCKET_RELEASE_DIR"
cli="$HOME/.local/bin/agentpocket-hub"
args=(--profile test-hub --socket "$tmp/demo.sock" --bind 127.0.0.1)
bash install.sh --dry-run "${args[@]}"
[[ ! -e "$cli" ]]
bash install.sh init "${args[@]}"
"$cli" --version
if bash install.sh init "${args[@]}" 2>/dev/null; then exit 1; fi
bash install.sh --cli-only
printf 'broken' >> "$AGENTPOCKET_RELEASE_DIR"/agentpocket-hub-*
if bash install.sh --cli-only 2>/dev/null; then exit 1; fi
"$cli" --version
cp dist/hub/agentpocket-hub-* "$AGENTPOCKET_RELEASE_DIR"
printf 'existing' > "$cli"
if bash install.sh --cli-only 2>/dev/null; then exit 1; fi
[[ $(cat "$cli") == existing ]]
echo 'Hub installer tests passed'
