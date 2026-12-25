import * as Net from "node:net";
import type { ServerResponse } from "node:http";
import { once } from "node:events";
import { delay } from "../../src/herdr/delay.ts";
import {
  maxFrameLength,
  screenChange,
  type Screen,
  type previewRequest,
  type ScreenTarget as Target,
} from "../../src/herdr/screenStream.ts";
import { GatewayError } from "./gatewayError.ts";

type Read = (pane: string, id: string, history: number) => Promise<Screen>;
const keyOf = (t: Target) => JSON.stringify([t.pane_id, t.terminal_id]);

// Use the framed observe-only channel solely as a dirty signal. The raw PTY
// is not a rendered screen. Keep Core's canonical read for ANSI and approvals.
export function observeTerminal(path: string, pane: string, dirty: () => void) {
  const socket = Net.createConnection(path);
  let hello = "";
  socket.on("error", () => socket.destroy());
  socket.setTimeout(4000, () => socket.destroy());
  socket.once("connect", () =>
    socket.write(
      '{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n',
    ),
  );
  const handshake = (part: Buffer) => {
    hello += part.toString();
    if (hello.length > 65536) {
      socket.destroy();
      return;
    }
    if (!hello.includes("\n")) return;
    try {
      const ack = JSON.parse(hello);
      if (ack.id !== 0 || !ack.result || ack.error) throw new Error();
      socket.setTimeout(0);
      socket.off("data", handshake);
      socket.on("data", dirty);
      const body = Buffer.from(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "terminal.attach",
          params: {
            terminal: pane,
            observe: true,
            history: 0,
            cols: 80,
            rows: 24,
          },
        }),
      );
      // Core control frame: kind 0, channel 0, little-endian payload length.
      const header = Buffer.alloc(9);
      header.writeUInt32LE(body.length, 5);
      socket.write(Buffer.concat([header, body]));
    } catch {
      socket.destroy();
    }
  };
  socket.on("data", handshake);
  return socket;
}

export class ScreenFeed {
  private cache = new Map<string, { text: string; time: number }>();
  private active = 0;
  private warming = 0;
  constructor(
    private readonly gateway: string,
    private readonly read: Read,
  ) {}
  private remember(target: Target, text: string) {
    const key = keyOf(target);
    this.cache.delete(key);
    if (!text) return;
    this.cache.set(key, { text: text.slice(-12000), time: Date.now() });
    if (this.cache.size > 24)
      this.cache.delete(this.cache.keys().next().value!);
  }
  private check(id: string) {
    if (id !== this.gateway)
      throw new GatewayError(409, "网关已重启，请刷新。");
  }
  // Serve only plain text. Never reuse this cache as an actionable screen.
  async previews(request: typeof previewRequest.Type) {
    this.check(request.gateway_id);
    if (request.targets.length > 4)
      throw new GatewayError(400, "预览数量过多。");
    const frames = await Promise.all(
      request.targets.map(async (target) => {
        const hit = this.cache.get(keyOf(target));
        if (hit && Date.now() - hit.time < 15000)
          return { ...target, text: hit.text };
        if (this.warming >= 4) return null;
        this.warming++;
        try {
          const { text } = await this.read(
            target.pane_id,
            target.terminal_id,
            0,
          );
          this.remember(target, text);
          return { ...target, text: text.slice(-12000) };
        } catch {
          return null;
        } finally {
          this.warming--;
        }
      }),
    );
    return {
      gateway_id: this.gateway,
      frames: frames.filter((f) => f !== null),
    };
  }

  async serve(
    response: ServerResponse,
    id: string,
    target: Target,
    observePath?: string,
    rex = false,
  ) {
    this.check(id);
    if (this.active >= 8)
      throw new GatewayError(429, "窗口订阅过多，请稍后重试。");
    if (response.destroyed) return;
    this.active++;
    const stop = new AbortController();
    let observer: Net.Socket | undefined;
    const cancel = () => {
      stop.abort();
      observer?.destroy();
    };
    response.once("close", cancel);
    let previous: Screen | undefined;
    let seq = 0;
    let lastWrite = 0;
    let changed = false;
    let wake: (() => void) | undefined;
    const dirty = () => {
      changed = true;
      wake?.();
    };
    const write = async (line: string) => {
      if (Buffer.byteLength(line) > maxFrameLength)
        throw new GatewayError(502, "窗口更新过大。");
      if (!response.headersSent)
        response.writeHead(200, {
          "Content-Type": "application/x-ndjson",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
          "X-Content-Type-Options": "nosniff",
        });
      if (!response.write(line + "\n"))
        await once(response, "drain", { signal: stop.signal });
      lastWrite = Date.now();
    };
    try {
      while (!stop.signal.aborted) {
        changed = false;
        const current = await this.read(target.pane_id, target.terminal_id, 0);
        if (stop.signal.aborted) break;
        if (!previous && observePath)
          observer = observeTerminal(observePath, target.pane_id, dirty);
        if (
          !previous ||
          previous.text !== current.text ||
          previous.dialog?.id !== current.dialog?.id ||
          previous.menu?.id !== current.menu?.id
        ) {
          this.remember(target, current.text);
          const { text, ...controls } = current;
          await write(
            JSON.stringify({
              ...target,
              gateway_id: id,
              seq: ++seq,
              ...screenChange(previous?.text, text),
              ...controls,
            }),
          );
          previous = current;
        } else if (Date.now() - lastWrite >= 6000) await write("");
        // Coalesce rapid redraws. Older Core builds and Rex use local sampling.
        const observing = observer && !observer.destroyed;
        await delay(observing ? 350 : rex ? 2000 : 1000, stop.signal);
        if (observing && !changed && !stop.signal.aborted) {
          const wait = new AbortController();
          wake = () => wait.abort();
          stop.signal.addEventListener("abort", wake, { once: true });
          await delay(3650, wait.signal);
          stop.signal.removeEventListener("abort", wake);
          wake = undefined;
        }
      }
    } catch (error) {
      if (!response.headersSent && !response.destroyed) throw error;
      if (!response.destroyed) response.end();
    } finally {
      observer?.destroy();
      response.off("close", cancel);
      this.active--;
    }
  }
}
