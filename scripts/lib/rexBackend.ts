import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as S from "effect/Schema";
import type {
  HerdrAgent,
  HerdrKeys,
  HerdrPrompt,
} from "../../src/herdr/contracts.ts";
import { agentStatus } from "../../src/herdr/presentation.ts";
import { GatewayError } from "./gatewayError.ts";

const label = S.optionalKey(S.NullOr(S.String));
const sessions = S.Struct({
  sessions: S.Array(S.Struct({ session_id: S.String, label })),
});
const windows = S.Struct({
  windows: S.Array(
    S.Struct({
      label,
      layers: S.Array(
        S.Struct({
          blocks: S.Array(
            S.Struct({
              block_id: S.String,
              label,
              creator_name: label,
            }),
          ),
        }),
      ),
    }),
  ),
});
const pid = S.Struct({ pid: S.Int, argv0: label });
const program = S.Struct({
  child: S.optionalKey(S.NullOr(pid)),
  foreground: S.optionalKey(S.NullOr(pid)),
  last_exit: S.optionalKey(S.Unknown),
});
const reports = S.Struct({
  records: S.Array(
    S.Struct({
      state: S.String,
      app: label,
      effective_app: label,
      id: label,
      owner: S.optionalKey(S.NullOr(pid)),
    }),
  ),
});
const size = S.Struct({ rows: S.Int });
const capture = S.Struct({
  content: S.String,
  total: S.optionalKey(S.Int),
  id: S.optionalKey(S.Int),
  eof: S.optionalKey(S.Boolean),
});
const tail = S.Struct({ data: S.String, eof: S.Boolean });
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
function validID(id: string, kind: string) {
  return id.startsWith(kind + ":") && uuid.test(id.slice(kind.length + 1));
}

export const isRexBlock = (id: string) => validID(id, "block");

type RexCommand = (args: string[], input?: string) => Promise<string>;
function cli(binary: string, socket?: string): RexCommand {
  const env = { ...process.env };
  delete env.REX_SERVER;
  delete env.REX_SESSION;
  delete env.REX_BLOCK;
  return (args, input) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        binary,
        [
          "--autostart=false",
          "--color=never",
          ...(socket ? ["-S", "unix://" + socket] : []),
          ...args,
        ],
        { env, timeout: 3500, maxBuffer: 2 * 1024 * 1024 },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      );
      child.stdin?.on("error", reject);
      child.stdin?.end(input);
    });
}

export async function rexSocket(binary: string, explicit?: string) {
  try {
    const raw = await cli(binary, explicit)(["server", "status", "--json"]);
    const { endpoint } = S.decodeUnknownSync(S.Struct({ endpoint: S.String }))(
      JSON.parse(raw),
    );
    if (endpoint.startsWith("unix:///"))
      return endpoint.slice("unix://".length);
  } catch {
    // Deliberately omit CLI diagnostics and environment details.
  }
  throw new Error(
    "无法找到本机 Rex 服务，请打开 Rex 并检查 --rex-bin 和 --socket。",
  );
}

// Each CLI invocation is a process. Bound fan-out even on large workspaces.
async function mapLimited<T, R>(
  items: readonly T[],
  fn: (item: T) => Promise<R>,
) {
  const results: R[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(items.length, 4) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await fn(items[index]!);
      }
    }),
  );
  return results;
}

export class RexBackend {
  private names = new Map<string, string>();
  private writing = new Set<string>();
  private listing?: Promise<{ agents: HerdrAgent[] }>;
  private readonly run: RexCommand;
  constructor(binary: string, socket: string, run = cli(binary, socket)) {
    this.run = run;
  }

  private async json<T>(schema: S.Codec<T, unknown>, args: string[]) {
    try {
      return S.decodeUnknownSync(schema)(JSON.parse(await this.run(args)));
    } catch {
      throw new GatewayError(
        502,
        "无法读取 Rex，请检查 CLI 版本、服务和 socket 路径。",
      );
    }
  }
  private async inspect(id: string, name: string): Promise<HerdrAgent | null> {
    const base = ["block", "call", "-b", id];
    const [proc, status] = await Promise.all([
      this.json(program, [...base, "process"]),
      this.json(reports, [...base, "program_status"]),
    ]);
    const child = proc.child;
    if (!child || child.pid <= 0 || proc.last_exit != null) return null;
    const active = proc.foreground?.pid ?? child.pid;
    // Reports are self-reported. Do not let a stale shell or subtask enable prompts.
    const record = status.records.find(
      (r) =>
        !r.id &&
        r.owner?.pid === active &&
        !(child.argv0?.startsWith("-") && active === child.pid),
    );
    const app = (record?.effective_app || record?.app)?.trim() || null;
    return {
      pane_id: id,
      terminal_id: createHash("sha256")
        .update(JSON.stringify([id, child.pid, active, app]))
        .digest("hex"),
      name,
      title: null,
      agent: app,
      agent_status: app && record ? agentStatus(record.state) : "unknown",
    };
  }

  snapshot() {
    return (this.listing ??= this.list().finally(() => {
      this.listing = undefined;
    }));
  }
  private async list() {
    const result = await this.json(sessions, ["ls", "--json", "--short=false"]);
    const names = new Map<string, string>();
    const groups = await mapLimited(result.sessions, async (session) => {
      if (!validID(session.session_id, "session"))
        throw new GatewayError(502, "Rex 会话编号不兼容。");
      return {
        session,
        ...(await this.json(windows, [
          "window",
          "ls",
          "-s",
          session.session_id,
          "--json",
        ])),
      };
    });
    for (const { session, windows } of groups)
      for (const window of windows)
        for (const layer of window.layers)
          for (const block of layer.blocks) {
            const id = block.block_id;
            if (
              block.creator_name !== "com.superlogical.terminal" ||
              !validID(id, "block")
            )
              continue;
            names.set(
              id,
              [session.label, window.label, block.label || id.slice(-8)]
                .filter(Boolean)
                .join(" · "),
            );
          }
    const agents = await mapLimited([...names], ([id, name]) =>
      this.inspect(id, name),
    );
    this.names = names;
    return { agents: agents.filter((agent) => agent !== null) };
  }

  private async current(id: string, terminal: string) {
    const name = this.names.get(id);
    const agent = name && (await this.inspect(id, name));
    if (!agent || agent.terminal_id !== terminal)
      throw new GatewayError(409, "Rex 终端已变化，请刷新后重新选择。");
    return agent;
  }

  async read(id: string, terminal: string, history: number) {
    await this.current(id, terminal);
    const base = ["block", "call", "-b", id];
    const { rows } = await this.json(size, [...base, "size"]);
    if (rows <= 0) throw new GatewayError(502, "Rex 终端尺寸无效。");
    const count = rows + history;
    // format starts at the oldest row. For long scrollback, fetch only
    // the tail of the same capture and drop its first (possibly split) row.
    const budget = Math.min(256 * 1024, Math.max(32768, count * 256));
    const head = await this.json(capture, [
      ...base,
      "format",
      JSON.stringify({ format: "text", unwrap: false, max_bytes: budget }),
    ]);
    let text = head.content;
    if (!head.eof) {
      if (head.id === undefined || !head.total || head.total <= 0)
        throw new GatewayError(502, "Rex 屏幕读取不完整。");
      const offset = Math.max(0, head.total - budget);
      const part = await this.json(tail, [
        ...base,
        "blob_read",
        JSON.stringify({ id: head.id, offset, max_bytes: 983040 }),
      ]);
      if (!part.eof || (offset && !part.data.includes("\n")))
        throw new GatewayError(502, "Rex 屏幕读取不完整。");
      text = offset ? part.data.slice(part.data.indexOf("\n") + 1) : part.data;
    }
    return text
      .replaceAll("\r\n", "\n")
      .replace(/\n$/, "")
      .split("\n")
      .slice(-count)
      .join("\n");
  }

  async write(body: HerdrPrompt | HerdrKeys, prompt: boolean) {
    const { pane_id: id, terminal_id: terminal } = body;
    if (this.writing.has(id))
      throw new GatewayError(409, "Rex 终端正在处理输入。");
    this.writing.add(id);
    try {
      if ("text" in body && /[\x00-\x1f\x7f-\x9f]/.test(body.text))
        throw new GatewayError(400, "Rex 暂只支持单行文字，请单独发送按键。");
      const checkTarget = async () => {
        const agent = await this.current(id, terminal);
        if (prompt && !["idle", "done"].includes(agent.agent_status))
          throw new GatewayError(409, "Agent 尚未就绪，请使用终端输入。");
      };
      await checkTarget();
      try {
        if ("text" in body) {
          await this.run(["send", "-b", id], body.text);
          await checkTarget();
        }
        const keys =
          "keys" in body
            ? body.keys.map((k) => (k === "esc" ? "escape" : k))
            : ["enter"];
        await this.run(["send-key", "-b", id, "--", ...keys]);
      } catch {
        throw new GatewayError(
          502,
          "Rex 输入结果未确认，请查看终端后再操作。",
          false,
        );
      }
    } finally {
      this.writing.delete(id);
    }
  }
}
