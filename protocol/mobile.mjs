// Exercise the shipped mobile decoder against a standalone Hub, without a live host.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { HerdrClient } from "../apps/mobile/src/herdr/client.ts";
import { quickApproval } from "../apps/mobile/src/ui/approval.ts";

const binary = resolve(process.argv[2] || "target/release/agentpocket-hub");
const text = await readFile(
  new URL("./fixtures/codex--terminal-input.txt", import.meta.url),
  "utf8",
);
const dir = await mkdtemp("/tmp/ap-test-");
const socket = dir + "/demo.sock";
const tokenFile = dir + "/token";
const token = randomBytes(32).toString("hex");
const env = { HOME: dir, XDG_CONFIG_HOME: dir + "/config" };
const run = (args) => promisify(execFile)(binary, args, { env, timeout: 8000 });
const bind = "127.0.0.1";
const term = {
  address: "lab/t1",
  created_ms: 1,
  pid: 2,
  foreground: { pid: 3 },
  status: { state: "blocked", app: "codex" },
  state: "live",
  cwd: "/demo",
  labels: {},
  turn: 4,
  status_ms: 7,
};
let screen = text;
let history;
let afterLookback = () => {};
const writes = [];
let onKeys = () => {};
const backend = createServer((conn) => {
  let data = "";
  conn.on("data", (buf) => {
    data += buf;
    if (!data.includes("\n")) return;
    const { id, method, params } = JSON.parse(data);
    const results = {
      "terminal.list": {
        terminals: [term],
        machines: [{ name: "lab", state: "connected" }],
      },
      "terminal.get": term,
      "terminal.read": { text: params?.lines ? (history ?? screen) : screen },
      "rpc.discover": { methods: [{ name: "events.subscribe" }] },
      "events.subscribe": { seq: 3, terminals: [term] },
      "terminal.keys": { turn: 5 },
    };
    assert(Object.hasOwn(results, method), method);
    if (method === "terminal.read" && params.lines === 128) afterLookback();
    if (method === "terminal.keys") {
      assert.equal(params.terminal, term.address);
      writes.push(params.keys);
      onKeys(params.keys);
    }
    conn.end(
      JSON.stringify({ jsonrpc: "2.0", id, result: results[method] }) + "\n",
    );
  });
});
let child;
try {
  await once(backend.listen(socket), "listening");
  const portProbe = createServer();
  await once(portProbe.listen(0, bind), "listening");
  const { port } = portProbe.address();
  await once(portProbe.close(), "close");
  await writeFile(tokenFile, token, { mode: 0o600 });
  await run([
    "init",
    "--profile",
    "demo",
    "--bind",
    bind,
    "--port",
    String(port),
    "--socket",
    socket,
    "--token-file",
    tokenFile,
  ]);
  child = spawn(binary, ["run", "--profile", "demo"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const signal = AbortSignal.timeout(12000);
  const stopped = once(child, "exit").then(() => {
    throw new Error("unexpected exit");
  });
  await Promise.race([once(child.stdout, "data", { signal }), stopped]);
  const status = await run(["status", "--profile", "demo"]);
  assert.match(status.stdout, /running=true healthy=true/);
  assert(!status.stdout.includes(token));
  const origin = "http://" + bind + ":" + port;
  const client = new HerdrClient({ origin, token }, fetch);
  assert.equal(
    (await fetch(origin + "/api/herdr/health", { signal })).status,
    401,
  );
  const { gateway_id } = await client.health(signal);
  const snapshot = await client.agents(signal);
  assert.equal(snapshot.gateway_id, gateway_id);
  const agent = snapshot.agents[0];
  assert.equal(agent.pane_id, "lab/t1");
  const target = { pane_id: agent.pane_id, terminal_id: agent.terminal_id };
  assert.equal(
    (await client.previews({ gateway_id, targets: [target] }, signal)).frames[0]
      .text,
    text,
  );
  const { dialog } = await client.output(agent, signal);
  assert.equal(dialog.family, "permission");
  assert.equal((await client.output(agent, signal, 100)).dialog, undefined);
  assert.equal((await client.events("", signal)).cursor, "3");
  const stop = new AbortController();
  const frames = [];
  const updated = "进度 🚀 " + text;
  screen = "进度 🚲 " + text;
  await client.follow(
    gateway_id,
    agent,
    AbortSignal.any([signal, stop.signal]),
    (o) => {
      frames.push(o.text);
      screen = updated;
      if (frames.length === 2) stop.abort();
    },
  );
  assert.deepEqual(frames, ["进度 🚲 " + text, updated]);

  // The phone was away while the same terminal moved on to a new approval.
  // A fresh client must see the new screen and never submit the old answer.
  screen = text.replace("git status -sb", "git status --short");
  assert.notEqual(screen, text);
  const reconnected = new HerdrClient({ origin, token }, fetch);
  const refreshed = await reconnected.agents(signal);
  const same = refreshed.agents.find((a) => a.pane_id === target.pane_id);
  assert.equal(refreshed.gateway_id, gateway_id);
  assert.equal(same?.terminal_id, target.terminal_id);
  const latest = await reconnected.output(same, signal);
  assert.equal(latest.text, screen);
  assert.equal(latest.dialog?.family, "permission");
  assert.notEqual(latest.dialog.id, dialog.id);
  const request = {
    ...target,
    gateway_id,
    request_id: "answer-one",
    dialog_id: latest.dialog.id,
    option_id: "0",
  };
  await assert.rejects(
    reconnected.answer(
      { ...request, request_id: "before-disconnect", dialog_id: dialog.id },
      signal,
    ),
    { notSubmitted: true },
  );
  assert.deepEqual(writes, []);
  const receipts = await Promise.all([
    reconnected.answer(request, signal),
    client.answer(request, signal),
  ]);
  assert(receipts.every((r) => r.submitted));
  assert.deepEqual(writes, [["y"]]);
  await assert.rejects(
    client.answer(
      { ...request, request_id: "stale", gateway_id: "old" },
      signal,
    ),
  );
  await assert.rejects(
    client.answer({ ...request, request_id: "replay" }, signal),
  );
  assert.deepEqual(writes, [["y"]]);

  assert(snapshot.capabilities.includes("terminal-menu-apply-v1"));
  const tools = (selected, checked) =>
    [
      "Select tools",
      (selected === 0 ? "❯" : " ") + " [x] Read files",
      (selected === 1 ? "❯" : " ") +
        (checked ? " [x]" : " [ ]") +
        " Search files",
      "↑/↓ to navigate · Space to toggle · Enter to apply · Esc to cancel",
    ].join("\n");
  screen = tools(0, false);
  const menu = (await client.output(agent, signal)).menu;
  const multi = {
    ...target,
    gateway_id,
    request_id: "apply",
    menu_id: menu.id,
    choice: { apply: { action_id: "0", checked_ids: ["0", "1"] } },
  };
  await assert.rejects(
    client.menu(
      {
        ...multi,
        request_id: "invalid",
        choice: {
          apply: { action_id: "0", checked_ids: ["1", "1"] },
        },
      },
      signal,
    ),
  );
  onKeys = ([key]) => {
    if (key === "down")
      setTimeout(() => {
        screen = tools(1, false);
      }, 90);
    if (key === "space") screen = tools(1, true);
  };
  await client.menu(multi, signal);
  await client.menu(multi, signal);
  assert.deepEqual(writes, [["y"], ["down"], ["space"], ["enter"]]);
  screen = tools(0, false);
  const next = (await client.output(agent, signal)).menu;
  onKeys = () => {
    screen = tools(1, false).replace("Search files", "Changed option");
  };
  await assert.rejects(
    client.menu({ ...multi, request_id: "changed", menu_id: next.id }, signal),
  );
  assert.deepEqual(writes, [["y"], ["down"], ["space"], ["enter"], ["down"]]);

  // The same phone buttons must reach the correct terminal row with or
  // without a persistent grant between them. Use actual Hub option IDs.
  onKeys = () => {};
  for (const [fixture, key] of [
    ["v0156-approval-exec-2opt", "2"],
    ["approval-exec", "3"],
    ["v0156-approval-patch", "esc"],
  ]) {
    screen = await readFile(
      new URL("./fixtures/codex--" + fixture + ".txt", import.meta.url),
      "utf8",
    );
    const frame = await client.output(agent, signal);
    const approval = quickApproval(agent.agent, frame.dialog, frame.text);
    assert(approval?.review?.code);
    assert(!approval.review.before.includes("Press enter to confirm"));
    const count = writes.length;
    await client.answer(
      {
        ...target,
        gateway_id,
        dialog_id: frame.dialog.id,
        request_id: "deny-" + fixture,
        option_id: approval.deny.id,
      },
      signal,
    );
    assert.deepEqual(writes.slice(count), [[key]]);
  }

  // Only the real title may be recovered. Neither a historical widget nor
  // one that changed while reading it can authorize input on the live pane.
  term.turn++;
  const tail = text.slice(text.indexOf("  Reason:"));
  screen = tail;
  const prior = writes.length;
  assert.equal((await client.output(agent, signal)).dialog, undefined);
  history = "older output\n" + text;
  const recovered = await client.output(agent, signal);
  assert.equal(recovered.text, text);
  const input = quickApproval(agent.agent, recovered.dialog, recovered.text);
  assert.equal(input?.review?.input?.lines.length, 10);
  assert.equal(input.rules.length, 0);
  const one = {
    ...request,
    dialog_id: recovered.dialog.id,
    request_id: "recovered",
    option_id: input.allow.id,
  };
  assert.equal((await client.output(agent, signal, 200)).dialog, undefined);
  afterLookback = () => {
    screen = "finished";
  };
  await assert.rejects(
    client.answer({ ...one, request_id: "changed-tail" }, signal),
    { notSubmitted: true },
  );
  afterLookback = () => {};
  screen = tail;
  history = text.replace("git status", "git diff");
  assert.equal((await client.output(agent, signal)).dialog, undefined);
  await assert.rejects(
    client.answer({ ...one, request_id: "wrong-history" }, signal),
    { notSubmitted: true },
  );
  assert.equal(writes.length, prior);
  history = text;
  await client.answer(one, signal);
  await assert.rejects(
    client.answer({ ...one, request_id: "double-tap" }, signal),
    { notSubmitted: true },
  );
  assert.deepEqual(writes.slice(prior), [["y"]]);
  history = undefined;

  // Navigate from a Codex pane to a fresh Claude process at the same
  // address. Only the verified one-shot actions are sent to the fake host.
  term.status.app = "claude-code";
  term.turn++;
  screen = await readFile(
    new URL(
      "./fixtures/claude--v21314-core-permission--w60.txt",
      import.meta.url,
    ),
    "utf8",
  );
  const claude = (await client.agents(signal)).agents[0];
  assert.notEqual(claude.terminal_id, target.terminal_id);
  const current = await client.output(claude, signal);
  const prompt = quickApproval(claude.agent, current.dialog, current.text);
  assert.equal(prompt?.provider, "Claude Code");
  assert.deepEqual(
    prompt.rules.map((rule) => [rule.id, rule.supported]),
    [
      ["2", false],
      ["3", false],
    ],
  );
  const permission = {
    gateway_id,
    terminal_id: claude.terminal_id,
    pane_id: claude.pane_id,
    dialog_id: current.dialog.id,
    request_id: "narrow",
    option_id: prompt.deny.id,
  };
  const before = writes.length;
  await assert.rejects(
    client.answer(
      { ...permission, option_id: "2", request_id: "not-a-rule" },
      signal,
    ),
    { notSubmitted: true },
  );
  await client.answer(permission, signal);
  assert.deepEqual(writes.slice(before), [["esc"]]);
  console.log(
    "Mobile and Hub passed pairing, live frames, reconnect, stale approvals, wrapped choices, menu readback and retry checks",
  );
} finally {
  if (child && child.exitCode === null && child.pid) {
    const done = once(child, "exit");
    child.kill();
    await done;
  }
  backend.close();
  await rm(dir, { recursive: true, force: true });
}
