import * as FS from "node:fs/promises";
import * as OS from "node:os";
import * as Path from "node:path";
import * as Crypto from "node:crypto";
import { isHerdrPrivateAddress } from "./herdrGateway.ts";

export interface HostEnvironment {
  platform: string;
  home: string;
  env: NodeJS.ProcessEnv;
  node: string;
  runtime: string;
  uid: number;
  cwd?: string;
}

export function hostEnvironment(runtime: string): HostEnvironment {
  return {
    platform: process.platform,
    home: OS.homedir(),
    env: process.env,
    node: process.execPath,
    runtime,
    uid: process.getuid?.() ?? 0,
    cwd: process.cwd(),
  };
}

export function hostPaths(environment: HostEnvironment, profile: string) {
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(profile))
    throw new Error("配置名称只支持小写字母、数字、横线和下划线，最多 32 位。");
  const { home, platform, env } = environment;
  if (platform !== "darwin" && platform !== "linux")
    throw new Error("后台服务目前支持 macOS 和 Linux。");
  const mac = platform === "darwin";
  const scope = !mac && environment.uid === 0 ? "system" : "user";
  const root = mac
    ? Path.join(home, "Library/Application Support/CCDriver/host")
    : Path.join(
        env.XDG_CONFIG_HOME || Path.join(home, ".config"),
        "ccdriver-host",
      );
  const stateRoot = mac
    ? root
    : Path.join(
        env.XDG_STATE_HOME || Path.join(home, ".local/state"),
        "ccdriver-host",
      );
  const directory = Path.join(root, profile);
  const state = Path.join(stateRoot, profile);
  const label = mac
    ? `com.ccdriver.host.${profile}`
    : `ccdriver-host-${profile}.service`;
  return {
    directory,
    state,
    config: Path.join(directory, "config.json"),
    token: Path.join(directory, "access-token"),
    releases: Path.join(state, "releases"),
    stdout: Path.join(state, "gateway.log"),
    stderr: Path.join(state, "gateway.error.log"),
    launcher: Path.join(home, ".local/bin/ccdriver-host"),
    label,
    scope,
    service: mac
      ? Path.join(home, "Library/LaunchAgents", `${label}.plist`)
      : scope === "system"
        ? Path.join("/etc/systemd/system", label)
        : Path.join(
            env.XDG_CONFIG_HOME || Path.join(home, ".config"),
            "systemd/user",
            label,
          ),
  };
}
export type HostPaths = ReturnType<typeof hostPaths>;

export interface HostConfig {
  format: 1;
  profile: string;
  bind: string;
  port: number;
  socket?: string;
  rexBin?: string;
  rexSocket?: string;
  tokenFile: string;
  node: string;
  runtime: string;
  version: string;
  bindMode?: "auto" | "manual";
  netbirdCLI?: string;
  netbirdProfile?: string;
}

export function defaultCoreSocket(environment: HostEnvironment) {
  const { env, home } = environment;
  const session = env.HC_SESSION || "default";
  return (
    env.HC_SOCKET ||
    Path.join(
      env.XDG_STATE_HOME || Path.join(home, ".local/state"),
      "herdr-core",
      session,
      `${session}.sock`,
    )
  );
}

export function validateConfig(value: unknown): HostConfig {
  const c = value as HostConfig;
  if (
    !c ||
    c.format !== 1 ||
    typeof c.profile !== "string" ||
    !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(c.profile) ||
    typeof c.bind !== "string" ||
    !isHerdrPrivateAddress(c.bind) ||
    !Number.isInteger(c.port) ||
    c.port < 1 ||
    c.port > 65535 ||
    (c.socket === undefined && c.rexSocket === undefined) ||
    (c.rexBin === undefined) !== (c.rexSocket === undefined) ||
    (c.socket !== undefined && c.socket === c.rexSocket) ||
    ![
      ...(c.socket === undefined ? [] : [c.socket]),
      c.tokenFile,
      c.node,
      c.runtime,
      ...(c.rexBin === undefined ? [] : [c.rexBin, c.rexSocket]),
    ].every(
      (p) =>
        typeof p === "string" &&
        Path.isAbsolute(p) &&
        !/[\x00-\x1f\x7f]/.test(p),
    ) ||
    typeof c.version !== "string" ||
    !/^[\w.+-]{1,80}$/.test(c.version) ||
    (c.bindMode !== undefined && !["auto", "manual"].includes(c.bindMode)) ||
    (c.netbirdCLI !== undefined &&
      (typeof c.netbirdCLI !== "string" ||
        !Path.isAbsolute(c.netbirdCLI) ||
        /[\x00-\x1f\x7f]/.test(c.netbirdCLI))) ||
    (c.netbirdProfile !== undefined &&
      (typeof c.netbirdProfile !== "string" ||
        !c.netbirdProfile ||
        c.netbirdProfile.length > 128 ||
        /[\x00-\x1f\x7f]/.test(c.netbirdProfile)))
  )
    throw new Error("服务配置不正确。请检查地址、端口和绝对路径。");
  return c;
}

export async function readConfig(file: string) {
  try {
    const config = JSON.parse(await FS.readFile(file, "utf8"));
    // The first Rex-only release stored its endpoint in the Core socket field.
    if (config?.rexBin && config.rexSocket === undefined) {
      config.rexSocket = config.socket;
      delete config.socket;
    }
    return validateConfig(config);
  } catch (error) {
    if (isMissing(error)) throw new Error("尚未安装此配置，请先运行 install。");
    throw error;
  }
}

export function isMissing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function exists(file: string) {
  try {
    await FS.lstat(file);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

export async function writePrivate(
  file: string,
  content: string | Uint8Array,
  mode = 0o600,
) {
  await FS.mkdir(Path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${Crypto.randomUUID()}.tmp`;
  try {
    await FS.writeFile(temporary, content, { mode, flag: "wx" });
    await FS.rename(temporary, file);
  } finally {
    await FS.rm(temporary, { force: true });
  }
}

export async function readToken(file: string) {
  const token = (await FS.readFile(file, "utf8")).trim();
  if (token.length < 32 || /[\r\n\x00]/.test(token))
    throw new Error("令牌文件不正确，至少需要 32 个字符且只能有一行。");
  return token;
}
