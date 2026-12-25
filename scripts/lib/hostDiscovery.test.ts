import * as FS from "node:fs/promises";
import * as Path from "node:path";
import * as Net from "node:net";
import { expect, it } from "vitest";
import {
  HostDiscovery,
  effectiveConfig,
  freePort,
  listenerStillBound,
} from "./hostDiscovery.ts";
import {
  hostPaths,
  writePrivate,
  type HostConfig,
  type HostEnvironment,
} from "./hostConfig.ts";
import { planSetup } from "./hostSetup.ts";

async function fixture() {
  const directory = await FS.mkdtemp("/tmp/ccdriver-discovery-");
  const executable = Path.join(directory, "bin/netbird");
  await FS.mkdir(Path.dirname(executable));
  await FS.writeFile(executable, "fixture", { mode: 0o700 });
  const environment: HostEnvironment = {
    platform: "linux",
    home: directory,
    cwd: directory,
    env: { NODE_ENV: "test", PATH: Path.dirname(executable) },
    node: process.execPath,
    runtime: Path.join(directory, "host.mjs"),
    uid: 1000,
  };
  const state = {
    address: "100.80.10.20",
    profile: "work",
    management: "Connected",
  };
  const choices: string[][] = [];
  const discovery = new HostDiscovery(
    environment,
    async (file) => ({
      code: file === executable ? 0 : 1,
      stdout: `Management: ${state.management}\nProfile: ${state.profile}\nNetBird IP: ${state.address}/16\n`,
      stderr: "",
    }),
    async (_question, options) => {
      choices.push(options);
      return 0;
    },
  );
  const sockets: Net.Server[] = [];
  async function socket(session = "default") {
    const path = Path.join(
      directory,
      ".local/state/herdr-core",
      session,
      `${session}.sock`,
    );
    await FS.mkdir(Path.dirname(path), { recursive: true });
    const server = Net.createServer((peer) => peer.end());
    sockets.push(server);
    await new Promise<void>((resolve) => server.listen(path, resolve));
    return path;
  }
  return {
    directory,
    executable,
    environment,
    state,
    discovery,
    choices,
    socket,
    async [Symbol.asyncDispose]() {
      for (const server of sockets)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      await FS.rm(directory, { recursive: true, force: true });
    },
  };
}

it("finds existing pairing data in an AgentPocket checkout", async () => {
  await using f = await fixture();
  const file = Path.join(
    f.directory,
    "Documents/github/agentpocket/.ccdriver/herdr-access-token",
  );
  await writePrivate(file, "synthetic-discovery-fixture-not-secret\n");
  expect(await f.discovery.legacyToken("default")).toBe(file);
});
it("finds the active NetBird network, Core and existing phone token with no setup parameters", async () => {
  await using f = await fixture();
  const socket = await f.socket();
  const tokenFile = Path.join(
    f.directory,
    "Documents/github/ccdriver-mobile/.ccdriver/herdr-access-token-work",
  );
  await writePrivate(tokenFile, "synthetic-discovery-fixture-not-secret\n");
  const plan = await planSetup(
    f.environment,
    {},
    f.discovery,
    async () => 8787,
  );
  expect(plan.profile).toBe("work");
  expect(plan.options).toMatchObject({
    bind: "100.80.10.20",
    socket,
    tokenFile,
    port: 8787,
    bindMode: "auto",
    netbirdProfile: "work",
    netbirdCLI: f.executable,
  });
  expect(f.choices).toHaveLength(0);
  await expect(
    FS.stat(hostPaths(f.environment, "work").config),
  ).rejects.toMatchObject({ code: "ENOENT" });
});
it("preserves credentials, chosen port and socket when planning a repeated install", async () => {
  await using f = await fixture();
  const socket = await f.socket();
  const paths = hostPaths(f.environment, "office");
  const config: HostConfig = {
    format: 1,
    profile: "office",
    bind: f.state.address,
    port: 8791,
    socket,
    tokenFile: paths.token,
    node: process.execPath,
    runtime: f.environment.runtime,
    version: "0.1.0",
    bindMode: "auto",
    netbirdProfile: "work",
    netbirdCLI: f.executable,
  };
  await writePrivate(paths.config, JSON.stringify(config));
  const plan = await planSetup(f.environment, {}, f.discovery, async () => {
    throw new Error("must not change port");
  });
  expect(plan.profile).toBe("office");
  expect(plan.previous).toEqual(config);
  expect(plan.options.port).toBe(8791);
  expect(plan.options.tokenFile).toBeUndefined();
  f.state.address = "100.80.10.21";
  expect((await effectiveConfig(config, f.discovery)).bind).toBe(
    "100.80.10.21",
  );
  f.state.profile = "other";
  await expect(effectiveConfig(config, f.discovery)).rejects.toThrow("不匹配");
  await expect(
    planSetup(f.environment, { profile: "office" }, f.discovery),
  ).rejects.toThrow("另一个 NetBird");
});
it("asks only when multiple Core environments make discovery ambiguous", async () => {
  await using f = await fixture();
  await f.socket("a");
  await f.socket("b");
  const plan = await planSetup(
    f.environment,
    {},
    f.discovery,
    async () => 8787,
  );
  expect(f.choices).toHaveLength(1);
  expect(plan.options.socket).toContain("/a/a.sock");
  f.state.management = "Disconnected";
  await expect(planSetup(f.environment, {}, f.discovery)).rejects.toThrow(
    "NetBird",
  );
});
it("keeps only the existing verified listener during a management outage", async () => {
  await using f = await fixture();
  const config: HostConfig = {
    format: 1,
    profile: "work",
    bind: f.state.address,
    port: 8787,
    tokenFile: "test-token",
    node: process.execPath,
    runtime: f.environment.runtime,
    version: "0.1.0",
    bindMode: "auto",
    netbirdProfile: f.state.profile,
    netbirdCLI: f.executable,
  };
  const interfaces = { tun: [{ address: config.bind, internal: false }] };
  const check = () => listenerStillBound(config, f.discovery, interfaces);
  expect(await check()).toBe(true);
  f.state.management = "Disconnected";
  await expect(effectiveConfig(config, f.discovery)).rejects.toThrow("NetBird");
  expect(await check()).toBe(true);
  expect(await listenerStillBound(config, f.discovery, {})).toBe(false);
  expect(
    await listenerStillBound(
      { ...config, netbirdProfile: undefined },
      f.discovery,
      interfaces,
    ),
  ).toBe(false);
  f.state.profile = "other";
  expect(await check()).toBe(false);
  f.state.profile = "work";
  f.state.address = "100.80.10.22";
  expect(await check()).toBe(false);
  f.state.management = "Connected";
  expect(await check()).toBe(false);
});
it("selects a free port without stopping or modifying an existing listener", async () => {
  const server = Net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const busy = (server.address() as Net.AddressInfo).port;
    const selected = await freePort("127.0.0.1", busy);
    expect(selected).toBeGreaterThan(busy);
    expect(server.listening).toBe(true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("discovers Rex alone and upgrades a legacy Rex profile in place when Core appears", async () => {
  await using f = await fixture();
  const rexBin = Path.join(f.directory, "rex");
  await FS.writeFile(
    rexBin,
    `#!/bin/sh
printf '%s' '{"endpoint":"unix:///tmp/rex-fixture.sock"}'
`,
    { mode: 0o700 },
  );
  const legacyToken = Path.join(
    f.directory,
    ".ccdriver/herdr-access-token-rex",
  );
  await writePrivate(legacyToken, "x".repeat(48));
  const plan = await planSetup(
    f.environment,
    { profile: "rex", rexBin },
    f.discovery,
    async () => 8788,
  );
  expect(plan.profile).toBe("rex");
  expect(plan.options).toMatchObject({
    rexBin,
    rexSocket: "/tmp/rex-fixture.sock",
    socket: undefined,
    tokenFile: undefined,
    port: 8788,
  });
  const paths = hostPaths(f.environment, "rex");
  const config = {
    ...plan.options,
    format: 1,
    profile: "rex",
    tokenFile: paths.token,
    runtime: f.environment.runtime,
    version: "1",
  };
  await writePrivate(
    paths.config,
    JSON.stringify({
      ...config,
      socket: config.rexSocket,
      rexSocket: undefined,
    }),
  );
  const core = await f.socket();
  const both = await planSetup(f.environment, {}, f.discovery);
  expect(both.previous?.socket).toBeUndefined();
  expect(both.options).toMatchObject({
    rexBin,
    rexSocket: config.rexSocket,
    socket: core,
    port: 8788,
  });
});

it("detects Rex from PATH on the existing Herdr profile without a second port or credential", async () => {
  await using f = await fixture();
  const socket = await f.socket();
  const paths = hostPaths(f.environment, "office");
  const config = {
    profile: "office",
    format: 1,
    socket,
    bind: f.state.address,
    port: 8787,
    node: f.environment.node,
    runtime: f.environment.runtime,
    version: "1",
    tokenFile: paths.token,
  };
  await writePrivate(paths.config, JSON.stringify(config));
  const rexBin = Path.join(f.directory, "bin/rex");
  await FS.writeFile(
    rexBin,
    `#!/bin/sh
[ "$1" = "--autostart=false" ] || exit 1
printf '%s' '{"endpoint":"unix:///tmp/shared-rex.sock"}'
`,
    { mode: 0o700 },
  );
  const plan = await planSetup(f.environment, {}, f.discovery, async () => {
    throw Error("unexpected new port");
  });
  expect(plan.profile).toBe("office");
  expect(plan.previous).toEqual(config);
  expect(plan.options).toMatchObject({
    socket,
    port: 8787,
    tokenFile: undefined,
    rexBin,
    rexSocket: "/tmp/shared-rex.sock",
  });
  await writePrivate(
    paths.config,
    JSON.stringify({ ...config, ...plan.options, tokenFile: paths.token }),
  );
  await FS.rename(rexBin, rexBin + ".offline");
  const offline = await planSetup(f.environment, {}, f.discovery);
  expect(offline.options).toMatchObject({
    socket,
    port: 8787,
    rexBin,
    rexSocket: "/tmp/shared-rex.sock",
  });
  await expect(
    planSetup(f.environment, { rexBin }, f.discovery),
  ).rejects.toThrow("无法连接指定");
});
