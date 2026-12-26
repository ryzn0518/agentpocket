# 与参考项目的能力边界

本项目参考过 T3 Code、Collie 和 `herdr-mobile`。它们都能把 Agent 带到手机上，但解决的问题层级不同。下面的对照用于说明当前选择，也用于约束路线图范围。

## 一句话定位

| 项目           | 定位                                                                | 手机到电脑的连接                  |
| -------------- | ------------------------------------------------------------------- | --------------------------------- |
| T3 Code        | 完整的 Agent 控制平面，统一管理线程、模型、工作区、Git 和多个客户端 | 本地网络、Tailscale 或 T3 Connect |
| Collie         | 自托管的手机 Web 控制台，支持多个终端复用器和更丰富的远程操作       | 默认 Tailscale，浏览器安装为 PWA  |
| `herdr-mobile` | Android 原生客户端，通过 SSH 连接每台主机，并在主机部署 helper      | SSH，可配合 LAN、VPN 或 Tailscale |
| AgentPocket    | 原生手机控制端，支持 Herdr Core 和实验性的 Rex 终端                 | NetBird 内的 HTTP Hub             |

## 功能差异

表中 AgentPocket 一列以 Herdr 连接为准。Rex 单独列在下方。

| 能力                | AgentPocket                                                        | Collie                                       | `herdr-mobile`                  | T3 Code                                  |
| ------------------- | ------------------------------------------------------------------ | -------------------------------------------- | ------------------------------- | ---------------------------------------- |
| 查看多个 Agent 状态 | 已支持，按需要处理、工作中、待查看、等待输入分组                   | 已支持，并有通知和更丰富的工作区视图         | 已支持，跨机器集中展示          | 已支持，线程和环境统一展示               |
| 读取终端和历史      | 已支持实时输出和最多 1000 行历史                                   | 支持终端、聊天、搜索和更完整历史             | 支持终端和历史                  | 以线程、事件和终端为主                   |
| 发送消息与终端按键  | 已支持，包含终端输入、快捷键和未确认发送保护                       | 已支持，包含可配置按键板、快捷回复和语音输入 | 已支持，包含键盘和快捷操作      | 已支持，使用统一的 Agent 交互            |
| 授权和单选提示      | 支持已识别的 Codex、Claude 提示，以及部分原生菜单操作              | 支持更广的 Asks、快捷操作和多种 Agent        | 支持点选和安全确认              | 支持权限模式和统一审批                   |
| 事件和连接恢复      | 支持 Core 事件通知，断开后回退轮询，后台暂停连接                   | 支持推送和持续连接                           | 支持本地通知和后台连接          | 支持桌面、Web、iOS 和 Android 多端       |
| 文件和图片          | 支持会话文本文件、图片查看和附件上传，不包含工作区 Git diff 和端口 | 支持文件、Git diff、附件和端口               | 支持文件、上传和端口            | 支持工作区、diff、提交和 Pull Request    |
| 启动新的 Agent      | 当前不支持                                                         | 支持从手机选择机器、目录和 worktree 启动     | 支持通过 ACP 启动部分 Agent     | 支持线程、Agent、模型和项目管理          |
| 多主机方式          | 多套 Hub 配置，单次连接一个 Hub，远程会话由 `hc machine` 提供      | 可通过 Crews 聚合多个 Collie 主机            | 每台主机单独 SSH 连接           | 由 T3 Server、远程环境或 T3 Connect 管理 |
| 电脑端依赖          | Herdr Core 加 AgentPocket 后台服务，可用一键安装器管理             | Collie bridge 和一个复用器                   | SSH、Herdr 或 Rex 及对应 helper | T3 Server 及其 Agent 运行时              |

## Rex 接入方式

| 项目                                                                                  | 电脑端如何接入 Rex                                                                                                                                                            |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Collie](https://github.com/AltanS/collie/blob/main/docs/rex.md)                      | 用 `COLLIE_MUX=rex` 选择实验性后端，桥接程序通过 Rex CLI 列出会话、读取终端并发送输入。                                                                                       |
| [herdr-mobile](https://github.com/tuan3w/herdr-mobile/blob/main/docs/ARCHITECTURE.md) | 主机 helper 通过本机 Unix socket 上的 WebSocket 使用 `rex.control.v1`，把会话、窗口、block 映射到工作区、标签页和窗格。                                                       |
| [T3 Code](https://github.com/pingdotgg/t3code)                                        | 此次查看的版本中未找到专用 Rex 适配器。                                                                                                                                       |
| AgentPocket                                                                           | 沿用手机到 Hub 的 NetBird 连接，Hub 通过 [Rex CLI](https://www.superlogical.com/rex/docs/automate/cli) 访问本机服务。Herdr 和 Rex 共享一个 Hub 和配对令牌，手机统一展示会话。 |

当前只接入 Rex 的终端 block。已在 Linux 上用 Rex 1.0.1（API 31）和独立测试会话验证会话发现、空屏、中文输入、按键与长历史。程序状态依赖前台程序自行上报，测试使用模拟上报，未验证真实 Claude Code 和 Codex 的全流程。没有可信状态时保留普通终端输入。授权点选、多行粘贴、文件和事件订阅仍待验证。安装步骤见 [Rex IDE 实验支持](hub.md#rex-ide-实验支持)。

## 我们主动保持的边界

AgentPocket 当前优先保证以下事情：

- 不重新启动 Agent，不迁移已有会话，不改变 Herdr Core 的拥有关系。
- 不要求手机逐台填写 `hc machine` 远程机器的凭据。
- 保留完整的 `machine/terminal` 地址，避免只显示本地 pane。
- 使用原生 iOS 交互和设备 Keychain，保留现有安装和凭据兼容性。
- 通过 NetBird 私网策略限制 Hub 端口，不增加公网入口或云端账号。
- 对结果不明确的操作采取人工确认，不在网络异常后自动重发。
- 文件能力围绕会话输出和附件传递，不把手机端扩展成完整的远程文件管理器。

这意味着它目前更适合“查看和接管已经在工作的会话”，而不是“从手机创建和管理完整的软件开发工作区”。

## 参考项目的路线方向

这些项目没有完全相同的公开路线图，方向主要体现在 README、文档、发布记录和正在讨论的功能中：

- T3 Code 正在扩展统一的线程和环境控制平面，重点包括更多 Agent、远程环境、工作区、Git、移动端和多端一致性。
- Collie 正在从 Herdr 手机界面扩展为可适配多个复用器的移动控制平面，Rex、tmux、zellij 等仍按各自能力逐项验证。其重点还包括通知、语音、文件和差异、启动 Agent、Crews、WalkyTalky，以及更完整的 Agent 历史。
- `herdr-mobile` 的重点是 Android 上的低带宽体验，围绕 SSH 长连接、主机 helper、ACP 会话、文件、端口和通知持续扩展。

这些方向可以作为能力参考。它们不自动成为 AgentPocket 的承诺。当前路线更适合先完成主机安装器稳定性、iOS 发布、Android 验证、连接可靠性、授权覆盖和 NetBird 部署体验，再评估是否引入聊天线程、完整工作区或手机启动 Agent。

## 参考链接

- [T3 Code README](https://github.com/pingdotgg/t3code)
- [T3 Code 文档目录](https://github.com/pingdotgg/t3code/tree/main/docs)
- [Collie README](https://github.com/AltanS/collie)
- [Collie 架构说明](https://github.com/AltanS/collie/blob/main/ARCHITECTURE.md)
- [Collie CHANGELOG](https://github.com/AltanS/collie/blob/main/CHANGELOG.md)
- [`herdr-mobile` README](https://github.com/tuan3w/herdr-mobile)
- [`herdr-mobile` 用户指南](https://github.com/tuan3w/herdr-mobile/blob/main/docs/GUIDE.md)
- [`herdr-mobile` CHANGELOG](https://github.com/tuan3w/herdr-mobile/blob/main/CHANGELOG.md)
