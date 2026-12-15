# 架构、通信边界和网络设计

AgentPocket 的目标是让手机继续操作已有的 Herdr 和 Rex 会话，同时把组网、会话管理和触屏交互分开。

## 请求路径

```mermaid
flowchart LR
  Phone[手机 App] <-->|NetBird · HTTP + 访问令牌| Service[AgentPocket 网关 :8787]
  Service <-->|本机 Unix socket| Core[已有的 Herdr Core]
  Service <-->|本机 Rex CLI 和 Unix socket| Rex[Rex 终端]
  Core <--> Local[本机会话]
  Core <--> Remote[hc machine 远程会话]
```

| 部分                   | 负责什么                                         |
| ---------------------- | ------------------------------------------------ |
| NetBird                | 设备入网、加密通信，以及哪些设备能访问哪些端口   |
| Herdr                  | 运行 Agent，管理本机与已接入的远程会话           |
| AgentPocket 电脑端服务 | 统一认证并把终端请求交给对应的 Herdr 或 Rex 服务 |
| 手机 App               | 展示会话、保存草稿，提供适合触屏的操作           |

手机使用期间，电脑需要保持唤醒，NetBird、所选的终端服务和 AgentPocket 网关需要在线。网关使用本机 Unix socket 读取会话或提交操作，不会另建一套 Agent 运行环境。

## 为什么采用 NetBird

本项目推荐自建 NetBird，把设备身份、访问策略和中继节点掌握在部署者手中。已有自建 NetBird 网络可以直接复用，App 不绑定某个组织的域名、账号或登录入口。

NetBird 管理端负责设备登记、密钥信息和策略分发，信令帮助设备协商连接。会话数据的路径通常是：

- 直连时，手机直接访问运行 AgentPocket 服务的电脑。
- 需要中继时，手机和电脑通过已配置的中继节点通信，数据仍在设备间的加密隧道中传输。

管理端、信令服务和中继服务是否自建，取决于具体的 NetBird 部署。仅仅使用自建管理后台，不能单独证明其他连接服务也已自建。

Tailscale 和 NetBird 都可以提供私有设备网络、访问策略和加密连接。当前选择 NetBird 的原因是项目希望把设备管理、访问控制和中继基础设施掌握在自己的部署中。两者都不要求 AgentPocket 另建公网 HTTPS 入口，也都需要设备入网、访问策略允许和目标服务在线。

关于两者的开源范围、管理端部署、访问策略和中继机制，可继续参考 [Tailscale 开源说明](https://tailscale.com/opensource)、[Tailscale grants](https://tailscale.com/docs/features/access-control/grants)、[NetBird 自建指南](https://docs.netbird.io/selfhosted/selfhosted-quickstart)、[NetBird 自建许可说明](https://docs.netbird.io/selfhosted/enterprise)、[NetBird 访问策略](https://docs.netbird.io/manage/access-control/manage-network-access) 和 [NetBird 工作原理](https://docs.netbird.io/about-netbird/how-netbird-works)。

## 为什么使用私网 HTTP

当前服务监听电脑的 NetBird IPv4，手机通过该地址和访问令牌连接。HTTP 没有单独启用 TLS，设备之间的链路保护由 NetBird 隧道提供，适用范围是受控的 NetBird 网络。

因此，AgentPocket 服务不需要额外的公网域名、HTTPS 证书或公网入口。若自建 NetBird 管理端，其域名和证书仍按 NetBird 的部署要求准备。

## 为什么仍需要电脑端服务

NetBird 解决设备能否互访的问题，Herdr Core 的本机 socket 仍然需要一个手机可调用的接口。电脑端网关负责认证手机请求，并把读取、输入、按键和回答操作转发给 Herdr Core。

已通过 `hc machine` 接入的远程会话继续由 Herdr 管理。手机不需要逐台填写这些远程机器的连接凭据，网关也会保留完整的 `machine/terminal` 地址。

当前推荐通过 `ccdriver-host` 安装和管理网关。它会检测当前 NetBird 地址、Herdr Core socket、Rex CLI、本机 Rex socket 和已有令牌，注册 macOS LaunchAgent 或 Linux systemd 服务，并生成带地址和令牌的连接码及二维码。手机扫描或导入连接码后仍使用原来的 HTTP + Bearer 方案，连接码只是配置传递方式，不是新的网络通道。

网关会根据 Herdr Core 的 `rpc.discover` 能力声明可用功能。基础会话在旧 Core 上继续使用定时刷新，支持事件订阅时会更快刷新状态和列表。文本文件、图片和附件上传只在对应 Core 方法存在时开放，旧版本不会被假定支持这些功能。

## 地址、令牌和组网的关系

这三项信息解决不同问题：

| 信息                   | 解决的问题                       |
| ---------------------- | -------------------------------- |
| NetBird 设备与访问策略 | 手机是否能访问目标电脑的服务端口 |
| 服务器地址             | 手机连接哪台电脑和哪个端口       |
| AgentPocket 访问令牌   | 当前请求是否允许操作电脑端网关   |

NetBird 已连接不会自动替 App 选择服务器，也不会代替网关访问令牌。当前 App 支持扫描或粘贴电脑生成的连接码，也支持手动录入。二维码只是连接码的可视化传递方式，不会自动发现 NetBird 中的其他电脑。

NetBird 管理后台地址、组织登录方式、设备域名、设备名称和分组，都由部署者自己的环境决定，不是 AgentPocket 的固定配置。文档中的 IP 和组名是通用示例，实际部署时需要替换为自己的值。

对于直接运行网关的电脑，最小权限模型是让手机组作为来源，让电脑组作为目标，只允许 TCP `8787`，方向为手机到电脑。若修改网关端口，NetBird policy 和手机中填写的地址必须同时修改。访问运行网关的 peer 时，使用 peer-to-peer policy，不能只给某个后端网络或 routing peer 配置访问权限。

## Rex 连接

同一个网关可以配置 Herdr、Rex 或两者。手机使用同一个 HTTP 地址和 Bearer 令牌。安装器保存各自的本机 Unix socket 路径，Rex CLI 禁止自动启动服务。旧的 Rex 专用配置在读取时自动识别。网关并行查询两个服务，单边失败或超时会在 `offline_backends` 中标注，仍返回在线一侧的会话。两边都失败时返回错误。

Herdr 沿用原始地址，包括完整的 `machine/terminal`。Rex 使用 `block:<UUID>`，网关按地址路由并重新验证终端身份，写入失败不会切换到另一个服务。手机客户端优先使用会话级能力声明，旧网关和 Herdr 会话沿用网关级声明。即使 Herdr 已开启事件订阅，混合列表也定时刷新以获取 Rex 变化。Rex 仅声明终端输入、历史和 `rex-v1`。

网关从 Rex 会话和窗口中筛选终端 block，用完整 block ID 定位。读取和发送前核对进程与应用标识，发送文字通过标准输入，回车前再次核对。文字和回车分两次提交，发生中断时可能只写入了文字。此时先检查屏幕，避免重复提交。具体能力范围见[参考项目对照](comparison.md)。

## 数据和凭据的保存

- 服务器地址和访问令牌保存在设备 Keychain。
- 会话草稿、置顶状态和外观设置保存在本机应用存储。
- 访问令牌不会写入仓库，也不应提交到版本控制。
- 手机不会自动重发结果不明确的操作。用户需要先确认远端终端状态，再手动恢复操作。
