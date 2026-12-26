# AgentPocket Hub

Hub 在电脑上运行。手机连上它，就能查看、回复这台电脑上已有的会话，包括 Herdr 通过 `hc machine` 管理的远程终端。Herdr 和 Rex 可以共用一个地址和一份令牌。

用 Mac 且喜欢图形界面，可以直接看[桌面端](desktop.md)。已经配过对的用户请先看[更新](#更新)，避免重复建配置。

## 初次安装

先在电脑上打开 Herdr，并在电脑和手机上连接同一个 NetBird 网络。策略需要允许手机访问电脑的 Hub 端口，默认是 TCP 8787。可参考[组网与手机构建](install.md)。

首次安装，从 [Hub 发布页](https://github.com/ryzn0518/agentpocket/releases/latest) 下载并检查 `install.sh`，或使用仓库根目录下的同名脚本。先预检，核对端口和终端来源后，再安装和配对。

```sh
bash install.sh --dry-run
bash install.sh
~/.local/bin/agentpocket-hub pair
```

安装脚本按系统和处理器架构选择程序，下载后核对 `SHA256SUMS`，然后写入 `~/.local/bin`。只想安装命令行工具可用 `bash install.sh --cli-only`。选择安装脚本或源码构建其中一种即可。

## 从源码构建

准备好稳定版 Rust 和系统编译工具，在仓库根目录执行以下命令。

```sh
bash scripts/build-native.sh hub
./target/release/agentpocket-hub install --dry-run
./target/release/agentpocket-hub install
./target/release/agentpocket-hub pair
```

`install` 自动读取当前 NetBird 地址和 Herdr Core 的本机 socket，创建配置并启动服务。macOS 使用 LaunchAgent，Linux 使用 systemd。普通用户用自己的账号安装即可。`pair` 只在交互终端显示二维码和完整连接码，两者都能控制终端，请勿分享。

## 扫码连接

1. 在电脑终端运行 `agentpocket-hub pair`，或在桌面端点「手机配对 → 显示配对码」。如果系统找不到命令，使用安装脚本的用户可运行 `~/.local/bin/agentpocket-hub pair`，从源码构建的用户在仓库根目录运行 `./target/release/agentpocket-hub pair`。
2. 手机首次使用点「扫描电脑二维码」。已有配置时，从「连接配置 → ＋ 添加」进入。
3. 核对地址和端口，点「保存并连接」。不能使用相机时，选「粘贴电脑连接码」，粘贴以 `ccdriver:v1:` 开头的完整一行。

手动填写时，名称可以自定，地址用电脑的 NetBird IPv4 和端口，例如 `http://100.80.10.20:8787`。令牌填该配置的 `access-token` 文件内容。请只在本人设备上查看，输入后清空剪贴板。配置目录如下。

| 平台  | 默认配置目录                                                                |
| ----- | --------------------------------------------------------------------------- |
| macOS | `~/Library/Application Support/CCDriver/host/default/`                      |
| Linux | `~/.config/ccdriver-host/default/`，设置过 `XDG_CONFIG_HOME` 时以该目录为准 |

配对码和配置路径沿用旧格式。显示二维码不会轮换令牌。切换 NetBird 网络后应核对所选配置和实际监听地址。

## Rex IDE 实验支持

先启动 Rex。将本机 Rex CLI 的绝对路径传给 `--rex-bin`。安装时若能发现运行中的 Herdr，两个来源会一起显示。下面是新建配置的例子。

```sh
agentpocket-hub install --profile studio --port 8790 --rex-bin "$(command -v rex)"
agentpocket-hub pair --profile studio
```

Rex 支持终端列表、输出、历史、单行文字和按键。触屏授权卡片、附件和图片预览目前只用于 Herdr。指定特定实例可加 `--rex-socket`。Hub 不会启动 Rex。

## 运行方式

- `status` 显示本机状态。`doctor` 在发现异常时返回失败。`logs` 只显示事件分类。
- `start`、`stop` 和 `restart` 用于系统托管的配置。停止 Hub 会断开手机连接，已有的终端会话由 Herdr 或 Rex 继续管理。
- 没有服务管理器时，先用 `agentpocket-hub init` 创建配置，再用 `agentpocket-hub run` 在前台运行。在另一个终端运行 `pair`。
- 新建时可用 `--socket` 指定 Herdr Core socket 的绝对路径，用 `--port` 更换端口，用 `--bind` 固定本机的 NetBird IPv4。`127.0.0.1` 只适合本机调试。
- `uninstall` 移除选定的托管服务，保留令牌和配置。它不会撤销已复制的凭据。

## macOS 合并旧服务

如果之前为不同 NetBird 网络各装了一个 Hub，可以保留一个后台项。新网络直接在[桌面端](desktop.md#一台-mac-使用多个网络)添加。

下例保留 `studio`，将 `lab` 的网络并入其中。两边都要是自动绑定、网络名称不同的 macOS 托管 Hub，使用相同的 NetBird 客户端和 Herdr / Rex 配置。来源服务只能有一个网络。先停止这两个 Hub，已经停止的跳过。使用同一个新版程序执行以下命令。

```sh
agentpocket-hub update --profile studio
agentpocket-hub merge-network --profile studio --from lab
agentpocket-hub start --profile studio
agentpocket-hub doctor --profile studio
```

合并会移除 `lab` 的登录启动项，将其令牌移入 `studio` 的私有目录。旧服务的配置和停用的启动文件留在 Hub 目录的 `.merged-` 备份中。两个网络都沿用原有的配对名称、端口和令牌。以后只管理 `studio`，包括用 `pair --profile studio` 显示当前网络的配对码。

合并后，系统设置里的旧条目可能还会短暂显示。[苹果的说明](https://developer.apple.com/documentation/servicemanagement/updating-your-app-package-installer-to-use-the-new-service-management-api)提到，macOS 会在系统维护时清理已删除的记录。可以先用 `agentpocket-hub status` 确认当前服务，无需为此重置其他应用的后台权限。

## 更新

先用原管理工具停止要更新的那一份服务。然后运行新编译的程序。以下示例使用 `default`，其他配置应替换成实际名称。

```sh
./target/release/agentpocket-hub update --profile default
./target/release/agentpocket-hub start --profile default
./target/release/agentpocket-hub status --profile default
```

已安装 Hub 时可用 `agentpocket-hub stop --profile default` 停止。首次从旧版迁移时，用原来的管理命令停止旧服务，再执行上面三步。`update` 更新程序和系统服务文件，保留原有令牌、端口和终端配置。它不会自动启动服务。手机保存的地址和令牌都没变时，可直接使用原连接。

[连接问题排查](install.md#故障排查) · [源码和发布](hub-development.md) · [返回首页](../README.zh-CN.md)
