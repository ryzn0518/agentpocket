# AgentPocket Hub 桌面应用

Mac 上打开 **AgentPocket Hub**，手机上打开 **AgentPocket**。桌面应用可以查看 Hub 服务状态、待处理会话数和最近的客户端连接，也可以从菜单栏打开配对、诊断和日志。退出管理界面后，后台服务继续运行。

[从源码构建](#从源码构建) · [手机配对](#用手机重新配对) · [排查离线](#手机仍然离线时怎么看)

![AgentPocket Hub 的运行概览，使用示例配置和会话计数](assets/desktop-overview.png)

## 打开或下载 NetBird

左下角的按钮始终可用，包括还没有 Hub 配置的时候。

- **打开 NetBird** 会启动本机的图形客户端。到屏幕右上角的菜单栏查看 NetBird，登录或连接自己使用的网络。
- **下载 NetBird** 会在浏览器里打开 [NetBird 官方 macOS 安装指南](https://docs.netbird.io/get-started/install/macos)。按 Mac 的芯片类型选择安装包，安装后切回 AgentPocket Hub，按钮会自动更新。

这两个入口只负责打开应用或网页。Hub 不会代替你登录、自动切换网络或修改访问策略。只安装了命令行工具时仍可使用 Hub，下载按钮指向图形客户端。

## 用手机重新配对

1. 在 Mac 上选中当前网络对应的 Hub 配置。看到「运行正常」即可配对。已有的 Hub 沿用原地址和令牌时，手机里原来的连接仍然有效。
2. 点「手机配对」→「显示配对码」。二维码含访问凭据，切出窗口或 60 秒后自动隐藏。重新显示不会更换令牌，也不会撤销之前的授权。
3. 手机首次连接点「扫描电脑二维码」。已有配置时，点工作台顶部的连接名称，选「连接配置 → ＋ 添加 → 扫描二维码」。核对地址后点「保存并连接」。名称和地址都匹配时，会更新已保存的连接。

首次使用时，先连接 NetBird 并启动默认 Herdr Core，点「新建」并确认，再点「启动」。桌面端会从 TCP `8787` 到 `8887` 中选择一个可用端口，并生成独立令牌。只需对目标设备放行概览中显示的实际端口。

「停止」只对本次登录生效。下次登录时，macOS 会通过 LaunchAgent 自动启动 Hub。要取消自动启动，可用 `agentpocket-hub uninstall --profile 名称` 移除系统服务，保留配置和令牌文件。

## 更新本机 Hub

换了新版 Mac 应用后，原来的后台服务会继续运行。打开「运行概览」，左下角显示当前配置的服务版本。如果应用自带的版本更新，概览会显示两个版本号。

1. 选中要更新的配置，点「停止」。手机会暂时断开，电脑里的 Herdr 和 Rex 会话继续运行。
2. 点「更新服务」，核对配置名和版本号，再点「确认更新」。更新使用 Mac 应用内的程序，保留端口、令牌和终端配置。
3. 点「启动」。看到「运行正常」后回到手机刷新。地址和令牌没有变化时，无需再次扫码。

桌面端只更新自己管理的 Rust 服务。旧版配置和手动启动的进程见[命令行更新说明](hub.md#更新)。

## 手机仍然离线时怎么看

| 桌面端显示                | 含义                                                                              |
| ------------------------- | --------------------------------------------------------------------------------- |
| 运行正常                  | 本机已核对 Hub 进程、监听地址、凭据和终端服务。手机到电脑的连接仍需在手机上验证。 |
| 近 1 分钟有客户端通过认证 | Hub 收到过携带有效令牌的请求。多台设备共用令牌时，无法区分具体是哪台设备。        |
| 近 1 分钟暂无客户端请求   | 在手机刷新一次工作台，核对两端的 NetBird 网络、访问策略及保存的地址。             |
| 待升级                    | 当前配置还没有启用 Hub 的本机状态接口。                                           |

桌面端通过当前用户专用的 Unix socket 读取统计，不要求 Mac 能经由 NetBird 访问自己的地址。状态接口只返回运行信息和会话计数，不返回访问令牌、项目名或终端内容。日志页只显示事件分类。

## 实现范围

`apps/desktop` 是 Tauri 2 和 React 构建的 Mac 应用。安装包包含与命令行相同的 `agentpocket-hub`。配置管理和终端服务共用 `crates/hub` 的 Rust 代码。日常运行不需要 Node.js。

Herdr 支持远程会话、图片、附件和部分授权及菜单点选。Hub 定期读取当前终端，首帧发送完整画面，之后按变化情况发送增量或完整画面。未识别的提示仍可通过原始终端按键操作。Rex 的接入与功能范围见 [Hub 指南](hub.md#rex-ide-实验支持)。

## 从源码构建

在仓库根目录执行。桌面端需要 macOS、Xcode 命令行工具、稳定版 Rust、Node.js 24 和 pnpm。

```sh
pnpm install --frozen-lockfile
pnpm desktop:build
open "target/release/bundle/macos/AgentPocket Hub.app"
```

构建脚本使用本机临时签名，不含分发证书。只构建独立 Hub 时，只需要 Rust 工具链和系统编译工具。

```sh
bash scripts/build-native.sh hub
target/release/agentpocket-hub --version
```

独立进程使用 `agentpocket-hub serve --config <config.json>`。配置和令牌文件须归运行用户所有，权限设为 `0600`。桌面端管理的配置使用 `desktopStatus: true`，要求令牌所在目录权限为 `0700`，本机状态接口位于该目录的 `.ap.sock`。自动模式会核对 NetBird 配置和本机地址，地址失效时退出，由 LaunchAgent 尝试重新启动。手动模式支持本机回环地址或本机的 `100.64.0.0/10` 地址。

在 Mac 上执行以下回归测试。最后一项使用手机端的请求和解码代码、临时端口和模拟 Herdr 服务。

```sh
cargo test --workspace --locked --release
node --experimental-transform-types protocol/mobile.mjs "target/release/bundle/macos/AgentPocket Hub.app/Contents/Resources/agentpocket-hub"
```
