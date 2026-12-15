# Install AgentPocket on your computer

**English** · [简体中文](host.md)

Start the terminal services you want to use and connect your phone and computer to the same NetBird network. The installer supports Herdr, Rex, or both. See [Experimental Rex IDE support](#experimental-rex-ide-support).

## One-command installation

Run the installer on the Mac or Linux computer that runs Herdr, Rex, or both.

```sh
curl -fsSL https://github.com/ryzn0518/agentpocket/releases/latest/download/install.sh | bash
```

The installer downloads and verifies the gateway package from the [latest GitHub release](https://github.com/ryzn0518/agentpocket/releases/latest). If you already have Node.js 24 or later, you can also download the standalone archive, extract it, and run `node install.mjs` from the extracted directory. The [maintainer guide](host-development.md) covers source builds and releases in Simplified Chinese.

The installer handles four steps.

1. Verifies the package and uses a compatible Node.js installation if available. Otherwise, it installs a private runtime for AgentPocket and leaves your system Node.js unchanged.
2. Reads your current NetBird address and network profile.
3. Detects local Herdr Core and Rex services. It reuses an existing phone token for this network when available or creates a new one.
4. Installs and checks the background service, then displays a QR code and a connection code.

You can leave the bind address, socket path, port, and token file to the installer. You don't need Git, pnpm, npm, Expo, or Xcode on a computer that only runs the gateway. If several Herdr environments or tokens match, the installer asks you to choose. If NetBird is unavailable or no terminal service is detected, it tells you what to start. It never starts another Herdr instance.

The background service supports macOS and Linux. Automatic runtime installation works on arm64 and x64 Macs and on glibc-based Linux systems with those architectures. On Alpine, install Node.js 24 or later first. Linux uses a systemd user service for regular users and a system service for root. For hosts without systemd, see the [maintainer guide](host-development.md).

## Experimental Rex IDE support

One AgentPocket gateway can connect to Herdr, [Superlogical Rex](https://www.superlogical.com/rex/download), or both. They share an address, access token, and background service. Existing phone connections keep working. **Any device with that token can control terminals in both services.**

The one-line installer above includes Rex support. To preview the services it will connect to, sign in as the user who runs them. Run these commands from a source checkout or standalone package with Node.js 24 or later. The first command previews the configuration. Check that it lists the services you expect before running the second.

```sh
node install.mjs setup --dry-run
node install.mjs setup
```

- Setup detects a running Herdr Core and a local Rex server accessible through the Rex CLI. If you add a service later, start it and run `setup` again. If one configured service goes offline, you can keep using the other. Sessions from the offline service reappear automatically when it reconnects.
- The default port is `8787`. Upgrades keep the existing port and token. If the port stays the same, your NetBird policy can stay the same. Pair once on first installation. In the updated app, search for `Herdr` or `Rex` to filter sessions by backend.
- If you previously installed two background services, upgrade the Herdr profile your phone already uses. Append `--profile <existing-name>` to both commands above. Once you have verified both backends on that connection, you can remove the old standalone service with `~/.local/bin/ccdriver-host uninstall --profile rex`. Run this only if the old profile is named `rex` and is separate from the profile you upgraded. Setup leaves other profiles running.
- If discovery misses Rex, append `--rex-bin "$(command -v rex)"` or provide the absolute path to the CLI. Use `--rex-socket "/absolute/path/server.sock"` for a custom Rex instance and `--socket` for Herdr Core. Both sockets must be local. Run `~/.local/bin/ccdriver-host doctor` to check each service.

The phone lists terminals from existing Rex sessions using their session, window, and terminal labels. You can read plain text, scroll back up to 1,000 additional lines, and send single-line text and key presses. Very long lines can reduce the available history. If a program doesn't report a recognizable status, use it as a regular terminal. Sending text also sends Enter. Use the terminal keys to respond to permission prompts. Rex support doesn't yet include touch approval cards, files, attachments, event subscriptions, editor access, or session creation.

## Pair your phone

1. After installation, look for the QR code in your computer's terminal.
2. In AgentPocket, open **Settings → Connections** and choose **Scan computer QR code**.
3. Scan the code, confirm the computer's address, and select **Save and connect**.

The QR code contains the address, profile name, and access token. Share it only between your own devices. The app uses HTTP with a Bearer token over NetBird and stores the credentials in Keychain on iOS.

You can display the code again from your terminal.

```sh
~/.local/bin/ccdriver-host pair
```

If scanning fails, choose **Paste computer connection code** in the app and paste the full code printed by `pair`. Non-interactive installations tell you how to run this command and keep the code out of automation logs.

## After installation

You can close the installation terminal. On macOS, the service starts when you sign in. On Linux, a system service installed by root starts at boot and stays active after logout. For a user service, ask your administrator about systemd user lingering if it needs to stay active after logout. Keep your computer awake and leave NetBird and the terminal services running.

The system restarts the gateway if it exits unexpectedly. In automatic mode, the gateway reads the current NetBird address and retries when the network recovers. If you switch NetBird networks, the existing profile won't listen on the new network. Run setup on that network to manage a separate connection.

The gateway tries port `8787` first. If another service is using it, the installer selects a nearby free port and leaves that service running. Allow the port shown by the installer in your NetBird policy. To keep port `8787` when replacing an older foreground gateway, exit that gateway normally before installing. Your Herdr sessions will keep running.

## Update

Repeat the one-command installation to update the existing profile on the current network to the latest published release. The installer preserves your token, port, and Herdr sessions. If the updated service fails its health check, the installer tries to restore the previous program and configuration.

The release installer only installs published builds. To use unreleased changes, run setup from the corresponding source checkout. Setup starts the service. To update a stopped service and leave it stopped, use the `update` command described in the [maintainer guide](host-development.md).

## Troubleshoot or stop the gateway

```sh
~/.local/bin/ccdriver-host status
~/.local/bin/ccdriver-host doctor
~/.local/bin/ccdriver-host logs
~/.local/bin/ccdriver-host restart
~/.local/bin/ccdriver-host stop
```

The CLI selects the existing profile for the current NetBird network. If more than one matches, it asks you to choose.

Use the following command to uninstall the selected background service.

```sh
~/.local/bin/ccdriver-host uninstall
```

This stops and removes only the selected service. Your connection settings, token, program files, and logs remain on disk. Herdr and Rex continue running, and your sessions are preserved. Run setup again to restore the service.
