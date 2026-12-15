# 电脑端维护与特殊部署

用户安装入口见[电脑端安装](host.md)。本文供维护者、开发者和特殊部署使用。

## 构建和正式发布

```sh
node install.mjs build
```

源码入口缺少锁定版本的 esbuild、effect、qrcode 时，在临时目录使用 npm 准备这三项依赖，构建后清理。不会安装手机项目依赖或改动依赖清单。已准备完整项目依赖的开发环境也可使用 `pnpm host:build`。

生成以下文件：

- `dist/ccdriver-host-<版本>.tar.gz`：版本化归档。
- `dist/ccdriver-host.tar.gz`：用户安装器下载的稳定资产名。
- `dist/install.sh`：一键安装脚本。
- `dist/SHA256SUMS`：归档和安装脚本的 SHA-256 校验信息。

`.github/workflows/host-release.yml` 在 `host-v<package.json version>` 标签推送时运行。先在 Linux、macOS 上完成类型、测试、格式和脚本检查，再构建并将稳定名称的三个资产发布到 GitHub Releases，标记为 latest。也可手动运行工作流，选择已存在且与 package.json 版本匹配的标签。发布使用仓库内置的 GitHub Actions token，不需要额外的发布服务。

每次正式发布后，验证以下下载请求、归档校验和安装入口均成功：

```sh
curl -fIL https://github.com/ryzn0518/agentpocket/releases/latest/download/install.sh
curl -fIL https://github.com/ryzn0518/agentpocket/releases/latest/download/ccdriver-host.tar.gz
curl -fIL https://github.com/ryzn0518/agentpocket/releases/latest/download/SHA256SUMS
```

仅推送 `main` 不会更新安装包。发布前更新 `package.json` 中的版本号，再推送对应标签。发布后从公开下载地址获取三个文件，运行 `shasum -a 256 -c SHA256SUMS` 校验。

## 自动检测与显式覆盖

```sh
node install.mjs setup --dry-run
```

只读检测当前 NetBird 网络、Herdr Core、Rex 和旧连接，不注册系统服务、不写令牌、不打印令牌。默认后台入口是 `node install.mjs`，会安装或更新并启动当前网络的服务。

确实需要覆盖检测结果时：

```sh
node install.mjs setup --profile work --bind 100.80.10.20 --port 8787 \
  --socket /absolute/path/to/herdr-core.sock \
  --token-file /absolute/path/to/existing-access-token
```

同一配置下，`--socket` 指向 Herdr Core，`--rex-bin` 和 `--rex-socket` 分别指向 Rex CLI 和 Rex 服务的本机绝对路径。使用 `setup` 可自动发现正在运行的服务。使用 `init` 或 `install` 手动配置双后端时，同时传入 `--socket` 和 `--rex-bin`。已有 Herdr 服务也可以通过 `update --profile work --rex-bin "$(command -v rex)"` 加入 Rex，沿用原先的手机令牌和 HTTP 端口。

显式 `--bind` 使用固定地址模式；自动模式会在启动及运行中检查 NetBird 地址和配置，地址变化或网络断开时退出，由系统服务重启并重新检测。记录的 NetBird 配置名称必须匹配，避免旧连接跨网络监听。已手动固定地址的配置不会在默认更新时被悄悄改为自动模式。

旧令牌只在当前目录、用户 `.ccdriver` 和常见源码目录下按当前连接名查找，不递归扫描用户文件。非标准源码位置可在执行前设置 `CCDRIVER_SOURCE_DIR`，或显式传入旧令牌路径。检测到多份内容不同的令牌时必须选择；不会打印令牌内容。

已有安装的令牌始终沿用；`update` 不接受 `--token-file`。迁移前台网关不会杀进程；默认端口占用时使用空闲端口。希望保持原地址时，维护者先正常停止那一个旧网关，再执行 setup；不要停止 Herdr 或其他网络网关。

## 安装包与源码入口

独立包解压后可执行 `node install.mjs` 或 `node ccdriver-host.mjs`。包内依赖已经打包，不使用 npm/pnpm。源码目录的 `node install.mjs` 会按需构建独立产物，已安装的后台进程运行自己的副本，不依赖源码目录或开发终端。

安装器默认从本项目 GitHub Releases 获取资产。企业分发可设置 `CCDRIVER_RELEASE_URL` 为同时托管三个稳定文件名的 HTTPS 目录；可通过 `CCDRIVER_NODE` 指定已有 Node 24+ 的绝对路径。默认缺少 Node 时从 Node 官方下载对应平台的 Node 24，按官方 SHA-256 校验后存入 AgentPocket 私有运行时目录，不修改系统 Node、shell 配置或其他应用。

## 已有服务管理

```sh
~/.local/bin/ccdriver-host status --profile work
~/.local/bin/ccdriver-host pair --profile work
~/.local/bin/ccdriver-host logs --follow --profile work
~/.local/bin/ccdriver-host stop --profile work
~/.local/bin/ccdriver-host start --profile work
```

`pair` 显式显示含令牌的连接码。`connection` 只显示地址和令牌文件路径。安装程序仅在交互式终端自动显示连接码。

从新版源码或解压包更新，且保持原先停止状态：

```sh
node install.mjs update --profile work
```

更换 Node 版本时可追加 `--node /absolute/path/to/node`；旧程序保留在 `releases` 下。后台服务使用 Node 绝对路径，不依赖用户登录 shell 的 fnm/pnpm 设置。

## 没有用户服务管理器

```sh
node install.mjs init --profile server --bind 100.80.10.20
~/.local/bin/ccdriver-host run --profile server
```

由主机原有的进程管理工具托管前台命令。`init` 不注册系统服务，此类配置的 `update` 只更新保存的程序路径，需重启外部托管进程。转换为用户后台服务可使用 `node install.mjs install --profile server`。

macOS 使用登录用户的 LaunchAgent；Linux 普通用户使用 systemd --user，root 使用 /etc/systemd/system 下的系统服务，随 multi-user.target 启动。不调用 sudo，也不自动启用普通用户的 lingering。配置和程序存放位置、原有令牌与 bundle ID 均保持兼容。Mac 日志由 logs 读取私有目录中的日志文件，Linux 日志进入用户 journal。

后台管理方式参见 [Apple LaunchAgent 说明](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)和 [systemd 服务说明](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)。
