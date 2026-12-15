import { expect, it, vi } from "vitest";
import { HerdrController } from "./controller.ts";
import {
  HerdrClient,
  normalizeHerdrOrigin,
  type HerdrFetch,
} from "./client.ts";

it.each([
  ["http://100.80.10.20:8787", true],
  ["http://100.64.0.1", true],
  ["http://100.127.255.255", true],
  ["http://100.128.0.1", false],
  ["http://100.90.attacker.com", false],
  ["http://100.63.0.1", false],
  ["http://example.com", false],
  ["https://agent.example.com", true],
  ["https://user:secret@example.com", false],
  ["http://100.80.10.20/api", false],
])(
  "limits plain HTTP to the overlay and local addresses: %s",
  (address, allowed) => {
    if (allowed) expect(normalizeHerdrOrigin(address)).toBe(address);
    else expect(() => normalizeHerdrOrigin(address)).toThrow();
  },
);

it.each([
  ["timeout", false],
  ["caller", false],
  ["timeout", true],
] as const)(
  "distinguishes %s cancellation and clears the deadline (write: %s)",
  async (source, write) => {
    vi.useFakeTimers();
    try {
      const cancellation = new Error("Fetch request has been canceled");
      const fetcher: HerdrFetch = (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          if (signal.aborted) reject(cancellation);
          else
            signal.addEventListener("abort", () => reject(cancellation), {
              once: true,
            });
        });
      const client = new HerdrClient(
        { origin: "http://100.80.10.20:8787", token: "device-token" },
        fetcher,
      );
      const controller = new AbortController();
      const result = (
        write
          ? client.prompt(
              {
                gateway_id: "g",
                request_id: "r",
                pane_id: "t1",
                terminal_id: "terminal",
                text: "hello",
              },
              controller.signal,
            )
          : client.agents(controller.signal)
      ).catch((error: unknown) => error);
      if (write) {
        await vi.advanceTimersByTimeAsync(15_000);
        expect(vi.getTimerCount()).toBe(1);
      }
      if (source === "timeout")
        await vi.advanceTimersByTimeAsync(write ? 75_000 : 15_000);
      else controller.abort();
      if (source === "timeout") {
        expect(await result).toMatchObject({
          name: "TimeoutError",
          cause: cancellation,
        });
      } else {
        expect(await result).toBe(cancellation);
      }
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

function storage() {
  const values = new Map<string, string>();
  return {
    values,
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      values.set(key, value);
    },
    remove: async (key: string) => {
      values.delete(key);
    },
  };
}

function fixture() {
  const agent = {
    pane_id: "w1:p1",
    terminal_id: "terminal-1",
    agent: "codex",
    name: null,
    title: null,
    agent_status: "idle",
  };
  const secrets = storage();
  const data = storage();
  const state = {
    submissions: 0,
    screen: "输出",
    older: "",
    beforeHistory: async () => {},
    loseReply: false,
    failSave: false,
    gateway: "gateway-1",
    supportsInput: true,
    refuse: false,
    menu: null as import("./contracts.ts").HerdrMenu | null,
    dialog: {
      id: "dialog-a",
      family: "permission",
      question: "Proceed?",
      subject: "echo test",
      options: [
        { id: "0", label: "Yes" },
        { id: "1", label: "No" },
      ],
    } as import("./contracts.ts").HerdrDialog | null,
  };
  const fetcher: HerdrFetch = async (url, init) => {
    if (
      ["/prompt", "/input", "/keys", "/answer", "/menu"].some((path) =>
        url.endsWith(path),
      )
    ) {
      state.submissions++;
      if (state.loseReply) throw new Error("Lost reply");
      if (state.refuse)
        return {
          ok: false,
          status: 409,
          url,
          json: async () => ({ error: "Terminal changed", submitted: false }),
        };
      return {
        ok: true,
        status: 200,
        url,
        json: async () => ({ submitted: true }),
      };
    }
    expect(init.headers.Authorization).toBe("Bearer device-token");
    const history = new URL(url).searchParams.has("history_lines");
    if (history) await state.beforeHistory();
    return {
      ok: true,
      status: 200,
      url,
      json: async () =>
        url.includes("/output?")
          ? {
              text: (history ? state.older : "") + state.screen,
              ...(state.dialog ? { dialog: state.dialog } : {}),
              ...(state.menu ? { menu: state.menu } : {}),
            }
          : {
              protocol: "t3-herdr-v1",
              gateway_id: state.gateway,
              ...(state.supportsInput
                ? {
                    capabilities: [
                      "terminal-input-v1",
                      "touch-dialog-v1",
                      "terminal-history-v1",
                      "terminal-menu-v1",
                    ],
                  }
                : {}),
              agents: [agent],
            },
    };
  };
  const ports = {
    fetch: fetcher,
    secrets,
    data: {
      ...data,
      write: async (key: string, value: string) => {
        if (state.failSave) throw new Error("Full disk");
        await data.write(key, value);
      },
    },
    newID: () => "request-1",
  };
  return { ports, state };
}

it("retains an uncertain submission across restart without automatically resending it", async () => {
  const test = fixture();
  const first = new HerdrController(test.ports);
  await first.connect(
    "http://100.80.10.20:8787",
    "device-token",
    new AbortController().signal,
  );
  test.state.loseReply = true;
  expect(await first.send("检查进度", new AbortController().signal)).toBe(
    false,
  );
  const restarted = new HerdrController(test.ports);
  await restarted.load();
  await restarted.sync(new AbortController().signal);
  expect(restarted.getSnapshot().pending).toBe(true);
  expect(await restarted.send("检查进度", new AbortController().signal)).toBe(
    false,
  );
  expect(test.state.submissions).toBe(1);
  await restarted.acknowledge();
  expect(restarted.getSnapshot().pending).toBe(false);
  expect(test.state.submissions).toBe(1);
});

it("requires a fresh screen between manual key actions and never replays uncertain keys", async () => {
  const test = fixture();
  const controller = new HerdrController(test.ports);
  await controller.connect(
    "http://100.80.10.20:8787",
    "device-token",
    new AbortController().signal,
  );
  await controller.sync(new AbortController().signal);
  expect(await controller.keys(["down"], new AbortController().signal)).toBe(
    true,
  );
  expect(await controller.keys(["enter"], new AbortController().signal)).toBe(
    false,
  );
  expect(test.state.submissions).toBe(1);
  await controller.sync(new AbortController().signal);
  expect(await controller.keys(["enter"], new AbortController().signal)).toBe(
    true,
  );
  await controller.sync(new AbortController().signal);
  test.state.loseReply = true;
  expect(await controller.keys(["esc"], new AbortController().signal)).toBe(
    false,
  );
  const restored = new HerdrController(test.ports);
  await restored.load();
  await restored.sync(new AbortController().signal);
  expect(restored.getSnapshot().pending).toBe(true);
  expect(await restored.keys(["enter"], new AbortController().signal)).toBe(
    false,
  );
  expect(test.state.submissions).toBe(3);
});

it("clears a pending marker after an explicit non-delivery and rejects unsupported terminal input locally", async () => {
  const test = fixture();
  const controller = new HerdrController(test.ports);
  await controller.connect(
    "http://100.80.10.20:8787",
    "device-token",
    new AbortController().signal,
  );
  test.state.refuse = true;
  expect(await controller.send("hello", new AbortController().signal)).toBe(
    false,
  );
  expect(controller.getSnapshot().pending).toBe(false);
  test.state.supportsInput = false;
  await controller.sync(new AbortController().signal);
  expect(await controller.keys(["enter"], new AbortController().signal)).toBe(
    false,
  );
  expect(controller.getSnapshot().error).toMatch(/更新网关/);
  expect(test.state.submissions).toBe(1);
});

it("does not send terminal input if the pending marker cannot be saved", async () => {
  const test = fixture();
  const controller = new HerdrController(test.ports);
  await controller.connect(
    "http://100.80.10.20:8787",
    "device-token",
    new AbortController().signal,
  );
  test.state.failSave = true;
  expect(await controller.send("检查进度", new AbortController().signal)).toBe(
    false,
  );
  expect(test.state.submissions).toBe(0);
});

it("answers only the currently displayed dialog and clears it when switching sessions", async () => {
  const test = fixture();
  const controller = new HerdrController(test.ports);
  await controller.connect(
    "http://100.80.10.20:8787",
    "device-token",
    new AbortController().signal,
  );
  await controller.sync(new AbortController().signal);
  expect(
    await controller.answer("old-dialog", "0", new AbortController().signal),
  ).toBe(false);
  expect(
    await controller.answer(
      "dialog-a",
      "missing",
      new AbortController().signal,
    ),
  ).toBe(false);
  expect(test.state.submissions).toBe(0);
  expect(
    await controller.answer("dialog-a", "1", new AbortController().signal),
  ).toBe(true);
  expect(
    await controller.answer("dialog-a", "1", new AbortController().signal),
  ).toBe(false);
  await controller.sync(new AbortController().signal);
  controller.select(null);
  expect(controller.getSnapshot().dialog).toBeNull();
  expect(
    await controller.answer("dialog-a", "1", new AbortController().signal),
  ).toBe(false);
  expect(test.state.submissions).toBe(1);
});

it("binds menu actions to the live selection and disables them during history, pending writes and session changes", async () => {
  const test = fixture();
  test.state.dialog = null;
  test.state.menu = {
    id: "menu-a",
    title: "选择模型",
    canNavigate: true,
    options: [{ id: "1", label: "Example", description: "", selected: true }],
    actions: [{ id: "0", label: "确认", cancel: false }],
  };
  const controller = new HerdrController(test.ports);
  const signal = new AbortController().signal;
  await controller.connect("http://100.80.10.20:8787", "device-token", signal);
  await controller.sync(signal);
  expect(await controller.menuAction("old", { action_id: "0" }, signal)).toBe(
    false,
  );
  expect(
    await controller.menuAction("menu-a", { option_id: "999" }, signal),
  ).toBe(false);
  controller.holdOutput();
  expect(
    await controller.menuAction("menu-a", { action_id: "0" }, signal),
  ).toBe(false);
  controller.returnToLive();
  await controller.sync(signal);
  expect(
    await controller.menuAction("menu-a", { action_id: "0" }, signal),
  ).toBe(true);
  expect(
    await controller.menuAction("menu-a", { action_id: "0" }, signal),
  ).toBe(false);
  await controller.sync(signal);
  test.state.loseReply = true;
  expect(
    await controller.menuAction("menu-a", { action_id: "0" }, signal),
  ).toBe(false);
  expect(controller.getSnapshot().pending).toBe(true);
  await controller.sync(signal);
  expect(
    await controller.menuAction("menu-a", { action_id: "0" }, signal),
  ).toBe(false);
  expect(test.state.submissions).toBe(2);
  controller.select(null);
  expect(controller.getSnapshot().menu).toBeNull();
});

it("uploads independently of terminal writes, reports exact progress and aborts if the selected session changes", async () => {
  const test = fixture();
  const original = test.ports.fetch;
  const operations: string[] = [];
  let received = 0;
  test.ports.fetch = async (url, init) => {
    if (url.includes("/uploads/")) {
      expect(init.headers.Authorization).toBe("Bearer device-token");
      const operation = url.split("/").at(-1)!;
      operations.push(operation);
      const body = JSON.parse(init.body!);
      if (operation === "chunk")
        received += Buffer.from(body.data, "base64").length;
      return {
        ok: true,
        status: 200,
        url,
        json: async () =>
          operation === "finish"
            ? {
                ...body,
                name: "sample.png",
                size: 3,
                path: "/target/sample.png",
              }
            : { received },
      };
    }
    const response = await original(url, init);
    if (url.endsWith("/agents"))
      return {
        ...response,
        json: async () => ({
          ...((await response.json()) as object),
          capabilities: ["terminal-input-v1", "terminal-attachments-v1"],
        }),
      };
    return response;
  };
  const controller = new HerdrController(test.ports);
  const signal = new AbortController().signal;
  await controller.connect("http://100.80.10.20:8787", "device-token", signal);
  const progress: number[] = [];
  await controller.uploadAttachment(
    { id: "upload-a", name: "sample.png", size: 3, read: async () => "YWJj" },
    signal,
    (count) => progress.push(count),
  );
  expect(progress).toEqual([0, 3]);
  expect(operations).toEqual(["begin", "chunk", "finish"]);
  expect(test.state.submissions).toBe(0);
  expect(controller.getSnapshot().pending).toBe(false);
  received = 0;
  await expect(
    controller.uploadAttachment(
      {
        id: "upload-b",
        name: "sample.png",
        size: 3,
        read: async () => {
          controller.select(null);
          return "YWJj";
        },
      },
      signal,
      () => {},
    ),
  ).rejects.toThrow(/会话或连接已变化/);
  expect(operations.filter((operation) => operation === "chunk")).toHaveLength(
    1,
  );
});

it("keeps history read-only, polls live output and requires a fresh screen before resuming input", async () => {
  const test = fixture();
  const c = new HerdrController(test.ports);
  const signal = new AbortController().signal;
  await c.connect("http://100.80.10.20:8787", "device-token", signal);
  await c.sync(signal);
  expect(await c.readHistory(200, signal)).toBe(true);
  expect(c.getSnapshot().history).toBe("输出");
  test.state.screen = "进度已更新";
  await c.sync(signal);
  expect(c.getSnapshot()).toMatchObject({
    history: "输出",
    output: "进度已更新",
    historyChanged: true,
    inputReady: false,
  });
  expect(await c.answer("dialog-a", "1", signal)).toBe(false);
  expect(await c.keys(["enter"], signal)).toBe(false);
  expect(await c.send("do work", signal)).toBe(false);
  expect(test.state.submissions).toBe(0);
  c.returnToLive();
  expect(await c.keys(["enter"], signal)).toBe(false);
  await c.sync(signal);
  expect(await c.keys(["enter"], signal)).toBe(true);
});

async function activeSession() {
  const test = fixture();
  const c = new HerdrController(test.ports);
  const signal = new AbortController().signal;
  await c.connect("http://100.80.10.20:8787", "device-token", signal);
  await c.sync(signal);
  return { c, signal, state: test.state };
}

it("keeps unchanged polls silent and still publishes prompt-only and capability changes", async () => {
  const { c, signal, state } = await activeSession();
  const notify = vi.fn();
  const unsubscribe = c.subscribe(notify);
  const before = c.getSnapshot();
  state.dialog = {
    ...state.dialog!,
    options: state.dialog!.options.map((o) => ({ ...o })),
  };
  await c.sync(signal);
  expect(c.getSnapshot()).toBe(before);
  expect(notify).not.toHaveBeenCalled();
  state.dialog = { ...state.dialog, id: "dialog-b" };
  await c.sync(signal);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(c.getSnapshot().dialog?.id).toBe("dialog-b");
  state.screen = "new text";
  await c.sync(signal);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(c.getSnapshot().snapshot).toBe(before.snapshot);
  c.select(null);
  notify.mockClear();
  await c.sync(signal);
  expect(notify).not.toHaveBeenCalled();
  state.supportsInput = false;
  await c.sync(signal);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(c.getSnapshot().snapshot?.capabilities).toBeUndefined();
  unsubscribe();
});

it("starts screen and agent reads together but discards a screen from a replaced gateway", async () => {
  const { ports, state } = fixture();
  const release = Promise.withResolvers<void>();
  const requests: string[] = [];
  let hold = false;
  const c = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      const path = new URL(url).pathname.split("/").at(-1)!;
      if (hold) {
        requests.push(path);
        if (path === "agents") await release.promise;
        if (path === "output" && requests.length === 2)
          return {
            ok: true,
            status: 200,
            url,
            json: async () => ({ text: "stale" }),
          };
      }
      return ports.fetch(url, init);
    },
  });
  const signal = new AbortController().signal;
  await c.connect("http://100.80.10.20:8787", "device-token", signal);
  await c.sync(signal);
  const seen: string[] = [];
  c.subscribe(() => seen.push(c.getSnapshot().output));
  hold = true;
  const poll = c.sync(signal);
  expect(requests).toEqual(["agents", "output"]);
  state.gateway = "replacement";
  state.screen = "fresh";
  release.resolve();
  await poll;
  expect(requests).toEqual(["agents", "output", "output"]);
  expect(seen).not.toContain("stale");
  expect(c.getSnapshot().output).toBe("fresh");
});

it("warms scrollback once without replacing the live dialog or locking input", async () => {
  const { c, signal, state } = await activeSession();
  state.older = "one\ntwo\n";
  state.dialog = null;
  await c.prefetchHistory(signal);
  expect(c.getSnapshot()).toMatchObject({
    context: state.older,
    history: null,
    output: "输出",
    inputReady: true,
    dialog: { id: "dialog-a" },
  });
  c.holdOutput();
  expect(c.getSnapshot().history).toBe("one\ntwo\n输出");
  state.older = "zero\none\ntwo\n";
  await c.readHistory(500, signal);
  expect(c.getSnapshot().history).toBe("zero\none\ntwo\n输出");
  state.screen = "new frame";
  await c.sync(signal);
  expect(c.getSnapshot().history).toBe("zero\none\ntwo\n输出");
  c.returnToLive();
  expect(c.getSnapshot()).toMatchObject({
    output: state.screen,
    history: null,
    context: "",
    historyChanged: false,
  });
});

it("keeps late history responses out of live output and other sessions", async () => {
  const { c, signal, state } = await activeSession();
  const wait = Promise.withResolvers<void>();
  state.older = "older\n";
  state.beforeHistory = () => wait.promise;
  const read = c.readHistory(200, signal);
  c.returnToLive();
  const warm = c.prefetchHistory(signal);
  c.select(null);
  wait.resolve();
  expect(await read).toBe(false);
  await warm;
  expect(c.getSnapshot()).toMatchObject({
    selected: null,
    history: null,
    context: "",
    loadingHistory: false,
  });
});

it("keeps live polling independent of errors and unalignable captures", async () => {
  const { c, signal, state } = await activeSession();
  state.beforeHistory = async () => {
    throw new Error("timeout");
  };
  await c.prefetchHistory(signal);
  expect(c.getSnapshot()).toMatchObject({
    phase: "ready",
    inputReady: true,
    error: null,
  });
  expect(await c.readHistory(200, signal)).toBe(false);
  expect(c.getSnapshot().historyError).toMatch(/重试/);
  state.beforeHistory = async () => {};
  state.screen = "different terminal screen";
  expect(await c.readHistory(200, signal)).toBe(false);
  await c.sync(signal);
  expect(c.getSnapshot()).toMatchObject({
    history: "输出",
    output: state.screen,
    phase: "ready",
    busy: false,
    loadingHistory: false,
  });
  c.returnToLive();
  expect(c.getSnapshot().historyError).toBeNull();
});

it("discards old scrollback on gateway replacement even for a reused terminal id", async () => {
  const { c, signal, state } = await activeSession();
  state.older = "older\n";
  await c.prefetchHistory(signal);
  c.holdOutput();
  state.gateway = "replacement";
  await c.sync(signal);
  expect(c.getSnapshot()).toMatchObject({
    history: null,
    context: "",
    historyLines: 0,
  });
});

it("does not let an old poll block the screen refresh after a key or overwrite it later", async () => {
  const { ports, state } = fixture();
  const slow = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let hold = false;
  const controller = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      const response = await ports.fetch(url, init);
      if (hold && url.includes("/output?")) {
        hold = false;
        const old = await response.json();
        started.resolve();
        await slow.promise;
        return { ...response, json: async () => old };
      }
      return response;
    },
  });
  const signal = new AbortController().signal;
  await controller.connect("http://100.80.10.20:8787", "device-token", signal);
  await controller.sync(signal);
  hold = true;
  const poll = controller.sync(signal);
  await started.promise;
  const first = controller.keys(["esc"], signal);
  expect(await controller.keys(["esc"], signal)).toBe(false);
  expect(await first).toBe(true);
  expect(state.submissions).toBe(1);
  state.screen = "取消后";
  await controller.sync(signal);
  expect(controller.getSnapshot()).toMatchObject({
    inputReady: true,
    output: "取消后",
  });
  slow.resolve();
  await poll;
  expect(controller.getSnapshot().output).toBe("取消后");
  expect(await controller.keys(["enter"], signal)).toBe(true);
  expect(state.submissions).toBe(2);
});

it("submits each message or terminal reply exactly once without a separate Enter", async () => {
  const { ports } = fixture();
  const writes: string[] = [];
  const controller = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      if (init.method === "POST") writes.push(new URL(url).pathname);
      return ports.fetch(url, init);
    },
  });
  const signal = new AbortController().signal;
  await controller.connect("http://100.80.10.20:8787", "device-token", signal);
  await controller.sync(signal);
  const send = controller.send("第一行\n第二行", signal);
  expect(await controller.send("第一行\n第二行", signal)).toBe(false);
  expect(await send).toBe(true);
  await controller.sync(signal);
  expect(await controller.input("回复", signal)).toBe(true);
  expect(writes).toEqual(["/api/herdr/prompt", "/api/herdr/input"]);
});

it("coalesces an event with a poll started during its debounce", async () => {
  const { ports } = fixture();
  const fetch = vi.fn(ports.fetch);
  const c = new HerdrController({ ...ports, fetch });
  const signal = new AbortController().signal;
  await c.connect("http://100.80.10.20:8787", "device-token", signal);
  fetch.mockClear();
  vi.useFakeTimers();
  try {
    const notice = c.syncAfterChange(signal, 200);
    await c.sync(signal);
    await vi.advanceTimersByTimeAsync(200);
    await notice;
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("queues an authoritative refresh when a fact event arrives during an older snapshot request", async () => {
  const { ports, state } = fixture();
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let hold = false;
  let reads = 0;
  const controller = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      const response = await ports.fetch(url, init);
      if (url.endsWith("/agents")) {
        reads++;
        if (hold) {
          hold = false;
          const old = await response.json();
          started.resolve();
          await release.promise;
          return { ...response, json: async () => old };
        }
      }
      return response;
    },
  });
  const signal = new AbortController().signal;
  await controller.connect("http://100.80.10.20:8787", "device-token", signal);
  hold = true;
  const poll = controller.sync(signal);
  await started.promise;
  const before = reads;
  await controller.syncAfterChange(signal);
  await controller.syncAfterChange(signal);
  state.gateway = "replacement";
  release.resolve();
  await poll;
  expect(controller.getSnapshot().snapshot?.gateway_id).toBe("replacement");
  expect(reads - before).toBe(1);
});

it("uses authenticated cancellable event waits and rejects file responses after navigation", async () => {
  const { ports, state } = fixture();
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const signal = new AbortController().signal;
  const requests: { url: string; method: string }[] = [];
  let holdFiles = false;
  const controller = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      expect(init.headers.Authorization).toBe("Bearer device-token");
      requests.push({ url, method: init.method });
      const path = new URL(url).pathname;
      if (path === "/api/herdr/events")
        return {
          ok: true,
          status: 200,
          url,
          json: async () => ({
            gateway_id: state.gateway,
            cursor: "4",
            changed: true,
            connected: true,
          }),
        };
      if (path === "/api/herdr/files") {
        if (holdFiles) {
          started.resolve();
          await release.promise;
        }
        const query = new URL(url).searchParams;
        return {
          ok: true,
          status: 200,
          url,
          json: async () => ({
            gateway_id: state.gateway,
            pane_id: query.get("pane_id"),
            terminal_id: query.get("terminal_id"),
            cwd: "/work",
            files: [],
          }),
        };
      }
      if (path === "/api/herdr/files/read") {
        const body = JSON.parse(init.body!);
        return {
          ok: true,
          status: 200,
          url,
          json: async () => ({
            ...body,
            file: {
              id: body.file_id,
              name: "report.md",
              path: "/work/report.md",
            },
            text: "中文",
            bytes: 6,
            lines: 1,
          }),
        };
      }
      const response = await ports.fetch(url, init);
      if (path === "/api/herdr/agents") {
        const snapshot = (await response.json()) as object;
        return {
          ...response,
          json: async () => ({
            ...snapshot,
            capabilities: ["terminal-events-v1", "terminal-text-files-v1"],
          }),
        };
      }
      return response;
    },
  });
  await controller.connect("http://100.80.10.20:8787", "device-token", signal);
  await controller.sync(signal);
  expect(await controller.waitForChanges("3", signal)).toMatchObject({
    cursor: "4",
    connected: true,
    changed: true,
  });
  const target = controller.getSnapshot().snapshot!.agents[0]!;
  controller.select(target);
  expect(await controller.listFiles(signal)).toMatchObject({
    cwd: "/work",
    terminal_id: target.terminal_id,
  });
  expect(await controller.readFile("file-id", signal)).toMatchObject({
    text: "中文",
    bytes: 6,
  });
  expect(controller.getSnapshot()).toMatchObject({
    busy: false,
    pending: false,
  });
  holdFiles = true;
  const file = controller.listFiles(signal);
  await started.promise;
  controller.select(null);
  release.resolve();
  await expect(file).rejects.toThrow("会话");
  expect(state.submissions).toBe(0);
  expect(requests.find((r) => r.url.includes("/events?"))?.method).toBe("GET");
});

it("gives event long polls a bounded 25-second deadline and forwards caller cancellation", async () => {
  vi.useFakeTimers();
  try {
    const client = new HerdrClient(
      { origin: "http://100.80.10.20:8787", token: "token" },
      async (_url, init) => {
        expect(init.method).toBe("GET");
        expect(init.headers.Authorization).toBe("Bearer token");
        return new Promise((_resolve, reject) =>
          init.signal.addEventListener(
            "abort",
            () => reject(new Error("aborted")),
            { once: true },
          ),
        );
      },
    );
    const cancelled = new AbortController();
    const first = client.events("", cancelled.signal).catch((e: Error) => e);
    cancelled.abort();
    expect(await first).toMatchObject({ message: "aborted" });
    expect(vi.getTimerCount()).toBe(0);
    const second = client
      .events("123", new AbortController().signal)
      .catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await second).toMatchObject({ name: "TimeoutError" });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
