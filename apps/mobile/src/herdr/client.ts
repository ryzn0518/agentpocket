import {
  frameLines,
  screenReceiver,
  previewRequest,
  previewReply,
  type Screen,
} from "./screenStream.ts";
import * as Schema from "effect/Schema";
import {
  HerdrOutput,
  HerdrPromptReceipt,
  HerdrSnapshot,
  HerdrEventNotice,
  type HerdrAgent,
  type HerdrConnection,
  type HerdrPrompt,
  type HerdrKeys,
  type HerdrAnswer,
  type HerdrMenuInput,
} from "./contracts.ts";
import {
  UploadProgress,
  UploadReceipt,
  type UploadBegin,
  type UploadChunk,
  type UploadReference,
} from "./uploads.ts";
import { SessionFiles, TextFile, type FileRequest } from "./files.ts";
import { SessionImage } from "./images.ts";

const decodeError = Schema.decodeUnknownSync(
  Schema.Struct({
    error: Schema.String,
    submitted: Schema.optionalKey(Schema.Literal(false)),
  }),
);
const decodeSnapshot = Schema.decodeUnknownSync(HerdrSnapshot);
const decodeHealth = Schema.decodeUnknownSync(
  Schema.Struct({
    service: Schema.Literal("ccdriver-host"),
    protocol: Schema.Literal("t3-herdr-v1"),
    gateway_id: Schema.String,
  }),
);
const decodeOutput = Schema.decodeUnknownSync(HerdrOutput);
const decodeReceipt = Schema.decodeUnknownSync(HerdrPromptReceipt);

export class HerdrRequestError extends Error {
  readonly notSubmitted: boolean;
  constructor(message: string, notSubmitted: boolean) {
    super(message);
    this.notSubmitted = notSubmitted;
  }
}

export function normalizeHerdrOrigin(input: string) {
  const url = new URL(input.trim());
  const parts = url.hostname.split(".").map(Number);
  const overlay =
    parts.length === 4 &&
    parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
    parts[0] === 100 &&
    parts[1]! >= 64 &&
    parts[1]! <= 127;
  const local = ["localhost", "127.0.0.1", "[::1]", "10.0.2.2"].includes(
    url.hostname,
  );
  if (
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && (overlay || local))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error(
      "请输入 NetBird 的 HTTP 地址或完整 HTTPS 地址，不包含路径。",
    );
  return url.origin;
}

export type HerdrFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    redirect: "error";
    credentials: "omit";
    signal: AbortSignal;
    body?: string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  url: string;
  body?: ReadableStream<Uint8Array> | null;
  json(): Promise<unknown>;
}>;

export class HerdrClient {
  readonly connection: HerdrConnection;
  private readonly fetcher: HerdrFetch;
  constructor(connection: HerdrConnection, fetcher: HerdrFetch) {
    this.connection = {
      ...connection,
      origin: normalizeHerdrOrigin(connection.origin),
    };
    this.fetcher = fetcher;
  }
  private async request<T>(
    path: string,
    decode: (value: unknown) => T,
    signal: AbortSignal,
    body?: object,
    timeoutMs = body ? 90_000 : 15_000,
  ) {
    const timeout = new AbortController();
    const abort = () => timeout.abort();
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort);
    // @effect-diagnostics-next-line globalTimers:off - Native fetch cancellation also runs outside an Effect runtime.
    const timer = setTimeout(abort, timeoutMs);
    try {
      const response = await this.fetcher(`${this.connection.origin}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${this.connection.token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        redirect: "error",
        credentials: "omit",
        signal: timeout.signal,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (
        response.url &&
        new URL(response.url).origin !== this.connection.origin
      )
        throw new Error("服务器地址发生变化。");
      const value: unknown = await response.json();
      if (!response.ok) {
        const error = decodeError(value);
        throw new HerdrRequestError(error.error, error.submitted === false);
      }
      return decode(value);
    } catch (error) {
      if (timeout.signal.aborted && !signal.aborted) {
        const failure = new Error(
          "连接超时，请检查手机与电脑的 NetBird 连接及访问规则。",
          {
            cause: error,
          },
        );
        failure.name = "TimeoutError";
        throw failure;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
  }
  agents(signal: AbortSignal) {
    return this.request("/api/herdr/agents", decodeSnapshot, signal);
  }
  health(signal: AbortSignal) {
    return this.request(
      "/api/herdr/health",
      decodeHealth,
      signal,
      undefined,
      6000,
    );
  }
  previews(body: typeof previewRequest.Type, signal: AbortSignal) {
    return this.request(
      "/api/herdr/previews",
      Schema.decodeUnknownSync(previewReply),
      signal,
      body,
      12000,
    );
  }
  async follow(
    gateway: string,
    agent: HerdrAgent,
    signal: AbortSignal,
    publish: (output: Screen) => void,
  ) {
    if (signal.aborted) return;
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    // Only a complete, validated frame establishes a usable stream. Waiting
    // longer on headers or partial bytes delays the ordinary screen read.
    let timer = setTimeout(abort, 1500);
    let started = false;
    const receive = screenReceiver(gateway, agent, (frame) => {
      started = true;
      publish(frame);
    });
    const parse = frameLines(receive);
    const url =
      this.connection.origin +
      "/api/herdr/screen-stream?gateway_id=" +
      encodeURIComponent(gateway) +
      "&pane_id=" +
      encodeURIComponent(agent.pane_id) +
      "&terminal_id=" +
      encodeURIComponent(agent.terminal_id);
    try {
      // Some native transports don't settle the headers promise on abort.
      const cancelled = new Promise<undefined>((resolve) =>
        request.signal.addEventListener("abort", () => resolve(undefined), {
          once: true,
        }),
      );
      const opening = this.fetcher(url, {
        method: "GET",
        headers: {
          Accept: "application/x-ndjson",
          Authorization: "Bearer " + this.connection.token,
        },
        redirect: "error",
        credentials: "omit",
        signal: request.signal,
      });
      const response = await Promise.race([opening, cancelled]);
      if (!response || request.signal.aborted) {
        // The native response may still arrive after the window was closed.
        void opening.then((late) => late.body?.cancel()).catch(() => {});
        return;
      }
      if (
        !response.ok ||
        !response.body ||
        (response.url &&
          new URL(response.url).origin !== this.connection.origin)
      )
        throw new Error("窗口订阅不可用。");
      const reader = response.body.getReader();
      // Aborting fetch alone may leave a pending reader.read() unresolved.
      const cancelReader = () => void reader.cancel().catch(() => {});
      request.signal.addEventListener("abort", cancelReader, { once: true });
      try {
        while (!request.signal.aborted) {
          const { done, value } = await reader.read();
          if (done || request.signal.aborted) break;
          parse(value);
          if (!started) continue;
          clearTimeout(timer);
          timer = setTimeout(abort, 18000);
        }
      } finally {
        request.signal.removeEventListener("abort", cancelReader);
        if (!request.signal.aborted) cancelReader();
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      abort();
    }
  }
  events(cursor: string, signal: AbortSignal) {
    return this.request(
      `/api/herdr/events?cursor=${encodeURIComponent(cursor)}`,
      Schema.decodeUnknownSync(HerdrEventNotice),
      signal,
      undefined,
      25_000,
    );
  }
  files(agent: HerdrAgent, signal: AbortSignal) {
    return this.request(
      `/api/herdr/files?pane_id=${encodeURIComponent(agent.pane_id)}&terminal_id=${encodeURIComponent(agent.terminal_id)}`,
      Schema.decodeUnknownSync(SessionFiles),
      signal,
      undefined,
      45_000,
    );
  }
  readFile(body: FileRequest, signal: AbortSignal) {
    return this.request(
      "/api/herdr/files/read",
      Schema.decodeUnknownSync(TextFile),
      signal,
      body,
    );
  }
  image(body: FileRequest, signal: AbortSignal) {
    return this.request(
      "/api/herdr/files/image",
      Schema.decodeUnknownSync(SessionImage),
      signal,
      body,
    );
  }
  output(agent: HerdrAgent, signal: AbortSignal, historyLines = 0) {
    return this.request(
      `/api/herdr/output?pane_id=${encodeURIComponent(agent.pane_id)}&terminal_id=${encodeURIComponent(agent.terminal_id)}${historyLines ? `&history_lines=${historyLines}` : ""}`,
      decodeOutput,
      signal,
    );
  }
  prompt(body: HerdrPrompt, signal: AbortSignal) {
    return this.request("/api/herdr/prompt", decodeReceipt, signal, body);
  }
  input(body: HerdrPrompt, signal: AbortSignal) {
    return this.request("/api/herdr/input", decodeReceipt, signal, body);
  }
  answer(body: HerdrAnswer, signal: AbortSignal) {
    return this.request("/api/herdr/answer", decodeReceipt, signal, body);
  }
  keys(body: HerdrKeys, signal: AbortSignal) {
    return this.request("/api/herdr/keys", decodeReceipt, signal, body);
  }
  menu(body: HerdrMenuInput, signal: AbortSignal) {
    return this.request("/api/herdr/menu", decodeReceipt, signal, body);
  }
  beginUpload(body: UploadBegin, signal: AbortSignal) {
    return this.request(
      "/api/herdr/uploads/begin",
      Schema.decodeUnknownSync(UploadProgress),
      signal,
      body,
    );
  }
  uploadChunk(body: UploadChunk, signal: AbortSignal) {
    return this.request(
      "/api/herdr/uploads/chunk",
      Schema.decodeUnknownSync(UploadProgress),
      signal,
      body,
    );
  }
  finishUpload(body: UploadReference, signal: AbortSignal) {
    return this.request(
      "/api/herdr/uploads/finish",
      Schema.decodeUnknownSync(UploadReceipt),
      signal,
      body,
    );
  }
  abortUpload(body: UploadReference, signal: AbortSignal) {
    return this.request(
      "/api/herdr/uploads/abort",
      Schema.decodeUnknownSync(UploadProgress),
      signal,
      body,
    );
  }
}
