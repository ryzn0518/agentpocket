import { execFile, spawn } from "node:child_process";
import type { HostConfig, HostEnvironment, HostPaths } from "./hostConfig.ts";

export type CommandResult = { code: number; stdout: string; stderr: string };
export type CommandRunner = (
  file: string,
  args: string[],
) => Promise<CommandResult>;
export const runCommand: CommandRunner = (file, args) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: 15_000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          stdout,
          stderr,
        });
      },
    );
  });

const xml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
const unitValue = (value: string) =>
  value.replace(/%/g, "%%").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const unitArg = (value: string) =>
  `"${unitValue(value).replace(/\$/g, "$$$$")}"`;
const shellArg = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
export const launcherMarker = "# CCDriver host launcher";

export function renderLauncher(config: HostConfig) {
  return `#!/bin/sh\n${launcherMarker}\nexec ${shellArg(config.node)} ${shellArg(config.runtime)} "$@"\n`;
}

export function renderService(
  environment: HostEnvironment,
  paths: HostPaths,
  config: HostConfig,
) {
  const args = [config.node, config.runtime, "serve", "--config", paths.config];
  if (environment.platform === "darwin")
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${xml(paths.label)}</string>
<key>ProgramArguments</key><array>${args.map((s) => `<string>${xml(s)}</string>`).join("")}</array>
<key>WorkingDirectory</key><string>${xml(paths.state)}</string>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>10</integer>
<key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>${xml(paths.stdout)}</string>
<key>StandardErrorPath</key><string>${xml(paths.stderr)}</string>
</dict></plist>
`;
  return `[Unit]
Description=AgentPocket host (${config.profile})
After=network.target

[Service]
Type=simple
ExecStart=${args.map(unitArg).join(" ")}
WorkingDirectory="${unitValue(paths.state)}"
Restart=on-failure
RestartSec=5
UMask=0077
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=${paths.scope === "system" ? "multi-user.target" : "default.target"}
`;
}

export class HostService {
  constructor(
    readonly environment: HostEnvironment,
    readonly paths: HostPaths,
    readonly run: CommandRunner = runCommand,
  ) {}
  get mac() {
    return this.environment.platform === "darwin";
  }
  get target() {
    return `gui/${this.environment.uid}/${this.paths.label}`;
  }
  get scopeArgs() {
    return this.paths.scope === "system" ? [] : ["--user"];
  }
  async command(file: string, args: string[]) {
    const result = await this.run(file, args);
    if (result.code !== 0)
      throw new Error(
        `${file} ${args[0]} 失败。${this.mac ? "请在当前登录用户的终端运行。" : this.paths.scope === "system" ? "系统服务管理器暂不可用；无 systemd 的主机可使用 run 前台运行。" : "请确认当前用户可用 systemd --user；无用户服务管理器时可使用 run 前台运行。"}\n${result.stderr.trim()}`,
      );
    return result;
  }
  async loaded() {
    const result = await this.run(
      this.mac ? "launchctl" : "systemctl",
      this.mac
        ? ["print", this.target]
        : [
            ...this.scopeArgs,
            "show",
            this.paths.label,
            "--property=LoadState",
            "--value",
          ],
    );
    return result.code === 0 && (this.mac || result.stdout.trim() === "loaded");
  }
  async running() {
    const result = await this.run(
      this.mac ? "launchctl" : "systemctl",
      this.mac
        ? ["print", this.target]
        : [...this.scopeArgs, "is-active", this.paths.label],
    );
    return (
      result.code === 0 &&
      (this.mac
        ? /\bstate = running\b/.test(result.stdout)
        : result.stdout.trim() === "active")
    );
  }
  async register() {
    if (!this.mac) {
      await this.command("systemctl", [...this.scopeArgs, "daemon-reload"]);
      await this.command("systemctl", [
        ...this.scopeArgs,
        "enable",
        this.paths.label,
      ]);
    }
  }
  async start() {
    if (await this.running()) return;
    if (this.mac) {
      if (await this.loaded())
        await this.command("launchctl", ["kickstart", this.target]);
      else
        await this.command("launchctl", [
          "bootstrap",
          `gui/${this.environment.uid}`,
          this.paths.service,
        ]);
    } else
      await this.command("systemctl", [
        ...this.scopeArgs,
        "start",
        this.paths.label,
      ]);
  }
  async stop() {
    if (this.mac) {
      if (await this.loaded())
        await this.command("launchctl", ["bootout", this.target]);
    } else
      await this.command("systemctl", [
        ...this.scopeArgs,
        "stop",
        this.paths.label,
      ]);
  }
  async unregister() {
    if (!this.mac)
      await this.command("systemctl", [
        ...this.scopeArgs,
        "disable",
        this.paths.label,
      ]);
  }
  async reload() {
    if (!this.mac)
      await this.command("systemctl", [...this.scopeArgs, "daemon-reload"]);
  }
  async logs(follow: boolean) {
    const args = this.mac
      ? [
          "-n",
          "100",
          ...(follow ? ["-F"] : []),
          this.paths.stdout,
          this.paths.stderr,
        ]
      : [
          ...this.scopeArgs,
          "--unit",
          this.paths.label,
          "--lines=100",
          "--no-pager",
          ...(follow ? ["--follow"] : []),
        ];
    const child = spawn(this.mac ? "tail" : "journalctl", args, {
      stdio: "inherit",
    });
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) =>
        code === 0 || signal === "SIGINT"
          ? resolve()
          : reject(new Error("无法读取日志。")),
      );
    });
  }
}
