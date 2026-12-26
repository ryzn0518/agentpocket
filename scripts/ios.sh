#!/usr/bin/env bash
# Build and install the standalone iPhone app using the existing Xcode signing setup.
set -euo pipefail

fail() { printf 'AgentPocket：%s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'HELP'
AgentPocket iPhone 本地安装

用法：bash scripts/ios.sh [--device <iPhone 名称或 UDID>]

默认流程：检查工具 → 安装锁定依赖 → 生成 iOS 工程 → 编译 Release → 安装到 iPhone。
不指定 --device 时，从 Expo 的设备列表选择之前关联的 iPhone。
请连接并解锁手机，使用原来的 Apple 签名团队；安装后无需 Metro。

需要 macOS、完整 Xcode、CocoaPods、Node.js 24+ 和 pnpm 10.12.1（可通过 Corepack 使用）。
当前 Node 不满足要求时，会尝试切换到 fnm 中已经安装的 Node 24。
HELP
}

device=''
while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --device)
      [[ $# -ge 2 && -n $2 && $2 != -* ]] || fail '--device 后需要填写 iPhone 名称或 UDID。'
      [[ $2 != generic ]] || fail '请选择实际 iPhone 的名称或 UDID。'
      device=$2
      shift 2
      ;;
    *) fail "未知参数：$1。使用 --help 查看用法。" ;;
  esac
done

[[ $(uname -s) == Darwin ]] || fail 'iPhone 本地编译和安装需要在 Mac 上运行。'
script_directory=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
project_directory=$(CDPATH= cd -- "$script_directory/.." && pwd)
cd "$project_directory"

node_ready() {
  command -v node >/dev/null && [[ $(node -p 'Number(process.versions.node.split(".")[0]) >= 24' 2>/dev/null) == true ]]
}
if ! node_ready && command -v fnm >/dev/null; then
  printf '%s\n' '正在切换到 fnm 中已有的 Node.js 24…'
  eval "$(fnm env --shell bash)"
  fnm use 24 || fail '请先运行 fnm install 24，再重新运行本脚本。'
fi
node_ready || fail '需要 Node.js 24+；使用 fnm 时可先运行 fnm install 24 和 fnm use 24。'

command -v xcodebuild >/dev/null && xcodebuild -version >/dev/null 2>&1 || fail '需要完整 Xcode，并将 xcode-select 指向它；请先在 Xcode 中完成首次启动设置。'
command -v pod >/dev/null && pod --version >/dev/null 2>&1 || fail '需要可用的 CocoaPods，请先安装并确认 pod --version 成功。'

if command -v corepack >/dev/null; then
  package_manager=(corepack pnpm)
elif command -v pnpm >/dev/null; then
  package_manager=(pnpm)
else
  fail '请先准备 Corepack，或运行 npm install --global pnpm@10.12.1。'
fi
expected_pnpm=$(node -p 'JSON.parse(require("fs").readFileSync("package.json", "utf8")).packageManager.split("@")[1]')
actual_pnpm=$("${package_manager[@]}" --version)
[[ $actual_pnpm == "$expected_pnpm" ]] || fail "需要 pnpm ${expected_pnpm}，当前为 ${actual_pnpm}。请使用 Corepack 或安装项目指定版本。"

export EXPO_USE_PRECOMPILED_MODULES=0
printf '%s\n' '正在安装手机项目依赖…'
"${package_manager[@]}" install --frozen-lockfile
printf '%s\n' '正在生成 iOS 工程并安装原生依赖…'
"${package_manager[@]}" ios:generate

# Xcode must use the selected Node even when its saved path points to an old fnm installation.
# Keep any other local Xcode environment settings intact; this file is gitignored.
node --input-type=module <<'NODE'
import * as fs from 'node:fs/promises';
const file = 'apps/mobile/ios/.xcode.env.local';
const previous = await fs.readFile(file, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '';
  throw error;
});
const assignment = "export NODE_BINARY='" + process.execPath.replace(/'/g, "'\\''") + "'";
const pattern = /^(?:export\s+)?NODE_BINARY=.*$/gm;
const next = pattern.test(previous)
  ? previous.replace(pattern, () => assignment)
  : previous + (previous && !previous.endsWith('\n') ? '\n' : '') + assignment + '\n';
await fs.writeFile(file, next, { mode: 0o600 });
NODE

device_arguments=(--device)
if [[ -n $device ]]; then device_arguments=(--device "$device"); fi
printf '%s\n' '正在编译 Release 并安装到 iPhone；设备和签名团队请选择之前使用的那一项…'
"${package_manager[@]}" --dir apps/mobile exec expo run:ios "${device_arguments[@]}" --configuration Release --no-bundler
printf '%s\n' 'AgentPocket 已安装到所选 iPhone。现在可以断开数据线，通过 NetBird 使用。'
