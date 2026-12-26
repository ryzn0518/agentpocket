# AgentPocket Hub

Run Hub on a Mac or Linux host with Herdr Core or Rex. Your phone reaches it over NetBird. Herdr keeps its existing remote machine connections, so a phone paired to Hub can also operate those terminals.

## First connection

1. Connect both devices to your NetBird network. Allow the phone to reach the computer on the chosen TCP port, 8787 by default.
2. Start Herdr. Download and inspect `install.sh` from the [latest Hub release](https://github.com/ryzn0518/agentpocket/releases/latest) or use the copy in the repository root. For a first install, run the commands below. If you already have a profile, see [profiles and services](#profiles-and-services).

```sh
bash install.sh --dry-run
bash install.sh
~/.local/bin/agentpocket-hub pair
```

3. Open the mobile app, scan the QR code, check the host address and save the connection. You can also paste the entire `ccdriver:v1:` connection code. Both codes contain an access token. Keep them private.

For manual setup, select **手动填写连接** (Enter connection manually). In **服务器地址** (Server address), enter the computer’s NetBird address and actual Hub port, for example `http://100.80.10.20:8787`. In **访问令牌** (Access token), enter the contents of the profile’s `access-token` file. The default profile lives in `~/Library/Application Support/CCDriver/host/default/` on macOS or `~/.config/ccdriver-host/default/` on Linux. Linux respects `XDG_CONFIG_HOME`.

The installer downloads the binary for your platform, checks it against `SHA256SUMS`, installs it into `~/.local/bin`, creates a profile and starts it. Pass `--cli-only` for just the executable.

## Build from source

As an alternative, with stable Rust and system build tools installed, run these commands from the repository root.

```sh
bash scripts/build-native.sh hub
./target/release/agentpocket-hub install --dry-run
./target/release/agentpocket-hub install
./target/release/agentpocket-hub pair
```

## Profiles and services

If you built from source, replace `agentpocket-hub` in the examples below with `./target/release/agentpocket-hub` from the repository root.

Use `--profile NAME` when managing multiple configurations. `install` sets up a LaunchAgent on macOS or a systemd service on Linux. For foreground use, run `init` once and then `run`. Run `pair` in a separate interactive terminal. On macOS you can also use the [desktop app](desktop.md).

- `status`, `doctor` and `logs` show local diagnostics. Logs contain event categories only.
- `start`, `stop` and `restart` act on one managed profile. `uninstall` removes its service registration and retains its settings and token.
- `--socket` selects a Herdr Core socket by absolute path. `--port` changes the listener port. `--bind` selects a local NetBird IPv4 address or loopback for local testing.
- To upgrade, stop the profile with the installed manager, then use the new binary to run `update --profile NAME` followed by `start --profile NAME`. If address and credentials are unchanged, your existing phone pairing still works.

### One Mac, multiple NetBird networks

In NetBird, switch to another named profile. In AgentPocket Hub, choose **添加** (Add) next to NetBird and confirm the name. One macOS service follows the active profile, with a separate port setting and token for each network. It waits on unknown networks. On the phone, select the saved connection for that network.

To combine two existing macOS services, stop both and use the new binary to run `update --profile studio`, `merge-network --profile studio --from lab`, then `start --profile studio`. Both must use automatic binding, distinct named networks and the same terminal and NetBird settings. The source must have a single network. This removes the extra LaunchAgent and preserves both pairings.

## Experimental Rex IDE support

Start Rex and pass its CLI path when creating a profile.

```sh
agentpocket-hub install --profile studio --port 8790 --rex-bin "$(command -v rex)"
agentpocket-hub pair --profile studio
```

If Herdr is running, Hub can include both backends. To select a specific Rex instance, pass `--rex-socket`. Rex supports reading terminal blocks, scrollback, single-line input and key presses. Approval shortcuts, files and uploads require Herdr.

## Troubleshooting

Visit `http://100.80.10.20:8787/api/herdr/health` in the phone browser using your own address. An HTTP 401 is expected without the token. A timeout points to the network, firewall, sleeping computer or listener. If the app connects but shows no sessions, check the selected profile and running terminal backend.

[Back to AgentPocket](../README.md)
