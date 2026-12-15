import { rexSocket } from "./rexBackend.ts";
import * as FS from "node:fs/promises";
import * as Net from "node:net";
import * as Path from "node:path";
import * as Crypto from "node:crypto";
import {
  defaultCoreSocket,
  exists,
  hostPaths,
  readConfig,
  readToken,
  validateConfig,
  writePrivate,
  type HostConfig,
  type HostEnvironment,
} from "./hostConfig.ts";
import {
  HostService,
  launcherMarker,
  renderLauncher,
  renderService,
  runCommand,
  type CommandRunner,
} from "./hostService.ts";
import { HostDiscovery, effectiveConfig } from "./hostDiscovery.ts";

declare const CCDRIVER_HOST_VERSION: string;
export const hostVersion =
  typeof CCDRIVER_HOST_VERSION === "string"
    ? CCDRIVER_HOST_VERSION
    : "0.1.0-dev";
export interface InstallOptions {
  bind?: string;
  port?: number;
  socket?: string;
  rexBin?: string;
  rexSocket?: string;
  tokenFile?: string;
  node?: string;
  bindMode?: "auto" | "manual";
  netbirdCLI?: string;
  netbirdProfile?: string;
}

export async function checkPort(bind: string, port: number) {
  await new Promise<void>((resolve, reject) => {
    const server = Net.createServer();
    server.once("error", (error: NodeJS.ErrnoException) =>
      reject(
        new Error(
          error.code === "EADDRINUSE"
            ? `${bind}:${port} 已被占用。请先确认原网关；安装器不会停止已有进程。`
            : `无法监听 ${bind}:${port}（${error.code}）。请确认 NetBird 已连接且地址属于本机。`,
        ),
      ),
    );
    server.listen({ host: bind, port, exclusive: true }, () =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
}

export async function gatewayHealthy(config: HostConfig) {
  try {
    const response = await fetch(
      `http://${config.bind}:${config.port}/api/herdr/health`,
      {
        headers: {
          Authorization: `Bearer ${await readToken(config.tokenFile)}`,
        },
        signal: AbortSignal.timeout(800),
        redirect: "error",
      },
    );
    if (!response.ok) return false;
    const body = (await response.json()) as {
      service?: string;
      release?: string;
    };
    return (
      body.service === "ccdriver-host" &&
      body.release === Path.basename(config.runtime)
    );
  } catch {
    return false;
  }
}

export class HostManager {
  readonly paths;
  readonly service;
  constructor(
    readonly environment: HostEnvironment,
    readonly profile: string,
    readonly dependencies: {
      run?: CommandRunner;
      port?: typeof checkPort;
      health?: typeof gatewayHealthy;
      healthTimeout?: number;
    } = {},
  ) {
    this.paths = hostPaths(environment, profile);
    this.service = new HostService(environment, this.paths, dependencies.run);
  }
  async locked<T>(work: () => Promise<T>): Promise<T> {
    await FS.mkdir(this.paths.directory, { recursive: true, mode: 0o700 });
    const lockPath = Path.join(this.paths.directory, "operation.lock");
    let lock;
    try {
      lock = await FS.open(lockPath, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Error(
          `另一项服务管理操作尚未结束。若上次进程异常退出，确认没有安装或更新正在运行后再删除 ${lockPath}。`,
        );
      throw error;
    }
    try {
      return await work();
    } finally {
      await lock.close();
      await FS.rm(lockPath, { force: true });
    }
  }
  async config() {
    return readConfig(this.paths.config);
  }
  async currentConfig() {
    return effectiveConfig(
      await this.config(),
      new HostDiscovery(this.environment, this.dependencies.run),
    );
  }
  async detectBind() {
    const result = await (this.dependencies.run || runCommand)("netbird", [
      "status",
    ]);
    const ip = /^NetBird IP:\s*(\d+\.\d+\.\d+\.\d+)/m.exec(result.stdout)?.[1];
    if (!ip)
      throw new Error(
        "未检测到 NetBird IPv4。请先连接 NetBird，或通过 --bind 指定本机私网地址。",
      );
    return ip;
  }
  async checkNode(node: string) {
    const result = await (this.dependencies.run || runCommand)(node, [
      "--version",
    ]);
    const major = Number(/^v(\d+)\./.exec(result.stdout.trim())?.[1]);
    if (result.code !== 0 || !Number.isInteger(major) || major < 24)
      throw new Error(
        "电脑端服务需要 Node.js 24 或更高版本；可通过 --node 指定绝对路径。",
      );
  }
  async stageRuntime() {
    if (!this.environment.runtime.endsWith(".mjs"))
      throw new Error(
        "安装需要独立构建产物，请使用 pnpm host install 或独立安装包。",
      );
    const bytes = await FS.readFile(this.environment.runtime);
    const hash = Crypto.createHash("sha256")
      .update(bytes)
      .digest("hex")
      .slice(0, 16);
    const runtime = Path.join(
      this.paths.releases,
      `${hostVersion}-${hash}.mjs`,
    );
    await writePrivate(runtime, bytes);
    return runtime;
  }
  async ensureLauncherSafe() {
    if (await exists(this.paths.launcher)) {
      const stat = await FS.lstat(this.paths.launcher);
      if (
        !stat.isFile() ||
        !(await FS.readFile(this.paths.launcher, "utf8")).includes(
          launcherMarker,
        )
      )
        throw new Error(
          `${this.paths.launcher} 已存在且不属于 AgentPocket，请先选择其他命令位置。`,
        );
    }
  }
  async save(config: HostConfig, systemService = true) {
    validateConfig(config);
    await writePrivate(
      this.paths.config,
      `${JSON.stringify(config, null, 2)}\n`,
    );
    if (systemService)
      await writePrivate(
        this.paths.service,
        renderService(this.environment, this.paths, config),
      );
    await writePrivate(this.paths.launcher, renderLauncher(config), 0o700);
  }
  async ready(config: HostConfig) {
    const deadline = Date.now() + (this.dependencies.healthTimeout ?? 8_000);
    do {
      if (await (this.dependencies.health || gatewayHealthy)(config)) return;
      await new Promise((resolve) => setTimeout(resolve, 150));
    } while (Date.now() < deadline);
    throw new Error(
      "网关启动后未通过身份及版本检查。请使用 logs 或 doctor 查看原因。",
    );
  }
  async install(options: InstallOptions, systemService = true) {
    if (await exists(this.paths.config)) {
      if (Object.values(options).some((value) => value !== undefined))
        throw new Error(
          "此配置已安装。修改配置或更新程序请使用 update，令牌会保留。",
        );
      const config = await this.currentConfig();
      await this.ensureLauncherSafe();
      if (!systemService) return config;
      if (await this.service.running()) return config;
      await (this.dependencies.port || checkPort)(config.bind, config.port);
      await this.checkNode(config.node);
      await this.save(config);
      await this.service.register();
      await this.service.start();
      try {
        await this.ready(config);
      } catch (error) {
        await this.service.stop();
        throw error;
      }
      return config;
    }
    if (
      (await exists(this.paths.service)) ||
      (systemService && (await this.service.loaded()))
    )
      throw new Error(
        "同名系统服务已存在，但没有匹配的 AgentPocket 配置。请检查后使用其他 --profile。",
      );
    const config = validateConfig({
      format: 1,
      profile: this.profile,
      bind: options.bind ?? (await this.detectBind()),
      port: options.port ?? 8787,
      rexBin: options.rexBin,
      rexSocket:
        options.rexSocket ??
        (options.rexBin ? await rexSocket(options.rexBin) : undefined),
      socket: options.socket
        ? Path.resolve(options.socket)
        : options.rexBin
          ? undefined
          : defaultCoreSocket(this.environment),
      tokenFile: this.paths.token,
      node: Path.resolve(options.node || this.environment.node),
      runtime: Path.resolve(this.environment.runtime),
      version: hostVersion,
      bindMode: options.bindMode ?? "manual",
      netbirdCLI: options.netbirdCLI,
      netbirdProfile: options.netbirdProfile,
    });
    await this.ensureLauncherSafe();
    await this.checkNode(config.node);
    if (systemService)
      await (this.dependencies.port || checkPort)(config.bind, config.port);
    // Adopt an existing token without changing its file or the phone's credentials.
    const token = options.tokenFile
      ? await readToken(Path.resolve(options.tokenFile))
      : (await exists(this.paths.token))
        ? await readToken(this.paths.token)
        : Crypto.randomBytes(32).toString("hex");
    config.runtime = await this.stageRuntime();
    await writePrivate(this.paths.token, `${token}\n`);
    await FS.mkdir(this.paths.state, { recursive: true, mode: 0o700 });
    await this.save(config, systemService);
    if (!systemService) return config;
    await this.service.register();
    try {
      await this.service.start();
      await this.ready(config);
    } catch (error) {
      await this.service.stop();
      throw new Error(
        `配置已保留，服务未保持运行：${(error as Error).message}`,
      );
    }
    return config;
  }
  async start() {
    const config = await this.currentConfig();
    if (!(await this.service.running())) {
      await this.checkNode(config.node);
      await (this.dependencies.port || checkPort)(config.bind, config.port);
      await this.service.start();
    }
    await this.ready(config);
    return config;
  }
  async stop() {
    await this.config();
    await this.service.stop();
  }
  async restart() {
    const config = await this.config();
    await this.checkNode(config.node);
    await this.service.stop();
    return this.start();
  }
  async update(options: InstallOptions) {
    const previous = await this.config();
    // A previous Rex-only runtime expects its endpoint under "socket".
    // Restore the exact on-disk schema as well as the executable on rollback.
    const previousFile = await FS.readFile(this.paths.config, "utf8");
    if (options.tokenFile !== undefined)
      throw new Error("更新会沿用已有令牌，不接受 --token-file。");
    await this.ensureLauncherSafe();
    const next = await effectiveConfig(
      validateConfig({
        ...previous,
        rexBin: options.rexBin ?? previous.rexBin,
        rexSocket:
          options.rexSocket ??
          previous.rexSocket ??
          (options.rexBin ? await rexSocket(options.rexBin) : undefined),
        bind: options.bind ?? previous.bind,
        port: options.port ?? previous.port,
        socket: options.socket ? Path.resolve(options.socket) : previous.socket,
        node: options.node ? Path.resolve(options.node) : previous.node,
        version: hostVersion,
        bindMode:
          options.bindMode ?? (options.bind ? "manual" : previous.bindMode),
        netbirdCLI: options.netbirdCLI ?? previous.netbirdCLI,
        netbirdProfile: options.netbirdProfile ?? previous.netbirdProfile,
      }),
      new HostDiscovery(this.environment, this.dependencies.run),
    );
    await this.checkNode(next.node);
    await readToken(next.tokenFile);
    next.runtime = await this.stageRuntime();
    // Configurations prepared with init (or uninstalled) have no system job.
    // Updating them must not register or start one behind the user's back.
    if (!(await exists(this.paths.service))) {
      await this.save(next, false);
      return next;
    }
    const running = await this.service.running();
    if (running && (next.bind !== previous.bind || next.port !== previous.port))
      await (this.dependencies.port || checkPort)(next.bind, next.port);
    try {
      if (running || this.service.mac) await this.service.stop();
      await this.save(next);
      await this.service.register();
      if (running) {
        await this.service.start();
        await this.ready(next);
      }
    } catch (error) {
      try {
        await this.service.stop();
        await this.save(previous);
        await writePrivate(this.paths.config, previousFile);
        await this.service.register();
        if (running) {
          await this.service.start();
          await this.ready(previous);
        }
      } catch {
        throw new Error(
          "更新未成功，已尝试恢复原配置，但旧服务未通过检查。请运行 status、logs 和 doctor；令牌与旧版本文件均保留。",
        );
      }
      throw new Error(
        `更新未成功，已恢复原配置${running ? "及运行版本" : ""}：${(error as Error).message}`,
      );
    }
    return next;
  }
  async uninstall() {
    await this.config();
    await this.service.stop();
    await this.service.unregister();
    await FS.rm(this.paths.service, { force: true });
    await this.service.reload();
  }
  async status() {
    const config = await this.currentConfig();
    return {
      config,
      running: await this.service.running(),
      healthy: await (this.dependencies.health || gatewayHealthy)(config),
    };
  }
  async doctor() {
    const { config, running, healthy } = await this.status();
    const checks: { label: string; ok: boolean }[] = [
      { label: `系统服务：${this.paths.label}`, ok: running },
      {
        label: `网关身份与版本：http://${config.bind}:${config.port}`,
        ok: healthy,
      },
    ];
    try {
      await this.checkNode(config.node);
      checks.push({ label: "Node.js 24+", ok: true });
    } catch {
      checks.push({
        label: `Node.js 路径：${config.node}（升级 Node 后可用 update --node 修正）`,
        ok: false,
      });
    }
    if (config.rexBin) {
      try {
        await rexSocket(config.rexBin, config.rexSocket);
        checks.push({ label: "Rex CLI 和本机服务可连接", ok: true });
      } catch {
        checks.push({
          label: `Rex CLI 或 socket 不可用：${config.rexSocket}`,
          ok: false,
        });
      }
    }
    const coreSocket = config.socket;
    if (!coreSocket) return checks;
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = Net.createConnection(coreSocket);
        socket.setTimeout(1_000);
        socket.once("connect", () => {
          socket.destroy();
          resolve();
        });
        socket.once("error", reject);
        socket.once("timeout", () => {
          socket.destroy();
          reject(new Error("timeout"));
        });
      });
      checks.push({ label: "Herdr Core socket 可连接", ok: true });
    } catch {
      checks.push({
        label: `Herdr Core socket 不可连接：${config.socket}`,
        ok: false,
      });
    }
    return checks;
  }
}
