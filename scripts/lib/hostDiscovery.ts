import * as FS from "node:fs/promises";
import * as Path from "node:path";
import * as Net from "node:net";
import { networkInterfaces } from "node:os";
import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline/promises";
import {
  defaultCoreSocket,
  exists,
  hostPaths,
  readConfig,
  readToken,
  type HostConfig,
  type HostEnvironment,
} from "./hostConfig.ts";
import { rexSocket } from "./rexBackend.ts";
import { isHerdrPrivateAddress } from "./herdrGateway.ts";
import { runCommand, type CommandRunner } from "./hostService.ts";

export interface NetworkInfo {
  address: string;
  profile?: string;
  executable: string;
}
export type Choose = (question: string, choices: string[]) => Promise<number>;
export const chooseInTerminal: Choose = async (question, choices) => {
  if (!process.stdin.isTTY)
    throw new Error(
      `${question}\n${choices.map((c, i) => `${i + 1}. ${c}`).join("\n")}\n请在交互式终端重试，或使用 --profile / --socket / --token-file 明确选择。`,
    );
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    console.error(question);
    choices.forEach((c, i) => console.error(`  ${i + 1}. ${c}`));
    for (;;) {
      const answer = (await rl.question("请输入编号：")).trim();
      const index = Number(answer) - 1;
      if (/^\d+$/.test(answer) && index >= 0 && index < choices.length)
        return index;
    }
  } finally {
    rl.close();
  }
};

async function liveSocket(path: string) {
  try {
    if (!(await FS.stat(path)).isSocket()) return false;
  } catch {
    return false;
  }
  return new Promise<boolean>((resolve) => {
    const socket = Net.createConnection(path);
    const done = (available: boolean) => {
      socket.destroy();
      resolve(available);
    };
    socket.setTimeout(500);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

export class HostDiscovery {
  constructor(
    readonly environment: HostEnvironment,
    readonly run: CommandRunner = runCommand,
    readonly choose: Choose = chooseInTerminal,
  ) {}
  async network(
    preferred?: string,
    listener?: { profile: string; address: string },
  ): Promise<NetworkInfo | undefined> {
    const e = this.environment;
    const paths = [
      ...new Set([
        ...(preferred ? [preferred] : []),
        ...(e.env.PATH || "")
          .split(Path.delimiter)
          .filter(Boolean)
          .map((dir: string) => Path.resolve(dir, "netbird")),
        "/opt/homebrew/bin/netbird",
        "/usr/local/bin/netbird",
        "/usr/bin/netbird",
        "/usr/local/sbin/netbird",
        "/usr/sbin/netbird",
        "/Applications/NetBird.app/Contents/MacOS/netbird",
      ]),
    ];
    for (const executable of paths) {
      if (listener && preferred && executable !== preferred) continue;
      try {
        await FS.access(executable, constants.X_OK);
      } catch {
        continue;
      }
      const result = await this.run(executable, ["status"]);
      const address = /^NetBird IP:\s*(\d+\.\d+\.\d+\.\d+)/m.exec(
        result.stdout,
      )?.[1];
      const management = /^Management:[ \t]*(\w+)/m.exec(result.stdout)?.[1];
      const profile = /^Profile:[ \t]*(\S[^\r\n]*)/m
        .exec(result.stdout)?.[1]
        ?.trim();
      // Existing peers can still use the tunnel during a management outage.
      // Never relax discovery for a new listener or a different identity.
      const sameListener =
        listener &&
        executable === preferred &&
        profile === listener.profile &&
        address === listener.address;
      if (
        result.code !== 0 ||
        !address ||
        !isHerdrPrivateAddress(address) ||
        address === "127.0.0.1" ||
        (management !== undefined &&
          management !== "Connected" &&
          !(management === "Disconnected" && sameListener))
      )
        continue;
      return { address, executable, ...(profile ? { profile } : {}) };
    }
    return undefined;
  }
  async profiles(): Promise<HostConfig[]> {
    const parent = Path.dirname(
      hostPaths(this.environment, "default").directory,
    );
    let entries;
    try {
      entries = await FS.readdir(parent, { withFileTypes: true });
    } catch {
      return [];
    }
    const result: HostConfig[] = [];
    for (const entry of entries.slice(0, 64)) {
      if (
        !entry.isDirectory() ||
        !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(entry.name)
      )
        continue;
      try {
        result.push(
          await readConfig(Path.join(parent, entry.name, "config.json")),
        );
      } catch {
        /* Ignore unrelated files. */
      }
    }
    return result;
  }
  async profile(
    explicit: string | undefined,
    network: NetworkInfo | undefined,
  ) {
    if (explicit) {
      hostPaths(this.environment, explicit);
      return explicit;
    }
    const installed = await this.profiles();
    const matches = network
      ? installed.filter((c) =>
          c.netbirdProfile
            ? c.netbirdProfile === network.profile
            : c.bind === network.address,
        )
      : installed;
    if (matches.length === 1) return matches[0]!.profile;
    if (matches.length > 1)
      return matches[
        await this.choose(
          "检测到多套连接，请选择这次管理的连接：",
          matches.map((c) => `${c.profile}（${c.bind}:${c.port}）`),
        )
      ]!.profile;
    const name = network?.profile?.toLowerCase();
    return name
      ? /^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)
        ? name
        : `network-${createHash("sha256").update(name).digest("hex").slice(0, 12)}`
      : "default";
  }
  async rex(binary?: string, socket?: string) {
    if (
      (binary !== undefined && !Path.isAbsolute(binary)) ||
      (socket !== undefined && !Path.isAbsolute(socket))
    )
      throw new Error("Rex CLI 和 socket 需要绝对路径。");
    const { env, home, platform } = this.environment;
    const candidates = binary
      ? [binary]
      : [
          ...(env.REX_BIN_DIR ? [Path.join(env.REX_BIN_DIR, "rex")] : []),
          ...(env.PATH ?? "")
            .split(Path.delimiter)
            .filter((dir: string) => Path.isAbsolute(dir))
            .map((dir: string) => Path.join(dir, "rex")),
          Path.join(home, ".local/bin/rex"),
          ...(platform === "darwin"
            ? [
                "/Applications/Rex.app/Contents/MacOS/rex",
                "/opt/homebrew/bin/rex",
              ]
            : []),
          "/usr/local/bin/rex",
          "/usr/bin/rex",
        ];
    for (const executable of new Set(candidates)) {
      if (!Path.isAbsolute(executable)) continue;
      try {
        await FS.access(executable, constants.X_OK);
        return {
          rexBin: executable,
          rexSocket: await rexSocket(executable, socket),
        };
      } catch {
        // An unrelated executable named rex or an inactive server is not a backend.
      }
    }
    return undefined;
  }
  async socket(explicit?: string, previous?: string, optional = false) {
    const configured =
      explicit ||
      this.environment.env.HC_SOCKET ||
      (this.environment.env.HC_SESSION
        ? defaultCoreSocket(this.environment)
        : undefined) ||
      previous;
    if (configured) {
      const path = Path.resolve(configured);
      if (await liveSocket(path)) return path;
      if (optional && !explicit) return previous;
      throw new Error(
        "原来选择的 Herdr Core 暂不可用。请先打开对应的 Herdr，再重新运行安装。",
      );
    }
    const roots = [
      ...new Set([
        Path.dirname(Path.dirname(defaultCoreSocket(this.environment))),
        Path.join(this.environment.home, ".local/state/herdr-core"),
      ]),
    ];
    const sockets = new Set<string>();
    for (const root of roots) {
      let sessions;
      try {
        sessions = await FS.readdir(root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const session of sessions.slice(0, 32)) {
        if (!session.isDirectory()) continue;
        const directory = Path.join(root, session.name);
        for (const name of (await FS.readdir(directory)).slice(0, 32)) {
          if (!name.endsWith(".sock")) continue;
          const path = Path.join(directory, name);
          if (sockets.size < 16 && (await liveSocket(path))) sockets.add(path);
        }
      }
    }
    const candidates = [...sockets].sort();
    if (!candidates.length && optional) return undefined;
    if (!candidates.length)
      throw new Error(
        "没有找到正在运行的 Herdr Core 或 Rex。请打开至少一个服务后重试。",
      );
    if (candidates.length === 1) return candidates[0]!;
    return candidates[
      await this.choose(
        "检测到多个 Herdr 环境，请选择要连接的环境：",
        candidates,
      )
    ]!;
  }
  async legacyToken(profile: string, explicit?: string) {
    if (explicit) {
      const path = Path.resolve(explicit);
      await readToken(path);
      return path;
    }
    const filename =
      profile === "default"
        ? "herdr-access-token"
        : `herdr-access-token-${profile}`;
    const roots = [
      ...new Set(
        [
          this.environment.env.CCDRIVER_SOURCE_DIR,
          this.environment.cwd ?? process.cwd(),
          Path.join(this.environment.home, "Documents/github/agentpocket"),
          Path.join(this.environment.home, "agentpocket"),
          // Preserve discovery for checkouts created before the rename.
          Path.join(this.environment.home, "Documents/github/ccdriver-mobile"),
          Path.join(this.environment.home, "ccdriver-mobile"),
        ].filter((r): r is string => !!r),
      ),
    ];
    const files = [
      ...roots.map((r) => Path.join(r, ".ccdriver", filename)),
      Path.join(this.environment.home, ".ccdriver", filename),
    ];
    const unique = new Map<string, string>();
    for (const file of files) {
      if (!(await exists(file))) continue;
      const token = await readToken(file);
      if (!unique.has(token)) unique.set(token, file);
    }
    const candidates = [...unique.values()];
    if (!candidates.length) return undefined;
    if (candidates.length === 1) return candidates[0];
    return candidates[
      await this.choose(
        "找到了多份旧连接令牌，请选择手机当前使用的那份：",
        candidates,
      )
    ]!;
  }
}

export async function freePort(bind: string, preferred = 8787) {
  for (let port = preferred; port < preferred + 20 && port <= 65535; port++) {
    const free = await new Promise<boolean>((resolve, reject) => {
      const listener = Net.createServer();
      listener.once("error", (error: NodeJS.ErrnoException) =>
        error.code === "EADDRINUSE"
          ? resolve(false)
          : reject(
              new Error(
                "无法监听检测到的 NetBird 地址，请确认 NetBird 已连接。",
              ),
            ),
      );
      listener.listen(port, bind, () =>
        listener.close((error) => (error ? reject(error) : resolve(true))),
      );
    });
    if (free) return port;
  }
  throw new Error("没有找到可用的网关端口，请关闭不用的服务后重试。");
}

export async function listenerStillBound(
  config: HostConfig,
  discovery: HostDiscovery,
  interfaces: Record<
    string,
    { address: string; internal: boolean }[] | undefined
  > = networkInterfaces(),
) {
  if (config.bindMode !== "auto") return true;
  const present = Object.values(interfaces).some((rows) =>
    rows?.some((row) => !row.internal && row.address === config.bind),
  );
  if (!present) return false;
  const network = await discovery.network(
    config.netbirdCLI,
    config.netbirdProfile
      ? { profile: config.netbirdProfile, address: config.bind }
      : undefined,
  );
  return (
    network?.address === config.bind &&
    (!config.netbirdProfile || network.profile === config.netbirdProfile)
  );
}

export async function effectiveConfig(
  config: HostConfig,
  discovery: HostDiscovery,
) {
  if (config.bindMode !== "auto") return config;
  const network = await discovery.network(config.netbirdCLI);
  if (!network) throw new Error("NetBird 尚未连接，网关将在网络恢复后重试。");
  if (
    config.netbirdProfile
      ? network.profile !== config.netbirdProfile
      : network.address !== config.bind
  )
    throw new Error(
      "当前 NetBird 网络与此连接不匹配，请连接原来的 NetBird 网络。",
    );
  return { ...config, bind: network.address };
}
