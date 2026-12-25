<p align="center">
  <img src="assets/icon.png" width="96" alt="AgentPocket icon" />
</p>

# AgentPocket

**English** · [简体中文](README.zh-CN.md)

**Pick up a running Claude Code or Codex session from your phone.**

AgentPocket connects to your Mac or Linux server over NetBird. While you're away from your desk, you can read terminal output and send follow-up instructions. When you return, continue in the same terminal.

<p align="center">
  <img src="assets/agentpocket-sketch.jpg" width="760" alt="AgentPocket sketch showing Claude Code and Codex sessions on the left and a follow-up request to test dark mode in Codex on the right." />
  <br />
  <em>Pick a session and ask Codex to test dark mode, too. Illustrated with sample data.</em>
</p>

**Herdr and Rex share one gateway on each host, so you only need to pair once.** Herdr supports remote sessions, images, and touch controls for recognized approval prompts. With Rex, you can read terminal output, scroll through history, and send single-line messages and key presses.

[Install the gateway](docs/host.en.md) · [Roadmap](#roadmap) · [Documentation](#documentation)

## How it connects

If you're upgrading from CCDriver Mobile, your saved connections still work. The management command is still `ccdriver-host`, and pairing codes still start with `ccdriver:v1:`.

- Herdr runs your agents and manages local and remote sessions.
- One gateway on your computer connects to Herdr Core and Rex. Pair your phone once to access both.
- The mobile app gives you a session list, a terminal reader, and touch controls.
- NetBird provides the private network and controls which devices can reach the gateway.

The app uses HTTP over NetBird. Your agents keep running in their existing sessions, and Herdr continues to handle remote connections.

## Current support

**Herdr Core** is the primary backend. The app supports the following workflows.

- Find sessions by status — needs attention, working, ready for review, or waiting for input.
- See local terminals and remote sessions connected through `hc machine`.
- Search sessions, filter by machine, pin favorites, and switch between saved connections.
- Follow live terminal output and scroll back up to 1,000 lines.
- Switch between reader and terminal views, with code blocks, tool output, and unified diffs.
- Respond to recognized approval prompts, questions, and single-choice menus from Codex, Claude, and other agents.
- For supported Codex prompts, tap a numbered choice. Remembering a rule requires a second confirmation showing its scope. With older gateways, use the terminal for this choice.
- Navigate supported terminal menus, including some multi-select menus. Model selection stays in Herdr's terminal.
- Send messages, type directly into a terminal, and use common terminal keys.
- Attach images and view, save, or share images from session output.
- Read a cached preview while a session reconnects. Only a live screen enables input or approvals. The phone keeps text previews for up to 24 sessions in memory for 15 minutes.
- Gateway 0.1.3 adds priority previews for waiting sessions and streams screen changes. A new stream starts with a complete screen. Older gateways and interrupted streams fall back to polling.
- Check the terminal before retrying an action whose delivery the app couldn't confirm. The app never resends it automatically.
- Keep drafts, pending attachments, and color preferences separate for each session.
- Install and manage the gateway as a background service and pair by QR code.

**Build the mobile app from source.** Sign and install it with Xcode or export an IPA for iOS. Build your own APK for Android. GitHub Releases contain only the macOS and Linux gateway. We've tested Herdr on a Mac and a physical iPhone. Android still needs device testing.

**Rex IDE support is experimental.** Rex and Herdr share a gateway, port, and access token. The session list identifies the backend for each terminal. Rex supports terminal output, scrollback, single-line input, and key presses. Editor access and touch approval cards are still pending. See [Set up Rex IDE](docs/host.en.md#experimental-rex-ide-support).

## Install the gateway

Connect to NetBird on your Mac or Linux computer. Start Herdr, Rex, or both, then run the installer.

```sh
curl -fsSL https://github.com/ryzn0518/agentpocket/releases/latest/download/install.sh | bash
```

The installer detects your NetBird address, running Herdr Core or Rex services, and existing connections. It registers a background service and displays a QR code in the terminal. Scan it with AgentPocket to save the address and token, or paste the full connection code into the app. Run the same command again to update.

The installer downloads the latest published [GitHub Release](https://github.com/ryzn0518/agentpocket/releases). For pairing and configuration, follow the [gateway setup guide](docs/host.en.md). The [maintainer guide](docs/host-development.md) covers source builds, custom deployments, and releases in Simplified Chinese.

## Roadmap

Priorities may change as we learn from everyday use. The [project comparison](docs/comparison.md) explains which features we drew from other projects and where their scope differs.

### Near term

- Make installation, background operation, rollback, and connection recovery more reliable.
- Support more complex approvals, multi-select prompts, and multi-step forms.
- Improve iOS release builds on physical devices, including builds that run without a Metro server.
- Test Android installation, connectivity, and everyday workflows.
- Verify Rex connectivity, common agent status reports, and refresh performance across multiple windows on macOS and iPhone.

### Medium term

- Test multiline paste, touch approvals, and event notifications in Rex.
- Document which Herdr Core versions support session files, images, and terminal menus.
- Add support for more agents and prompt formats based on user feedback.
- Explore improvements to device pairing and connection management.

### Longer-term ideas

- Distribute builds to a regular group of testers through TestFlight or another channel.
- Explore starting agents, following chat threads, and working with projects from a phone while keeping Herdr's existing session model.
- Explore Rex chat history, workspaces, and actions across sessions.

## Documentation

The [gateway installation guide](docs/host.en.md) is available in English. The following guides are in Simplified Chinese.

- [Product overview and everyday use](docs/introduction.md)
- [Gateway installation](docs/host.md)
- [Build from source, configure NetBird, and troubleshoot connections](docs/install.md)
- [Architecture and network design](docs/architecture.md)
- [Feature comparison with related projects](docs/comparison.md)
- [Gateway maintenance and releases](docs/host-development.md)

## Development

Use Node.js 24 or later and pnpm 10.12.1.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm format:check
```

Run `pnpm start` for mobile development. To install the gateway from source, run `node install.mjs`. For foreground debugging, run `pnpm gateway --bind <NETBIRD_IPV4>` with your computer’s NetBird IPv4 address.

Set `AGENTPOCKET_IOS_BUNDLE_ID` or `AGENTPOCKET_ANDROID_PACKAGE` in an untracked `.env.local` file before generating the native project. For upgrades, use the same application identifier and signing credentials as the installed app.

On a Mac, connect your iPhone and run `pnpm ios:install` to build and install the Release configuration. Keep source compilation enabled for native Expo modules. After dependency changes, verify the Release build on a physical device.

## License and credits

AgentPocket is released under the [MIT License](LICENSE).

- The client, controller, and gateway originated in the Herdr integration in the T3 Code workspace. See the [T3 Code MIT license](licenses/t3code-MIT.txt).
- The approval and single-choice prompt parsers, terminal captures, and ANSI parser reuse code and fixtures from [AltanS/collie](https://github.com/AltanS/collie) at `d7d7ca2`. See the [Collie MIT license](licenses/collie-MIT.txt).
- [tuan3w/herdr-mobile](https://github.com/tuan3w/herdr-mobile) inspired the status groups, touch response cards, session switcher, and terminal interactions. No GPL-licensed Dart code was copied.
