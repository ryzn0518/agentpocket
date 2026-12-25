import { RexBackend } from "./lib/rexBackend.ts";
import * as FS from "node:fs/promises";
import * as Path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { hostEnvironment, readConfig, readToken } from "./lib/hostConfig.ts";
import QRCodeCore from "qrcode/lib/core/qrcode.js";
import TerminalRenderer from "qrcode/lib/renderer/terminal.js";
import {
  HostManager,
  hostVersion,
  type InstallOptions,
} from "./lib/hostManager.ts";
import { createHerdrGateway } from "./lib/herdrGateway.ts";
import {
  HostDiscovery,
  effectiveConfig,
  listenerStillBound,
} from "./lib/hostDiscovery.ts";
import { planSetup } from "./lib/hostSetup.ts";
import { connectionCode } from "../src/herdr/pairing.ts";

const help = `AgentPocket 电脑端服务 ${hostVersion}（Node.js 24+）

ccdriver-host
  自动检测 NetBird、Herdr、Rex 和旧连接，安装或更新后台服务。
ccdriver-host setup [--dry-run] [--profile <名称>] [--socket <Herdr socket>]
  [--rex-bin <Rex CLI 绝对路径>] [--rex-socket <Rex socket>]
  默认无需参数；dry-run 仅显示检测结果，不更改服务。
ccdriver-host pair [--profile <名称>]
  在终端显示供手机扫描的二维码和连接码（含令牌，请勿分享）。
ccdriver-host install [--profile default] [--bind <NetBird IPv4>]
  [--port 8787] [--socket <path>] [--token-file <已有令牌文件>] [--node <path>]
  安装并启动当前用户的后台服务；省略 bind 时读取 netbird status。
ccdriver-host start|stop|restart|status|doctor|connection [--profile default]
ccdriver-host logs [--follow] [--profile default]
ccdriver-host update [--profile default] [--bind <IP>] [--port <port>]
  [--socket <path>] [--node <path>]
  使用当前安装包更新，保留令牌；运行中的服务检查失败时回退。
ccdriver-host uninstall [--profile default]
  停止并移除系统服务，保留配置、令牌、日志及程序，可再次 install。
ccdriver-host run [--profile default]
  使用已有配置前台运行，适用于无用户服务管理器的环境。
ccdriver-host init [与 install 相同的配置参数]
  仅准备配置和程序，不注册系统服务；之后使用 run 前台运行。

macOS 使用登录用户的 LaunchAgent；Linux 普通用户使用用户服务，root 使用系统服务。
不修改 Herdr、NetBird、其他网关或 shell 配置。连接码仅在交互式安装或 pair 命令中显示。
`;

function backendSummary(config: InstallOptions) {
  return [
    config.socket && `Herdr：${config.socket}`,
    config.rexSocket && `Rex：${config.rexSocket}`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function serve(configFile: string) {
  const discovery = new HostDiscovery(
    hostEnvironment(fileURLToPath(import.meta.url)),
  );
  const stored = await readConfig(configFile);
  const config = await effectiveConfig(stored, discovery);
  const server = createHerdrGateway({
    socketPath: config.socket,
    rex:
      config.rexBin && config.rexSocket
        ? new RexBackend(config.rexBin, config.rexSocket)
        : undefined,
    token: await readToken(config.tokenFile),
    hostVersion: config.version,
    release: Path.basename(config.runtime),
  });
  server.on("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(config.port, config.bind, () => {
    console.log(
      `AgentPocket ${config.version}：http://${config.bind}:${config.port}`,
    );
    console.log(backendSummary(config));
  });
  let stopping = false;
  let checking = false;
  const monitor =
    config.bindMode === "auto"
      ? setInterval(() => {
          if (checking || stopping) return;
          checking = true;
          void listenerStillBound(config, discovery)
            .then(
              (bound) => {
                if (!bound) {
                  process.exitCode = 1;
                  stop();
                }
              },
              () => {
                process.exitCode = 1;
                stop();
              },
            )
            .finally(() => {
              checking = false;
            });
        }, 15_000)
      : undefined;
  monitor?.unref();
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearInterval(monitor);
    const timer = setTimeout(() => server.closeAllConnections(), 3_000);
    timer.unref();
    server.close(() => clearTimeout(timer));
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

async function main() {
  if (Number(process.versions.node.split(".")[0]) < 24)
    throw new Error("需要 Node.js 24 或更高版本，请先升级 Node。");
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      profile: { type: "string" },
      bind: { type: "string" },
      port: { type: "string" },
      socket: { type: "string" },
      "rex-bin": { type: "string" },
      "rex-socket": { type: "string" },
      "token-file": { type: "string" },
      node: { type: "string" },
      config: { type: "string" },
      follow: { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  if (values.version) {
    console.log(hostVersion);
    return;
  }
  if (values.help) {
    console.log(help);
    return;
  }
  if (positionals.length > 1)
    throw new Error("每次只能执行一项命令。使用 --help 查看用法。");
  const command = positionals[0] ?? "setup";
  if (
    ![
      "install",
      "setup",
      "pair",
      "init",
      "start",
      "stop",
      "restart",
      "update",
      "status",
      "doctor",
      "connection",
      "logs",
      "uninstall",
      "serve",
      "run",
    ].includes(command)
  )
    throw new Error(`未知命令：${command}。使用 --help 查看用法。`);
  if (command === "serve") {
    if (!values.config || !Path.isAbsolute(values.config))
      throw new Error("内部 serve 命令需要 --config 绝对路径。");
    await serve(values.config);
    return;
  }
  if (values.config)
    throw new Error("--config 仅供系统服务内部使用，请用 --profile 选择配置。");
  const rexBin = values["rex-bin"];
  if (rexBin !== undefined && !Path.isAbsolute(rexBin))
    throw new Error("--rex-bin 需要本机 Rex CLI 的绝对路径。");
  const rexSocket = values["rex-socket"];
  if (rexSocket !== undefined && !Path.isAbsolute(rexSocket))
    throw new Error("--rex-socket 需要本机 Unix socket 的绝对路径。");
  const options: InstallOptions = {
    rexBin,
    rexSocket,
    bind: values.bind,
    port: values.port === undefined ? undefined : Number(values.port),
    socket: values.socket,
    tokenFile: values["token-file"],
    node: values.node,
  };
  if (
    command !== "setup" &&
    command !== "install" &&
    command !== "init" &&
    command !== "update" &&
    Object.values(options).some((v) => v !== undefined)
  )
    throw new Error("地址、端口和路径参数只用于 install 或 update。");
  const environment = hostEnvironment(fileURLToPath(import.meta.url));
  const discovery = new HostDiscovery(environment);
  if (values["dry-run"] && command !== "setup")
    throw new Error("--dry-run 仅用于 setup。");
  const plan =
    command === "setup"
      ? await planSetup(
          environment,
          { ...options, profile: values.profile },
          discovery,
        )
      : undefined;
  const profile =
    plan?.profile ??
    values.profile ??
    (await discovery.profile(undefined, await discovery.network()));
  const manager = new HostManager(environment, profile);
  const printPair = async () => {
    const config = await manager.currentConfig();
    const code = connectionCode({
      name: config.profile,
      origin: `http://${config.bind}:${config.port}`,
      token: await readToken(config.tokenFile),
    });
    const qr = TerminalRenderer.render(
      QRCodeCore.create(code, { errorCorrectionLevel: "M" }),
      { small: true },
    );
    console.log(
      `在手机 AgentPocket 的“连接配置”选择“扫描电脑二维码”，对准下方二维码：\n\n${qr}\n连接码包含访问令牌，仅在自己的设备间传递。\n如果终端无法扫描，也可以粘贴下面的完整连接码：\n\n${code}`,
    );
  };
  if (command === "pair") {
    await printPair();
    return;
  }
  if (plan && values["dry-run"]) {
    console.log(
      `检测完成，尚未更改服务。\n连接：${plan.profile}\n地址：http://${plan.options.bind}:${plan.options.port}\n${backendSummary(plan.options)}\n凭据：${plan.tokenKind}\n操作：${plan.previous ? "更新已有服务" : "安装后台服务"}`,
    );
    return;
  }
  if (command === "run") {
    await serve(manager.paths.config);
    return;
  }
  if (command === "logs") {
    await manager.config();
    await manager.service.logs(values.follow);
    return;
  }
  if (command === "status") {
    const { config, running, healthy } = await manager.status();
    console.log(
      `配置：${config.profile}\n版本：${config.version}\n系统服务：${running ? "运行中" : "未运行"}\n网关检查：${healthy ? "通过" : "未通过"}\n地址：http://${config.bind}:${config.port}\n配置文件：${manager.paths.config}`,
    );
    if (!running || !healthy) process.exitCode = 1;
    return;
  }
  if (command === "connection") {
    const config = await manager.config();
    console.log(
      `手机服务器地址：http://${config.bind}:${config.port}\n访问令牌文件：${config.tokenFile}\n令牌需在本机自行查看；请勿分享或提交。`,
    );
    return;
  }
  if (command === "doctor") {
    const checks = await manager.doctor();
    for (const check of checks)
      console.log(`${check.ok ? "✓" : "✗"} ${check.label}`);
    if (checks.some((check) => !check.ok)) process.exitCode = 1;
    return;
  }
  await manager.locked(async () => {
    if (plan) {
      console.log(
        `${backendSummary(plan.options)}\n正在${plan.previous ? "更新" : "安装"}…`,
      );
      const config = plan.previous
        ? await manager.update(plan.options)
        : await manager.install(plan.options);
      if (plan.previous) await manager.install({});
      console.log(
        `AgentPocket 已就绪：http://${config.bind}:${config.port}\n以后关闭终端也会继续运行。\n管理命令：${manager.paths.launcher}`,
      );
      if (config.port !== 8787)
        console.log(
          `本次使用 ${config.port} 端口；NetBird 访问策略需允许此端口。`,
        );
      if (process.stdout.isTTY) await printPair();
      else
        console.log(
          `手机配对：运行 ${manager.paths.launcher} pair --profile ${profile}`,
        );
    } else if (
      command === "install" ||
      command === "init" ||
      command === "update"
    ) {
      const config =
        command === "install" || command === "init"
          ? await manager.install(options, command === "install")
          : await manager.update(options);
      console.log(
        `${command === "install" ? "已安装" : command === "init" ? "已准备" : "已更新"} ${config.profile}（${config.version}）。\n手机地址：http://${config.bind}:${config.port}\n令牌文件：${config.tokenFile}\n管理命令：${manager.paths.launcher}\n${command === "init" ? "请使用 run 前台运行；也可使用 install 注册后台服务。" : "使用 status、doctor 或 logs 检查服务。"}`,
      );
      if (command === "install") {
        try {
          if (config.socket && !(await FS.stat(config.socket)).isSocket())
            throw new Error("not socket");
        } catch {
          console.log(
            "提示：socket 暂不可用，请确认终端服务正在运行并执行 doctor。",
          );
        }
        if (manager.service.mac)
          console.log(
            "服务随当前用户登录启动；关掉终端后继续运行，电脑休眠时无法访问。",
          );
        else if (manager.paths.scope === "system")
          console.log("服务随系统启动，关闭终端或退出登录后继续运行。");
        else
          console.log(
            "服务随用户服务管理器启动；如需退出登录后持续运行，请由管理员配置该用户的 lingering。",
          );
      }
    } else if (command === "start") {
      await manager.start();
      console.log("网关已启动。");
    } else if (command === "stop") {
      await manager.stop();
      console.log("网关已停止，终端会话继续运行。");
    } else if (command === "restart") {
      await manager.restart();
      console.log("网关已重启。");
    } else if (command === "uninstall") {
      await manager.uninstall();
      console.log(
        "系统服务已移除，配置、令牌、日志和程序均保留。可用 install 恢复。",
      );
    }
  });
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "服务管理操作未完成。",
  );
  process.exitCode = 1;
});
