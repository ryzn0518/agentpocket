<p align="center">
  <img src="apps/desktop/src-tauri/icons/icon.png" width="112" alt="AgentPocket 图标" />
</p>

# AgentPocket

**在手机和 Mac 上，接着用同一个 Claude Code 或 Codex 会话。**

出门前让 Codex 跑测试，路上想起来还要测一下夜间模式。打开 AgentPocket，找到刚才的终端，补一句就行。另一台服务器上的 Claude Code 要你确认命令，也可以在这里处理。

手机通过 NetBird 连到你自己的 **AgentPocket Hub**。配对一次，就能操作这台主机上 Herdr 已接入的本机和远程会话。也可以接入 Rex。

回到 Mac，打开 Hub 的[会话工作台](docs/desktop.md#会话工作台)。按 `⌥↓` 跳到下一个等你处理的窗口，查看命令、同意一次或拒绝。要补一句话，按 `⌘↩` 发送。

Claude Code 和 Codex 自己维护对话上下文，Herdr 管理终端。手机断网后，只要电脑上的原会话仍在，重新连接就能继续操作。AgentPocket 不会重建已结束的会话。

[第一次连接](#第一次连接) · [Mac 桌面端](docs/desktop.md) · [接入 Rex](docs/hub.md#rex-ide-实验支持) · [升级旧版](docs/hub.md#更新) · [English](README.md)

<p align="center">
  <img src="docs/assets/agentpocket-sketch.jpg" width="640" alt="手机工作台列出 Claude Code 和 Codex 会话，打开 Codex 后追加夜间模式测试。" />
  <br />
  <em>手机和电脑操作的是同一个终端。图中为示例会话。</em>
</p>

## 第一次连接

先在 Mac 或 Linux 服务器上打开 [Herdr](https://herdr.dev/download/)。手机和这台主机加入同一个 NetBird 网络，允许手机访问主机的 Hub 端口，默认是 TCP `8787`。已有网络可以直接用，[按需检查访问策略](docs/install.md#推荐的最小策略)。

**手机 App 需要自己构建。** iOS 用自己的签名安装或导出 IPA，Android 自行构建 APK。以下命令从仓库根目录执行。Hub 和手机 App 都已安装时，可以直接[扫码连接](#3-扫码并验证)。

### 1. 在电脑上启动 Hub

**Mac 桌面应用 AgentPocket Hub** 集成了会话工作台、连接诊断、后台服务管理和手机配对。准备好 Xcode 命令行工具、稳定版 Rust、Node.js 24+ 和 pnpm 10.12.1 后，执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm desktop:build
open "target/release/bundle/macos/AgentPocket Hub.app"
```

左下角的按钮能打开 NetBird，未安装时会打开[官方下载指南](https://docs.netbird.io/get-started/install/macos)。首次使用点「新建」并确认，再点「启动」。桌面端会自动选择空闲端口，请按实际端口配置 NetBird 策略。

Mac 上[一个 Hub 就能管理多个 NetBird 网络](docs/desktop.md#一台-mac-使用多个网络)。在 NetBird 切换网络后，回到 Hub 点「添加」。每个网络单独配对一次，以后 Hub 会自动跟随当前网络。

看到「运行正常」后，点「手机配对 → 显示配对码」。退出桌面应用后，Hub 服务仍会运行。

<details>
<summary>查看 Mac 运行界面</summary>

![Mac 工作台用示例会话展示待处理列表、终端输出和一次性授权](docs/assets/desktop-workspace.png)

![桌面端用示例数据展示 Hub 状态、会话数、连接诊断和 NetBird 入口](docs/assets/desktop-overview.png)

[桌面端使用说明](docs/desktop.md)

</details>

**Linux 或偏好命令行的 Mac 用户**，首次安装在仓库根目录执行下面三行，也可以单独下载 [Hub 发布页](https://github.com/ryzn0518/agentpocket/releases/latest) 的 `install.sh`，检查脚本后在下载目录执行。已在桌面端启动服务的用户直接跳到下一步。

```sh
bash install.sh --dry-run
bash install.sh
~/.local/bin/agentpocket-hub pair
```

第一行只检查环境。第二行下载并校验对应平台的 Hub，安装并启动服务。最后一行显示二维码和完整连接码。运行 Hub 无需 Node.js 和 Rust。[从源码构建](docs/hub.md#从源码构建) · [更新已有服务](docs/hub.md#更新)

### 2. 构建手机 App

准备 Node.js 24+ 和 pnpm 10.12.1。在 `apps/mobile/.env.local` 填写自己的[应用标识](docs/install.md#一条命令编译并安装)。覆盖安装时沿用原标识和签名。

- [iPhone](docs/install.md#3-安装到-iphone) 需要 iOS 18+、Mac、Xcode 和 CocoaPods。填好 `AGENTPOCKET_IOS_BUNDLE_ID`，连接并解锁手机，运行 `pnpm ios:install` 安装 Release 版，之后无需启动 Metro。
- [Android](docs/install.md#android-构建) 需要 Android SDK 和 JDK。填好 `AGENTPOCKET_ANDROID_PACKAGE`，生成原生工程、配置签名后，用 Gradle 的 `assembleRelease` 构建 APK。

### 3. 扫码并验证

手机点「扫描电脑二维码」，核对主机地址和端口，点「保存并连接」。桌面端的二维码会自动隐藏，重新点「显示配对码」即可。工作台列出电脑上的会话后，点开一个熟悉的窗口，核对最新输出。

无法扫码时，可以粘贴终端显示的整行连接码，或[手动填写 Hub 地址和访问令牌](docs/hub.md#扫码连接)。**二维码和连接码都包含访问令牌，请勿分享。** 连接超时先看[故障排查](docs/install.md#故障排查)。

## 手机上怎么用

- **几个窗口都在等你时**，点「去处理」，在底部待处理栏左滑看下一个、右滑看上一个。点会话标题可以搜索或切换到其他窗口。
- **看输出和回消息**，有缓存时先显示只读预览，实时画面到达后才能操作。可回看最多 1000 行历史，查看差异和图片，给不同会话分别留草稿。
- **在手机上回应 Codex 和 Claude Code**。点右下角 **Yes** 只同意这一次，点 **No** 拒绝。点数字会直接选中终端里的对应项，有些选项对以后也生效。没看到快捷键时，用「终端按键」手动操作。
- **操作多台机器**，Herdr 通过 `hc machine` 接入的远程会话会一起显示，无需逐台配对。独立的 Hub 可以各自保存为连接配置，使用时切换。

| 终端来源                                          | 手机可以做什么                                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Herdr Core                                        | 查看输出和历史、发消息和按键、点选已识别的 Claude Code 和 Codex 授权。图片和附件取决于 Core 版本。 |
| [Rex IDE（实验性）](docs/hub.md#rex-ide-实验支持) | 查看输出和历史、发送单行文字和按键。可与 Herdr 共用一个 Hub 和配对码，暂不支持快捷授权和附件。     |

[日常使用](docs/introduction.md) · [Hub 命令与配置](docs/hub.md) · [架构图](docs/architecture.md#请求路径) · [与 Collie、herdr-mobile 和 T3 Code 对比](docs/comparison.md)

## 仓库结构

手机通过 NetBird 访问主机上的 HTTP 服务，Mac 工作台通过本机 Unix socket 连接同一个 Rust Hub。Hub 校验凭据，将请求交给 Herdr Core 或 Rex。远程连接由 Herdr 管理。手机和桌面共用同一套会话校验和授权记录。

| 目录                           | 内容                                         |
| ------------------------------ | -------------------------------------------- |
| [apps/mobile](apps/mobile)     | React Native 和 Expo 手机应用                |
| [apps/desktop](apps/desktop)   | Tauri 和 React 构建的 macOS 桌面应用与菜单栏 |
| [crates/hub](crates/hub)       | Rust 后台服务、命令行和系统服务管理          |
| [protocol](protocol/README.md) | 手机与 Hub 的通信协议、样例和联调测试        |
| [scripts](scripts)             | 构建、打包和安装验证                         |

## 路线图

- 先在 Mac 和 iPhone 上验证弱网重连、会话首屏和两端交替授权，再完善桌面待办提醒、文件预览和代码变更查看。
- 扩展多选和分步问答，验证 Rex 多窗口刷新、多行输入和事件通知，列出不同 Herdr Core 版本支持的文件操作。
- 后续考虑通过 TestFlight 分发测试版、在手机上启动 Agent，以及查看 Rex 聊天记录。

## 本地开发

使用 Node.js 24+、pnpm 10.12.1 和稳定版 Rust。在仓库根目录运行检查。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm test:hub
pnpm test:protocol
pnpm format:check
cargo fmt --all --check
```

用 `pnpm start` 启动手机开发服务器。Hub 的独立构建、安装验证和发布流程见[开发指南](docs/hub-development.md)。

## 开源与来源

本项目采用 [MIT 许可](LICENSE)。

- 通信客户端、控制器与电脑端服务从原 T3 Code 工作区的 Herdr 功能拆出，保留 [T3 Code MIT 许可](licenses/t3code-MIT.txt)。
- 授权、单选解析、终端捕获样本以及 ANSI 解析直接复用 [AltanS/collie](https://github.com/AltanS/collie) 的 `d7d7ca2`，保留 [Collie MIT 许可](licenses/collie-MIT.txt)。
- 状态分组、触屏回答卡片、会话切换和终端交互参考 [tuan3w/herdr-mobile](https://github.com/tuan3w/herdr-mobile)，没有复制其 GPL Dart 代码。
