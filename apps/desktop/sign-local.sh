#!/bin/sh
set -eu
app="../../target/release/bundle/macos/AgentPocket Hub.app"
codesign --force --sign - "$app/Contents/Resources/agentpocket-hub"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
