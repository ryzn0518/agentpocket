<p align="center">
  <img src="apps/desktop/src-tauri/icons/icon.png" width="112" alt="AgentPocket icon" />
</p>

# AgentPocket

**Use the same Claude Code or Codex session on your phone and Mac.**

You asked Codex to run the tests before you left. On the way out, you remember dark mode. Open the same terminal on your phone and ask it to check that, too. If Claude Code is waiting for permission on another machine, you can review the command on your phone.

Your phone connects to **AgentPocket Hub** over NetBird. Pair once to reach the local and remote terminals already connected to Herdr on that host. You can also connect Rex.

Back at your Mac, open **会话工作台** (Sessions) in AgentPocket Hub. Press `⌥↓` to jump to the next session that needs attention. Review a command, approve it once or decline it. Press `⌘↩` to send a reply.

Claude Code and Codex manage their own conversation context. Herdr manages the terminals. If your phone disconnects, you can reconnect to the same running session. AgentPocket cannot reconstruct a session that has ended.

[Get started](#get-started) · [Mac app](#1-start-hub-on-your-computer) · [Connect Rex](docs/hub.en.md#experimental-rex-ide-support) · [Upgrade](docs/hub.en.md#profiles-and-services) · [简体中文](README.zh-CN.md)

<p align="center">
  <img src="docs/assets/agentpocket-sketch.jpg" width="640" alt="A phone lists Claude Code and Codex sessions. The next screen asks Codex to test dark mode in the same terminal." />
  <br />
  <em>Your phone and computer share the same terminal. Illustration with sample sessions.</em>
</p>

## Get started

Open [Herdr](https://herdr.dev/download/) on your Mac or Linux host. Connect it and your phone to the same NetBird network. Allow the phone to reach the host on Hub’s TCP port, which defaults to `8787`. You can use an existing network.

**Build the mobile app yourself.** Sign and install the iOS app or export an IPA with your own credentials. For Android, build your own APK. Run the commands below from the repository root. If you already have Hub and the app, [skip to pairing](#3-pair-and-verify).

### 1. Start Hub on your computer

**On macOS**, AgentPocket Hub includes the session workspace, connection diagnostics, background service controls and phone pairing. Install the Xcode Command Line Tools, stable Rust, Node.js 24+ and pnpm 10.12.1.

```sh
pnpm install --frozen-lockfile
pnpm desktop:build
open "target/release/bundle/macos/AgentPocket Hub.app"
```

The button at the bottom left opens NetBird or its [official installation guide](https://docs.netbird.io/get-started/install/macos). On first use click **新建** (New), confirm, then click **启动** (Start). Check the port the Mac app selected when configuring NetBird.

One Mac Hub follows [multiple named NetBird networks](docs/hub.en.md#one-mac-multiple-netbird-networks). Switch networks in NetBird, then click **添加** (Add) in Hub. Pair the phone once per network.

When the app shows **运行正常** (Healthy), choose **手机配对 → 显示配对码** (Pair phone → Show code). Hub keeps running after you quit the app.

<details>
<summary>Preview the Mac app</summary>

![Mac workspace with sample sessions, terminal output and a one-time approval](docs/assets/desktop-workspace.png)

![AgentPocket Hub on macOS showing sample session counts, connection checks and a NetBird shortcut](docs/assets/desktop-overview.png)

[Desktop guide in Chinese](docs/desktop.md)

</details>

**On Linux or a Mac without the desktop app**, use the installer in the repository root or download and inspect `install.sh` from the [latest Hub release](https://github.com/ryzn0518/agentpocket/releases/latest). For a first install, run these commands in a private, interactive terminal. Skip this step if the desktop app already started your service.

```sh
bash install.sh --dry-run
bash install.sh
~/.local/bin/agentpocket-hub pair
```

The first command checks your setup. The second downloads and verifies the matching binary, then installs and starts Hub. The last one shows your QR and text codes. The standalone Hub runs without Node.js or Rust. See [building from source](docs/hub.en.md#build-from-source) or [upgrading an existing profile](docs/hub.en.md#profiles-and-services).

### 2. Build the mobile app

Use Node.js 24+ and pnpm 10.12.1. Set your application ID in the ignored `apps/mobile/.env.local` file. For an upgrade, keep the original application ID and signing identity.

- **iPhone** requires iOS 18+, a Mac, Xcode and CocoaPods. Set `AGENTPOCKET_IOS_BUNDLE_ID`, connect and unlock the device, then run `pnpm ios:install`. The Release build runs without Metro.
- **Android** requires the Android SDK and a JDK. Set `AGENTPOCKET_ANDROID_PACKAGE`, run `pnpm install --frozen-lockfile` and `pnpm --dir apps/mobile exec expo prebuild --platform android`. Configure signing in the generated project, then run `./gradlew assembleRelease` from `apps/mobile/android`.

### 3. Pair and verify

Tap **扫描电脑二维码** (Scan QR code), check the host and port, then tap **保存并连接** (Save and connect). If the Mac app hides the QR code, click **显示配对码** again. Open a familiar session and check its latest output against the computer.

You can also paste the full text code from `pair` or [enter the Hub address and token manually](docs/hub.en.md#first-connection). **Both codes contain the access token. Keep them private.** If the connection times out, see [troubleshooting](docs/hub.en.md#troubleshooting).

## What you can do

- **Work through pending sessions.** Tap **去处理** on the dashboard, then swipe left or right on the pending-session bar. Tap the session title to search or switch to any other terminal.
- **Read and reply.** A cached preview is read-only until the live screen arrives. Scroll back up to 1,000 lines, review diffs and images, and keep a separate draft for each session.
- **Answer Codex and Claude Code in place.** Tap **Yes** at the bottom right to approve once or **No** to decline. Each number selects the matching terminal option immediately. Check its wording first, since some choices also apply to future requests. If shortcuts are unavailable, use the terminal keys.
- **Reach other machines.** Terminals connected through Herdr’s `hc machine` appear automatically. For independent Hub hosts, save a connection profile for each and switch as needed.

| Terminal source                                                       | Mobile controls                                                                                                                                                       |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Herdr Core                                                            | Read output and history, send messages and keys, and respond to recognized Claude Code and Codex approvals. Image and attachment support depends on the Core version. |
| [Rex IDE (experimental)](docs/hub.en.md#experimental-rex-ide-support) | Read output and history, send single-line text and keys. Rex can share a Hub and pairing code with Herdr. Approval shortcuts and attachments require Herdr.           |

## Repository layout

The phone sends HTTP requests over NetBird. The Mac workspace connects to the same Rust Hub over a private Unix socket. Hub checks credentials and forwards requests to local Herdr Core or Rex. Both clients share the same terminal checks and approval receipts. Herdr manages its own remote connections.

| Directory                      | Purpose                                               |
| ------------------------------ | ----------------------------------------------------- |
| [apps/mobile](apps/mobile)     | React Native and Expo app for iOS and Android         |
| [apps/desktop](apps/desktop)   | Tauri and React app for macOS, including the menu bar |
| [crates/hub](crates/hub)       | Rust service, CLI and service management              |
| [protocol](protocol/README.md) | Wire contract, shared fixtures and integration tests  |
| [scripts](scripts)             | Builds, packaging and installer checks                |

## Roadmap

- **Mac and iPhone.** Verify reconnection, time to first output and handoffs between devices. Next on the desktop are pending-session notifications, file previews and code diffs.
- **More terminal controls.** Expand multi-select and multi-step prompts, test Rex refresh across windows, multiline input and events, and document file support across Herdr Core versions.
- **Under consideration.** TestFlight distribution, starting agents from a phone and browsing Rex chat history.

## Documentation

[Hub setup and troubleshooting](docs/hub.en.md) · [Wire contract](protocol/README.md)

Chinese guides cover [daily use](docs/introduction.md), [mobile builds](docs/install.md), [architecture](docs/architecture.md#请求路径), [comparisons with Collie, herdr-mobile and T3 Code](docs/comparison.md) and [Hub releases](docs/hub-development.md).

## Development

Use Node.js 24+, pnpm 10.12.1 and stable Rust. Run the checks from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm test:hub
pnpm test:protocol
pnpm format:check
cargo fmt --all --check
```

Run `pnpm start` for mobile development. Keep Expo native modules compiled from source when building for iOS.

## License and credits

AgentPocket is released under the [MIT License](LICENSE).

- The client, controller, and initial host integration originated in the Herdr integration in the T3 Code workspace. See the [T3 Code MIT license](licenses/t3code-MIT.txt).
- The approval and single-choice prompt parsers, terminal captures, and ANSI parser reuse code and fixtures from [AltanS/collie](https://github.com/AltanS/collie) at `d7d7ca2`. See the [Collie MIT license](licenses/collie-MIT.txt).
- [tuan3w/herdr-mobile](https://github.com/tuan3w/herdr-mobile) inspired the status groups, touch response cards, session switcher, and terminal interactions. No GPL-licensed Dart code was copied.
