#!/usr/bin/env bash
# Keep developer paths out of Rust diagnostics embedded in release binaries.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -z ${CARGO_ENCODED_RUSTFLAGS:-} && -n ${RUSTFLAGS:-} ]]; then
  CARGO_ENCODED_RUSTFLAGS=${RUSTFLAGS// /$'\x1f'}
fi
remap() {
  CARGO_ENCODED_RUSTFLAGS="${CARGO_ENCODED_RUSTFLAGS:+$CARGO_ENCODED_RUSTFLAGS$'\x1f'}--remap-path-prefix=$1=$2"
}
remap "$HOME" /build/home
remap "$PWD" /build/agentpocket
remap "${CARGO_HOME:-$HOME/.cargo}" /build/cargo
remap "${RUSTUP_HOME:-$HOME/.rustup}" /build/rustup
export CARGO_ENCODED_RUSTFLAGS
case ${1:-hub} in
  hub) cargo build --release --locked -p agentpocket-hub ;;
  desktop)
    pnpm --dir apps/desktop ui
    cargo build --release --locked -p agentpocket-hub
    cd apps/desktop
    pnpm exec tauri build --config src-tauri/bundle.json --bundles app --no-sign
    sh sign-local.sh
    ;;
  *) echo 'Usage: scripts/build-native.sh [hub|desktop]' >&2; exit 2 ;;
esac
