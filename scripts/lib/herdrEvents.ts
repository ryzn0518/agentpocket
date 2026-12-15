// @effect-diagnostics nodeBuiltinImport:off - Read-only subscription on the existing Core socket.
import * as Net from "node:net";
import * as Crypto from "node:crypto";

export interface EventNotice {
  cursor: string;
  connected: boolean;
  changed: boolean;
}
export class EventError extends Error {
  readonly status = 429;
  readonly notSubmitted = true;
}

// One Core subscriber serves bounded, authenticated HTTP long polls. Event data
// is only an invalidation hint: clients always re-read authoritative snapshots.
export class HerdrEvents {
  private socket: Net.Socket | null = null;
  private revision = 0;
  private sequence = -1;
  private connected = false;
  private closed = false;
  private retryAt = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private waiters = new Set<() => void>();
  constructor(
    private readonly socketPath: string,
    private readonly timing: {
      holdMs?: number;
      idleMs?: number;
      retryMs?: number;
    } = {},
  ) {}
  private notice(cursor: string): EventNotice {
    return {
      cursor: String(this.revision),
      connected: this.connected,
      changed: cursor !== String(this.revision),
    };
  }
  private changed() {
    this.revision++;
    for (const wake of [...this.waiters]) wake();
  }
  private stopWhenIdle() {
    clearTimeout(this.idle);
    if (this.waiters.size || this.closed) return;
    this.idle = setTimeout(
      () => this.socket?.destroy(),
      this.timing.idleMs ?? 30_000,
    );
    this.idle.unref();
  }
  private start() {
    if (this.socket || this.closed || Date.now() < this.retryAt) return;
    const socket = Net.createConnection(this.socketPath);
    this.socket = socket;
    this.sequence = -1;
    socket.setEncoding("utf8");
    socket.setTimeout(35_000, () =>
      socket.destroy(new Error("Event heartbeat timeout")),
    );
    const id = Crypto.randomUUID();
    let buffer = "";
    const fail = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.connected = false;
      this.retryAt = Date.now() + (this.timing.retryMs ?? 3_000);
      this.changed();
    };
    socket.on("error", () => {});
    socket.on("close", fail);
    socket.on("connect", () =>
      socket.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "events.subscribe",
          params: {},
        }) + "\n",
      ),
    );
    socket.on("data", (part: string) => {
      if (this.closed || this.socket !== socket) return;
      buffer += part;
      if (Buffer.byteLength(buffer) > 16 * 1024 * 1024) {
        socket.destroy();
        return;
      }
      let end: number;
      try {
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          const message = JSON.parse(line);
          if (message.jsonrpc !== "2.0" || message.error)
            throw new Error("Invalid event reply");
          if (message.id === id && !this.connected) {
            const result = message.result;
            if (
              !Number.isSafeInteger(result?.seq) ||
              result.seq < 0 ||
              !Array.isArray(result.terminals) ||
              result.channel != null
            )
              throw new Error("Invalid event snapshot");
            this.sequence = result.seq;
            this.connected = true;
            this.changed();
          } else {
            const seq = message.params?.seq;
            if (
              !this.connected ||
              message.id !== undefined ||
              !["event", "missed", "heartbeat"].includes(message.method) ||
              !Number.isSafeInteger(seq) ||
              seq < 0
            )
              throw new Error("Invalid event notification");
            if (message.method === "missed" || seq > this.sequence) {
              this.sequence = seq;
              this.changed();
            }
          }
        }
      } catch {
        socket.destroy();
      }
    });
  }
  wait(cursor: string, signal: AbortSignal): Promise<EventNotice> {
    if (this.closed || signal.aborted)
      return Promise.reject(new Error("Event wait cancelled"));
    if (this.waiters.size >= 32)
      return Promise.reject(new EventError("事件订阅较多，请稍后重试。"));
    clearTimeout(this.idle);
    this.start();
    if (this.connected && cursor !== String(this.revision)) {
      this.stopWhenIdle();
      return Promise.resolve(this.notice(cursor));
    }
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        this.waiters.delete(wake);
        this.stopWhenIdle();
      };
      const wake = () => {
        finish();
        resolve(this.notice(cursor));
      };
      const abort = () => {
        finish();
        reject(new Error("Event wait cancelled"));
      };
      const timer = setTimeout(
        wake,
        this.socket ? (this.timing.holdMs ?? 20_000) : 0,
      );
      this.waiters.add(wake);
      signal.addEventListener("abort", abort, { once: true });
    });
  }
  close() {
    this.closed = true;
    this.connected = false;
    this.socket?.destroy();
    this.socket = null;
    for (const wake of [...this.waiters]) wake();
    clearTimeout(this.idle);
  }
}
