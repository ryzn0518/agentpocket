// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Standalone Node gateway and its socket integration tests run outside the application Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defaultCoreSocket, hostEnvironment } from "./lib/hostConfig.ts";
import { HostDiscovery } from "./lib/hostDiscovery.ts";
import { RexBackend } from "./lib/rexBackend.ts";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import {
  createHerdrGateway,
  isHerdrPrivateAddress,
} from "./lib/herdrGateway.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    bind: { type: "string" },
    port: { type: "string", default: "8787" },
    socket: { type: "string" },
    "rex-bin": { type: "string" },
    "rex-socket": { type: "string" },
    "token-file": { type: "string", default: ".ccdriver/herdr-access-token" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help) {
  console.log(
    "pnpm gateway --bind <NetBird IP> [--port 8787] [--socket <Herdr Core socket>] [--rex-bin <path>] [--rex-socket <path>] [--token-file <path>]",
  );
} else {
  const host = values.bind;
  const port = Number(values.port);
  if (!host || !isHerdrPrivateAddress(host))
    throw new Error("--bind 必须是 NetBird IPv4 地址或 127.0.0.1。");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("端口不正确。");
  const tokenPath = NodePath.resolve(values["token-file"]);
  await NodeFSP.mkdir(NodePath.dirname(tokenPath), {
    recursive: true,
    mode: 0o700,
  });
  let token: string;
  try {
    token = (await NodeFSP.readFile(tokenPath, "utf8")).trim();
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw error;
    token = NodeCrypto.randomBytes(32).toString("hex");
    await NodeFSP.writeFile(tokenPath, `${token}\n`, {
      mode: 0o600,
      flag: "wx",
    });
  }
  const env = hostEnvironment(fileURLToPath(import.meta.url));
  const discovery = new HostDiscovery(env);
  const rex = await discovery.rex(values["rex-bin"], values["rex-socket"]);
  if (
    !rex &&
    (values["rex-bin"] !== undefined || values["rex-socket"] !== undefined)
  )
    throw new Error(
      "无法连接指定的 Rex 服务，请检查 --rex-bin 和 --rex-socket。",
    );
  const socketPath =
    values.socket ??
    (rex
      ? await discovery.socket(undefined, undefined, true)
      : defaultCoreSocket(env));
  const server = createHerdrGateway({
    token,
    socketPath,
    rex: rex ? new RexBackend(rex.rexBin, rex.rexSocket) : undefined,
  });
  server.on("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`AgentPocket 网关：http://${host}:${port}`);
    console.log(`访问令牌保存在：${tokenPath}`);
    if (socketPath) console.log(`Herdr socket：${socketPath}`);
    if (rex) console.log(`Rex socket：${rex.rexSocket}`);
    console.log(`PID：${process.pid}`);
  });
  process.on("SIGTERM", () => server.close());
  process.on("SIGINT", () => server.close());
}
