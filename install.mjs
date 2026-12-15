import * as FS from "node:fs/promises";
import * as OS from "node:os";
import * as Path from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("./", import.meta.url));
const help = `AgentPocket 电脑端安装入口（Node.js 24+，无需 pnpm）

node install.mjs                    自动检测并安装或更新
node install.mjs setup --dry-run    仅查看检测结果
node install.mjs setup --rex-bin <Rex CLI 绝对路径> [--rex-socket <Rex socket>]
node install.mjs install --bind <本机 NetBird IPv4>
node install.mjs install --profile work --bind <IP> --token-file <原令牌文件>
  可选参数：--port 8787 --socket <Unix socket> --node <Node 绝对路径>
node install.mjs status|doctor|start|stop|restart|connection|pair|uninstall [--profile work]
node install.mjs logs [--follow] [--profile work]
node install.mjs update [--profile work]
node install.mjs init --bind <IP>     仅准备配置，不注册后台服务
node install.mjs run [--profile work]   前台运行已准备的配置
node install.mjs build               源码目录中仅生成独立安装包

独立包已包含依赖，不调用 npm 或 pnpm。
源码首次构建缺少依赖时，使用随 Node 提供的 npm 在临时目录安装
锁定版本的 esbuild、effect 和 qrcode，构建完成后清理；不安装手机端依赖。
已有前台网关占用端口时会拒绝安装，不会停止该进程。
`;

/** @param {string} file */
async function exists(file) {
  try {
    await FS.access(file);
    return true;
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT")
      return false;
    throw error;
  }
}

/** @param {string} command @param {string[]} args @param {string} cwd */
export async function runInstallerCommand(command, args, cwd) {
  const child = spawn(command, args, {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      PATH: `${Path.dirname(process.execPath)}${Path.delimiter}${process.env.PATH || ""}`,
    },
  });
  return await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve(signal ? 1 : (code ?? 1)));
  });
}

/** @param {string} directory @param {Record<string, string>} versions */
async function matchingDependencies(directory, versions) {
  const require = createRequire(Path.join(directory, "package.json"));
  try {
    for (const [name, version] of Object.entries(versions)) {
      const pkg = JSON.parse(
        await FS.readFile(require.resolve(`${name}/package.json`), "utf8"),
      );
      if (pkg.version !== version) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {string} sourceRoot
 * @param {typeof runInstallerCommand} run
 */
export async function prepareBuildDependencies(
  sourceRoot,
  run = runInstallerCommand,
) {
  const pkg = JSON.parse(
    await FS.readFile(Path.join(sourceRoot, "package.json"), "utf8"),
  );
  const versions = {
    esbuild: pkg.devDependencies?.esbuild,
    effect: pkg.dependencies?.effect,
    qrcode: pkg.devDependencies?.qrcode,
  };
  for (const version of Object.values(versions)) {
    if (
      typeof version !== "string" ||
      !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)
    )
      throw new Error("网关构建依赖必须使用完整的锁定版本。");
  }
  if (await matchingDependencies(sourceRoot, versions))
    return { directory: sourceRoot, async cleanup() {} };
  const directory = await FS.mkdtemp(
    Path.join(OS.tmpdir(), "ccdriver-host-build-"),
  );
  const cleanup = async () => {
    await FS.rm(directory, { recursive: true, force: true });
  };
  try {
    await FS.writeFile(
      Path.join(directory, "package.json"),
      JSON.stringify({
        name: "ccdriver-host-build",
        private: true,
        dependencies: versions,
      }),
      { mode: 0o600 },
    );
    console.log(
      "正在临时准备网关构建依赖（esbuild、effect、qrcode）；无需 pnpm，不安装手机端依赖。",
    );
    // Prefer npm beside the active Node, including fnm-managed installations.
    const siblingNpm = Path.join(Path.dirname(process.execPath), "npm");
    const npm = (await exists(siblingNpm)) ? siblingNpm : "npm";
    let code;
    try {
      code = await run(
        npm,
        [
          "install",
          "--prefix",
          directory,
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          "--package-lock=false",
          "--include=optional",
        ],
        sourceRoot,
      );
    } catch {
      throw new Error(
        "源码构建需要随 Node 提供的 npm。也可使用独立安装包，直接运行 node install.mjs，无需 npm 或 pnpm。",
      );
    }
    if (code !== 0 || !(await matchingDependencies(directory, versions)))
      throw new Error(
        "网关构建依赖未准备完成。请检查 npm registry 与网络后重试，或使用已构建的独立安装包。",
      );
    return { directory, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/** @param {string[]} args */
export async function main(args) {
  if (Number(process.versions.node.split(".")[0]) < 24)
    throw new Error(
      "需要 Node.js 24 或更高版本。已使用 fnm 时可先运行 fnm use 24.22.2。",
    );
  if (args.includes("--help") || args.includes("-h")) {
    console.log(help);
    return 0;
  }
  const commands = new Set([
    "install",
    "setup",
    "pair",
    "build",
    "status",
    "doctor",
    "start",
    "stop",
    "restart",
    "connection",
    "uninstall",
    "logs",
    "update",
    "init",
    "run",
  ]);
  if (!args.length) args = ["setup"];
  if (args[0].startsWith("-") && args[0] !== "--version" && args[0] !== "-v")
    args = ["setup", ...args];
  if (!commands.has(args[0]) && args[0] !== "--version" && args[0] !== "-v")
    throw new Error(
      `未知命令：${args[0]}。使用 node install.mjs --help 查看用法。`,
    );
  let runtime = Path.join(root, "ccdriver-host.mjs");
  if (!(await exists(runtime))) {
    const cached = Path.join(root, "dist/host/ccdriver-host.mjs");
    if (
      !["setup", "install", "init", "update", "build"].includes(args[0]) &&
      (await exists(cached))
    )
      return await runInstallerCommand(
        process.execPath,
        [cached, ...args],
        process.cwd(),
      );
    const builder = Path.join(root, "scripts/build-host.ts");
    if (!(await exists(builder)))
      throw new Error("安装包缺少 ccdriver-host.mjs，请重新解压完整安装包。");
    const dependencies = await prepareBuildDependencies(root);
    try {
      const { buildHost } = await import(pathToFileURL(builder).href);
      const built = await buildHost(dependencies.directory);
      runtime = built.runtime;
      if (args[0] === "build") {
        console.log(`独立安装包：${built.archive}`);
        return 0;
      }
    } finally {
      await dependencies.cleanup();
    }
  } else if (args[0] === "build") {
    console.log("当前已是独立安装包，可以直接安装。");
    return 0;
  }
  return await runInstallerCommand(
    process.execPath,
    [runtime, ...args],
    process.cwd(),
  );
}

if (
  process.argv[1] &&
  (await FS.realpath(process.argv[1]).catch(() => undefined)) ===
    fileURLToPath(import.meta.url)
) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "安装未完成。");
    process.exitCode = 1;
  }
}
