#!/usr/bin/env bash
# Assemble one native release locally. CI combines the four binary assets.
set -euo pipefail
cd "$(dirname "$0")/.."
case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) exit 2 ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=x64 ;;
  *) exit 2 ;;
esac
bash scripts/build-native.sh hub
asset="agentpocket-hub-$os-$arch"
mkdir -p dist/hub
cp target/release/agentpocket-hub "dist/hub/$asset"
cp install.sh LICENSE dist/hub/
(
  cd dist/hub
  if command -v sha256sum >/dev/null; then
    sha256sum "$asset" install.sh LICENSE > SHA256SUMS
  else
    shasum -a 256 "$asset" install.sh LICENSE > SHA256SUMS
  fi
)
printf '%s\n' "dist/hub/$asset"
