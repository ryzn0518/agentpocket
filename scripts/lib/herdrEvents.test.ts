// @effect-diagnostics nodeBuiltinImport:off - Isolated event socket fixtures.
import * as FS from "node:fs/promises";
import * as Net from "node:net";
import { expect, it } from "vitest";
import { HerdrEvents } from "./herdrEvents.ts";

async function fixture(
  timing: { holdMs?: number; idleMs?: number; retryMs?: number } = {},
) {
  const directory = await FS.mkdtemp("/tmp/ccdriver-events-");
  const path = `${directory}/core.sock`;
  const sockets = new Set<Net.Socket>();
  let count = 0;
  let sequence = 10;
  const core = Net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      if (!buffer.includes("\n")) return;
      const message = JSON.parse(buffer);
      expect(message.method).toBe("events.subscribe");
      expect(message.params).toEqual({});
      count++;
      const reply = Buffer.from(
        JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          result: { seq: sequence, terminals: [] },
        }) + "\n",
      );
      socket.write(reply.subarray(0, 13));
      socket.write(reply.subarray(13));
      buffer = "";
    });
  });
  await new Promise<void>((resolve, reject) => {
    core.once("error", reject);
    core.listen(path, resolve);
  });
  const broker = new HerdrEvents(path, { holdMs: 100, retryMs: 0, ...timing });
  const signal = new AbortController().signal;
  const send = (method: string, seq: number) => {
    const message = Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        method,
        params: {
          seq,
          type: "status",
          terminal: "remote/t7",
          data: { title: "中文" },
        },
      }) + "\n",
    );
    for (const socket of sockets) {
      const split = message.indexOf(Buffer.from("中文")) + 1;
      socket.write(message.subarray(0, split));
      socket.write(message.subarray(split));
    }
  };
  return {
    broker,
    signal,
    send,
    get count() {
      return count;
    },
    set sequence(value: number) {
      sequence = value;
    },
    disconnect: () => {
      for (const socket of sockets) socket.destroy();
    },
    [Symbol.asyncDispose]: async () => {
      broker.close();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => core.close(() => resolve()));
      await FS.rm(directory, { recursive: true, force: true });
    },
  };
}

it("shares a read-only subscription, treats events as invalidations, and ignores duplicate facts", async () => {
  await using test = await fixture();
  const [first, second] = await Promise.all([
    test.broker.wait("", test.signal),
    test.broker.wait("", test.signal),
  ]);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ connected: true, changed: true });
  expect(test.count).toBe(1);
  const wait = test.broker.wait(first.cursor, test.signal);
  test.send("event", 11);
  const changed = await wait;
  expect(changed.cursor).not.toBe(first.cursor);
  const hold = test.broker.wait(changed.cursor, test.signal);
  test.send("event", 11);
  test.send("heartbeat", 11);
  expect(await hold).toMatchObject({
    connected: true,
    changed: false,
    cursor: changed.cursor,
  });
});

it("refreshes after missed events, heartbeat gaps, and sequence reset on reconnect", async () => {
  await using test = await fixture();
  let notice = await test.broker.wait("", test.signal);
  const missed = test.broker.wait(notice.cursor, test.signal);
  test.send("missed", 25);
  notice = await missed;
  const gap = test.broker.wait(notice.cursor, test.signal);
  test.send("heartbeat", 30);
  notice = await gap;
  expect(notice.changed).toBe(true);
  const closed = test.broker.wait(notice.cursor, test.signal);
  test.disconnect();
  const offline = await closed;
  expect(offline.connected).toBe(false);
  test.sequence = 0;
  const recovered = await test.broker.wait(offline.cursor, test.signal);
  expect(recovered).toMatchObject({ connected: true, changed: true });
  expect(test.count).toBe(2);
});

it("cancels HTTP waits, bounds subscribers, and releases an idle Core connection", async () => {
  await using test = await fixture({ idleMs: 15 });
  const first = await test.broker.wait("", test.signal);
  const cancellations = Array.from({ length: 32 }, () => new AbortController());
  const waits = cancellations.map((cancel) =>
    test.broker.wait(first.cursor, cancel.signal).catch(() => "cancelled"),
  );
  await expect(test.broker.wait(first.cursor, test.signal)).rejects.toThrow(
    "订阅较多",
  );
  for (const cancel of cancellations) cancel.abort();
  expect(await Promise.all(waits)).toEqual(Array(32).fill("cancelled"));
  await new Promise((resolve) => setTimeout(resolve, 35));
  const next = await test.broker.wait(first.cursor, test.signal);
  expect(next.connected).toBe(true);
  expect(test.count).toBe(2);
  test.broker.close();
  await expect(test.broker.wait(next.cursor, test.signal)).rejects.toThrow(
    "cancelled",
  );
});
