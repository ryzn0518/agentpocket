# 在电脑上安装 AgentPocket

[English](host.en.md) · **简体中文**

先在电脑打开需要接入的终端服务，并让手机和电脑连接同一个 NetBird 网络。安装器可以同时接入 Herdr 和 Rex。Rex 目前为[实验功能](#rex-ide-实验支持)。

## 一条命令安装

在运行 Herdr、Rex 或两者的 Mac 或 Linux 电脑上执行：

```sh
curl -fsSL https://github.com/ryzn0518/agentpocket/releases/latest/download/install.sh | bash
```

安装器从[最新正式 Release](https://github.com/ryzn0518/agentpocket/releases/latest)下载并校验安装包。也可下载完整独立包；已有 Node.js 24+ 时，解压后执行 `node install.mjs`，同样自动检测，不需要任何参数。源码构建与发布操作见[维护者说明](host-development.md)。

安装过程会自动：

1. 下载并校验完整安装包；复用可用的 Node，缺少时准备 AgentPocket 自己的运行环境，不替换系统 Node。
2. 读取当前 NetBird 的地址和网络配置。
3. 检测本机运行的 Herdr Core 和 Rex。沿用同一网络的手机令牌，首次安装时自动创建。
4. 安装后台服务并验证启动结果，显示手机二维码和连接码。

你无需填写 `bind`、socket 路径、端口或令牌文件，也不需要 Git、pnpm、npm、Expo、Xcode。多个 Herdr 环境或不同的旧令牌无法唯一判断时，才显示选项让你选择。未连接 NetBird 或未检测到任何终端服务时，会明确提示你先完成这一步，不会创建另一套 Herdr。

目前支持 macOS 和 Linux 后台服务。自动准备运行环境支持 arm64、x64 的 macOS 和 glibc Linux；Alpine 可使用已有 Node.js 24+。Linux 普通用户使用用户级 systemd，root 安装使用系统级 systemd；没有 systemd 的特殊部署见维护者说明。

## Rex IDE 实验支持

一个 AgentPocket 网关可以同时连接 Herdr 和 [Superlogical Rex](https://www.superlogical.com/rex/download)，也可以只用其中一个。共用同一地址、令牌和后台服务。已有手机连接继续有效。持有这套令牌的设备可以操作两个服务中的终端。

上面的一键安装命令已包含 Rex 支持。如需先检查将接入哪些服务，用运行这些服务的系统账号，在仓库根目录或独立包目录执行以下命令，需要 Node.js 24+。第一条只检查环境，确认检测结果包含需要的服务后再执行第二条。

```sh
node install.mjs setup --dry-run
node install.mjs setup
```

- 安装器自动寻找运行中的 Herdr Core 和 Rex CLI 可访问的本机服务。安装时只开了其中一个，后续打开另一个再运行一次 `setup` 即可。已经配置好的服务临时离线时，工作台仍可使用另一边，恢复后自动刷新。
- 默认端口为 `8787`，升级沿用原端口和令牌。端口未变化时无需修改 NetBird Policy，首次安装只需扫码一次。新版 App 会标记会话来源，搜索 `Rex` 或 `Herdr` 可以筛选。
- 如果旧版已经装了两个后台服务，选择原来手机使用的 Herdr 配置升级，可在上面两条命令后追加 `--profile 原配置名`。确认合并的连接可用后，可用 `~/.local/bin/ccdriver-host uninstall --profile rex` 移除旧的独立服务。仅当旧配置名确实为 `rex` 且它与升级的配置不同时执行。升级不会自动停用其他配置。
- 没找到 Rex 时，追加 `--rex-bin "$(command -v rex)"`，或直接指定 CLI 绝对路径。自定义 Rex 实例用 `--rex-socket "/绝对路径/server.sock"`，`--socket` 只指定 Herdr Core。两者都只填写本机路径。用 `~/.local/bin/ccdriver-host doctor` 分别检查两个服务。

手机显示已有会话中的终端，名称由会话、窗口和终端标签组成。支持纯文本屏幕、最多额外 1000 行历史、单行文字和按键。很长的行可能使可回看的行数减少。程序未上报可匹配的状态时，按普通终端操作。文字发送会附带回车，处理权限提示时请使用终端按键。暂未开放触屏授权卡片、文件、附件、事件订阅、编辑器和新建会话。

## 手机扫码连接

1. 安装完成后，电脑终端会显示二维码。
2. 在手机 AgentPocket 的“设置 → 连接配置”选择“扫描电脑二维码”。
3. 扫描后确认电脑地址，点“保存并连接”。

二维码同时带有地址、配置名称和访问令牌，不需要分别填写。它只能在你自己的设备之间传递。App 仍通过 NetBird 内的 HTTP + Bearer 连接，凭据保存在原来的 Keychain 中。

如果安装终端没有保留二维码，可以在电脑运行下面的命令重新显示：

```sh
~/.local/bin/ccdriver-host pair
```

二维码无法扫描时，可以在手机中选择“粘贴电脑连接码”，使用 `pair` 命令同时显示的完整连接码。非交互式安装不会把连接码写入自动化日志，完成后会提示使用这个命令。

## 装好以后

可以关闭安装终端。Mac 的服务随当前用户登录启动。Linux root 安装的系统服务随系统启动，退出登录后继续运行；普通用户使用用户服务，若要求退出登录后继续运行，由管理员按主机策略配置用户 lingering。电脑仍需保持唤醒，使用中的终端服务和 NetBird 仍需在线。

服务异常退出会由系统重启。默认自动检测模式会读取 NetBird 当前地址，网络恢复后重试；检测到切换到了另一套 NetBird 网络时，该连接不会跟着跨网络监听。在新的 NetBird 网络再次运行安装命令，会管理对应的独立连接。

默认使用 8787；若端口已有其他服务，自动寻找附近空闲端口，不停止现有服务。安装结果会明确显示端口，NetBird 的访问策略需允许这个端口。如果希望保留旧前台网关的 8787 地址，可先正常退出对应的旧网关，再运行安装命令；Herdr 会话继续运行。

## 更新

重新运行同一条一键安装命令即可下载最新正式版，自动找到并更新当前网络的已有安装。令牌、Herdr 会话和原端口继续保留，更新后的服务检查失败时尝试恢复旧程序和配置。

这里的“最新”指 GitHub Releases 发布的正式版，不是源码分支的未发布改动。安装命令会启动该连接；如需更新后仍保持停止，使用维护者说明中的 `update` 命令。

## 排查或停止

```sh
~/.local/bin/ccdriver-host status
~/.local/bin/ccdriver-host doctor
~/.local/bin/ccdriver-host logs
~/.local/bin/ccdriver-host restart
~/.local/bin/ccdriver-host stop
```

默认选择当前 NetBird 网络的已有安装，不需要记住配置名。多套配置无法唯一确定时会让你选择。要卸载后台服务：

```sh
~/.local/bin/ccdriver-host uninstall
```

卸载只停止并移除这一套后台服务，保留连接信息、令牌、程序和日志；不会停止 Herdr 或删除会话。再次运行安装命令即可恢复。
