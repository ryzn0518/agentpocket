import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createHerdrGateway } from "./herdrGateway.ts";
import { gatewaySnapshot } from "./gatewaySnapshot.ts";
import { RexBackend } from "./rexBackend.ts";

function fixture() {
  const session_id = "session:" + randomUUID();
  const id = "block:" + randomUUID();
  const block = {
    block_id: id,
    label: "shell",
    creator_name: "com.superlogical.terminal",
  };
  const writes: { args: string[]; input?: string }[] = [];
  const state = {
    pid: 10,
    exit: false,
    app: "codex",
    status: "idle",
    changeOnSend: false,
    head: {} as object,
  };
  const run = async (args: string[], input?: string) => {
    const command = args[0] === "block" ? args[4] : args[0];
    switch (command) {
      case "ls":
        return JSON.stringify({ sessions: [{ session_id, label: "Project" }] });
      case "window":
        return JSON.stringify({
          windows: [
            {
              label: "Editor",
              layers: [
                {
                  blocks: [
                    block,
                    block,
                    { ...block, block_id: "--all" },
                    {
                      ...block,
                      block_id: "block:" + randomUUID(),
                      creator_name: "browser",
                    },
                  ],
                },
              ],
            },
          ],
        });
      case "process":
        return JSON.stringify({
          child: { pid: 2, argv0: "-bash" },
          foreground: { pid: state.pid },
          last_exit: state.exit ? {} : null,
        });
      case "program_status":
        return JSON.stringify({
          records: [
            { state: "working", app: "stale", owner: { pid: 2 } },
            { state: "blocked", app: "task", id: "test", owner: { pid: 10 } },
            {
              state: state.status,
              effective_app: state.app,
              owner: { pid: 10 },
            },
          ],
        });
      case "size":
        return '{"rows":2}';
      case "format":
        return JSON.stringify(state.head);
      case "blob_read":
        return JSON.stringify({ eof: true, data: "cut\nA\nB\nC\nD" });
      case "send":
      case "send-key":
        writes.push({ args, input });
        if (state.changeOnSend) state.pid++;
        return "";
      default:
        throw Error("unexpected command");
    }
  };
  return {
    rex: new RexBackend("/fixture/rex", "/fixture/socket", run),
    state,
    writes,
    id,
  };
}

it("lists only live Rex terminal blocks and trusts only foreground root reports", async () => {
  const { rex, state, id } = fixture();
  expect((await rex.snapshot()).agents).toEqual([
    expect.objectContaining({
      pane_id: id,
      name: "Project · Editor · shell",
      agent: "codex",
      agent_status: "idle",
    }),
  ]);
  state.pid = 2;
  expect((await rex.snapshot()).agents[0]).toMatchObject({
    agent: null,
    agent_status: "unknown",
  });
  state.exit = true;
  expect((await rex.snapshot()).agents).toEqual([]);
});

it("reads empty Rex screens and clips long captures at complete lines", async () => {
  const { rex, state, id } = fixture();
  const terminal = (await rex.snapshot()).agents[0]!.terminal_id;
  state.head = { content: "", eof: true };
  expect(await rex.read(id, terminal, 0)).toBe("");
  state.head = { content: "old", total: 40000, id: 1 };
  expect(await rex.read(id, terminal, 0)).toBe("C\nD");
  expect(await rex.read(id, terminal, 1)).toBe("B\nC\nD");
  await expect(
    rex.read("block:" + randomUUID(), terminal, 1),
  ).rejects.toMatchObject({ status: 409 });
});

it("refuses unsafe inputs, stale processes and busy prompts before writing", async () => {
  const { rex, state, id, writes } = fixture();
  const target = {
    pane_id: id,
    terminal_id: (await rex.snapshot()).agents[0]!.terminal_id,
    gateway_id: "id",
    request_id: "test",
    text: "ok",
  };
  state.status = "working";
  await expect(rex.write(target, true)).rejects.toMatchObject({
    notSubmitted: true,
  });
  await expect(
    rex.write({ ...target, text: "one\ntwo" }, false),
  ).rejects.toMatchObject({ status: 400 });
  state.pid++;
  await expect(rex.write(target, false)).rejects.toMatchObject({
    status: 409,
    notSubmitted: true,
  });
  expect(writes).toHaveLength(0);
});

it("authenticates, limits Rex routes and deduplicates both successful and uncertain input", async () => {
  const { rex, state, writes, id } = fixture();
  const token = randomUUID();
  await using server = createHerdrGateway({
    token,
    rex,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const url = "http://127.0.0.1:" + address.port + "/api/herdr/";
  const api = (path: string, body?: object) =>
    fetch(url + path, {
      headers: { Authorization: "Bearer " + token },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
  expect((await fetch(url + "agents")).status).toBe(401);
  const snapshot = await (await api("agents")).json();
  expect(snapshot.capabilities.sort()).toEqual([
    "rex-v1",
    "screen-stream-v1",
    "terminal-history-v1",
    "terminal-input-v1",
  ]);
  expect((await api("files")).status).toBe(404);
  expect((await api("answer", {})).status).toBe(404);
  const target = {
    gateway_id: snapshot.gateway_id,
    terminal_id: snapshot.agents[0].terminal_id,
    pane_id: id,
  };
  state.head = { content: "live Rex", eof: true };
  const response = await api("screen-stream?" + new URLSearchParams(target));
  const reader = response.body!.getReader();
  try {
    const { value } = await reader.read();
    expect(JSON.parse(new TextDecoder().decode(value))).toEqual({
      ...target,
      seq: 1,
      text: "live Rex",
    });
  } finally {
    await reader.cancel();
  }
  expect(writes).toHaveLength(0);
  const body = { ...target, request_id: "a", text: "hello --help" };
  expect(
    (
      await api("prompt", {
        ...body,
        request_id: "file",
        attachments: ["file"],
      })
    ).status,
  ).toBe(400);
  for (let i = 0; i < 2; i++)
    expect((await api("prompt", body)).status).toBe(200);
  expect((await api("prompt", { ...body, text: "other" })).status).toBe(409);
  expect(
    (await api("keys", { ...target, request_id: "b", keys: ["up", "esc"] }))
      .status,
  ).toBe(200);
  expect(writes).toEqual([
    { args: ["send", "-b", id], input: body.text },
    { args: ["send-key", "-b", id, "--", "enter"] },
    { args: ["send-key", "-b", id, "--", "up", "escape"] },
  ]);
  state.changeOnSend = true;
  for (let i = 0; i < 2; i++) {
    const reply = await api("input", { ...body, request_id: "c" });
    expect(reply.status).toBe(502);
    expect(await reply.json()).not.toHaveProperty("submitted");
  }
  expect(writes).toHaveLength(4);
});

it("keeps Rex usable while Core is stalled and shares in-flight scans", async () => {
  vi.useFakeTimers();
  try {
    const { rex, id } = fixture();
    const pending = Promise.withResolvers<{
      agents: [];
      capabilities: string[];
    }>();
    const core = vi.fn(() => pending.promise);
    const snapshot = gatewaySnapshot(core, rex);
    const first = snapshot();
    const second = snapshot();
    await vi.advanceTimersByTimeAsync(3500);
    expect(await first).toMatchObject({
      offline_backends: ["Herdr"],
      agents: [{ pane_id: id }],
    });
    expect(await second).toEqual(await first);
    expect(core).toHaveBeenCalledTimes(1);
    pending.resolve({ agents: [], capabilities: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(await snapshot()).toMatchObject({ offline_backends: [] });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
