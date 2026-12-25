// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - Standalone Node gateway and its socket integration tests run outside the application Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import { expect, it } from "vitest";
import { RexBackend } from "./rexBackend.ts";
import { createHerdrGateway } from "./herdrGateway.ts";

async function fixture(methods = ["terminal.put"], rex?: RexBackend) {
  const stack = new AsyncDisposableStack();
  try {
    const directory = await NodeFSP.mkdtemp("/tmp/t3-herdr-");
    stack.defer(() => NodeFSP.rm(directory, { recursive: true, force: true }));
    const socketPath = NodePath.join(directory, "herdr.sock");
    const state = {
      offline: false,
      prompts: 0,
      loseReply: false,
      terminal: 17,
      status: "idle",
      output: "中文输出",
      turn: 1,
      app: "codex",
      malformedRead: false,
      coreError: false,
      keys: [] as { terminal: string; keys: string[] }[],
      interactiveInputs: 0,
      readHistory: [] as number[],
      puts: [] as { terminal: string; name: string; data: string }[],
      sentTexts: [] as string[],
      eventSubscribers: new Set<NodeNet.Socket>(),
      fileReads: [] as object[],
      fileText: "中文\r\n",
      execReads: [] as Record<string, unknown>[],
      imageData: Buffer.from([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0,
        2, 0, 0, 0, 3,
      ]),
      autoMenu: false,
      observers: new Set<NodeNet.Socket>(),
    };
    const socket = NodeNet.createServer((connection) => {
      if (state.offline) {
        connection.resume();
        connection.end();
        return;
      }
      let buffer = "";
      let framed = false;
      let header = Buffer.alloc(0);
      connection.on("data", (chunk) => {
        if (framed) {
          header = Buffer.concat([header, chunk]);
          if (header.length < 9 || header.length < 9 + header.readUInt32LE(5))
            return;
          expect(header.subarray(0, 5)).toEqual(Buffer.alloc(5));
          expect(JSON.parse(header.subarray(9).toString())).toMatchObject({
            method: "terminal.attach",
            params: { observe: true, terminal: "t1", history: 0 },
          });
          state.observers.add(connection);
          connection.once("close", () => state.observers.delete(connection));
          connection.write("ready");
          return;
        }
        buffer += chunk.toString();
        if (!buffer.includes("\n")) return;
        const request = JSON.parse(buffer) as {
          id: string;
          jsonrpc?: string;
          method: string;
          params: Record<string, unknown>;
        };
        if (request.jsonrpc !== "2.0") {
          connection.end(
            `${JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32600, message: "Invalid JSON-RPC request" } })}\n`,
          );
          return;
        }
        const terminal = {
          address: "t1",
          created_ms: 123,
          pid: 12,
          foreground: { pid: state.terminal, cwd: "/work/current" },
          cwd: "/work/project",
          state: "live",
          turn: state.turn,
          status: { app: state.app, state: state.status },
          title: "当前开发会话",
          labels: { where: "t3code / 1" },
        };
        let result: object;
        if (request.method === "hello") {
          expect(request.params.framed).toBe(true);
          framed = true;
          result = { generation: 1 };
        } else if (request.method === "rpc.discover") {
          result = { methods: methods.map((name) => ({ name })) };
        } else if (request.method === "events.subscribe") {
          state.eventSubscribers.add(connection);
          connection.on("close", () =>
            state.eventSubscribers.delete(connection),
          );
          result = { seq: 1, terminals: [] };
        } else if (request.method === "file.read") {
          state.fileReads.push(request.params);
          result = { text: state.fileText, first: 1, last: 1, lines: 1 };
        } else if (request.method === "machine.exec") {
          state.execReads.push(request.params);
          result = {
            code: 0,
            stdout: state.imageData.toString("base64"),
            stderr: "",
            truncated: false,
            timed_out: false,
            ms: 1,
          };
        } else if (request.method === "terminal.put") {
          const params = request.params as {
            terminal: string;
            name: string;
            data: string;
          };
          state.puts.push(params);
          result = {
            path: `/on-${params.terminal.split("/")[0]}/uploads/${params.name}`,
            bytes: Buffer.from(params.data, "base64").length,
          };
        } else if (request.method === "terminal.list") {
          result = {
            terminals: [
              terminal,
              { ...terminal, address: "t2", status: null },
              { ...terminal, address: "remote/t9" },
            ],
            machines: [
              { name: "remote", state: "connected" },
              {
                name: "offline",
                state: "unreachable",
                why: "SSH disconnected",
              },
            ],
          };
        } else if (request.method === "terminal.get") {
          result = {
            ...terminal,
            address: request.params.terminal,
            ...(request.params.terminal === "t2" ? { status: null } : {}),
          };
        } else if (request.method === "terminal.read") {
          expect(["t1", "t2", "remote/t9"]).toContain(request.params.terminal);
          state.readHistory.push(request.params.lines as number);
          result = {
            text: state.malformedRead
              ? null
              : (Number(request.params.lines) > 0 ? "历史记录\n" : "") +
                state.output,
            complete: true,
            how: "screen",
          };
        } else if (request.method === "terminal.send") {
          expect(["t1", "t2", "remote/t9"]).toContain(request.params.terminal);
          if (request.params.force === true) {
            expect(state.status).toBe("blocked");
            state.interactiveInputs++;
          } else {
            expect(request.params.force).toBeUndefined();
            expect(request.params.if).toBe(
              request.params.terminal !== "t2" && state.status === "idle"
                ? "idle"
                : undefined,
            );
          }
          if (state.coreError) {
            connection.end(
              `${JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32000, message: "Agent is blocked", data: { kind: "blocked" } } })}\n`,
            );
            return;
          }
          state.prompts++;
          state.sentTexts.push(String(request.params.text));
          if (state.loseReply) {
            connection.end();
            return;
          }
          result = { turn: 1, status: state.status, started: true };
        } else if (request.method === "terminal.keys") {
          state.keys.push(
            request.params as { terminal: string; keys: string[] },
          );
          if (state.autoMenu) {
            const lines = state.output.split("\n");
            const rows = lines.flatMap((line, i) =>
              /^\s*[›❯]?\s*\d\.\s/.test(line) ? [i] : [],
            );
            let selected = rows.findIndex((i) => /^[›❯]/.test(lines[i]!));
            for (const key of request.params.keys as string[]) {
              if (key === "down") selected++;
              if (key === "up") selected--;
            }
            rows.forEach((line, i) => {
              lines[line] =
                (i === selected ? "›" : " ") + lines[line]!.slice(1);
            });
            state.output = lines.join("\n");
          }
          if (state.loseReply) {
            connection.end();
            return;
          }
          result = { turn: 1, status: state.status };
        } else {
          connection.end(
            `${JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "Method not found" } })}\n`,
          );
          return;
        }
        const reply = Buffer.from(
          `${JSON.stringify({ jsonrpc: "2.0", id: request.id, result })}\n`,
        );
        connection.write(reply.subarray(0, reply.length - 3));
        connection.write(reply.subarray(reply.length - 3));
      });
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.listen(socketPath, resolve);
    });
    stack.use(socket);
    const token = "test-token-".repeat(4);
    const gateway = createHerdrGateway({ socketPath, token, rex });
    await new Promise<void>((resolve, reject) => {
      gateway.once("error", reject);
      gateway.listen(0, "127.0.0.1", resolve);
    });
    stack.use(gateway);
    const address = gateway.address();
    if (!address || typeof address === "string")
      throw new Error("Missing port");
    const call = (path: string, body?: object, authenticated = true) =>
      fetch(`http://127.0.0.1:${address.port}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          ...(authenticated ? { Authorization: `Bearer ${token}` } : {}),
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const snapshot = (await (await call("/api/herdr/agents")).json()) as {
      gateway_id: string;
      agents?: { terminal_id: string }[];
    };
    const prompt = {
      gateway_id: snapshot.gateway_id,
      request_id: "request-1",
      pane_id: "t1",
      terminal_id: snapshot.agents?.[0]?.terminal_id ?? "missing-terminal",
      text: "检查进度",
    };
    return {
      state,
      call,
      prompt,
      [Symbol.asyncDispose]: () => stack.disposeAsync(),
    };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}

it("authenticates access and projects live Herdr Core agents and terminal output", async () => {
  await using test = await fixture();
  expect((await test.call("/api/herdr/agents", undefined, false)).status).toBe(
    401,
  );
  const snapshot = await (await test.call("/api/herdr/agents")).json();
  expect(snapshot).toMatchObject({
    machines: [
      { name: "remote", state: "connected", why: null },
      { name: "offline", state: "unreachable", why: "SSH disconnected" },
    ],
    agents: [
      {
        pane_id: "t1",
        terminal_id: expect.any(String),
        agent_status: "idle",
        agent: "codex",
        name: "t3code / 1",
        title: "当前开发会话",
      },
      { pane_id: "t2", agent: null, agent_status: "unknown" },
      { pane_id: "remote/t9", agent: "codex" },
    ],
  });
  for (const terminal of snapshot.agents) {
    expect(
      await (
        await test.call(
          `/api/herdr/output?${new URLSearchParams({ pane_id: terminal.pane_id, terminal_id: terminal.terminal_id })}`,
        )
      ).json(),
    ).toEqual({ text: "中文输出" });
  }
  expect(
    await (
      await test.call(
        `/api/herdr/output?pane_id=t1&terminal_id=${test.prompt.terminal_id}`,
      )
    ).json(),
  ).toEqual({ text: "中文输出" });
  test.state.malformedRead = true;
  expect(
    (
      await test.call(
        `/api/herdr/output?pane_id=t1&terminal_id=${test.prompt.terminal_id}`,
      )
    ).status,
  ).toBe(502);
  expect((await test.call("/api/herdr/server.stop", {})).status).toBe(404);
});

it("deduplicates concurrent prompts and never replays an uncertain socket submission", async () => {
  await using test = await fixture();
  const replies = await Promise.all([
    test.call("/api/herdr/prompt", test.prompt),
    test.call("/api/herdr/prompt", test.prompt),
  ]);
  expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
  expect(test.state.prompts).toBe(1);
  expect(
    (
      await test.call("/api/herdr/prompt", {
        ...test.prompt,
        text: "另一条消息",
      })
    ).status,
  ).toBe(409);
  test.state.loseReply = true;
  const uncertain = { ...test.prompt, request_id: "request-2" };
  expect((await test.call("/api/herdr/prompt", uncertain)).status).toBe(502);
  expect((await test.call("/api/herdr/prompt", uncertain)).status).toBe(502);
  expect(test.state.prompts).toBe(2);
  test.state.loseReply = false;
  test.state.status = "done";
  expect(
    (
      await test.call("/api/herdr/prompt", {
        ...test.prompt,
        request_id: "request-3",
      })
    ).status,
  ).toBe(200);
  test.state.coreError = true;
  expect(
    (
      await test.call("/api/herdr/prompt", {
        ...test.prompt,
        request_id: "request-4",
      })
    ).status,
  ).toBe(409);
  expect(test.state.prompts).toBe(3);
});

it("rejects restarted gateways, replaced terminals and blocked agents before sending input", async () => {
  await using test = await fixture();
  expect(
    (
      await test.call("/api/herdr/prompt", {
        ...test.prompt,
        gateway_id: "old-gateway",
      })
    ).status,
  ).toBe(409);
  test.state.terminal = 18;
  expect((await test.call("/api/herdr/prompt", test.prompt)).status).toBe(409);
  test.state.terminal = 17;
  test.state.status = "blocked";
  expect(
    (
      await test.call("/api/herdr/prompt", {
        ...test.prompt,
        request_id: "request-2",
      })
    ).status,
  ).toBe(409);
  expect(test.state.prompts).toBe(0);
});

it("delivers manual dialog keys and interactive text to the selected local or remote terminal", async () => {
  await using test = await fixture();
  test.state.status = "blocked";
  const snapshot = await (await test.call("/api/herdr/agents")).json();
  expect(snapshot.capabilities).toContain("terminal-input-v1");
  const remote = snapshot.agents.find(
    (agent: { pane_id: string }) => agent.pane_id === "remote/t9",
  );
  const request = {
    gateway_id: snapshot.gateway_id,
    request_id: "key-1",
    pane_id: remote.pane_id,
    terminal_id: remote.terminal_id,
    keys: ["down"],
  };
  expect((await test.call("/api/herdr/keys", request)).status).toBe(200);
  expect(
    (
      await test.call("/api/herdr/keys", {
        ...request,
        request_id: "key-2",
        keys: ["enter"],
      })
    ).status,
  ).toBe(200);
  expect(test.state.keys).toEqual([
    { terminal: "remote/t9", keys: ["down"] },
    { terminal: "remote/t9", keys: ["enter"] },
  ]);
  expect((await test.call("/api/herdr/prompt", test.prompt)).status).toBe(409);
  expect(
    (
      await test.call("/api/herdr/input", {
        ...test.prompt,
        request_id: "answer-1",
        text: "yes",
      })
    ).status,
  ).toBe(200);
  expect(test.state.interactiveInputs).toBe(1);
  const shell = snapshot.agents.find(
    (agent: { pane_id: string }) => agent.pane_id === "t2",
  );
  expect(
    (
      await test.call("/api/herdr/input", {
        ...test.prompt,
        request_id: "shell-1",
        pane_id: shell.pane_id,
        terminal_id: shell.terminal_id,
        text: "echo hello",
      })
    ).status,
  ).toBe(200);
});

it("deduplicates dialog keys and refuses stale recipients before delivering any key", async () => {
  await using test = await fixture();
  const request = { ...test.prompt, keys: ["enter"] };
  expect((await test.call("/api/herdr/keys", request, false)).status).toBe(401);
  expect(
    (await test.call("/api/herdr/keys", { ...request, gateway_id: "old" }))
      .status,
  ).toBe(409);
  test.state.terminal++;
  const stale = await test.call("/api/herdr/keys", request);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ submitted: false });
  expect(test.state.keys).toEqual([]);
  test.state.terminal--;
  const valid = { ...request, request_id: "valid-1" };
  const replies = await Promise.all([
    test.call("/api/herdr/keys", valid),
    test.call("/api/herdr/keys", valid),
  ]);
  expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
  expect(test.state.keys).toHaveLength(1);
  expect(
    (await test.call("/api/herdr/keys", { ...valid, keys: ["esc"] })).status,
  ).toBe(409);
  expect(
    (
      await test.call("/api/herdr/keys", {
        ...valid,
        request_id: "invalid",
        keys: ["invalid-key"],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await test.call("/api/herdr/keys", {
        ...valid,
        request_id: "empty",
        keys: [],
      })
    ).status,
  ).toBe(400);
  test.state.loseReply = true;
  const uncertain = { ...request, request_id: "lost-1" };
  expect((await test.call("/api/herdr/keys", uncertain)).status).toBe(502);
  expect((await test.call("/api/herdr/keys", uncertain)).status).toBe(502);
  expect(test.state.keys).toHaveLength(2);
});

it("binds a touch answer to the freshly read prompt, deduplicates taps, and preserves remote addresses", async () => {
  await using test = await fixture();
  test.state.status = "blocked";
  test.state.output = await NodeFSP.readFile(
    new URL(
      "../../src/herdr/fixtures/codex--approval-exec.txt",
      import.meta.url,
    ),
    "utf8",
  );
  const agents = (await (await test.call("/api/herdr/agents")).json()).agents;
  const remote = agents.find(
    (a: { pane_id: string }) => a.pane_id === "remote/t9",
  );
  const output = async () =>
    await (
      await test.call(
        `/api/herdr/output?${new URLSearchParams({ pane_id: remote.pane_id, terminal_id: remote.terminal_id })}`,
      )
    ).json();
  const shown = await output();
  expect(shown.dialog.options.map((o: { label: string }) => o.label)).toEqual([
    "Yes, proceed",
    "No, and tell Codex what to do differently",
  ]);
  const answer = {
    ...test.prompt,
    pane_id: remote.pane_id,
    terminal_id: remote.terminal_id,
    dialog_id: shown.dialog.id,
    option_id: shown.dialog.options[1].id,
  };
  test.state.output = test.state.output.replaceAll(
    "touch /tmp/collie-codex-probe.txt",
    "touch /tmp/a-different-file.txt",
  );
  const stale = await test.call("/api/herdr/answer", answer);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ submitted: false });
  expect(test.state.keys).toEqual([]);
  test.state.output = test.state.output.replaceAll(
    "touch /tmp/a-different-file.txt",
    "touch /tmp/collie-codex-probe.txt",
  );
  const fresh = { ...answer, request_id: "touch-answer-2" };
  const replies = await Promise.all([
    test.call("/api/herdr/answer", fresh),
    test.call("/api/herdr/answer", fresh),
  ]);
  expect(replies.map((r) => r.status)).toEqual([200, 200]);
  expect(test.state.keys).toEqual([{ terminal: "remote/t9", keys: ["3"] }]);
  expect(
    (
      await test.call("/api/herdr/answer", {
        ...fresh,
        request_id: "double-tap",
      })
    ).status,
  ).toBe(409);
  test.state.turn++;
  const next = await output();
  expect(next.dialog.id).not.toBe(shown.dialog.id);
  test.state.loseReply = true;
  const uncertain = {
    ...fresh,
    request_id: "lost-touch-reply",
    dialog_id: next.dialog.id,
  };
  expect((await test.call("/api/herdr/answer", uncertain)).status).toBe(502);
  expect((await test.call("/api/herdr/answer", uncertain)).status).toBe(502);
  expect(test.state.keys).toHaveLength(2);
});

it.each([
  ["0", "y"],
  ["1", "esc"],
])(
  "binds terminal-input option %s to the exact current input, once",
  async (option, key) => {
    await using test = await fixture();
    test.state.status = "blocked";
    const raw = await NodeFSP.readFile(
      new URL(
        "../../src/herdr/fixtures/codex--terminal-input.txt",
        import.meta.url,
      ),
      "utf8",
    );
    test.state.output = raw;
    const query = new URLSearchParams({
      pane_id: test.prompt.pane_id,
      terminal_id: test.prompt.terminal_id,
    });
    const { dialog } = await (
      await test.call("/api/herdr/output?" + query)
    ).json();
    expect(dialog.options.map((o: { id: string }) => o.id)).toEqual(["0", "1"]);
    const answer = { ...test.prompt, dialog_id: dialog.id, option_id: option };
    test.state.output = raw.replace("git status", "git log");
    expect((await test.call("/api/herdr/answer", answer)).status).toBe(409);
    expect(test.state.keys).toEqual([]);
    test.state.output = raw;
    expect(
      (
        await test.call("/api/herdr/answer", {
          ...answer,
          request_id: "input-ok",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await test.call("/api/herdr/answer", {
          ...answer,
          request_id: "input-replay",
        })
      ).status,
    ).toBe(409);
    expect(test.state.keys).toEqual([
      { terminal: test.prompt.pane_id, keys: [key] },
    ]);
  },
);

it("reads bounded history on demand and never exposes actionable dialogs from a history snapshot", async () => {
  await using test = await fixture();
  test.state.status = "blocked";
  test.state.output = await NodeFSP.readFile(
    new URL(
      "../../src/herdr/fixtures/codex--approval-exec.txt",
      import.meta.url,
    ),
    "utf8",
  );
  const query = new URLSearchParams({
    pane_id: test.prompt.pane_id,
    terminal_id: test.prompt.terminal_id,
    history_lines: "200",
  });
  const response = await test.call(`/api/herdr/output?${query}`);
  expect(response.status).toBe(200);
  const output = await response.json();
  expect(output.text.startsWith("历史记录\n")).toBe(true);
  expect(output.dialog).toBeUndefined();
  expect(test.state.readHistory).toEqual([200]);
  for (const value of ["-1", "1001", "abc"]) {
    query.set("history_lines", value);
    expect((await test.call(`/api/herdr/output?${query}`)).status).toBe(400);
  }
  expect(test.state.keys).toEqual([]);
});

it("moves a model highlight without digits or Enter, requires a fresh confirmation, and permits returning to a previous row", async () => {
  await using test = await fixture();
  test.state.output = `Select Model and Reasoning Effort\n\n› 1. gpt-example\n  2. gpt-mini\n\nPress enter to select reasoning effort, or esc to exit.`;
  const query = new URLSearchParams({
    pane_id: test.prompt.pane_id,
    terminal_id: test.prompt.terminal_id,
  });
  const read = async () =>
    (await (await test.call(`/api/herdr/output?${query}`)).json()).menu;
  const first = await read();
  expect(first.options[0].selected).toBe(true);
  const { text: _text, ...target } = test.prompt;
  const move = { ...target, menu_id: first.id, choice: { option_id: "2" } };
  expect((await test.call("/api/herdr/menu", move)).status).toBe(200);
  expect((await test.call("/api/herdr/menu", move)).status).toBe(200);
  expect(test.state.keys).toEqual([{ terminal: "t1", keys: ["down"] }]);
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...move,
        request_id: "stale",
        choice: { action_id: "0" },
      })
    ).status,
  ).toBe(409);
  test.state.output = test.state.output
    .replace("› 1.", "  1.")
    .replace("  2.", "› 2.");
  const second = await read();
  expect(second.id).not.toBe(first.id);
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...target,
        request_id: "back",
        menu_id: second.id,
        choice: { option_id: "1" },
      })
    ).status,
  ).toBe(200);
  expect(test.state.keys.at(-1)?.keys).toEqual(["up"]);
  test.state.output = test.state.output
    .replace("  1.", "› 1.")
    .replace("› 2.", "  2.");
  const third = await read();
  expect(third.id).not.toBe(first.id);
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...target,
        request_id: "confirm",
        menu_id: third.id,
        choice: { action_id: "0" },
      })
    ).status,
  ).toBe(200);
  expect(test.state.keys.at(-1)?.keys).toEqual(["enter"]);
  query.set("history_lines", "200");
  expect(
    (await (await test.call(`/api/herdr/output?${query}`)).json()).menu,
  ).toBeUndefined();
});

it("refuses changed, working or uncertain model menus without replaying the selection", async () => {
  await using test = await fixture();
  test.state.output = `Select model\n› 1. gpt-example\n  2. gpt-mini\nPress enter to confirm, or esc to exit.`;
  const path = `/api/herdr/output?${new URLSearchParams({ pane_id: test.prompt.pane_id, terminal_id: test.prompt.terminal_id })}`;
  const menu = (await (await test.call(path)).json()).menu;
  const { text: _text, ...target } = test.prompt;
  const payload = { ...target, menu_id: menu.id, choice: { action_id: "0" } };
  const original = test.state.output;
  test.state.output += "\nnew output";
  expect((await test.call("/api/herdr/menu", payload)).status).toBe(409);
  expect(test.state.keys).toEqual([]);
  test.state.output = original;
  test.state.status = "working";
  expect((await (await test.call(path)).json()).menu).toBeUndefined();
  test.state.status = "idle";
  const current = (await (await test.call(path)).json()).menu;
  const uncertain = {
    ...payload,
    request_id: "uncertain-model",
    menu_id: current.id,
  };
  test.state.loseReply = true;
  expect((await test.call("/api/herdr/menu", uncertain)).status).toBe(502);
  expect((await test.call("/api/herdr/menu", uncertain)).status).toBe(502);
  expect(test.state.keys).toHaveLength(1);
});

it("keeps multi-select movement, toggling and application separate and rejects stale checkbox states", async () => {
  await using test = await fixture();
  test.state.output = `Select tools\n\n❯ [x] Read files\n  [ ] Search files\n\n↑/↓ to navigate · Space to toggle · Enter to apply · Esc to cancel`;
  const { text: _text, ...target } = test.prompt;
  const path = `/api/herdr/output?${new URLSearchParams({ pane_id: target.pane_id, terminal_id: target.terminal_id })}`;
  const read = async () => (await (await test.call(path)).json()).menu;
  const first = await read();
  expect(first.kind).toBe("multi-select");
  expect(first.options.map((o: { checked: boolean }) => o.checked)).toEqual([
    true,
    false,
  ]);
  const move = { ...target, menu_id: first.id, choice: { option_id: "1" } };
  expect((await test.call("/api/herdr/menu", move)).status).toBe(200);
  expect(test.state.keys.at(-1)?.keys).toEqual(["down"]);
  test.state.output = test.state.output
    .replace("❯ [x]", "  [x]")
    .replace("  [ ]", "❯ [ ]");
  const focused = await read();
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...target,
        request_id: "toggle-before-read",
        menu_id: first.id,
        choice: { action_id: "92" },
      })
    ).status,
  ).toBe(409);
  const toggle = {
    ...target,
    request_id: "toggle-current",
    menu_id: focused.id,
    choice: { action_id: "92" },
  };
  expect((await test.call("/api/herdr/menu", toggle)).status).toBe(200);
  expect((await test.call("/api/herdr/menu", toggle)).status).toBe(200);
  expect(test.state.keys.map((k) => k.keys)).toEqual([["down"], ["space"]]);
  test.state.output = test.state.output.replace("❯ [ ]", "❯ [x]");
  const checked = await read();
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...target,
        request_id: "stale-apply",
        menu_id: focused.id,
        choice: { action_id: "0" },
      })
    ).status,
  ).toBe(409);
  const apply = checked.actions.find(
    (a: { label: string }) => a.label === "应用选择",
  );
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...target,
        request_id: "apply-current",
        menu_id: checked.id,
        choice: { action_id: apply.id },
      })
    ).status,
  ).toBe(200);
  expect(test.state.keys.map((k) => k.keys)).toEqual([
    ["down"],
    ["space"],
    ["enter"],
  ]);
});

it("keeps Claude model effort adjustment and session-only confirmation separate from saving defaults", async () => {
  await using test = await fixture();
  test.state.app = "claude-code";
  test.state.output = `Select model\n\n❯ 1. Default   Current model\n  2. Sonnet Example\n\n● High effort ← → to adjust\n\nEnter to set as default · s to use this session only · Esc to cancel`;
  const snapshot = await (await test.call("/api/herdr/agents")).json();
  const { text: _text, ...previous } = test.prompt;
  const target = { ...previous, terminal_id: snapshot.agents[0].terminal_id };
  const path = `/api/herdr/output?${new URLSearchParams({ pane_id: target.pane_id, terminal_id: target.terminal_id })}`;
  const menu = (await (await test.call(path)).json()).menu;
  expect(menu.canNavigate).toBe(true);
  expect(menu.effort).toBe("High");
  expect(
    menu.actions.find((a: { id: string }) => a.id === "90").adjustment,
  ).toBe(true);
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...target,
        menu_id: menu.id,
        choice: { action_id: "90" },
      })
    ).status,
  ).toBe(200);
  expect(test.state.keys.at(-1)?.keys).toEqual(["left"]);
  test.state.output = test.state.output.replace("High effort", "Medium effort");
  const adjusted = (await (await test.call(path)).json()).menu;
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...target,
        request_id: "session-model",
        menu_id: adjusted.id,
        choice: { action_id: "1" },
      })
    ).status,
  ).toBe(200);
  expect(test.state.keys.map((call) => call.keys)).toEqual([["left"], ["s"]]);
});

it("uploads a binary file to a remote terminal without typing and sends only validated attachment references", async () => {
  await using test = await fixture();
  const snapshot = await (await test.call("/api/herdr/agents")).json();
  expect(snapshot.capabilities).toContain("terminal-attachments-v1");
  const remote = snapshot.agents.find(
    (agent: { pane_id: string }) => agent.pane_id === "remote/t9",
  );
  const target = {
    gateway_id: snapshot.gateway_id,
    pane_id: remote.pane_id,
    terminal_id: remote.terminal_id,
    upload_id: "image-1",
  };
  const bytes = Buffer.from([0, 255, 128, 1]);
  expect(
    (
      await test.call("/api/herdr/uploads/begin", {
        ...target,
        name: "手机.png",
        size: bytes.length,
      })
    ).status,
  ).toBe(200);
  const chunk = { ...target, offset: 0, data: bytes.toString("base64") };
  await test.call("/api/herdr/uploads/chunk", chunk);
  await test.call("/api/herdr/uploads/chunk", chunk);
  const receipt = await (
    await test.call("/api/herdr/uploads/finish", target)
  ).json();
  expect((await test.call("/api/herdr/uploads/finish", target)).status).toBe(
    200,
  );
  expect(receipt.path).toBe("/on-remote/uploads/手机.png");
  expect(test.state.puts).toEqual([
    { terminal: "remote/t9", name: "手机.png", data: bytes.toString("base64") },
  ]);
  expect(test.state.prompts).toBe(0);
  const message = {
    ...test.prompt,
    pane_id: remote.pane_id,
    terminal_id: remote.terminal_id,
    text: "",
    attachments: ["image-1"],
  };
  expect((await test.call("/api/herdr/prompt", message)).status).toBe(200);
  expect((await test.call("/api/herdr/prompt", message)).status).toBe(200);
  expect(test.state.sentTexts).toHaveLength(1);
  expect(test.state.sentTexts[0]).toContain(JSON.stringify(receipt.path));
  expect(
    (
      await test.call("/api/herdr/prompt", {
        ...test.prompt,
        request_id: "other-session",
        attachments: ["image-1"],
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await test.call("/api/herdr/input", {
        ...message,
        request_id: "manual-files",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await test.call("/api/herdr/prompt", {
        ...message,
        request_id: "slash-files",
        text: "/model",
      })
    ).status,
  ).toBe(400);
});

it("exposes event invalidations through authenticated HTTP without sending terminal input", async () => {
  await using test = await fixture(["terminal.put", "events.subscribe"]);
  expect((await test.call("/api/herdr/events", undefined, false)).status).toBe(
    401,
  );
  expect((await test.call("/api/herdr/events?cursor=bad")).status).toBe(400);
  const first = await (await test.call("/api/herdr/events")).json();
  expect(first).toMatchObject({
    gateway_id: test.prompt.gateway_id,
    connected: true,
    changed: true,
  });
  const next = test.call(`/api/herdr/events?cursor=${first.cursor}`);
  for (const subscriber of test.state.eventSubscribers)
    subscriber.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "event",
        params: {
          seq: 2,
          terminal: "remote/t9",
          type: "status",
          data: { status: { state: "blocked" } },
        },
      }) + "\n",
    );
  const notice = await (await next).json();
  expect(notice).toMatchObject({ connected: true, changed: true });
  expect(notice.cursor).not.toBe(first.cursor);
  expect(test.state.keys).toEqual([]);
  expect(test.state.prompts).toBe(0);
});

it("reads only current session file references, preserves remote targeting and supports responses larger than the normal RPC limit", async () => {
  await using test = await fixture(["terminal.put", "file.read"]);
  test.state.output = "Created `report.md`";
  const snapshot = await (await test.call("/api/herdr/agents")).json();
  expect(snapshot.capabilities).toContain("terminal-text-files-v1");
  const remote = snapshot.agents.find(
    (a: { pane_id: string }) => a.pane_id === "remote/t9",
  );
  const query = new URLSearchParams({
    pane_id: remote.pane_id,
    terminal_id: remote.terminal_id,
  });
  expect(
    (await test.call(`/api/herdr/files?${query}`, undefined, false)).status,
  ).toBe(401);
  const listing = await (await test.call(`/api/herdr/files?${query}`)).json();
  expect(listing.files[0]).toMatchObject({
    name: "report.md",
    path: "/work/current/report.md",
  });
  const request = {
    gateway_id: snapshot.gateway_id,
    pane_id: remote.pane_id,
    terminal_id: remote.terminal_id,
    file_id: listing.files[0].id,
  };
  expect(
    (
      await test.call("/api/herdr/files/read", {
        ...request,
        file_id: "0".repeat(64),
        path: "/private/key.pem",
      })
    ).status,
  ).toBe(409);
  const downloaded = await (
    await test.call("/api/herdr/files/read", request)
  ).json();
  expect(downloaded).toMatchObject({ text: "中文\r\n", bytes: 8 });
  expect(test.state.fileReads).toEqual([
    { on: "remote", path: "/work/current/report.md" },
  ]);
  test.state.fileText = "x".repeat(1_100_000);
  expect(
    (await (await test.call("/api/herdr/files/read", request)).json()).bytes,
  ).toBe(1_100_000);
  test.state.terminal++;
  expect((await test.call("/api/herdr/files/read", request)).status).toBe(409);
  expect(test.state.keys).toEqual([]);
  expect(test.state.prompts).toBe(0);
});

it("keeps older cores on polling and ordinary terminal use without advertising unsupported file/event endpoints", async () => {
  await using test = await fixture();
  const snapshot = await (await test.call("/api/herdr/agents")).json();
  expect(snapshot.capabilities).not.toContain("terminal-events-v1");
  expect(snapshot.capabilities).not.toContain("terminal-text-files-v1");
  expect((await test.call("/api/herdr/events")).status).toBe(409);
  expect((await test.call("/api/herdr/files")).status).toBe(409);
});

it("applies one native model choice as verified navigation and one confirmation, deduplicating the complete transaction", async () => {
  await using test = await fixture();
  test.state.output =
    "Select model\n› 1. First\n  2. Second\nPress enter to confirm, or esc to exit.";
  test.state.autoMenu = true;
  const { text: _text, ...target } = test.prompt;
  const path = `/api/herdr/output?${new URLSearchParams({ pane_id: target.pane_id, terminal_id: target.terminal_id })}`;
  const menu = (await (await test.call(path)).json()).menu;
  const apply = {
    ...target,
    menu_id: menu.id,
    choice: { apply: { option_id: "2", action_id: "0" } },
  };
  expect((await test.call("/api/herdr/menu", apply)).status).toBe(200);
  expect((await test.call("/api/herdr/menu", apply)).status).toBe(200);
  expect(test.state.keys.map((k) => k.keys)).toEqual([["down"], ["enter"]]);
  const after = (await (await test.call(path)).json()).menu;
  expect(
    (
      await test.call("/api/herdr/menu", {
        ...apply,
        request_id: "second-confirm",
        menu_id: after.id,
      })
    ).status,
  ).toBe(409);
  expect(test.state.keys.map((k) => k.keys)).toEqual([["down"], ["enter"]]);
});

it("serves image bytes from the selected remote machine only after validating its current reference", async () => {
  await using test = await fixture(["terminal.put", "machine.exec"]);
  test.state.output = "Generated `output.png`";
  const snapshot = await (await test.call("/api/herdr/agents")).json();
  expect(snapshot.capabilities).toContain("terminal-images-v1");
  const remote = snapshot.agents.find(
    (a: { pane_id: string }) => a.pane_id === "remote/t9",
  );
  const listing = await (
    await test.call(
      `/api/herdr/files?${new URLSearchParams({ pane_id: remote.pane_id, terminal_id: remote.terminal_id })}`,
    )
  ).json();
  const request = {
    gateway_id: snapshot.gateway_id,
    pane_id: remote.pane_id,
    terminal_id: remote.terminal_id,
    file_id: listing.files[0].id,
  };
  expect(
    (await test.call("/api/herdr/files/image", request, false)).status,
  ).toBe(401);
  expect(
    (
      await test.call("/api/herdr/files/image", {
        ...request,
        file_id: "bogus",
        path: "/private/key.png",
      })
    ).status,
  ).toBe(409);
  expect(test.state.execReads).toHaveLength(0);
  const image = await (
    await test.call("/api/herdr/files/image", request)
  ).json();
  expect(image).toMatchObject({
    mime: "image/png",
    width: 2,
    height: 3,
    bytes: 24,
  });
  expect(Buffer.from(image.data, "base64")).toEqual(test.state.imageData);
  expect(test.state.execReads[0]).toMatchObject({ on: "remote", timeout: 15 });
  expect(test.state.execReads[0]?.line).toBeUndefined();
  test.state.terminal++;
  expect((await test.call("/api/herdr/files/image", request)).status).toBe(409);
  expect(test.state.execReads).toHaveLength(1);
  expect(test.state.keys).toEqual([]);
});

it("shares one authenticated port, never crosses terminal targets, and recovers either backend independently", async () => {
  const id = "block:12345678-1111-2222-3333-123456789012";
  let offline = false;
  const writes: string[] = [];
  const rex = new RexBackend(
    "/fixture/rex",
    "/fixture/rex.sock",
    async (args, input) => {
      if (offline) throw Error("offline");
      switch (args[0] === "block" ? args[4] : args[0]) {
        case "ls":
          return JSON.stringify({
            sessions: [{ session_id: id.replace("block", "session") }],
          });
        case "window":
          return JSON.stringify({
            windows: [
              {
                layers: [
                  {
                    blocks: [
                      {
                        block_id: id,
                        creator_name: "com.superlogical.terminal",
                      },
                    ],
                  },
                ],
              },
            ],
          });
        case "process":
          return '{"child":{"pid":22}}';
        case "program_status":
          return '{"records":[]}';
        case "size":
          return '{"rows":24}';
        case "format":
          return '{"content":"Rex screen","eof":true}';
        case "send":
        case "send-key":
          writes.push(input ?? args.at(-1)!);
          return "";
        default:
          throw Error("unexpected call");
      }
    },
  );
  await using f = await fixture(
    ["terminal.put", "file.read", "events.subscribe"],
    rex,
  );
  const list = async () => (await f.call("/api/herdr/agents")).json();
  const both = await list();
  expect(both.agents.map((a: { pane_id: string }) => a.pane_id)).toEqual([
    "t1",
    "t2",
    "remote/t9",
    id,
  ]);
  expect(both.agents[0].backend).toBe("herdr");
  expect(both.capabilities).toEqual(
    expect.arrayContaining([
      "terminal-attachments-v1",
      "terminal-events-v1",
      "rex-v1",
    ]),
  );
  const agent = both.agents[3];
  expect(agent.backend).toBe("rex");
  expect(agent.capabilities).not.toContain("terminal-attachments-v1");
  const rexInput = {
    ...f.prompt,
    pane_id: id,
    terminal_id: agent.terminal_id,
    request_id: "rex",
    text: "rex input",
  };
  const output =
    "/api/herdr/output?pane_id=" + id + "&terminal_id=" + agent.terminal_id;
  expect(await (await f.call(output)).json()).toEqual({ text: "Rex screen" });
  expect((await f.call("/api/herdr/prompt", f.prompt)).status).toBe(200);
  expect((await f.call("/api/herdr/input", rexInput)).status).toBe(200);
  expect(
    (
      await f.call(
        "/api/herdr/files?pane_id=" + id + "&terminal_id=" + agent.terminal_id,
      )
    ).status,
  ).toBe(409);
  for (const [i, body] of [
    { ...rexInput, pane_id: "t1" },
    { ...f.prompt, pane_id: id },
  ].entries()) {
    expect(
      (
        await f.call("/api/herdr/input", {
          ...body,
          request_id: "mismatch" + i,
        })
      ).status,
    ).toBe(409);
  }
  expect(writes).toEqual(["rex input", "enter"]);
  expect(f.state.sentTexts).toEqual([f.prompt.text]);
  offline = true;
  expect(await list()).toMatchObject({
    offline_backends: ["Rex"],
    agents: [{ pane_id: "t1" }, { pane_id: "t2" }, { pane_id: "remote/t9" }],
  });
  expect(
    (
      await f.call("/api/herdr/prompt", {
        ...f.prompt,
        request_id: "herdr-only",
      })
    ).status,
  ).toBe(200);
  f.state.offline = true;
  expect((await f.call("/api/herdr/agents")).status).toBe(502);
  offline = false;
  expect(await list()).toMatchObject({
    offline_backends: ["Herdr"],
    agents: [{ pane_id: id }],
  });
  expect((await f.call(output)).status).toBe(200);
  f.state.offline = false;
  expect(await list()).toEqual(both);
});

it.each([
  ["exec", "2"],
  ["v0156-approval-patch", "a"],
])(
  "requires confirmation matching the live %s rule before sending its one shortcut",
  async (name, shortcut) => {
    await using test = await fixture();
    test.state.status = "blocked";
    test.state.output = await NodeFSP.readFile(
      new URL(
        "../../src/herdr/fixtures/codex--" +
          (name === "exec" ? "approval-exec" : name) +
          ".txt",
        import.meta.url,
      ),
      "utf8",
    );
    const query = new URLSearchParams({
      pane_id: test.prompt.pane_id,
      terminal_id: test.prompt.terminal_id,
    });
    const { dialog } = await (
      await test.call("/api/herdr/output?" + query)
    ).json();
    expect(dialog.options.map((o: { id: string }) => o.id)).toEqual(["0", "1"]);
    expect(dialog.rules).toEqual([
      { id: "2", label: expect.stringContaining("don't ask again") },
    ]);
    const answer = { ...test.prompt, dialog_id: dialog.id, option_id: "2" };
    const confirmed = { ...answer, confirmed_rule: dialog.rules[0].label };
    const send = (request_id: string, body: object) =>
      test.call("/api/herdr/answer", { ...body, request_id });
    expect((await send("unconfirmed", answer)).status).toBe(409);
    expect(
      (await send("mismatch", { ...confirmed, confirmed_rule: "other" }))
        .status,
    ).toBe(409);
    expect(
      (await send("wrong-option", { ...confirmed, option_id: "0" })).status,
    ).toBe(409);
    test.state.turn++;
    expect((await send("expired", confirmed)).status).toBe(409);
    expect(test.state.keys).toEqual([]);
    const next = await (await test.call("/api/herdr/output?" + query)).json();
    const fresh = { ...confirmed, dialog_id: next.dialog.id };
    expect((await send("apply-rule", fresh)).status).toBe(200);
    expect((await send("apply-rule", fresh)).status).toBe(200);
    expect((await send("replayed", fresh)).status).toBe(409);
    expect(
      (
        await send("reject-too", {
          ...answer,
          dialog_id: fresh.dialog_id,
          option_id: "1",
        })
      ).status,
    ).toBe(409);
    expect(test.state.keys).toEqual([
      { terminal: test.prompt.pane_id, keys: [shortcut] },
    ]);
  },
);

it("serves bounded read-only previews and streams only the changed range after a Core redraw", async () => {
  await using f = await fixture(["terminal.attach", "terminal.read", "hello"]);
  const { pane_id, terminal_id, gateway_id } = f.prompt;
  const target = { pane_id, terminal_id };
  const path =
    "/api/herdr/screen-stream?" +
    new URLSearchParams({ ...target, gateway_id });
  const preview = "/api/herdr/previews";
  const body = { targets: [target], gateway_id };
  expect((await f.call(path, undefined, false)).status).toBe(401);
  expect((await f.call(preview, body, false)).status).toBe(401);
  expect(
    (await f.call(preview, { ...body, targets: Array(5).fill(target) })).status,
  ).toBe(400);
  expect((await f.call(path.replace(gateway_id, "old"))).status).toBe(409);
  f.state.output = "输出".repeat(200) + "123";
  expect(await (await f.call(preview, body)).json()).toEqual({
    gateway_id,
    frames: [{ ...target, text: f.state.output }],
  });
  f.state.output += "4";
  const res = await f.call(path);
  expect(res.status).toBe(200);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  try {
    const read = async () => JSON.parse((await reader.read()).value!);
    expect(await read()).toEqual({
      ...target,
      gateway_id,
      seq: 1,
      text: f.state.output,
    });
    f.state.output += "5";
    expect(await read()).toEqual({
      ...target,
      gateway_id,
      seq: 2,
      patch: { at: 404, remove: 0, insert: "5" },
    });
    expect(f.state.observers.size).toBe(1);
    expect(f.state.keys).toEqual([]);
    expect(f.state.prompts).toBe(0);
  } finally {
    await reader.cancel();
  }
  await expect.poll(() => f.state.observers.size).toBe(0);
  f.state.terminal++;
  expect((await f.call(path)).status).toBe(409);
});
