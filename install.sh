#!/usr/bin/env bash
# AgentPocket user installer. This file is also uploaded as a release asset.
set -euo pipefail
umask 077

fail() { printf 'AgentPocket：%s\n' "$*" >&2; exit 1; }
if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  printf '%s\n' 'AgentPocket 一键安装：自动下载程序、准备 Node、检测 NetBird 和终端服务、注册后台服务。' \
    '重复运行同一命令可更新。可选：bash install.sh setup --dry-run（仅检测）。' \
    '特殊部署可在命令后添加 --bind、--socket、--port、--profile。'
  exit 0
fi
command -v curl >/dev/null || fail '系统缺少 curl，请先安装 curl。'
command -v tar >/dev/null || fail '系统缺少 tar，请先安装 tar。'
if command -v sha256sum >/dev/null; then
  checksum() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null; then
  checksum() { shasum -a 256 "$1" | awk '{print $1}'; }
else
  fail '系统缺少 SHA-256 校验工具（sha256sum 或 shasum）。'
fi

release_url=${CCDRIVER_RELEASE_URL:-https://github.com/ryzn0518/agentpocket/releases/latest/download}
[[ $release_url == https://* && $release_url != *'?'* && $release_url != *'#'* ]] || fail '下载地址必须使用 HTTPS。'
temporary=$(mktemp -d "${TMPDIR:-/tmp}/ccdriver-install.XXXXXX")
runtime_lock=''
cleanup() { rm -rf "$temporary"; if [[ -n $runtime_lock ]]; then rmdir "$runtime_lock" 2>/dev/null || true; fi; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
download() { curl --fail --location --silent --show-error --retry 2 --connect-timeout 10 --max-time 180 --proto '=https' --tlsv1.2 "$1" --output "$2"; }
verify() {
  local file=$1 manifest=$2 name=$3 expected actual
  expected=$(awk -v name="$name" '$2 == name || $2 == "*" name {print $1}' "$manifest")
  [[ $expected =~ ^[a-fA-F0-9]{64}$ ]] || fail "安装包校验信息缺失或不完整：$name"
  actual=$(checksum "$file")
  [[ $actual == "$expected" ]] || fail "下载校验失败：${name}。尚未安装，请重试。"
}

printf '%s\n' '正在下载 AgentPocket…'
download "${release_url%/}/SHA256SUMS" "$temporary/SHA256SUMS" || fail '没有找到可用的正式安装包，请稍后重试或联系维护者。'
download "${release_url%/}/ccdriver-host.tar.gz" "$temporary/ccdriver-host.tar.gz" || fail '下载未完成，请检查网络后重试。'
verify "$temporary/ccdriver-host.tar.gz" "$temporary/SHA256SUMS" ccdriver-host.tar.gz
tar -tzf "$temporary/ccdriver-host.tar.gz" | while IFS= read -r file; do
  case "$file" in
    ccdriver-host|ccdriver-host.mjs|install.mjs|README.md|README.zh-CN.md|host-development.md|LICENSE|LICENSE-effect|LICENSE-qrcode|THIRD_PARTY_NOTICES.txt) ;;
    *) fail '安装包内容不符合预期，尚未安装。' ;;
  esac
done
mkdir "$temporary/package"
tar -xzf "$temporary/ccdriver-host.tar.gz" -C "$temporary/package"
[[ -f $temporary/package/ccdriver-host.mjs && -f $temporary/package/install.mjs ]] || fail '安装包不完整。'

compatible_node() {
  local version
  [[ -x $1 ]] || return 1
  version=$("$1" --version 2>/dev/null) || return 1
  [[ $version =~ ^v([0-9]+)\. ]] && [[ ${BASH_REMATCH[1]} -ge 24 ]]
}
platform=$(uname -s)
case "$platform" in
  Darwin) node_os=darwin; runtime_root="$HOME/Library/Application Support/CCDriver/runtime" ;;
  Linux) node_os=linux; runtime_root="${XDG_DATA_HOME:-$HOME/.local/share}/ccdriver-host/runtime" ;;
  *) fail '目前支持 macOS 和 Linux。' ;;
esac
node_path=${CCDRIVER_NODE:-}
if [[ -n $node_path ]]; then
  compatible_node "$node_path" || fail '指定的 CCDRIVER_NODE 不是可运行的 Node.js 24+。'
elif command -v node >/dev/null && compatible_node "$(command -v node)"; then
  node_path=$(command -v node)
else
  for candidate in "$runtime_root"/node-v24.*/bin/node; do
    if compatible_node "$candidate"; then node_path=$candidate; break; fi
  done
fi
if [[ -z $node_path ]]; then
  [[ $node_os != linux || ! -f /etc/alpine-release ]] || fail 'Alpine 请先准备 Node.js 24+ 后重新运行；自动运行时支持 glibc Linux 和 macOS。'
  case "$(uname -m)" in
    arm64|aarch64) node_arch=arm64 ;;
    x86_64|amd64) node_arch=x64 ;;
    *) fail '自动安装运行时目前支持 arm64 和 x64。' ;;
  esac
  printf '%s\n' '正在准备运行环境（仅安装到 AgentPocket 私有目录，不修改系统 Node）…'
  download https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt "$temporary/node-SHASUMS256.txt" || fail '无法获取 Node 运行环境，请检查网络。'
  node_file=$(awk -v suffix="-$node_os-$node_arch.tar.gz" '$2 ~ /^node-v24\.[0-9]+\.[0-9]+-/ && substr($2,length($2)-length(suffix)+1)==suffix {print $2}' "$temporary/node-SHASUMS256.txt")
  [[ $node_file =~ ^node-(v24\.[0-9]+\.[0-9]+)-(darwin|linux)-(arm64|x64)\.tar\.gz$ ]] || fail '没有找到适用于此电脑的 Node 运行环境。'
  node_version=${BASH_REMATCH[1]}
  download "https://nodejs.org/dist/$node_version/$node_file" "$temporary/node.tar.gz" || fail 'Node 运行环境下载未完成。'
  verify "$temporary/node.tar.gz" "$temporary/node-SHASUMS256.txt" "$node_file"
  mkdir -p "$runtime_root"
  mkdir "$runtime_root/install.lock" 2>/dev/null || fail '另一项运行环境安装尚未结束，请稍后重试。'
  runtime_lock="$runtime_root/install.lock"
  node_directory=${node_file%.tar.gz}
  mkdir "$temporary/node"
  tar -xzf "$temporary/node.tar.gz" -C "$temporary/node"
  compatible_node "$temporary/node/$node_directory/bin/node" || fail 'Node 运行环境无法在此系统运行，尚未安装网关。'
  if [[ ! -e $runtime_root/$node_directory ]]; then mv "$temporary/node/$node_directory" "$runtime_root/$node_directory"; fi
  node_path="$runtime_root/$node_directory/bin/node"
fi

# curl | bash consumes stdin; a terminal is used only for genuinely ambiguous choices.
# Preserve the caller's working directory for safe discovery of legacy credentials.
if ( : </dev/tty ) 2>/dev/null; then
  "$node_path" "$temporary/package/install.mjs" "$@" </dev/tty
else
  "$node_path" "$temporary/package/install.mjs" "$@" </dev/null
fi
