# 开发和发布 AgentPocket Hub

应用和服务在同一个仓库，版本可以分别发布。Rust 使用根目录的 Cargo 工作区，手机端、桌面界面共用 pnpm 工作区。所有命令从仓库根目录执行。

## 代码放在哪里

| 路径                        | 变更范围                                          |
| --------------------------- | ------------------------------------------------- |
| `apps/mobile/src/herdr`     | 手机客户端、数据校验和控制器                      |
| `apps/desktop/src`          | macOS 桌面界面                                    |
| `apps/desktop/src-tauri`    | 桌面命令、窗口和菜单栏                            |
| `crates/hub/src/server`     | HTTP 接口、Herdr 和 Rex、终端、附件与只读状态接口 |
| `crates/hub/src/management` | 发现配置、配对、系统服务、安装和脱敏诊断          |
| `crates/hub/src/cli.rs`     | 命令行参数和输出                                  |
| `protocol`                  | 跨端协议测试和终端样例                            |

桌面端调用同一份 Rust 管理代码。后台进程使用每份配置下的独立可执行文件，关闭桌面窗口或退出应用不会关掉它。服务器只需安装 Hub。请勿在构建脚本中自动替换正在运行的程序或迁移凭据。

## 构建和验证

Hub 的构建只需要稳定版 Rust 和系统编译工具。原生构建脚本使用锁定依赖，并替换二进制中可能出现的开发者路径。

```sh
bash scripts/build-native.sh hub
target/release/agentpocket-hub --help
cargo fmt --all --check
cargo test --locked -p agentpocket-hub
bash scripts/test-installer.sh
```

应用使用 Node.js 24+ 和 pnpm 10.12.1。`pnpm test:protocol` 使用手机端的实际客户端，通过随机回环端口访问临时 Hub 和模拟的 Herdr。安装器测试使用离线文件和临时主目录。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm test:protocol
pnpm format:check
```

macOS 上还可以运行 `pnpm desktop:build`。生成前端资源后可执行 `cargo test --workspace --locked --release`，详见[桌面构建](desktop.md)。

## 本机打包

```sh
bash scripts/package-hub.sh
AGENTPOCKET_RELEASE_DIR="$PWD/dist/hub" bash install.sh --help
```

`dist/hub` 包含本机架构的二进制、安装脚本、许可证和 `SHA256SUMS`。离线部署时使用绝对路径指定本地发布目录。终端命令和服务按配置独立升级，详见[升级步骤](hub.md#更新)。

## 发布范围

[Hub 发布工作流](../.github/workflows/hub-release.yml) 在拉取请求和主分支执行验证。发布标签格式为 `hub-v<版本号>`，与 `crates/hub/Cargo.toml` 中的版本一致。只有对应标签才触发发布任务。

发布文件限定为 macOS 和 Linux 的 arm64、x64 四个 Hub 程序、`install.sh`、`LICENSE` 和 `SHA256SUMS`。不要上传整个构建目录、桌面临时签名包、IPA、APK、签名材料、个人配置、日志或配对信息。
