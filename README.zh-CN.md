<p align="center">
  <img src="assets/icon.png" width="96" alt="AgentPocket 图标" />
</p>

# AgentPocket

[English](README.md) · **简体中文**

**用手机接手电脑和服务器上正在运行的 Claude Code 和 Codex。**

AgentPocket 通过 NetBird 连接你的 Mac 或 Linux 服务器。离开电脑后，你可以在手机上看终端输出、补一句要求，再回到原来的终端继续工作。

<p align="center">
  <img src="assets/agentpocket-sketch.jpg" width="760" alt="AgentPocket 手绘示意图，左侧工作台列出 Claude Code 和 Codex 会话，右侧在原来的 Codex 终端里追加夜间模式测试。" />
  <br />
  <em>从工作台点进原来的会话，补一句「再测一下夜间模式」。图中使用示例数据。</em>
</p>

同一台主机上的 **Herdr 和 Rex 共用一个网关，手机只需配对一次**。Herdr 支持远程会话、图片和已识别的授权点选。Rex 终端目前支持看输出、翻历史、发送单行文字和按键。

[产品介绍与日常使用](docs/introduction.md) · [电脑端安装](docs/host.md) · [源码安装与故障排查](docs/install.md) · [架构说明](docs/architecture.md) · [参考项目对照](docs/comparison.md)

## 连接方式

原 CCDriver Mobile 用户可以继续使用已有连接。为兼容旧版，管理命令仍为 `ccdriver-host`，配对码仍以 `ccdriver:v1:` 开头。

- Herdr 继续负责运行 Agent、管理本机和远程会话。
- 一套电脑端服务连接 Herdr Core 和 Rex，手机只需配对一次。
- 手机 App 提供适合触屏的会话列表、终端阅读和操作入口。
- NetBird 负责设备之间的私有网络连接和访问策略。

项目不会另起一套 Agent 运行环境，也不会替换现有的 Herdr 传输方式。手机通过 NetBird 内的 HTTP 服务访问电脑端服务。

## 当前进度

当前正式支持 Herdr Core。已经完成的主要能力包括：

- 需要处理、工作中、待查看、等待输入四个状态入口
- 本机和 `hc machine` 远程会话展示
- 会话搜索、机器筛选、置顶和多套连接配置
- 实时终端输出，以及最多 1000 行历史回看
- 阅读视图、终端视图、代码块、工具输出和 unified diff 卡片
- Codex、Claude 等已识别提示的授权、问答和单选
- Codex 授权按终端原编号显示。选择「允许并记住」时，先核对命令前缀或文件范围，再确认。旧版小网关需在终端中手动选择该项
- 已识别的原生菜单和部分复选菜单，模型选择沿用 Herdr 终端，不提供手机端独立入口
- 普通消息、终端输入和常用终端按键
- 图片附件上传，以及会话输出中的图片查看、保存和分享
- 打开窗口时先显示只读预览，最新画面到达后才能发送消息或授权。最近 24 个窗口的文字只保存在手机内存中，预览有效期为 15 分钟。
- 网关 0.1.3 起支持预取待处理窗口和流式更新。连接中断会回退到定时刷新，重新连接后用完整画面校准。旧网关仍可使用。
- 未确认发送保护，避免网络异常时自动重复操作
- 每个会话独立保存草稿、附件草稿和配色
- 电脑端一键安装、二维码扫码配对和后台服务管理

**手机端需要自行构建。** iOS 可用 Xcode 签名安装或导出 IPA，Android 需自行构建 APK。GitHub Releases 只提供 macOS 和 Linux 的电脑端网关。Mac 和 iPhone 已完成真机验证，Android 仍待真机验证。

**Rex IDE 目前为实验功能。** Herdr 和 Rex 共用一个网关、端口和令牌。手机工作台按来源标记会话，可以直接查看 Rex 终端、回看历史、发送单行文字和按键。暂不支持 Rex 编辑器和触屏授权卡片。见 [Rex 接入步骤](docs/host.md#rex-ide-实验支持)。

## 电脑端一键安装

在 Mac 或 Linux 上连接 NetBird，打开 Herdr、Rex 或两者，然后运行：

```sh
curl -fsSL https://github.com/ryzn0518/agentpocket/releases/latest/download/install.sh | bash
```

安装器会检测 NetBird 地址、正在运行的 Herdr Core 或 Rex，以及已有连接，注册后台服务，并在终端显示手机扫码二维码。手机扫码后即可保存地址和令牌。更新时重新运行同一条安装命令即可。二维码无法使用时仍可粘贴安装器显示的完整连接码。

安装器已发布到 [GitHub Releases](https://github.com/ryzn0518/agentpocket/releases)。完整步骤见[电脑端安装说明](docs/host.md)，源码构建、特殊配置和发布操作见[维护者说明](docs/host-development.md)。

## 路线图

下面是基于当前实现和参考项目整理的初始路线，优先级会随着真实使用继续调整。参考项目的能力方向和当前边界见[对照文档](docs/comparison.md)。

### 近期

- 完善一键安装、后台服务、升级回滚和连接失败时的恢复体验
- 继续扩大对复杂授权、多选和分步表单的支持
- 提升 iOS 真机和脱离 Metro 构建的发布稳定性
- 补齐 Android 安装、连接和日常使用验证
- 验证 macOS 和 iPhone 上的 Rex 连接、常用 Agent 状态和多窗口刷新性能

### 中期

- 验证 Rex 的多行粘贴、授权点选和事件通知
- 完善会话文件、图片和原生菜单能力的 Core 兼容矩阵
- 根据真实使用反馈补充更多 Agent 和提示类型
- 评估更完整的设备配对和连接管理

### 后续探索

- 面向稳定用户群的 TestFlight 或其他分发方式
- 在不改变现有 Herdr 会话模型的前提下，评估手机启动 Agent、聊天线程和工作区操作
- 评估 Rex 的聊天记录、工作区和跨会话操作

## 文档

- [产品介绍与日常使用](docs/introduction.md)
- [电脑端安装](docs/host.md)
- [源码安装、NetBird 配置和故障排查](docs/install.md)
- [架构、通信边界和网络设计](docs/architecture.md)
- [与参考项目的能力边界](docs/comparison.md)
- [电脑端维护与发布](docs/host-development.md)

## 开发

需要 Node.js 24+ 和 pnpm 10.12.1。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm format:check
```

生成原生工程前，在本地 `.env.local` 中设置 `AGENTPOCKET_IOS_BUNDLE_ID` 或 `AGENTPOCKET_ANDROID_PACKAGE`。覆盖安装时沿用原应用标识和签名。请勿提交此文件。

开发调试使用 `pnpm start`。电脑端源码入口是 `node install.mjs`，前台调试网关仍可使用 `pnpm gateway --bind <电脑的 NetBird IPv4>`。Mac 上连接 iPhone 后，可使用 `pnpm ios:install` 构建并安装 Release 版本。

原生 Expo 模块保持源码编译。调整依赖时需要同时验证真机 Release 构建。

## 开源与来源

本项目采用 [MIT 许可](LICENSE)。

- 通信客户端、控制器与电脑端服务从原 T3 Code 工作区的 Herdr 功能拆出，保留 [T3 Code MIT 许可](licenses/t3code-MIT.txt)。
- 授权、单选解析、终端捕获样本以及 ANSI 解析直接复用 [AltanS/collie](https://github.com/AltanS/collie) 的 `d7d7ca2`，保留 [Collie MIT 许可](licenses/collie-MIT.txt)。
- 状态分组、触屏回答卡片、会话切换和终端交互参考 [tuan3w/herdr-mobile](https://github.com/tuan3w/herdr-mobile)，没有复制其 GPL Dart 代码。
