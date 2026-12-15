import * as FS from "node:fs/promises";
import * as Path from "node:path";
import * as Net from "node:net";
import { expect, it } from "vitest";
import { HostManager, checkPort } from "./hostManager.ts";
import {
  hostPaths,
  readConfig,
  validateConfig,
  type HostEnvironment,
} from "./hostConfig.ts";
import {
  HostService,
  renderService,
  type CommandRunner,
} from "./hostService.ts";

async function fixture(platform = "darwin") {
  const directory = await FS.mkdtemp("/tmp/ccdriver-host-test-");
  const runtime = Path.join(directory, "checkout/host.mjs");
  await FS.mkdir(Path.dirname(runtime), { recursive: true });
  await FS.writeFile(runtime, "// isolated release one");
  const environment: HostEnvironment = {
    platform,
    home: Path.join(directory, "home with ' & $ % spaces"),
    env: { NODE_ENV: "test" },
    node: "/opt/test node/bin/node",
    runtime,
    uid: 501,
  };
  const state = { running: false, loaded: false, healthy: true };
  const commands: { file: string; args: string[] }[] = [];
  const run: CommandRunner = async (file, args) => {
    commands.push({ file, args });
    let stdout = "";
    if (args[0] === "--version") stdout = "v24.22.2\n";
    else if (file === "netbird")
      stdout = "Profile: test\nNetBird IP: 100.80.10.20/16\n";
    else if (file === "launchctl" && args[0] === "print")
      return {
        code: state.loaded ? 0 : 1,
        stdout: `state = ${state.running ? "running" : "waiting"}`,
        stderr: "",
      };
    else if (
      file === "launchctl" &&
      ["bootstrap", "kickstart"].includes(args[0]!)
    ) {
      state.loaded = true;
      state.running = true;
    } else if (file === "launchctl" && args[0] === "bootout") {
      state.loaded = false;
      state.running = false;
    } else if (file === "systemctl" && args[1] === "show")
      stdout = state.loaded ? "loaded\n" : "not-found\n";
    else if (file === "systemctl" && args[1] === "is-active")
      return {
        code: state.running ? 0 : 3,
        stdout: state.running ? "active\n" : "inactive\n",
        stderr: "",
      };
    else if (file === "systemctl" && args[1] === "enable") state.loaded = true;
    else if (file === "systemctl" && args[1] === "start") state.running = true;
    else if (file === "systemctl" && args[1] === "stop") state.running = false;
    return { code: 0, stdout, stderr: "" };
  };
  const manager = new HostManager(environment, "work", {
    run,
    port: async () => {},
    health: async () => state.healthy,
    healthTimeout: 0,
  });
  return {
    directory,
    runtime,
    environment,
    state,
    commands,
    manager,
    run,
    async [Symbol.asyncDispose]() {
      await FS.rm(directory, { recursive: true, force: true });
    },
  };
}

it("imports an existing token without changing it and runs a private independent copy", async () => {
  await using f = await fixture();
  const original = Path.join(f.directory, "original-token");
  const token = "isolated-fixture-token-never-real-".repeat(2);
  await FS.writeFile(original, `${token}\n`, { mode: 0o600 });
  const config = await f.manager.locked(() =>
    f.manager.install({ tokenFile: original }),
  );
  expect(config.bind).toBe("100.80.10.20");
  expect(config.tokenFile).not.toBe(original);
  expect(await FS.readFile(config.tokenFile, "utf8")).toBe(`${token}\n`);
  expect(await FS.readFile(original, "utf8")).toBe(`${token}\n`);
  expect((await FS.stat(config.tokenFile)).mode & 0o777).toBe(0o600);
  expect((await FS.stat(f.manager.paths.config)).mode & 0o777).toBe(0o600);
  expect((await FS.stat(f.manager.paths.launcher)).mode & 0o777).toBe(0o700);
  expect(config.runtime).not.toBe(f.runtime);
  await FS.rm(Path.dirname(f.runtime), { recursive: true });
  expect(await FS.readFile(config.runtime, "utf8")).toBe(
    "// isolated release one",
  );
  const service = await FS.readFile(f.manager.paths.service, "utf8");
  expect(service).toContain("<key>KeepAlive</key><true/>");
  expect(service).toContain("home with &apos; &amp; $ % spaces");
  expect(service).not.toContain(token);
  expect(
    f.commands.some((c) => c.file === "launchctl" && c.args[0] === "bootstrap"),
  ).toBe(true);
  expect(JSON.stringify(f.commands)).not.toContain(token);
});

it("refuses an occupied port without stopping the listener or replacing credentials", async () => {
  await using f = await fixture();
  const listener = Net.createServer();
  await new Promise<void>((resolve) =>
    listener.listen(0, "127.0.0.1", resolve),
  );
  try {
    const port = (listener.address() as Net.AddressInfo).port;
    const manager = new HostManager(f.environment, "work", {
      run: f.run,
      port: checkPort,
    });
    await expect(
      manager.locked(() => manager.install({ bind: "127.0.0.1", port })),
    ).rejects.toThrow("已被占用");
    expect(listener.listening).toBe(true);
    await expect(FS.stat(manager.paths.config)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(FS.stat(manager.paths.token)).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(
      f.commands.some(
        (c) => c.args.includes("bootout") || c.args.includes("stop"),
      ),
    ).toBe(false);
  } finally {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
});

it("reinstall and uninstall preserve credentials and only address the selected service", async () => {
  await using f = await fixture("linux");
  const original = await f.manager.locked(() =>
    f.manager.install({ bind: "127.0.0.1" }),
  );
  const token = await FS.readFile(original.tokenFile, "utf8");
  await f.manager.locked(() => f.manager.install({}));
  expect(f.commands.filter((c) => c.args[1] === "start")).toHaveLength(1);
  await expect(f.manager.install({ bind: "127.0.0.1" })).rejects.toThrow(
    "已安装",
  );
  await f.manager.locked(() => f.manager.uninstall());
  expect(f.state.running).toBe(false);
  expect(await FS.readFile(original.tokenFile, "utf8")).toBe(token);
  expect(await readConfig(f.manager.paths.config)).toEqual(original);
  await expect(FS.stat(f.manager.paths.service)).rejects.toMatchObject({
    code: "ENOENT",
  });
  await f.manager.update({});
  await f.manager.locked(() => f.manager.install({}));
  expect(f.state.running).toBe(true);
  expect(await FS.readFile(original.tokenFile, "utf8")).toBe(token);
  expect(
    f.commands
      .filter((c) => c.args.includes("stop") || c.args.includes("disable"))
      .every((c) => c.args.includes("ccdriver-host-work.service")),
  ).toBe(true);
});

it("retains recoverable configuration and stops a newly installed job when startup health fails", async () => {
  await using f = await fixture();
  f.state.healthy = false;
  await expect(
    f.manager.locked(() => f.manager.install({ bind: "127.0.0.1" })),
  ).rejects.toThrow("配置已保留");
  expect(f.state.running).toBe(false);
  const token = await FS.readFile(f.manager.paths.token, "utf8");
  f.state.healthy = true;
  await f.manager.locked(() => f.manager.start());
  expect(f.state.running).toBe(true);
  expect(await FS.readFile(f.manager.paths.token, "utf8")).toBe(token);
});

it("updates from a new independent release while preserving token and connection settings", async () => {
  await using f = await fixture();
  const previous = await f.manager.install({ bind: "127.0.0.1" });
  const token = await FS.readFile(previous.tokenFile, "utf8");
  await FS.writeFile(f.runtime, "// isolated release two");
  const next = await f.manager.locked(() => f.manager.update({}));
  expect(next.runtime).not.toBe(previous.runtime);
  expect(await FS.readFile(previous.runtime, "utf8")).toBe(
    "// isolated release one",
  );
  expect(await FS.readFile(next.runtime, "utf8")).toBe(
    "// isolated release two",
  );
  expect(next.bind).toBe(previous.bind);
  expect(next.socket).toBe(previous.socket);
  expect(await FS.readFile(next.tokenFile, "utf8")).toBe(token);
  expect(f.state.running).toBe(true);
});

it("restores the exact previous program and configuration after an unhealthy update", async () => {
  await using f = await fixture("linux");
  const previous = await f.manager.install({ bind: "127.0.0.1" });
  const token = await FS.readFile(previous.tokenFile, "utf8");
  await FS.writeFile(f.runtime, "// broken release two");
  const manager = new HostManager(f.environment, "work", {
    run: f.run,
    port: async () => {},
    healthTimeout: 0,
    health: async (config) => config.runtime === previous.runtime,
  });
  await expect(
    manager.locked(() => manager.update({ socket: "/new/socket" })),
  ).rejects.toThrow("已恢复原配置及运行版本");
  expect(await manager.config()).toEqual(previous);
  expect(f.state.running).toBe(true);
  expect(await FS.readFile(manager.paths.service, "utf8")).toContain(
    Path.basename(previous.runtime),
  );
  expect(await FS.readFile(previous.tokenFile, "utf8")).toBe(token);
});

it("keeps a stopped service stopped during update", async () => {
  await using f = await fixture();
  const previous = await f.manager.install({ bind: "127.0.0.1" });
  await f.manager.stop();
  f.commands.length = 0;
  await FS.writeFile(f.runtime, "// isolated release two");
  const next = await f.manager.update({});
  expect(next.runtime).not.toBe(previous.runtime);
  expect(f.state.running).toBe(false);
  expect(
    f.commands.some(
      (c) => c.args.includes("bootstrap") || c.args.includes("kickstart"),
    ),
  ).toBe(false);
});

it("prepares and updates a foreground deployment without calling a system service manager", async () => {
  await using f = await fixture("linux");
  const previous = await f.manager.install({ bind: "127.0.0.1" }, false);
  const token = await FS.readFile(previous.tokenFile, "utf8");
  await FS.writeFile(f.runtime, "// isolated release two");
  const next = await f.manager.update({ port: 8788 });
  expect(next.port).toBe(8788);
  expect(next.runtime).not.toBe(previous.runtime);
  expect(await FS.readFile(next.tokenFile, "utf8")).toBe(token);
  expect(
    f.commands.every((c) => c.file !== "systemctl" && c.file !== "launchctl"),
  ).toBe(true);
  await expect(FS.stat(f.manager.paths.service)).rejects.toMatchObject({
    code: "ENOENT",
  });
  await f.manager.install({});
  expect(f.state.running).toBe(true);
});

it("does not interrupt a running gateway when the new address or port is occupied", async () => {
  await using f = await fixture();
  const previous = await f.manager.install({ bind: "127.0.0.1" });
  const manager = new HostManager(f.environment, "work", {
    run: f.run,
    port: async () => {
      throw new Error("new port occupied");
    },
    health: async () => true,
  });
  f.commands.length = 0;
  await expect(manager.update({ port: 8788 })).rejects.toThrow("occupied");
  expect(f.state.running).toBe(true);
  expect(await manager.config()).toEqual(previous);
  expect(f.commands.some((c) => c.args.includes("bootout"))).toBe(false);
});

it("protects against concurrent operations and releases the lock on failure", async () => {
  await using f = await fixture();
  await f.manager.locked(async () => {
    await expect(f.manager.locked(async () => {})).rejects.toThrow(
      "另一项服务管理操作",
    );
  });
  await expect(
    f.manager.locked(async () => {
      throw new Error("fixture failure");
    }),
  ).rejects.toThrow("fixture failure");
  await f.manager.locked(async () => {});
});

it("isolates profiles and refuses to overwrite unrelated launchers", async () => {
  await using f = await fixture();
  const defaultPaths = hostPaths(f.environment, "default");
  expect(defaultPaths.token).not.toBe(f.manager.paths.token);
  expect(defaultPaths.service).not.toBe(f.manager.paths.service);
  await FS.mkdir(Path.dirname(f.manager.paths.launcher), { recursive: true });
  await FS.writeFile(
    f.manager.paths.launcher,
    "#!/bin/sh\n# another application",
  );
  await expect(f.manager.install({ bind: "127.0.0.1" })).rejects.toThrow(
    "不属于 AgentPocket",
  );
  expect(await FS.readFile(f.manager.paths.launcher, "utf8")).toContain(
    "another application",
  );
  await expect(FS.stat(f.manager.paths.token)).rejects.toMatchObject({
    code: "ENOENT",
  });
});

it("escapes service paths and rejects unsafe bind/profile/config values", async () => {
  await using f = await fixture("linux");
  const config = await f.manager.install({ bind: "127.0.0.1" });
  const service = renderService(f.environment, f.manager.paths, config);
  expect(service).toContain('"/opt/test node/bin/node"');
  expect(service).toContain("$$ %% spaces");
  expect(service).toContain("UMask=0077");
  expect(() => hostPaths(f.environment, "../escape")).toThrow("配置名称");
  expect(() => validateConfig({ ...config, bind: "0.0.0.0" })).toThrow(
    "配置不正确",
  );
  expect(() => validateConfig({ ...config, port: 0 })).toThrow("配置不正确");
  expect(() =>
    validateConfig({ ...config, socket: "/tmp/a\nExecStart=/malicious" }),
  ).toThrow("配置不正确");
});

it("uses a boot service for root Linux installs without invoking sudo or user session commands", async () => {
  await using f = await fixture("linux");
  const config = await f.manager.install({ bind: "127.0.0.1" });
  const environment = { ...f.environment, uid: 0 };
  const paths = hostPaths(environment, "server");
  expect(paths.service).toBe(
    "/etc/systemd/system/ccdriver-host-server.service",
  );
  expect(
    renderService(environment, paths, { ...config, profile: "server" }),
  ).toContain("WantedBy=multi-user.target");
  const service = new HostService(environment, paths, f.run);
  f.commands.length = 0;
  await service.register();
  expect(f.commands).toEqual([
    { file: "systemctl", args: ["daemon-reload"] },
    { file: "systemctl", args: ["enable", "ccdriver-host-server.service"] },
  ]);
});

it("adds Rex to one managed gateway and retains its Core endpoint, token and port across upgrades", async () => {
  await using f = await fixture();
  const original = await f.manager.install(
    { port: 8787, socket: "/tmp/fixture-herdr.sock" },
    false,
  );
  const token = await FS.readFile(original.tokenFile, "utf8");
  const endpoints = {
    rexBin: "/tmp/fixture/rex",
    rexSocket: "/tmp/fixture-rex.sock",
  };
  await f.manager.update(endpoints);
  const updated = await f.manager.update({});
  expect(updated).toMatchObject({
    ...endpoints,
    socket: original.socket,
    port: 8787,
    profile: original.profile,
    tokenFile: original.tokenFile,
  });
  expect(await FS.readFile(updated.tokenFile, "utf8")).toBe(token);
  expect(() =>
    validateConfig({ ...updated, rexSocket: updated.socket }),
  ).toThrow();
});

it("restores the legacy Rex-only socket format if a shared gateway upgrade fails", async () => {
  await using f = await fixture("linux");
  const original = await f.manager.install({
    bind: "127.0.0.1",
    rexBin: "/fixture/rex",
    rexSocket: "/fixture/rex.sock",
  });
  const oldFile = JSON.stringify({
    ...original,
    socket: original.rexSocket,
    rexSocket: undefined,
  });
  await FS.writeFile(f.manager.paths.config, oldFile);
  await FS.writeFile(f.runtime, "// broken mixed runtime");
  const manager = new HostManager(f.environment, "work", {
    run: f.run,
    healthTimeout: 0,
    health: async (config) => config.runtime === original.runtime,
  });
  await expect(
    manager.update({ socket: "/fixture/herdr.sock" }),
  ).rejects.toThrow("已恢复原配置及运行版本");
  expect(await FS.readFile(manager.paths.config, "utf8")).toBe(oldFile);
});
