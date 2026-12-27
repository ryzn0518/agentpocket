import { readFileSync } from "node:fs";
import { readDialog } from "./dialog.ts";
import { plainScreen } from "./screen.ts";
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

it.each(["headers", "body"] as const)(
  "releases a stuck native %s promise on deadline and caller cancellation",
  async (stage) => {
    vi.useFakeTimers();
    try {
      for (const timedOut of [true, false]) {
        const stalled = Promise.withResolvers<void>();
        const lateBody = vi.fn(async () => {});
        const json = vi.fn(async () => {
          await stalled.promise;
          return {};
        });
        const client = new HerdrClient(
          { origin: "http://127.0.0.1", token: "fixture" },
          async (url) => {
            if (stage === "headers") await stalled.promise;
            return {
              ok: true,
              status: 200,
              url,
              body: new ReadableStream({ cancel: lateBody }),
              json,
            };
          },
        );
        const controller = new AbortController();
        const result = vi.fn();
        const request = client.agents(controller.signal).then(result, result);
        await vi.advanceTimersByTimeAsync(0);
        if (timedOut) await vi.advanceTimersByTimeAsync(15_000);
        else controller.abort();
        await vi.advanceTimersByTimeAsync(0);
        expect(result).toHaveBeenCalledWith(
          expect.objectContaining({
            name: timedOut ? "TimeoutError" : "AbortError",
          }),
        );
        expect(vi.getTimerCount()).toBe(0);
        stalled.resolve();
        await request;
        await vi.advanceTimersByTimeAsync(0);
        expect(result).toHaveBeenCalledTimes(1);
        if (stage === "headers") {
          expect(json).not.toHaveBeenCalled();
          expect(lateBody).toHaveBeenCalledOnce();
        }
      }
    } finally {
      vi.useRealTimers();
    }
  },
);

it("does not start a cancelled request or wait for a stuck native stream reader to close", async () => {
  vi.useFakeTimers();
  try {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const fetch = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      url,
      json: async () => ({}),
      body: {
        getReader: () => ({
          read: () => new Promise(() => {}),
          cancel,
        }),
      } as unknown as ReadableStream<Uint8Array>,
    }));
    const client = new HerdrClient(
      { origin: "http://127.0.0.1", token: "fixture" },
      fetch,
    );
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(client.agents(cancelled.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(fetch).not.toHaveBeenCalled();
    const complete = vi.fn();
    const frame = vi.fn();
    const stream = client
      .follow(
        "hub",
        {
          pane_id: "lab/a",
          terminal_id: "one",
          name: null,
          title: null,
          agent: "codex",
          agent_status: "working",
        },
        new AbortController().signal,
        frame,
      )
      .then(complete, complete);
    await vi.advanceTimersByTimeAsync(1500);
    expect(complete).toHaveBeenCalledOnce();
    expect(frame).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    await stream;
  } finally {
    vi.useRealTimers();
  }
});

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

function fixture(app = "codex") {
  const agent = {
    pane_id: "w1:p1",
    terminal_id: "terminal-1",
    agent: app,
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
    if (url.endsWith("/health")) {
      return {
        ok: true,
        status: 200,
        url,
        json: async () => ({
          service: "ccdriver-host",
          protocol: "t3-herdr-v1",
          gateway_id: state.gateway,
        }),
      };
    }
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
  expect(controller.getSnapshot().error).toMatch(/更新 Hub/);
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

it("shows a read-only frame immediately on return and replaces it only after sync", async () => {
  const { c, signal, state } = await activeSession();
  const session = c.getSnapshot().selected!;
  c.select(null);
  c.select(session);
  expect(c.getSnapshot()).toMatchObject({
    preview: state.screen,
    dialog: null,
    inputReady: false,
  });
  state.dialog = null;
  await c.sync(signal);
  c.select(null);
  c.select({ ...session, pane_id: "other-machine/t1" });
  expect(c.getSnapshot().preview).toBe("");
  c.select(session);
  expect(c.getSnapshot()).toMatchObject({
    preview: "输出",
    output: "",
    inputReady: false,
    dialog: null,
    menu: null,
  });
  expect(await c.send("stale", signal)).toBe(false);
  expect(state.submissions).toBe(0);
  state.screen = "new output";
  await c.sync(signal);
  expect(c.getSnapshot()).toMatchObject({
    preview: "",
    output: "new output",
    inputReady: true,
  });
  await c.send("ok", signal);
  c.select(null);
  c.select(session);
  expect(c.getSnapshot().preview).toBe("");
});

it("does not show previously cached output after gateway replacement or expiry", async () => {
  const { c, signal, state } = await activeSession();
  const session = c.getSnapshot().selected!;
  state.dialog = null;
  await c.sync(signal);
  c.select(null);
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Date.now() + 61_000);
    c.select(session);
    expect(c.getSnapshot().preview).toBe(state.screen);
    c.select(null);
    vi.setSystemTime(Date.now() + 15 * 60_000);
    c.select(session);
    expect(c.getSnapshot().preview).toBe("");
  } finally {
    vi.useRealTimers();
  }
  await c.sync(signal);
  c.select(null);
  state.gateway = "replacement";
  await c.sync(signal);
  c.select(session);
  expect(c.getSnapshot().preview).toBe("");
});

it("overlaps the press with one screen request, cancels abandoned gestures, and checks the roster", async () => {
  const { ports, state } = fixture();
  const screens: AbortSignal[] = [];
  const c = new HerdrController({
    ...ports,
    fetch: (url, init) => {
      if (url.includes("/output?")) screens.push(init.signal!);
      return ports.fetch(url, init);
    },
  });
  const signal = new AbortController().signal;
  await c.connect("http://100.80.10.20:8787", "device-token", signal);
  const session = c.getSnapshot().selected!;
  c.select(null);
  c.prepare(session);
  expect(screens.length).toBe(1);
  c.cancelPreparation();
  expect(screens[0]?.aborted).toBe(true);
  c.prepare(session);
  c.select(session);
  expect(c.getSnapshot()).toMatchObject({
    inputReady: false,
    dialog: null,
    output: "",
  });
  await c.sync(signal);
  expect(screens.length).toBe(2);
  expect(c.getSnapshot().output).toBe(state.screen);
  c.select(null);
  c.prepare(session);
  c.select(session);
  state.gateway = "new";
  state.screen = "fresh";
  await c.sync(signal);
  expect(screens.length).toBe(4);
  expect(c.getSnapshot().output).toBe("fresh");
});

async function numberedSession(name: string) {
  const app = name.startsWith("codex") ? "codex" : "claude-code";
  const { ports, state } = fixture(app);
  state.screen = readFileSync(
    new URL("../../../../protocol/fixtures/" + name + ".txt", import.meta.url),
    "utf8",
  );
  const parsed = readDialog(app, state.screen)!;
  const plain = plainScreen(state.screen)
    .split("\n")
    .map((s) => s.trimEnd());
  state.dialog = {
    family: "permission",
    id: "request-a",
    question: parsed.question,
    subject:
      app === "codex"
        ? parsed.subject!
        : plain
            .slice(
              0,
              plain.findLastIndex((row) => row.trim() === parsed.question),
            )
            .join("\n"),
    options: [
      { id: "yes-id", label: parsed.options[0]!.label },
      { id: "no-id", label: parsed.options.at(-1)!.label },
    ],
    ...(parsed.middleRows.length
      ? {
          rules: parsed.middleRows.map(({ digit: id, label }) => ({
            id,
            label,
          })),
        }
      : {}),
  };
  const posts: Record<string, unknown>[] = [];
  const c = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      if (init.method === "POST")
        posts.push({ path: new URL(url).pathname, ...JSON.parse(init.body!) });
      return ports.fetch(url, init);
    },
  });
  const signal = new AbortController().signal;
  await c.connect("http://100.80.10.20:8787", "device-token", signal);
  await c.sync(signal);
  return { c, state, signal, posts, dialog: c.getSnapshot().dialog! };
}

it.each([
  ["codex--approval-exec", "1", "yes-id"],
  ["codex--approval-exec", "3", "no-id"],
  ["codex--v0156-approval-exec-2opt", "2", "no-id"],
  ["codex--terminal-input", "1", "yes-id"],
  ["claude--v21314-core-permission--w60", "4", "no-id"],
] as const)(
  "binds %s number %s to its actual Hub answer",
  async (name, digit, id) => {
    const { c, dialog, posts, signal } = await numberedSession(name);
    expect(await c.pressNumber(dialog, digit, signal)).toBe(true);
    expect(posts).toMatchObject([
      { path: "/api/herdr/answer", dialog_id: dialog.id, option_id: id },
    ]);
    expect(posts[0]).not.toHaveProperty("confirmed_rule");
  },
);

it.each(["codex--approval-exec", "codex--v0156-approval-patch"])(
  "submits only the selected visible second row for %s",
  async (name) => {
    const { c, dialog, posts, signal } = await numberedSession(name);
    expect(await c.answer(dialog.id, "2", signal)).toBe(false);
    expect(await c.pressNumber({ ...dialog }, "2", signal)).toBe(false);
    expect(await c.pressNumber(dialog, "4", signal)).toBe(false);
    expect(posts).toHaveLength(0);
    expect(await c.pressNumber(dialog, "2", signal)).toBe(true);
    expect(await c.pressNumber(dialog, "2", signal)).toBe(false);
    expect(posts).toMatchObject([
      {
        path: "/api/herdr/answer",
        option_id: "2",
        confirmed_rule: dialog.rules![0]!.label,
      },
    ]);
  },
);

it("never falls back to a raw digit on mismatched or rejected Hub choices", async () => {
  const { c, state, signal, posts, dialog } = await numberedSession(
    "codex--approval-exec",
  );
  state.dialog = { ...dialog, rules: [{ id: "2", label: "changed label" }] };
  await c.sync(signal);
  expect(await c.pressNumber(c.getSnapshot().dialog!, "2", signal)).toBe(false);
  expect(posts).toHaveLength(0);
  state.dialog = dialog;
  state.refuse = true;
  await c.sync(signal);
  expect(await c.pressNumber(c.getSnapshot().dialog!, "2", signal)).toBe(false);
  expect(posts).toMatchObject([{ path: "/api/herdr/answer" }]);
});

it("sends a terminal-only row as one digit unless the desktop already changed the request", async () => {
  const { c, state, signal, posts, dialog } = await numberedSession(
    "claude--v21314-core-permission--w60",
  );
  state.dialog = { ...dialog, id: "request-b" };
  expect(await c.pressNumber(dialog, "2", signal)).toBe(false);
  expect(posts).toHaveLength(0);
  const current = c.getSnapshot().dialog!;
  expect(current.id).toBe("request-b");
  expect(await c.pressNumber(current, "3", signal)).toBe(true);
  expect(posts).toMatchObject([{ path: "/api/herdr/keys", keys: ["3"] }]);
});
async function openingSession(wrap: (fetch: HerdrFetch) => HerdrFetch) {
  const { ports, state } = fixture();
  const c = new HerdrController({ ...ports, fetch: wrap(ports.fetch) });
  const request = new AbortController();
  await c.connect("http://100.80.10.20:8787", "device-token", request.signal);
  const agent = c.getSnapshot().selected!;
  c.select(null);
  c.prepare(agent);
  c.select(agent);
  return { c, request, state };
}

it("opens a verified screen without a machine scan, then refreshes the roster on the next poll", async () => {
  const paths: string[] = [];
  const { c, request, state } = await openingSession((fetch) => (url, init) => {
    paths.push(new URL(url).pathname.split("/").at(-1)!);
    return fetch(url, init);
  });
  await c.sync(request.signal);
  expect(paths).toEqual(["agents", "output", "health"]);
  expect(c.getSnapshot()).toMatchObject({
    inputReady: true,
    output: state.screen,
  });
  await c.sync(request.signal);
  expect(paths.slice(3)).toEqual(["agents", "output"]);
});

it("falls back to a full scan on a legacy host and drops a disappeared pane", async () => {
  let scans = 0;
  const { c, request } = await openingSession((fetch) => async (url, init) => {
    if (url.endsWith("/health")) throw new Error("unsupported");
    const response = await fetch(url, init);
    if (url.endsWith("/agents") && ++scans > 1) {
      const data = (await response.json()) as object;
      return { ...response, json: async () => ({ ...data, agents: [] }) };
    }
    return response;
  });
  await c.sync(request.signal);
  expect(scans).toBe(2);
  expect(c.getSnapshot()).toMatchObject({
    selected: null,
    output: "",
    dialog: null,
    inputReady: false,
  });
});

it.each([true, false])(
  "bounds slow first-frame reads and cancels the loser (navigate away: %s)",
  async (leave) => {
    vi.useFakeTimers();
    try {
      const reads: AbortSignal[] = [];
      const { c, request, state } = await openingSession(
        (fetch) => async (url, init) => {
          if (url.includes("/output?") && reads.push(init.signal) === 1) {
            await new Promise<void>((_, reject) =>
              init.signal.addEventListener(
                "abort",
                () => reject(new Error("cancelled")),
                { once: true },
              ),
            );
          }
          return fetch(url, init);
        },
      );
      const pending = c.sync(request.signal);
      await vi.advanceTimersByTimeAsync(1499);
      expect(reads).toHaveLength(1);
      expect(c.getSnapshot().inputReady).toBe(false);
      if (leave) {
        c.select(null);
        request.abort();
      }
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(reads[0]?.aborted).toBe(true);
      expect(reads).toHaveLength(leave ? 1 : 2);
      expect(c.getSnapshot().output).toBe(leave ? "" : state.screen);
      expect(c.getSnapshot().inputReady).toBe(!leave);
      expect(state.submissions).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each([
  [401, "令牌"],
  [409, "窗口已变化"],
  [429, "Hub 正忙"],
  [502, "终端服务"],
] as const)(
  "distinguishes a Hub %s from network loss and hides the payload",
  async (status, hint) => {
    let failed = true;
    const { c, request, state } = await openingSession(
      (fetch) => async (url, init) => {
        if (failed && url.includes("/output?"))
          return {
            url,
            ok: false,
            status,
            json: async () => ({ error: "private terminal details" }),
          };
        return fetch(url, init);
      },
    );
    await c.sync(request.signal);
    expect(c.getSnapshot()).toMatchObject({
      phase: "offline",
      inputReady: false,
      dialog: null,
    });
    expect(c.getSnapshot().error).toContain(hint);
    expect(c.getSnapshot().error).not.toContain("private");
    const phases: string[] = [];
    const off = c.subscribe(() => phases.push(c.getSnapshot().phase));
    await c.sync(request.signal);
    off();
    expect(phases).not.toContain("ready");
    failed = false;
    await c.refresh(request.signal);
    expect(c.getSnapshot()).toMatchObject({
      phase: "ready",
      inputReady: true,
      error: null,
      output: state.screen,
    });
  },
);

it("rechecks a rejected target without retrying a refused screen", async () => {
  let reads = 0;
  let scans = 0;
  const { c, request } = await openingSession((fetch) => async (url, init) => {
    if (url.endsWith("/agents")) scans++;
    if (url.includes("/output?")) {
      reads++;
      return {
        url,
        ok: false,
        status: 409,
        json: async () => ({ error: "target changed" }),
      };
    }
    return fetch(url, init);
  });
  await c.sync(request.signal);
  expect(reads).toBe(1);
  expect(scans).toBe(2);
  expect(c.getSnapshot()).toMatchObject({
    inputReady: false,
    dialog: null,
    output: "",
  });
});

it("recovers one broken connection immediately without resending an action", async () => {
  let reads = 0;
  const { c, request, state } = await openingSession(
    (fetch) => async (url, init) => {
      if (url.includes("/output?") && ++reads === 1)
        throw new TypeError("network unavailable");
      return fetch(url, init);
    },
  );
  await c.sync(request.signal);
  expect(reads).toBe(2);
  expect(state.submissions).toBe(0);
  expect(c.getSnapshot()).toMatchObject({
    inputReady: true,
    output: state.screen,
  });
});

it("does not publish a prepared dialog until gateway identity is known", async () => {
  const health = Promise.withResolvers<void>();
  const { c, request, state } = await openingSession(
    (fetch) => async (url, init) => {
      if (url.endsWith("/health")) await health.promise;
      return fetch(url, init);
    },
  );
  const pending = c.sync(request.signal);
  expect(c.getSnapshot()).toMatchObject({
    inputReady: false,
    output: "",
    dialog: null,
  });
  c.select(null);
  health.resolve();
  await pending;
  expect(c.getSnapshot()).toMatchObject({
    selected: null,
    inputReady: false,
    output: "",
    dialog: null,
  });
  expect(state.submissions).toBe(0);
});

it("uses the roster if health stalls, withholding the prepared screen until identity is verified", async () => {
  vi.useFakeTimers();
  try {
    const health = Promise.withResolvers<void>();
    const roster = Promise.withResolvers<void>();
    let scans = 0;
    const { c, request, state } = await openingSession(
      (fetch) => async (url, init) => {
        if (url.endsWith("/health")) await health.promise;
        if (url.endsWith("/agents") && ++scans > 1) await roster.promise;
        return fetch(url, init);
      },
    );
    const pending = c.sync(request.signal);
    await vi.advanceTimersByTimeAsync(2000);
    expect(scans).toBe(2);
    expect(c.getSnapshot()).toMatchObject({
      output: "",
      inputReady: false,
      dialog: null,
    });
    state.gateway = "replacement";
    state.screen = "verified on the new host";
    roster.resolve();
    await pending;
    health.resolve();
    expect(c.getSnapshot()).toMatchObject({
      output: state.screen,
      inputReady: true,
    });
    expect(state.submissions).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

async function streamingSession(
  options: {
    waitForHeaders?: Promise<void>;
    waitForHealth?: Promise<void>;
    waitForRoster?: Promise<void>;
    captureRosterSignal?: (signal: AbortSignal) => void;
  } = {},
) {
  const { ports, state } = fixture();
  const requests: string[] = [];
  const streams: {
    send: (seq: number, text: string) => void;
    chunk: (text: string) => void;
    close: () => void;
    signal: AbortSignal;
  }[] = [];
  const c = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      const path = new URL(url).pathname.split("/").at(-1)!;
      requests.push(path);
      const ok = { ok: true, status: 200, url, json: async () => ({}) };
      if (path === "screen-stream") {
        if (options.waitForHeaders) await options.waitForHeaders;
        const query = new URL(url).searchParams;
        return {
          ...ok,
          body: new ReadableStream<Uint8Array>({
            start(stream) {
              streams.push({
                signal: init.signal,
                close: () => stream.close(),
                chunk: (text) => stream.enqueue(new TextEncoder().encode(text)),
                send: (seq, text) =>
                  stream.enqueue(
                    new TextEncoder().encode(
                      JSON.stringify({
                        seq,
                        text,
                        gateway_id: state.gateway,
                        pane_id: query.get("pane_id"),
                        terminal_id: query.get("terminal_id"),
                        dialog: state.dialog,
                      }) + "\n",
                    ),
                  ),
              });
            },
          }),
        };
      }
      if (path === "previews") {
        const { targets } = JSON.parse(init.body!);
        return {
          ...ok,
          json: async () => ({
            gateway_id: state.gateway,
            frames: targets.map((item: object) => ({
              ...item,
              text: "cached approval",
            })),
          }),
        };
      }
      if (path === "health") await options.waitForHealth;
      if (path === "agents" && requests.length > 1 && options.waitForRoster) {
        options.captureRosterSignal?.(init.signal);
        await options.waitForRoster;
      }
      const response = await ports.fetch(url, init);
      if (path !== "agents") return response;
      const roster =
        (await response.json()) as typeof import("./contracts.ts").HerdrSnapshot.Type;
      return {
        ...response,
        json: async () => ({
          ...roster,
          capabilities: [...roster.capabilities!, "screen-stream-v1"],
          agents: [
            roster.agents[0],
            {
              ...roster.agents[0],
              agent_status: "blocked",
              pane_id: "remote/t1",
              terminal_id: "two",
            },
          ],
        }),
      };
    },
  });
  const signal = new AbortController().signal;
  await c.connect("http://100.80.10.20:8787", "device-token", signal);
  await c.sync(signal);
  return { c, signal, streams, requests, state };
}

it("starts a stream on touch, but only commits frames for the selected destination", async () => {
  vi.useFakeTimers();
  try {
    const { c, signal, streams, requests, state } = await streamingSession();
    const [first, second] = c.getSnapshot().snapshot!.agents;
    streams[0]!.send(1, "A");
    await vi.advanceTimersByTimeAsync(0);
    const previous = c.getSnapshot().dialog;
    state.dialog = { ...state.dialog!, id: "dialog-b" };
    c.prepare(second!);
    c.prepare(second!);
    expect(streams).toHaveLength(2);
    streams[1]!.send(1, "B");
    await vi.advanceTimersByTimeAsync(120);
    expect(c.getSnapshot()).toMatchObject({
      selected: first,
      output: "A",
      dialog: previous,
    });
    expect(await c.answer("dialog-b", "0", signal)).toBe(false);
    c.select(second!);
    expect(c.getSnapshot()).toMatchObject({ inputReady: false, dialog: null });
    await c.sync(signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getSnapshot()).toMatchObject({
      selected: second,
      output: "B",
      dialog: { id: "dialog-b" },
      inputReady: true,
    });
    expect(requests.filter((r) => r === "screen-stream")).toHaveLength(2);
    expect(streams[0]!.signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(streams[1]!.signal.aborted).toBe(false);
    c.suspendScreens();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.submissions).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("retires an uncommitted stream on a cancelled tap or timeout without affecting the open pane", async () => {
  vi.useFakeTimers();
  try {
    const { c, streams, requests, state } = await streamingSession();
    const second = c.getSnapshot().snapshot!.agents[1]!;
    streams[0]!.send(1, "still active");
    c.prepare(second);
    expect(streams).toHaveLength(2);
    c.cancelPreparation();
    expect(streams[1]!.signal.aborted).toBe(true);
    c.prepare(second);
    streams[2]!.send(1, "never visible");
    await vi.advanceTimersByTimeAsync(901);
    expect(streams[2]!.signal.aborted).toBe(true);
    expect(streams[0]!.signal.aborted).toBe(false);
    expect(c.getSnapshot()).toMatchObject({
      output: "still active",
      inputReady: true,
    });
    expect(requests).not.toContain("output");
    expect(state.submissions).toBe(0);
    c.suspendScreens();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it.each([true, false])(
  "recovers the active pane even when a roster refresh hangs (had live output: %s)",
  async (live) => {
    vi.useFakeTimers();
    try {
      const roster = Promise.withResolvers<void>();
      const scans: AbortSignal[] = [];
      const { c, signal, streams, requests, state } = await streamingSession({
        waitForRoster: roster.promise,
        captureRosterSignal: (s) => scans.push(s),
      });
      if (live) streams[0]!.send(1, "before loss");
      await vi.advanceTimersByTimeAsync(900);
      const scan = c.syncAfterChange(signal);
      await vi.advanceTimersByTimeAsync(0);
      expect(scans).toHaveLength(1);
      if (live) streams[0]!.close();
      await vi.advanceTimersByTimeAsync(600);
      expect(c.getSnapshot()).toMatchObject({
        phase: "ready",
        inputReady: true,
        output: state.screen,
        dialog: state.dialog,
      });
      expect(scans[0]!.aborted).toBe(true);
      expect(requests.filter((p) => p === "output")).toHaveLength(1);
      expect(requests.filter((p) => p === "health")).toHaveLength(1);
      state.gateway = "retired";
      roster.resolve();
      await scan;
      expect(c.getSnapshot().snapshot?.gateway_id).toBe("gateway-1");
      expect(state.submissions).toBe(0);
      c.suspendScreens();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

it("lets a pull-to-refresh replace an unresponsive poll without waiting for its timeout", async () => {
  const { ports, state } = fixture();
  const delayed = Promise.withResolvers<void>();
  const requests: AbortSignal[] = [];
  const c = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      const response = await ports.fetch(url, init);
      if (url.endsWith("/agents") && requests.push(init.signal) === 2) {
        const prior = await response.json();
        await delayed.promise;
        return { ...response, json: async () => prior };
      }
      return response;
    },
  });
  const signal = new AbortController().signal;
  await c.connect("http://127.0.0.1", "device-token", signal);
  c.select(null);
  const stalePoll = c.sync(signal);
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  state.gateway = "new-hub";
  await c.refresh(signal);
  expect(requests[1]!.aborted).toBe(true);
  expect(requests).toHaveLength(3);
  expect(signal.aborted).toBe(false);
  expect(c.getSnapshot().snapshot?.gateway_id).toBe("new-hub");
  delayed.resolve();
  await stalePoll;
  expect(c.getSnapshot().snapshot?.gateway_id).toBe("new-hub");
  expect(state.submissions).toBe(0);
});

it("retires a manual screen read when backgrounded, including delayed approvals", async () => {
  const { ports, state } = fixture();
  const held = Promise.withResolvers<void>();
  const captured: AbortSignal[] = [];
  const c = new HerdrController({
    ...ports,
    fetch: async (url, init) => {
      if (url.includes("/output?") && captured.push(init.signal) === 2)
        await held.promise;
      return ports.fetch(url, init);
    },
  });
  const signal = new AbortController().signal;
  await c.connect("http://127.0.0.1", "device-token", signal);
  await c.sync(signal);
  expect(c.getSnapshot().dialog).toEqual(state.dialog);
  const refresh = c.refresh(signal);
  expect(c.getSnapshot()).toMatchObject({ inputReady: false, dialog: null });
  c.suspendScreens();
  expect(captured[1]!.aborted).toBe(true);
  held.resolve();
  await refresh;
  expect(c.getSnapshot()).toMatchObject({ inputReady: false, dialog: null });
  expect(await c.answer("dialog-a", "0", signal)).toBe(false);
  await c.sync(signal);
  expect(c.getSnapshot()).toMatchObject({
    inputReady: true,
    dialog: state.dialog,
  });
  expect(state.submissions).toBe(0);
});

it("keeps a lost approval receipt pending across reconnect and ignores its late reply", async () => {
  vi.useFakeTimers();
  try {
    const { ports, state } = fixture();
    const receipt = Promise.withResolvers<void>();
    const c = new HerdrController({
      ...ports,
      fetch: async (url, init) => {
        const response = await ports.fetch(url, init);
        if (url.endsWith("/answer")) await receipt.promise;
        return response;
      },
    });
    const signal = new AbortController().signal;
    await c.connect("http://127.0.0.1", "device-token", signal);
    await c.sync(signal);
    const answer = c.answer("dialog-a", "0", signal);
    await vi.advanceTimersByTimeAsync(1);
    await c.refresh(signal);
    expect(c.getSnapshot()).toMatchObject({ busy: true, pending: true });
    await vi.advanceTimersByTimeAsync(90_000);
    expect(c.getSnapshot()).toMatchObject({ busy: false, pending: true });
    expect(await answer).toBe(false);
    await c.refresh(signal);
    receipt.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getSnapshot().pending).toBe(true);
    expect(await c.answer("dialog-a", "0", signal)).toBe(false);
    expect(state.submissions).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("preloads blocked siblings, drops retired frames and enables approval only after the live stream arrives", async () => {
  const { c, signal, streams, state, requests } = await streamingSession();
  const [first, second] = c.getSnapshot().snapshot!.agents;
  streams[0]!.send(1, "A");
  await vi.waitFor(() => expect(c.getSnapshot().output).toBe("A"));
  // Queue a frame that will resolve after we leave this window.
  streams[0]!.send(2, "late A");
  c.select(second!);
  expect(streams[0]!.signal.aborted).toBe(true);
  expect(c.getSnapshot()).toMatchObject({
    preview: "cached approval",
    dialog: null,
    inputReady: false,
  });
  await c.sync(signal);
  expect(await c.answer("dialog-a", "0", signal)).toBe(false);
  expect(await c.send("wrong", signal)).toBe(false);
  streams[1]!.send(1, "B");
  await vi.waitFor(() => expect(c.getSnapshot().output).toBe("B"));
  expect(c.getSnapshot().inputReady).toBe(true);
  c.select(first!);
  expect(c.getSnapshot()).toMatchObject({
    preview: "A",
    output: "",
    dialog: null,
    inputReady: false,
  });
  expect(state.submissions).toBe(0);
  expect(requests).toEqual([
    "agents",
    "screen-stream",
    "previews",
    "screen-stream",
  ]);
  c.suspendScreens();
});

it.each(["missing headers", "empty body", "partial frame"])(
  "recovers from %s using only a verified read of the same window",
  async (failure) => {
    vi.useFakeTimers();
    try {
      const headers = Promise.withResolvers<void>();
      const { c, streams, state, requests } = await streamingSession(
        failure === "missing headers"
          ? { waitForHeaders: headers.promise }
          : {},
      );
      await vi.advanceTimersByTimeAsync(1100);
      if (failure === "partial frame") streams[0]!.chunk('\n{"seq":1');
      await vi.advanceTimersByTimeAsync(399);
      expect(c.getSnapshot()).toMatchObject({
        inputReady: false,
        dialog: null,
        output: "",
      });
      expect(requests).not.toContain("output");
      await vi.advanceTimersByTimeAsync(1);
      expect(c.following).toBe(false);
      headers.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(streams[0]!.signal.aborted).toBe(true);
      expect(() => streams[0]!.send(1, "retired")).toThrow();
      expect(c.getSnapshot()).toMatchObject({
        phase: "ready",
        inputReady: true,
        dialog: state.dialog,
        output: state.screen,
      });
      expect(requests.filter((r) => r === "agents")).toHaveLength(1);
      expect(requests.filter((r) => r === "output")).toHaveLength(1);
      expect(requests.filter((r) => r === "health")).toHaveLength(1);
      expect(state.submissions).toBe(0);
      c.suspendScreens();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

it("never revives an approval from a delayed read after switching windows", async () => {
  vi.useFakeTimers();
  try {
    const health = Promise.withResolvers<void>();
    const { c, state, signal, requests } = await streamingSession({
      waitForHealth: health.promise,
    });
    await vi.advanceTimersByTimeAsync(1500);
    expect(requests).toContain("output");
    expect(c.getSnapshot()).toMatchObject({ inputReady: false, dialog: null });
    expect(await c.answer("dialog-a", "0", signal)).toBe(false);
    c.select(c.getSnapshot().snapshot!.agents[1]!);
    health.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.getSnapshot()).toMatchObject({
      selected: { pane_id: "remote/t1" },
      output: "",
      dialog: null,
      inputReady: false,
    });
    expect(state.submissions).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("cancels an unfinished stream on background without starting a fallback", async () => {
  vi.useFakeTimers();
  try {
    const { c, streams, requests, state } = await streamingSession();
    streams[0]!.chunk('{"seq":');
    await vi.advanceTimersByTimeAsync(1000);
    c.suspendScreens();
    await vi.advanceTimersByTimeAsync(30000);
    expect(streams[0]!.signal.aborted).toBe(true);
    expect(c.getSnapshot()).toMatchObject({ inputReady: false, dialog: null });
    expect(requests).not.toContain("output");
    expect(requests).not.toContain("health");
    expect(state.submissions).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps an established stream alive across idle heartbeats without extra screen reads", async () => {
  vi.useFakeTimers();
  try {
    const { c, streams, requests } = await streamingSession();
    streams[0]!.send(1, "live");
    await vi.advanceTimersByTimeAsync(12000);
    streams[0]!.chunk("\n");
    await vi.advanceTimersByTimeAsync(17000);
    expect(c.following).toBe(true);
    expect(c.getSnapshot().output).toBe("live");
    expect(requests).not.toContain("output");
    c.suspendScreens();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("falls back on a broken stream and reconnects without replaying a write", async () => {
  const { c, signal, streams, state, requests } = await streamingSession();
  streams[0]!.send(1, "live");
  await vi.waitFor(() => expect(c.getSnapshot().inputReady).toBe(true));
  streams[0]!.close();
  await vi.waitFor(() => expect(c.getSnapshot().output).toBe(state.screen));
  expect(requests).toContain("output");
  expect(state.submissions).toBe(0);
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Date.now() + 16000);
    await c.sync(signal);
    expect(streams.length).toBe(2);
    expect(c.getSnapshot().inputReady).toBe(false);
    c.suspendScreens();
    expect(streams[1]!.signal.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
