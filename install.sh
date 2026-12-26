#!/usr/bin/env bash
# Install the native AgentPocket Hub for this user. No Node or Rust required.
set -euo pipefail
umask 077
fail() { printf 'AgentPocket Hub · %s\n' "$*" >&2; exit 1; }

case ${1:-} in
  -h|--help|help)
    printf '%s\n' 'bash install.sh [install|init|update|--cli-only] [options]' \
      '默认检测 NetBird 和 Herdr，安装并启动 Hub。使用 --dry-run 仅检查。' \
      'init 仅准备前台配置，update 更新已停止的配置，--cli-only 只安装命令。' \
      '常用选项有 --profile、--socket、--bind、--port 和 --rex-bin。'
    exit 0 ;;
  --cli-only) [[ $# -eq 1 ]] || fail '--cli-only 不接受其他参数' ;;
  install|init|update|setup) ;;
  ''|-*) set -- install "$@" ;;
  *) fail '请运行 bash install.sh --help 查看用法' ;;
esac

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail '仅支持 macOS 和 Linux' ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=x64 ;;
  *) fail '仅支持 arm64 与 x86_64' ;;
esac
if command -v sha256sum >/dev/null; then
  checksum() { sha256sum <"$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null; then
  checksum() { shasum -a 256 <"$1" | awk '{print $1}'; }
else
  fail '需要 sha256sum 或 shasum'
fi

asset="agentpocket-hub-$os-$arch"
base=${AGENTPOCKET_RELEASE_URL:-https://github.com/ryzn0518/agentpocket/releases/latest/download}
download() {
  if [[ -n ${AGENTPOCKET_RELEASE_DIR:-} ]]; then
    [[ $AGENTPOCKET_RELEASE_DIR == /* ]] || fail '离线安装包目录需要绝对路径'
    cp "$AGENTPOCKET_RELEASE_DIR/$1" "$2"
  else
    [[ $base == https://* && $base != *'?'* && $base != *'#'* ]] || fail '下载地址必须使用 HTTPS'
    curl --fail --location --silent --show-error --retry 2 --connect-timeout 10 \
      --max-time 180 --proto '=https' --tlsv1.2 "${base%/}/$1" --output "$2" ||
      fail "无法下载 $1，请确认已发布适合本机的 Hub 版本"
  fi
}

tmp=$(mktemp -d "${TMPDIR:-/tmp}/agentpocket-hub.XXXXXXXX")
stage=''
cleanup() {
  if [[ -n $stage ]]; then rm -f "$stage"; fi
  rm -f "$tmp/SHA256SUMS" "$tmp/$asset"
  rmdir "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
download SHA256SUMS "$tmp/SHA256SUMS"
expected=$(awk -v name="$asset" 'NF == 2 && ($2 == name || $2 == "*" name) {print tolower($1)}' "$tmp/SHA256SUMS")
[[ $expected =~ ^[a-f0-9]{64}$ ]] || fail "缺少唯一的校验值 $asset"
download "$asset" "$tmp/$asset"
[[ $(checksum "$tmp/$asset") == "$expected" ]] || fail '校验失败，未安装'
chmod 700 "$tmp/$asset"

for arg in "$@"; do
  if [[ $arg == --dry-run ]]; then
    "$tmp/$asset" "$@"
    exit 0
  fi
done
bin="$HOME/.local/bin"
dest="$bin/agentpocket-hub"
receipt="$bin/.agentpocket-hub.sha256"
mkdir -p "$bin"
[[ ! -L $dest && ! -L $receipt ]] || fail '安装位置存在符号链接，请检查'
if [[ -e $dest ]]; then
  [[ -f $dest ]] || fail '安装位置已被占用'
  old=$(checksum "$dest")
  [[ $old == "$expected" || (-f $receipt && $old == "$(cat "$receipt")") ]] ||
    fail '同名文件不属于此安装器，已保留原文件'
fi
[[ ! -e $receipt || -f $receipt ]] || fail '无法保存安装记录'
stage=$(mktemp "$bin/.hub.XXXXXXXX")
cp "$tmp/$asset" "$stage"
chmod 700 "$stage"
mv -f "$stage" "$dest"
stage=$(mktemp "$bin/.hub-receipt.XXXXXXXX")
printf '%s\n' "$expected" > "$stage"
mv -f "$stage" "$receipt"
stage=''
case ":$PATH:" in
  *":$bin:"*) ;;
  *) printf '%s\n' '请将 ~/.local/bin 加入 PATH，也可直接使用 ~/.local/bin/agentpocket-hub' ;;
esac
if [[ $1 == --cli-only ]]; then
  "$dest" --version
else
  "$dest" "$@"
fi
