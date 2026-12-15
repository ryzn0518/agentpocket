import * as FS from "node:fs/promises";
import * as Path from "node:path";
import * as Net from "node:net";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { buildHost } from "../build-host.ts";
import { hostPaths } from "./hostConfig.ts";

it("runs an extracted gateway without node_modules and checks health independently of Core", async () => {
  const directory = await FS.mkdtemp("/tmp/ccdriver-host-bundle-");
  try {
    const { archive } = await buildHost();
    await promisify(execFile)("tar", ["-xzf", archive, "-C", directory]);
    const runtime = Path.join(directory, "ccdriver-host.mjs");
    const installer = Path.join(directory, "install.mjs");
    const help = await promisify(execFile)(
      Path.join(directory, "ccdriver-host"),
      ["--help"],
      { cwd: directory },
    );
    expect(help.stdout).toContain("AgentPocket 电脑端服务");
    expect(help.stdout).toContain("update");
    expect(
      await FS.readFile(
        Path.join(directory, "THIRD_PARTY_NOTICES.txt"),
        "utf8",
      ),
    ).toContain("Altan Sarisin");
    const listener = Net.createServer();
    await new Promise<void>((resolve) =>
      listener.listen(0, "127.0.0.1", resolve),
    );
    const port = (listener.address() as Net.AddressInfo).port;
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    const home = Path.join(directory, "home with ' $ % spaces");
    const nodeOnly = Path.join(directory, "node-only");
    await FS.mkdir(nodeOnly);
    await FS.symlink(process.execPath, Path.join(nodeOnly, "node"));
    const env = {
      ...process.env,
      HOME: home,
      PATH: nodeOnly,
      XDG_CONFIG_HOME: Path.join(home, "config"),
      XDG_STATE_HOME: Path.join(home, "state"),
    };
    const initialized = await promisify(execFile)(
      process.execPath,
      [
        installer,
        "init",
        "--profile",
        "fixture",
        "--bind",
        "127.0.0.1",
        "--port",
        String(port),
        "--socket",
        Path.join(home, "no-core.sock"),
      ],
      { cwd: directory, env },
    );
    expect(initialized.stdout).toContain("已准备 fixture");
    expect(initialized.stdout).not.toContain("正在临时准备");
    const english = await FS.readFile(
      Path.join(directory, "README.md"),
      "utf8",
    );
    const chinese = await FS.readFile(
      Path.join(directory, "README.zh-CN.md"),
      "utf8",
    );
    expect(english).toMatch(/^# Install AgentPocket/);
    expect(english).toContain("[简体中文](README.zh-CN.md)");
    expect(chinese).toMatch(/^# 在电脑上安装 AgentPocket/);
    expect(chinese).toContain("[English](README.md)");
    for (const guide of [english, chinese]) {
      expect(guide).toContain("node install.mjs");
      expect(guide).toContain("](host-development.md)");
    }
    expect(
      await FS.readFile(Path.join(directory, "host-development.md"), "utf8"),
    ).toContain("](README.zh-CN.md)");
    const configPath = hostPaths(
      {
        platform: process.platform,
        home,
        env,
        node: process.execPath,
        runtime,
        uid: process.getuid?.() ?? 0,
      },
      "fixture",
    ).config;
    const config = JSON.parse(await FS.readFile(configPath, "utf8")) as {
      tokenFile: string;
      runtime: string;
    };
    const token = (await FS.readFile(config.tokenFile, "utf8")).trim();
    expect(initialized.stdout).not.toContain(token);
    // Only installed files remain; the original downloaded archive is disposable.
    await FS.rm(runtime);
    await FS.rm(installer);
    await FS.rm(Path.join(directory, "ccdriver-host"));
    const paired = await promisify(execFile)(
      Path.join(home, ".local/bin/ccdriver-host"),
      ["pair", "--profile", "fixture"],
      { cwd: home, env },
    );
    expect(/[▀▄█]/u.test(paired.stdout)).toBe(true);
    expect(paired.stdout.includes("ccdriver:v1:")).toBe(true);
    const child = spawn(
      Path.join(home, ".local/bin/ccdriver-host"),
      ["run", "--profile", "fixture"],
      { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    const exited = once(child, "exit");
    let log = "";
    child.stdout.on("data", (chunk) => {
      log += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      log += chunk.toString();
    });
    try {
      const url = `http://127.0.0.1:${port}/api/herdr/health`;
      let healthy = false;
      for (let attempt = 0; attempt < 40 && !healthy; attempt++) {
        try {
          const response = await fetch(url, {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(300),
          });
          const body = (await response.json()) as {
            service?: string;
            release?: string;
          };
          healthy =
            response.ok &&
            body.service === "ccdriver-host" &&
            body.release === Path.basename(config.runtime);
        } catch {
          /* Allow the isolated child to finish starting. */
        }
        if (!healthy) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(healthy, log).toBe(true);
      expect((await fetch(url)).status).toBe(401);
      expect(
        (await fetch(url, { headers: { Authorization: "Bearer wrong" } }))
          .status,
      ).toBe(401);
      const agents = await fetch(`http://127.0.0.1:${port}/api/herdr/agents`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(agents.ok).toBe(false);
      expect(
        (await fetch(url, { headers: { Authorization: `Bearer ${token}` } }))
          .ok,
      ).toBe(true);
      expect(log).not.toContain(token);
    } finally {
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 4_000);
      try {
        expect((await exited)[0]).toBe(0);
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    await FS.rm(directory, { recursive: true, force: true });
  }
}, 15_000);
