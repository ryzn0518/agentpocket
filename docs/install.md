# 安装 AgentPocket 并连接手机

本页以 Mac 和 iPhone 为例。电脑运行 Herdr 和 AgentPocket Hub，手机通过 NetBird 访问 Hub。使用 Linux 主机时请看 [Hub 指南](hub.md)，Android 用户可以直接看 [APK 构建步骤](#android-构建)。

[产品介绍与使用](introduction.md) · [NetBird 与架构说明](architecture.md) · [返回中文首页](../README.zh-CN.md)

本指南推荐接入自己管理的 NetBird 部署，由部署者掌握设备接入、访问策略与中继配置。组名、设备名称和示例 IP 都是可替换的配置；已有自建 NetBird 网络时直接复用，不要求加入项目维护者的网络。

## 准备工作

| 在哪里                       | 需要准备什么                                                   |
| ---------------------------- | -------------------------------------------------------------- |
| Mac                          | 已运行的 Herdr 桌面版 / Herdr Core，能够在电脑上查看和操作会话 |
| Mac 和 iPhone                | NetBird 已安装，加入同一个 NetBird 网络，设备间策略允许访问    |
| 仅运行电脑端服务的主机       | 运行原生 Hub 程序。从源码构建时需要稳定版 Rust                 |
| 从源码构建 iPhone App 的 Mac | Node.js 24+、pnpm 10.12.1、Git                                 |
| 编译 iPhone App 的 Mac       | Xcode、CocoaPods、Apple Account，以及可连接的 iPhone           |
| iPhone                       | iOS 18 或更高版本；通过 Xcode 安装时启用开发者模式             |

本项目已验证 Mac + iPhone 的源码安装流程，使用过 Node.js 24.22.2 和 Xcode 26.3。请选择与你的 macOS 兼容、并支持手机 iOS 版本的 Xcode；若 Xcode 提示设备系统不受支持，应先解决工具链兼容性。

还没安装相关软件时，可从官方入口开始：[Herdr 桌面版](https://herdr.dev/download/)、[NetBird macOS](https://docs.netbird.io/get-started/install/macos)、[NetBird iOS](https://docs.netbird.io/get-started/install/ios)、[Node.js](https://nodejs.org/en/download)、[pnpm](https://pnpm.io/installation)、[Xcode](https://developer.apple.com/xcode/)。这里连接的是 Herdr Core，不是旧版 `herdr` TUI 的另一套 socket。

只运行 Hub 可以用预编译的独立程序。从源码构建 Hub 需要 Rust，手机和桌面界面使用 Node.js 和 pnpm。尚未安装 pnpm 时，使用以下命令。

```sh
npm install --global pnpm@10.12.1
node --version
pnpm --version
```

iPhone 构建还需要 CocoaPods，可按其[官方安装指南](https://guides.cocoapods.org/using/getting-started.html)准备；在终端运行 `pod --version` 确认可用。

如果电脑服务和手机 App 已经安装好，直接跳到[填写连接信息](#4-填写连接信息)。

## 1. 确认 NetBird 连接

### 接入自己的 NetBird 管理服务

如果尚未部署 NetBird，先按[官方自建指南](https://docs.netbird.io/selfhosted/selfhosted-quickstart)准备管理、信令和中继服务。这部分由你自己或你的网络管理员维护，AgentPocket 不会替你创建一套网络。

在 Mac 和 iPhone 的 NetBird 客户端中选择自托管服务，填写自己部署的管理服务地址，完成登录并确认两台设备属于同一网络、显示 Connected。已有正常工作的自建连接无需重新配置。

两种地址用途不同，请分开填写：

| 填在哪里        | 地址示例                      | 用途                                |
| --------------- | ----------------------------- | ----------------------------------- |
| NetBird 客户端  | `https://netbird.example.com` | 登录自己的网络管理服务，让设备入网  |
| AgentPocket App | `http://100.80.10.20:8787`    | 访问运行在电脑上的 AgentPocket 服务 |

这里的域名和 IP 都是示例。网络管理员应核对客户端实际使用的管理、信令、中继和 STUN 地址；若要求中继也由自己管理，需要实际部署并下发自建节点配置。设备优先直连，并非所有会话数据都经过管理端。

### 找到电脑的私网地址

在 Mac 的 NetBird 界面，或者后台的设备详情中，找到 **Mac 的 NetBird IPv4 地址**。安装了命令行工具时，也可以运行：

```sh
netbird status
```

记下 `NetBird IP` 中的 IPv4，不带 `/12` 等网段后缀。下面统一用 `100.80.10.20` 举例，**所有命令和手机输入都要替换成你自己的 Mac 地址**。

手机也会有一个 NetBird IP，但服务器地址应填写运行电脑端服务的那台 Mac 的 IP。

### 已经有访问权限，可以跳过配置

NetBird 的 Connected 表示设备已连入网络；两台设备能否互访，还取决于访问策略。同一网络不会让 AgentPocket 自动发现服务器，App 需要扫描或导入电脑连接码，也支持手动填写连接配置。

如果策略已经允许手机访问 Mac 的 TCP `8787` 端口，无需新增规则。若手机的 Peers 列表看不到 Mac，或后面的连通性检查超时，请让管理员在访问控制中检查以下配置：

| 项目     | 配置                                     |
| -------- | ---------------------------------------- |
| 来源组   | 包含你的手机，例如 `mobile-devices`      |
| 目标组   | 包含运行服务的 Mac，例如 `hub-computers` |
| 协议     | TCP                                      |
| 目标端口 | `8787`，或你实际选择的端口               |
| 发起方向 | 来源组 → 目标组                          |

把手机和 Mac 加入对应组，再启用该策略即可。已有组和策略可以复用；新设备加入这些组后，也可以复用这条规则，不需要每次使用都重新配置。组织可按自己的管理方式设置设备自动入组。

#### 推荐的最小策略

如果你只想让指定手机访问指定 Mac 上的 AgentPocket Hub，可以按下面的最小范围创建策略：

1. 在 NetBird 后台的 `Access Control → Groups` 创建两个 peer group，例如 `mobile-devices` 和 `hub-computers`。
2. 在 `Peers` 中把 iPhone 加入 `mobile-devices`，把运行 Herdr 和 Hub 的 Mac 加入 `hub-computers`。
3. 在 `Access Control → Policies` 创建一条允许策略。
4. 将 `Source` 设为 `mobile-devices`，`Destination` 设为 `hub-computers`。
5. 将协议设为 `TCP`，端口设为 `8787`，方向设为 `Source → Destination`，然后启用策略。
6. 在 NetBird 的策略详情或 Control Center 中确认这台 iPhone 到这台 Mac 的 TCP `8787` 访问已经生效。

AgentPocket 服务绑定的是 Mac 自己的 NetBird IPv4，因此这里需要的是 peer-to-peer policy。只有在 Hub 运行在另一台主机，或你通过 routing peer 访问某个内网地址时，才需要另外配置 Network、Route 或 network-resource policy。针对 routing peer 本身的服务，还需要单独的 peer-to-peer policy，不能只创建一条到后端网段的策略。

新建 NetBird 环境通常有一条允许所有 peer 互访的 `Default` policy。在这种情况下，App 可能无需新增规则就能连通，但这并不代表已经完成最小权限配置。若要限制只有手机访问 Hub，应先确认其他策略不会继续放行，再按上面的组和端口缩小范围。不要为了排查问题把 AgentPocket 端口暴露到公网，也不要使用 NetBird 的公开暴露能力替代 peer policy。

策略变更后，两端重新连接 NetBird，或等待管理端下发新配置，再重新做下面的连通性检查。具体界面以你使用的后台版本为准，参见 [NetBird 组与访问策略](https://docs.netbird.io/manage/access-control/manage-network-access)、[NetBird 访问控制概念](https://docs.netbird.io/manage/access-control) 和 [NetBird 路由访问控制](https://docs.netbird.io/manage/network-routes/access-control)。不需要为了本 App 修改其他设备的访问权限。

## 2. 启动 AgentPocket Hub

Mac 可用 [AgentPocket Hub 桌面应用](desktop.md#从源码构建)，从左下角打开或下载 NetBird。首次连接目标网络并打开 Herdr 后，点「新建」并确认，接着点「启动」。已有 Hub 时，[在同一服务上添加网络](desktop.md#一台-mac-使用多个网络)即可。请核对实际端口，桌面端可能选择其他空闲端口。

首次通过命令行安装，可以从 [Hub 发布页](https://github.com/ryzn0518/agentpocket/releases/latest) 下载并检查 `install.sh`，在它所在的目录执行以下命令。已有仓库源码也可以直接在仓库根目录执行。已在桌面端启动 Hub 的用户可跳过这一步。升级旧版请先看[更新步骤](hub.md#更新)。

```sh
bash install.sh --dry-run
bash install.sh
~/.local/bin/agentpocket-hub pair
```

先核对预检显示的端口和终端来源，再运行第二行安装服务。第三行会在终端显示配对二维码和完整连接码。[Hub 指南](hub.md)另有源码构建、前台运行和 Rex 配置说明。

## 3. 安装到 iPhone

当前通过 Xcode 从源码安装，没有提供 App Store / TestFlight 下载入口。手机桌面和 App 内均显示 **AgentPocket**。

### 一条命令编译并安装

如果之前只获取了 Hub 独立包，需要另外获取手机 App 的完整源码：

```sh
git clone https://github.com/ryzn0518/agentpocket.git
cd agentpocket
```

首次构建前，创建 `apps/mobile/.env.local`，把下面的示例值换成自己的应用标识。只构建一个平台时，填写对应的一行即可。Git 会忽略这个文件。

```dotenv
AGENTPOCKET_IOS_BUNDLE_ID=com.example.agentpocket.dev
AGENTPOCKET_ANDROID_PACKAGE=com.example.agentpocket.dev
```

**更新已安装的 App 时，请沿用原来的应用标识和签名。** iOS 要选原来的 Apple Team，Android 要用原来的签名密钥。确认后再覆盖安装，以保留本机上的连接和草稿。

把之前关联的 iPhone 连接到 Mac 并解锁，在完整源码仓库根目录执行：

```sh
bash scripts/ios.sh
```

脚本检查 Xcode、CocoaPods、Node 和 pnpm，安装锁定版本的依赖，生成原生工程，然后本地编译 Release 并安装到所选 iPhone。设备列表中选择之前的 iPhone，签名团队选择原来的 Apple Team。已配置好 pnpm 时也可运行 `pnpm ios:install`。

可以指定设备名称或 UDID，省去设备选择：

```sh
bash scripts/ios.sh --device "你的 iPhone 名称或 UDID"
```

脚本可从任意工作目录调用，会自动进入源码目录。它使用当前 Node.js 24+；当前版本不满足要求时，会尝试切换到 fnm 中已有的 Node 24。仍未安装时，先运行 `fnm install 24`。Xcode 使用的 Node 路径也会同步更新。

项目保持 Expo 原生模块源码编译，使用已有的原生工程和签名设置生成更新，不清除 iOS 工程。安装后可以断开数据线，无需运行 Metro。首次签名或设备尚未完成关联时，按下面的 Xcode 步骤完成配置，再重新运行脚本。

### 连接手机并签名

1. 用数据线连接 iPhone，解锁，并在出现提示时选择“信任此电脑”。
2. 打开 `apps/mobile/ios/AgentPocket.xcworkspace`。沿用旧版生成的工程时，工作区和 target 可能仍叫 `CCDriver`。
3. 在 Xcode 的 Settings → Accounts 中登录自己的 Apple Account。
4. 选择对应的 App target，在 Signing & Capabilities 中启用 Automatically manage signing，选择自己的 Team。
5. 在运行目标中选择这台 iPhone，等待 Xcode 完成设备准备。
6. 按 Xcode 提示在 iPhone 上启用开发者模式；通常位于“设置 → 隐私与安全性 → 开发者模式”，启用后需要重启确认。

自动签名会由 Xcode 创建和管理所需证书及描述文件；“使用个人账号”并不代表完全不需要签名。参见 Apple 的[真机运行指南](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)和[开发者模式说明](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)。

### 安装可独立运行的版本

在 Xcode 选择 Product → Scheme → Edit Scheme，在 Run 的 Info 中把 Build Configuration 设为 **Release**，然后运行到 iPhone。

Release 构建会把前端代码打包进 App。安装后可以断开数据线，不需要运行 `pnpm start` 或 Metro；通过 NetBird 连接电脑端服务即可。Debug 构建用于开发，可能需要 Metro。

如果 iPhone 提示开发者尚未受信任，按系统提示到“设置 → 通用 → VPN 与设备管理”中检查开发者 App 的信任状态。

### 免费个人账号的有效期

可以使用免费的 Personal Team 安装到自己的设备。按 [Apple 当前说明](https://developer.apple.com/help/account/basics/about-your-developer-account/)，此类描述文件自签发起有效期为 7 天，过期后需要重新构建并安装。

不必等到过期才重新安装；重新签名安装可以在到期前完成，但现有 App 不会自行续签。更新时使用相同的 bundle ID 和签名团队，直接覆盖安装。

## 4. 填写连接信息

先让手机连上 NetBird。电脑端点「手机配对 → 显示配对码」，或在交互终端运行 `agentpocket-hub pair`。有多份配置时加 `--profile 名称`。从源码构建的程序可直接运行 `./target/release/agentpocket-hub pair`。

首次连接点「扫描电脑二维码」。已有配置时，点工作台顶部的连接名称，选「连接配置 → ＋ 添加 → 扫描二维码」。核对地址后点「保存并连接」。无法使用相机时，选「粘贴电脑连接码」，粘贴 `pair` 显示的完整一行，再点「导入并检查」。二维码和连接码都包含访问凭据，切勿转发。

手动添加时，从[配置目录](hub.md#扫码连接)读取当前配置的 `access-token` 文件，在本人设备上完成填写。

| App 中的字段 | 填写内容                                                             |
| ------------ | -------------------------------------------------------------------- |
| 配置名称     | 选填，例如“公司”或“家里”。多个网络使用相同地址时，用不同的名称区分。 |
| 服务器地址   | Hub 监听的完整地址，例如 `http://100.80.10.20:8787`                  |
| 访问令牌     | 电脑上令牌文件中的完整一行                                           |

地址包含 `http://` 和端口，不加 `/12`，也不加 `/api/herdr/agents` 等路径。这个流程使用 NetBird 内的 HTTP 地址，请与服务打印的协议保持一致。

点击“保存并连接”。首次遇到本地网络访问提示时，允许访问。连接成功后，工作台会列出当前 Herdr Core 中的会话，可以点开查看终端内容。新版的历史查看和 Claude 点选功能需要电脑端服务也更新到同一版本。

地址和令牌通过 Expo SecureStore 保存在手机上，下次打开时恢复上次使用的连接。使用多个 NetBird 网络时，可在「设置 → 连接配置」中添加和切换，详见[切换网络和配置](introduction.md#切换-netbird-网络和连接配置)。

## 5. 验证一次完整操作

1. 在电脑 Herdr 中打开一个你能操作的会话。
2. 在手机工作台找到它并打开，核对实际终端内容。
3. 会话空闲时发送一条普通消息，确认电脑上也收到。
4. 下次遇到支持的授权或单选题时，先看清上方内容，再直接点选答案。

不要为了测试连接而批准陌生命令。完整操作说明见[产品介绍与使用](introduction.md)。

## 保持电脑可访问

手机可用的前提是：Mac 保持唤醒、网络正常、NetBird 在线，Herdr 和电脑端服务都在运行。

长时间运行任务时，可在接通电源的 Mac 上调整睡眠设置；临时需要保持唤醒时，可另开终端运行：

```sh
caffeinate -s
```

该选项在接通交流电时防止系统睡眠，结束后可按 Ctrl+C。它不会替你启动 Herdr 或电脑端服务。

服务支持通过 NetBird 跨网络访问，两端不必连接同一个 Wi-Fi，但设备之间仍需能通过 NetBird 建立连接。

## Android 构建

准备好本机 Android SDK、JDK、Node.js 24+ 和 pnpm 10.12.1。在 `apps/mobile/.env.local` 里设置 `AGENTPOCKET_ANDROID_PACKAGE`，例如 `com.example.agentpocket.dev`，使用时换成自己的包名。在仓库根目录生成原生工程。

```sh
pnpm install --frozen-lockfile
pnpm --dir apps/mobile exec expo prebuild --platform android
```

在生成的 Android 工程中配置自己的发布签名，然后从仓库根目录运行以下命令。

```sh
(cd apps/mobile/android && ./gradlew assembleRelease)
```

在 `apps/mobile/android/app/build/outputs/apk/release/` 查找产物。覆盖安装必须使用原应用的包名和签名密钥。请勿提交签名配置、密钥或安装包。

## 更新

Hub 按[保留原配置的升级流程](hub.md#更新)操作。手机端保留原来的应用标识和签名，在根目录运行 `bash scripts/ios.sh` 或重新构建 Android APK。请勿先卸载原 App。

## 故障排查

### 先区分网络问题和令牌问题

在手机 Safari 打开以下地址，把 IP 和端口换成自己的：

```text
http://100.80.10.20:8787/api/herdr/agents
```

Safari 不会自动携带 App 保存的令牌，因此看到“访问令牌不正确”或 HTTP 401，表示已经能访问这台服务；这只是连通性检查。接下来在 App 中填写正确令牌。

如果浏览器也超时，则先排查 NetBird、访问策略、Mac 是否唤醒，以及服务是否正在监听正确的 IP 和端口。

| 现象                                 | 检查与处理                                                                                          |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `fetch failed`、请求被取消或连接超时 | 先做上面的 Safari 检查；确认两端 NetBird 在线、手机 → Mac 的 TCP 端口已允许、Mac 未睡眠、服务未退出 |
| 手机 Peers 看不到 Mac                | 检查是否同一 NetBird 网络，以及设备是否属于策略覆盖的组；Connected 本身不保证两台设备互访           |
| NetBird 策略已允许但仍然超时         | 检查 macOS 系统防火墙或第三方防火墙是否拦截 Hub 进程的 TCP 入站连接，并确认 Hub 绑定的是 NetBird IP |
| App 提示访问令牌不正确               | 从当前配置实际使用的 `access-token` 重新复制完整一行，确认没有填成 NetBird 的令牌                   |
| App 提示 Hub 已重启                  | 刷新后再操作，让 App 获取新的服务状态                                                               |
| 已连接但没有预期会话                 | 在电脑确认会话确实由当前 Herdr Core 管理；检查服务的 `--socket`，清除手机端的机器、状态和搜索筛选   |
| 看不到远程机器会话                   | 先在电脑的 `hc machine ls` 和 Herdr 中确认远程机器在线、会话可见；手机沿用这些已有连接              |
| 终端内容有文字但没有电脑上的颜色     | Herdr Core 可能返回纯文本；可以在“更多 → 会话配色”调整背景和文字颜色，但不会恢复未传来的高亮        |
| 没有直接点选按钮                     | 只有受支持且已识别的提示会显示；先确认手机与电脑服务均已更新，其余提示使用终端按键                  |
| 提示已变化或已处理                   | 查看刷新后的提示再决定；不要重复点击旧选项                                                          |
| 上次发送结果未确认                   | 先看电脑或手机的最新输出，核对是否已执行，再点“已核对输出”；App 不会自动重发                        |
| 服务提示端口已被占用                 | 检查是否已有服务在运行；不要重复启动。改用新端口时同步修改 NetBird 策略和手机地址                   |
| Xcode 找不到手机                     | 解锁并重新连接，确认信任关系，在 Devices and Simulators 中等待设备就绪                              |
| Xcode 无法注册 bundle ID             | 首次安装的新开发者改用自己的唯一标识，重新生成工程并检查 Team                                       |
| Debug App 提示找不到开发服务器       | 日常使用请安装 Release 构建，避免依赖 Metro                                                         |
| 个人签名 App 到期后无法打开          | 使用原来的 bundle ID 和团队，重新签名并覆盖安装                                                     |

需要反馈问题时，请附上 App 提示、系统和工具版本，以及打码后的服务启动信息。不要附访问令牌或包含私人会话内容的完整输出。
