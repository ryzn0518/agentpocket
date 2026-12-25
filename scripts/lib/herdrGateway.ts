import { ScreenFeed } from "./screenFeed.ts";
import {
  previewRequest,
  screenStream,
  type Screen,
} from "../../src/herdr/screenStream.ts";
// @effect-diagnostics nodeBuiltinImport:off - Standalone Node gateway and its socket integration tests run outside the application Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as Schema from "effect/Schema";
import {
  HerdrAgent,
  HerdrPrompt,
  HerdrKeys,
  HerdrAnswer,
  HerdrMenuInput,
} from "../../src/herdr/contracts.ts";

import { readDialog } from "../../src/herdr/dialog.ts";
import { readInteractionMenu } from "../../src/herdr/interactionMenu.ts";
import { HerdrUploads, UploadError } from "./herdrUploads.ts";
import { attachmentMessage } from "../../src/herdr/uploads.ts";
import { HerdrEvents, EventError } from "./herdrEvents.ts";
import { HerdrFeatures } from "./herdrFeatures.ts";
import { HerdrFiles, FileError } from "./herdrFiles.ts";
import { maxTextFileBytes } from "../../src/herdr/files.ts";
import { GatewayError } from "./gatewayError.ts";
import { gatewaySnapshot } from "./gatewaySnapshot.ts";
import { isRexBlock, type RexBackend } from "./rexBackend.ts";
import { applyMenu, MenuApplyError } from "./herdrMenuApply.ts";

const CoreTerminal = Schema.Struct({
  address: Schema.String,
  created_ms: Schema.Number,
  pid: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  foreground: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ pid: Schema.Number })),
  ),
  state: Schema.String,
  turn: Schema.optionalKey(Schema.Number),
  status_ms: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  status: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        state: Schema.String,
        app: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  title: Schema.optionalKey(Schema.String),
  labels: Schema.Record(Schema.String, Schema.String),
});
const decodeTerminal = Schema.decodeUnknownSync(CoreTerminal);
const decodeAgents = Schema.decodeUnknownSync(
  Schema.Struct({
    terminals: Schema.Array(CoreTerminal),
    machines: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        state: Schema.String,
        why: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  }),
);
const decodeRead = Schema.decodeUnknownSync(
  Schema.Struct({ text: Schema.String }),
);
const decodePrompt = Schema.decodeUnknownSync(HerdrPrompt);
const decodeKeys = Schema.decodeUnknownSync(HerdrKeys);
const decodeAnswer = Schema.decodeUnknownSync(HerdrAnswer);
const decodeMenuInput = Schema.decodeUnknownSync(HerdrMenuInput);
const decodeSubmitted = Schema.decodeUnknownSync(
  Schema.Struct({ turn: Schema.Number }),
);
const decodeReply = Schema.decodeUnknownSync(
  Schema.Struct({
    jsonrpc: Schema.Literal("2.0"),
    id: Schema.String,
    result: Schema.optionalKey(Schema.Unknown),
    error: Schema.optionalKey(
      Schema.Struct({ code: Schema.Number, message: Schema.String }),
    ),
  }),
);

export function isHerdrPrivateAddress(host: string) {
  const parts = host.split(".").map(Number);
  return (
    host === "127.0.0.1" ||
    (NodeNet.isIP(host) === 4 &&
      parts.length === 4 &&
      parts.every(
        (part) => Number.isInteger(part) && part >= 0 && part <= 255,
      ) &&
      parts[0] === 100 &&
      parts[1]! >= 64 &&
      parts[1]! <= 127)
  );
}

function projectTerminal(
  terminal: typeof CoreTerminal.Type,
): HerdrAgent | undefined {
  const status = terminal.status;
  if (terminal.state !== "live") return;
  const state = status?.state;
  return {
    pane_id: terminal.address,
    terminal_id: NodeCrypto.createHash("sha256")
      .update(
        JSON.stringify([
          terminal.address,
          terminal.created_ms,
          terminal.pid,
          terminal.foreground?.pid,
          status?.app,
        ]),
      )
      .digest("hex"),
    agent: status?.app || null,
    name: terminal.name ?? terminal.labels.where ?? null,
    title: terminal.title || null,
    agent_status:
      state === "error"
        ? "blocked"
        : state === "idle" ||
            state === "working" ||
            state === "blocked" ||
            state === "done"
          ? state
          : "unknown",
  };
}

export function callHerdr(
  socketPath: string,
  method: string,
  params: object,
  timeoutMs = 10_000,
  maxReplyBytes = 1_048_576,
) {
  return new Promise<unknown>((resolve, reject) => {
    const id = NodeCrypto.randomUUID();
    const socket = NodeNet.createConnection(socketPath);
    let buffer = "";
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.setEncoding("utf8");
    socket.setTimeout(timeoutMs, () =>
      fail(
        new GatewayError(504, "herdr 响应超时，操作结果可能未确认。", false),
      ),
    );
    socket.on("error", () =>
      fail(
        new GatewayError(
          502,
          "无法连接 herdr，请先在电脑上启动 herdr。",
          false,
        ),
      ),
    );
    socket.on("end", () =>
      fail(
        new GatewayError(502, "herdr 连接已关闭，操作结果可能未确认。", false),
      ),
    );
    socket.on("connect", () =>
      socket.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      ),
    );
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > maxReplyBytes) {
        fail(new GatewayError(502, "herdr 返回内容过大。", false));
        return;
      }
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      try {
        const reply = decodeReply(JSON.parse(buffer.slice(0, newline)));
        if (reply.id !== id) throw new Error("Mismatched response");
        socket.destroy();
        if (reply.error)
          reject(new GatewayError(409, reply.error.message, false));
        else resolve(reply.result);
      } catch {
        fail(new GatewayError(502, "herdr 返回的数据不兼容。", false));
      }
    });
  });
}

async function readBody<T>(
  request: NodeHttp.IncomingMessage,
  decode: (value: unknown) => T,
  limit = 32_768,
) {
  let length = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    length += bytes.length;
    if (length > limit) throw new GatewayError(413, "请求内容过大。");
    chunks.push(bytes);
  }
  try {
    return decode(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    throw new GatewayError(400, "请求格式不正确。");
  }
}

export function createHerdrGateway(options: {
  socketPath?: string;
  token: string;
  rex?: RexBackend;
  hostVersion?: string;
  release?: string;
}) {
  if (options.token.length < 32)
    throw new Error("访问令牌至少需要 32 个字符。");
  const expected = Buffer.from(`Bearer ${options.token}`);
  const gatewayID = NodeCrypto.randomUUID();
  const { rex } = options;
  const socketPath = options.socketPath ?? "";
  const useRex = (pane: string) => {
    if (rex && isRexBlock(pane)) return true;
    if (!socketPath)
      throw new GatewayError(409, "找不到对应终端，请刷新后再试。");
    return false;
  };
  const events = new HerdrEvents(socketPath);
  const features = new HerdrFeatures(() =>
    callHerdr(socketPath, "rpc.discover", {}, 3_000),
  );
  const operations = new Map<
    string,
    { payload: string; result: Promise<{ submitted: boolean }> }
  >();
  const consumedDialogs = new Set<string>();
  const consumedMenus = new Set<string>();
  const applyingMenus = new Set<string>();
  const menuReadings = new Map<string, { signature: string; epoch: number }>();
  let menuEpoch = 0;
  const coreSnapshot = async () => {
    const result = decodeAgents(
      await callHerdr(socketPath, "terminal.list", {}),
    );
    return {
      capabilities: [
        "terminal-input-v1",
        "touch-dialog-v1",
        "terminal-history-v1",
        "terminal-menu-v1",
        "terminal-menu-apply-v1",
        ...((await features.has("events.subscribe"))
          ? ["terminal-events-v1"]
          : []),
        ...((await features.has("file.read"))
          ? ["terminal-text-files-v1"]
          : []),
        ...((await features.has("machine.exec")) ? ["terminal-images-v1"] : []),
        ...((await uploads.supported()) ? ["terminal-attachments-v1"] : []),
      ],
      machines: result.machines.map((machine) => ({
        ...machine,
        why: machine.why ?? null,
      })),
      agents: result.terminals.flatMap((terminal) => {
        const agent = projectTerminal(terminal);
        return agent ? [agent] : [];
      }),
    };
  };
  const snapshot = gatewaySnapshot(socketPath ? coreSnapshot : undefined, rex);
  const findAgent = async (pane: string, terminal: string) => {
    if (useRex(pane)) throw new GatewayError(409, "Rex 暂不支持此操作。");
    const core = decodeTerminal(
      await callHerdr(socketPath, "terminal.get", { terminal: pane }),
    );
    const agent = projectTerminal(core);
    if (!agent || agent.terminal_id !== terminal) {
      throw new GatewayError(409, "这个 Agent 已变化，请重新选择。");
    }
    return {
      ...agent,
      turn: core.turn ?? 0,
      status_ms: core.status_ms ?? null,
    };
  };
  const uploads = new HerdrUploads({
    gatewayID,
    call: (method, params) =>
      callHerdr(
        socketPath,
        method,
        params,
        method === "rpc.discover" ? 3_000 : 75_000,
      ),
    validate: (target) => findAgent(target.pane_id, target.terminal_id),
    now: Date.now,
  });
  const files = new HerdrFiles({
    gatewayID,
    validate: (target) => findAgent(target.pane_id, target.terminal_id),
    call: (method, params) =>
      callHerdr(
        socketPath,
        method,
        params,
        method === "machine.exec" ? 25_000 : 15_000,
        method === "file.read" || method === "machine.exec"
          ? maxTextFileBytes * 6 + 65_536
          : 1_048_576,
      ),
  });
  const interactive = (
    agent: Awaited<ReturnType<typeof findAgent>>,
    text: string,
  ) => {
    if (agent.agent_status !== "blocked") return null;
    const parsed = readDialog(agent.agent, text);
    if (!parsed) return null;
    const id = NodeCrypto.createHash("sha256")
      .update(
        JSON.stringify([
          agent.terminal_id,
          agent.turn,
          agent.status_ms,
          parsed.signature,
          parsed.options,
          parsed.ruleRows,
        ]),
      )
      .digest("hex");
    return {
      parsed,
      wire: {
        id,
        family: parsed.family,
        question: parsed.question,
        subject: parsed.subject,
        ...(parsed.ruleRows.length
          ? {
              rules: parsed.ruleRows
                .filter((r) => r.keys)
                .map(({ id, label }) => ({ id, label })),
            }
          : {}),
        options: parsed.options.map(({ id, label, description }) => ({
          id,
          label,
          ...(description ? { description } : {}),
        })),
      },
    };
  };
  const modelMenu = (
    agent: Awaited<ReturnType<typeof findAgent>>,
    text: string,
  ) => {
    const parsed =
      agent.agent_status === "working"
        ? null
        : readInteractionMenu(agent.agent, text);
    if (!parsed) {
      menuReadings.delete(agent.terminal_id);
      return null;
    }
    let reading = menuReadings.get(agent.terminal_id);
    if (reading?.signature !== parsed.signature) {
      reading = { signature: parsed.signature, epoch: ++menuEpoch };
      menuReadings.set(agent.terminal_id, reading);
    }
    const id = NodeCrypto.createHash("sha256")
      .update(
        JSON.stringify([
          agent.terminal_id,
          agent.turn,
          agent.status_ms,
          parsed.signature,
          reading!.epoch,
        ]),
      )
      .digest("hex");
    return {
      parsed,
      wire: {
        id,
        title: parsed.title,
        kind: parsed.kind,
        ...(parsed.effort ? { effort: parsed.effort } : {}),
        canNavigate: parsed.canNavigate,
        options: parsed.options,
        actions: parsed.actions.map(({ id, label, cancel, key }) => ({
          id,
          label,
          cancel,
          ...(key === "left" || key === "right" || key === "space"
            ? { adjustment: true }
            : {}),
        })),
      },
    };
  };
  const readOutput = async (
    pane: string,
    terminal: string,
    historyLines: number,
  ): Promise<Screen> => {
    if (rex && useRex(pane)) {
      return { text: await rex.read(pane, terminal, historyLines) };
    }
    const agent = await findAgent(pane, terminal);
    const result = decodeRead(
      await callHerdr(
        socketPath,
        "terminal.read",
        { terminal: pane, lines: historyLines },
        historyLines ? 8_000 : 15_000,
      ),
    );
    const dialog = historyLines === 0 ? interactive(agent, result.text) : null;
    const menu =
      historyLines === 0 && !dialog ? modelMenu(agent, result.text) : null;
    return {
      text: result.text,
      ...(dialog ? { dialog: dialog.wire } : {}),
      ...(menu ? { menu: menu.wire } : {}),
    };
  };
  const feed = new ScreenFeed(gatewayID, readOutput);
  const server = NodeHttp.createServer(async (request, response) => {
    const send = (status: number, value: object) => {
      if (response.destroyed || response.writableEnded) return;
      response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(JSON.stringify(value));
    };
    try {
      const authorization = Buffer.from(request.headers.authorization ?? "");
      if (
        authorization.length !== expected.length ||
        !NodeCrypto.timingSafeEqual(authorization, expected)
      ) {
        throw new GatewayError(401, "访问令牌不正确。");
      }
      const url = new URL(request.url ?? "/", "http://localhost");
      if (
        !socketPath &&
        ![
          "/api/herdr/health",
          "/api/herdr/screen-stream",
          "/api/herdr/previews",
          "/api/herdr/agents",
          "/api/herdr/output",
          "/api/herdr/input",
          "/api/herdr/prompt",
          "/api/herdr/keys",
        ].includes(url.pathname)
      )
        throw new GatewayError(404, "Rex 暂不支持此操作。");
      if (request.method === "GET" && url.pathname === "/api/herdr/health") {
        // Authenticated process health; deliberately independent of Core/session reads.
        send(200, {
          service: "ccdriver-host",
          protocol: "t3-herdr-v1",
          gateway_id: gatewayID,
          version: options.hostVersion ?? "source",
          release: options.release ?? "source",
        });
      } else if (
        request.method === "GET" &&
        url.pathname === "/api/herdr/agents"
      ) {
        const list = await snapshot();
        send(200, {
          protocol: "t3-herdr-v1",
          gateway_id: gatewayID,
          ...list,
          capabilities: [...list.capabilities, screenStream],
        });
      } else if (
        request.method === "GET" &&
        url.pathname === "/api/herdr/files"
      ) {
        if (
          !(await features.has("file.read")) &&
          !(await features.has("machine.exec"))
        )
          throw new GatewayError(409, "当前 Core 不支持文本文件读取。");
        send(
          200,
          await files.list({
            pane_id: url.searchParams.get("pane_id") ?? "",
            terminal_id: url.searchParams.get("terminal_id") ?? "",
          }),
        );
      } else if (
        request.method === "POST" &&
        url.pathname === "/api/herdr/files/image"
      ) {
        if (!(await features.has("machine.exec")))
          throw new GatewayError(409, "当前 Core 不支持图片读取。");
        send(200, await files.image(await readBody(request, (value) => value)));
      } else if (
        request.method === "POST" &&
        url.pathname === "/api/herdr/files/read"
      ) {
        if (!(await features.has("file.read")))
          throw new GatewayError(409, "当前 Core 不支持文本文件读取。");
        send(200, await files.read(await readBody(request, (value) => value)));
      } else if (
        request.method === "GET" &&
        url.pathname === "/api/herdr/events"
      ) {
        const cursor = url.searchParams.get("cursor") ?? "";
        if (!/^\d{0,16}$/.test(cursor))
          throw new GatewayError(400, "事件游标不正确。");
        if (!(await features.has("events.subscribe")))
          throw new GatewayError(409, "当前 Core 不支持事件通知。");
        if (response.destroyed) return;
        const cancellation = new AbortController();
        const cancel = () => cancellation.abort();
        response.once("close", cancel);
        try {
          const notice = await events.wait(cursor, cancellation.signal);
          if (!response.destroyed)
            send(200, { gateway_id: gatewayID, ...notice });
        } finally {
          response.removeListener("close", cancel);
        }
      } else if (
        request.method === "POST" &&
        /^\/api\/herdr\/uploads\/(?:begin|chunk|finish|abort)$/.test(
          url.pathname,
        )
      ) {
        const body = await readBody(request, (value) => value, 300_000);
        send(200, await uploads.handle(url.pathname.split("/").at(-1)!, body));
      } else if (
        request.method === "GET" &&
        url.pathname === "/api/herdr/output"
      ) {
        const historyLines = Number(
          url.searchParams.get("history_lines") ?? "0",
        );
        if (
          !Number.isInteger(historyLines) ||
          historyLines < 0 ||
          historyLines > 1000
        )
          throw new GatewayError(400, "历史行数应为 0 到 1000。");
        const pane = url.searchParams.get("pane_id") ?? "";
        const terminal = url.searchParams.get("terminal_id") ?? "";
        send(200, await readOutput(pane, terminal, historyLines));
      } else if (
        request.method === "GET" &&
        url.pathname === "/api/herdr/screen-stream"
      ) {
        const pane_id = url.searchParams.get("pane_id") ?? "";
        const terminal_id = url.searchParams.get("terminal_id") ?? "";
        const rexTarget = useRex(pane_id);
        await feed.serve(
          response,
          url.searchParams.get("gateway_id") ?? "",
          { pane_id, terminal_id },
          !rexTarget && (await features.has("terminal.attach"))
            ? socketPath
            : undefined,
          rexTarget,
        );
      } else if (
        request.method === "POST" &&
        url.pathname === "/api/herdr/previews"
      ) {
        const data = await readBody(
          request,
          Schema.decodeUnknownSync(previewRequest),
        );
        send(200, await feed.previews(data));
      } else if (
        request.method === "POST" &&
        [
          "/api/herdr/prompt",
          "/api/herdr/input",
          "/api/herdr/keys",
          "/api/herdr/answer",
          "/api/herdr/menu",
        ].includes(url.pathname)
      ) {
        const body =
          url.pathname === "/api/herdr/menu"
            ? await readBody(request, decodeMenuInput)
            : url.pathname === "/api/herdr/answer"
              ? await readBody(request, decodeAnswer)
              : url.pathname === "/api/herdr/keys"
                ? await readBody(request, decodeKeys)
                : await readBody(request, decodePrompt);
        if (body.gateway_id !== gatewayID)
          throw new GatewayError(409, "网关已重启，请刷新后再操作。");
        if (
          !/^[\w:-]{1,100}$/.test(body.request_id) ||
          ("menu_id" in body
            ? !/^[a-f0-9]{64}$/.test(body.menu_id) ||
              !("apply" in body.choice
                ? /^\d{1,2}$/.test(body.choice.apply.action_id) &&
                  (body.choice.apply.option_id === undefined ||
                    /^\d{1,2}$/.test(body.choice.apply.option_id)) &&
                  (body.choice.apply.checked_ids === undefined ||
                    (body.choice.apply.checked_ids.length <= 32 &&
                      body.choice.apply.checked_ids.every((id) =>
                        /^\d{1,2}$/.test(id),
                      )))
                : "option_id" in body.choice
                  ? /^\d{1,2}$/.test(body.choice.option_id)
                  : /^\d{1,2}$/.test(body.choice.action_id))
            : "dialog_id" in body
              ? !/^[a-f0-9]{64}$/.test(body.dialog_id) ||
                !/^[0-9]{1,2}$/.test(body.option_id)
              : "keys" in body
                ? body.keys.length < 1 || body.keys.length > 32
                : (!body.text.trim() && !body.attachments?.length) ||
                  body.text.length > 8_000)
        ) {
          throw new GatewayError(400, "消息、按键或请求编号不正确。");
        }
        const payload = JSON.stringify({ path: url.pathname, body });
        const existing = operations.get(body.request_id);
        if (existing && existing.payload !== payload)
          throw new GatewayError(409, "请求编号已用于另一项操作。");
        let operation = existing;
        if (!operation) {
          if (operations.size >= 1_000)
            throw new GatewayError(
              503,
              "本次网关已达到操作上限，请重启后重新连接。",
            );
          // Retain failures too: a lost reply must never replay a confirmation key.
          const result = (async () => {
            if (rex && useRex(body.pane_id)) {
              if (
                "menu_id" in body ||
                "dialog_id" in body ||
                ("attachments" in body && body.attachments?.length)
              )
                throw new GatewayError(400, "Rex 暂不支持此操作。");
              await rex.write(body, url.pathname === "/api/herdr/prompt");
              return { submitted: true };
            }
            const agent = await findAgent(body.pane_id, body.terminal_id);
            if ("menu_id" in body) {
              const capture = decodeRead(
                await callHerdr(socketPath, "terminal.read", {
                  terminal: body.pane_id,
                  lines: 0,
                }),
              );
              const current = await findAgent(body.pane_id, body.terminal_id);
              const menu = modelMenu(current, capture.text);
              if (
                !menu ||
                applyingMenus.has(body.terminal_id) ||
                menu.wire.id !== body.menu_id ||
                consumedMenus.has(body.menu_id)
              )
                throw new GatewayError(
                  409,
                  "操作面板已变化，请查看最新选项后再操作。",
                );
              const choice = body.choice;
              if ("apply" in choice) {
                consumedMenus.add(body.menu_id);
                applyingMenus.add(body.terminal_id);
                let lastReading = body.menu_id;
                try {
                  await applyMenu(menu.parsed, choice.apply, {
                    read: async () => {
                      const next = await findAgent(
                        body.pane_id,
                        body.terminal_id,
                      );
                      const screen = decodeRead(
                        await callHerdr(socketPath, "terminal.read", {
                          terminal: body.pane_id,
                          lines: 0,
                        }),
                      );
                      const reading = modelMenu(next, screen.text);
                      if (reading) lastReading = reading.wire.id;
                      return reading?.parsed ?? null;
                    },
                    keys: async (keys) => {
                      consumedMenus.add(lastReading);
                      decodeSubmitted(
                        await callHerdr(
                          socketPath,
                          "terminal.keys",
                          { terminal: body.pane_id, keys },
                          15_000,
                        ),
                      );
                    },
                  });
                } catch (error) {
                  if (error instanceof MenuApplyError && error.notSubmitted)
                    consumedMenus.delete(body.menu_id);
                  throw error;
                } finally {
                  applyingMenus.delete(body.terminal_id);
                }
                return { submitted: true };
              }
              let keys: string[];
              if ("option_id" in choice) {
                const target = menu.parsed.options.findIndex(
                  (o) => o.id === choice.option_id,
                );
                const pointed = menu.parsed.options.findIndex(
                  (o) => o.selected,
                );
                if (!menu.parsed.canNavigate || target < 0)
                  throw new GatewayError(
                    409,
                    "这个菜单暂不支持点选，请使用终端按键。",
                  );
                keys = Array<string>(Math.abs(target - pointed)).fill(
                  target > pointed ? "down" : "up",
                );
              } else {
                const action = menu.parsed.actions.find(
                  (a) => a.id === choice.action_id,
                );
                if (!action) throw new GatewayError(409, "菜单操作已变化。");
                keys = [action.key];
              }
              if (keys.length) {
                consumedMenus.add(body.menu_id);
                decodeSubmitted(
                  await callHerdr(
                    socketPath,
                    "terminal.keys",
                    { terminal: body.pane_id, keys },
                    15_000,
                  ),
                );
              }
            } else if ("dialog_id" in body) {
              const result = decodeRead(
                await callHerdr(socketPath, "terminal.read", {
                  terminal: body.pane_id,
                  lines: 0,
                }),
              );
              const current = await findAgent(body.pane_id, body.terminal_id);
              const dialog = interactive(current, result.text);
              const keys =
                body.confirmed_rule === undefined
                  ? dialog?.parsed.options.find((o) => o.id === body.option_id)
                      ?.keys
                  : dialog?.parsed.ruleRows.find(
                      (r) =>
                        r.id === body.option_id &&
                        r.label === body.confirmed_rule,
                    )?.keys;
              if (
                !dialog ||
                dialog.wire.id !== body.dialog_id ||
                !keys ||
                consumedDialogs.has(body.dialog_id)
              )
                throw new GatewayError(
                  409,
                  "提示已变化或已处理，请查看最新选项后再点。",
                );
              // Reserve before writing: a second device or an uncertain reply must not commit it twice.
              consumedDialogs.add(body.dialog_id);
              decodeSubmitted(
                await callHerdr(
                  socketPath,
                  "terminal.keys",
                  { terminal: body.pane_id, keys },
                  15_000,
                ),
              );
            } else if ("keys" in body) {
              decodeSubmitted(
                await callHerdr(
                  socketPath,
                  "terminal.keys",
                  { terminal: body.pane_id, keys: body.keys },
                  15_000,
                ),
              );
            } else {
              const interactive = url.pathname === "/api/herdr/input";
              const ids = body.attachments ?? [];
              if (ids.length && body.text.trimStart().startsWith("/"))
                throw new GatewayError(400, "附件不能与斜杠命令一起发送。");
              if (
                ids.length &&
                (interactive ||
                  !agent.agent ||
                  !["idle", "done"].includes(agent.agent_status))
              )
                throw new GatewayError(
                  409,
                  "请回到 Agent 的普通消息输入后发送附件。",
                );
              const files = uploads.attachments(ids, body);
              if (
                !interactive &&
                agent.agent_status !== "idle" &&
                agent.agent_status !== "done"
              )
                throw new GatewayError(
                  409,
                  "Agent 尚未就绪，请使用终端按键处理当前选择。",
                );
              decodeSubmitted(
                await callHerdr(
                  socketPath,
                  "terminal.send",
                  {
                    terminal: body.pane_id,
                    text: attachmentMessage(body.text, files),
                    ...(interactive && agent.agent_status === "blocked"
                      ? { force: true }
                      : {}),
                    ...(agent.agent_status === "idle" ? { if: "idle" } : {}),
                  },
                  75_000,
                ),
              );
            }
            return { submitted: true };
          })();
          operation = { payload, result };
          operations.set(body.request_id, operation);
        }
        send(200, await operation.result);
      } else {
        throw new GatewayError(404, "接口不存在。");
      }
    } catch (error) {
      const known =
        error instanceof GatewayError ||
        error instanceof UploadError ||
        error instanceof FileError ||
        error instanceof EventError ||
        error instanceof MenuApplyError;
      send(known ? error.status : 502, {
        ...(known && error.notSubmitted ? { submitted: false } : {}),
        error: known
          ? error.message
          : !socketPath
            ? "Rex 返回的数据不兼容。"
            : "herdr 返回的数据不兼容。",
      });
    }
  });
  server.on("close", () => events.close());
  return server;
}
