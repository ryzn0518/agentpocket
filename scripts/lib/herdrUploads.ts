// @effect-diagnostics nodeBuiltinImport:off - The upload bridge runs on the existing Node gateway.
import * as Schema from "effect/Schema";
import {
  UploadBegin,
  UploadChunk,
  UploadReference,
  UploadReceipt,
  attachmentChunkBytes,
  maxAttachmentBytes,
  maxAttachments,
  validAttachmentName,
} from "../../src/herdr/uploads.ts";

export class UploadError extends Error {
  readonly notSubmitted = true;
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
type Entry = {
  meta: UploadBegin;
  chunks: Buffer[];
  received: number;
  touched: number;
  result?: Promise<UploadReceipt>;
  receipt?: UploadReceipt;
  settled?: boolean;
};
const decodeBegin = Schema.decodeUnknownSync(UploadBegin);
const decodeChunk = Schema.decodeUnknownSync(UploadChunk);
const decodeReference = Schema.decodeUnknownSync(UploadReference);
const decodePut = Schema.decodeUnknownSync(
  Schema.Struct({ path: Schema.String, bytes: Schema.Number }),
);
const lifetime = 30 * 60 * 1000;

export class HerdrUploads {
  private readonly entries = new Map<string, Entry>();
  private discovery: { expires: number; result: Promise<boolean> } | null =
    null;
  constructor(
    private readonly ports: {
      gatewayID: string;
      call(method: string, params: object): Promise<unknown>;
      validate(target: UploadReference | UploadBegin): Promise<unknown>;
      now(): number;
    },
  ) {}
  supported() {
    if (!this.discovery || this.discovery.expires <= this.ports.now()) {
      this.discovery = {
        expires: this.ports.now() + 60_000,
        result: this.ports
          .call("rpc.discover", {})
          .then((value) => {
            const methods = (value as { methods?: { name: string }[] })
              ?.methods;
            return (
              Array.isArray(methods) &&
              methods.some((method) => method.name === "terminal.put")
            );
          })
          .catch(() => false),
      };
    }
    return this.discovery.result;
  }
  private prune() {
    for (const [id, entry] of this.entries)
      if (
        this.ports.now() - entry.touched > lifetime &&
        (!entry.result || entry.settled)
      )
        this.entries.delete(id);
  }
  private reference(meta: UploadReference) {
    if (meta.gateway_id !== this.ports.gatewayID)
      throw new UploadError(409, "网关已重启，请重新上传附件。");
    if (!/^[\w-]{1,100}$/.test(meta.upload_id))
      throw new UploadError(400, "附件编号不正确。");
    const entry = this.entries.get(meta.upload_id);
    if (
      !entry ||
      entry.meta.pane_id !== meta.pane_id ||
      entry.meta.terminal_id !== meta.terminal_id
    )
      throw new UploadError(409, "附件已过期或属于其他会话，请重新上传。");
    entry.touched = this.ports.now();
    return entry;
  }
  async handle(operation: string, value: unknown): Promise<object> {
    this.prune();
    try {
      if (operation === "begin") {
        const meta = decodeBegin(value);
        if (meta.gateway_id !== this.ports.gatewayID)
          throw new UploadError(409, "网关已重启，请刷新后上传。");
        if (
          !/^[\w-]{1,100}$/.test(meta.upload_id) ||
          !validAttachmentName(meta.name) ||
          !Number.isInteger(meta.size) ||
          meta.size < 0 ||
          meta.size > maxAttachmentBytes
        )
          throw new UploadError(400, "附件名称不正确，或文件超过 8 MB。");
        const previous = this.entries.get(meta.upload_id);
        if (previous) {
          const entry = this.reference(meta);
          if (entry.meta.name !== meta.name || entry.meta.size !== meta.size)
            throw new UploadError(409, "附件编号已用于其他文件。");
          return { received: entry.received };
        }
        if (
          this.entries.size >= 128 ||
          [...this.entries.values()].filter((entry) => !entry.result).length >=
            maxAttachments
        )
          throw new UploadError(429, "正在上传的附件较多，请稍后重试。");
        if (!(await this.supported()))
          throw new UploadError(409, "当前 Herdr Core 不支持文件投递。");
        await this.ports.validate(meta);
        // Recheck after the asynchronous validation so concurrent starts stay bounded.
        if (this.entries.has(meta.upload_id))
          return this.handle(operation, value);
        if (
          this.entries.size >= 128 ||
          [...this.entries.values()].filter((entry) => !entry.settled).length >=
            maxAttachments
        )
          throw new UploadError(429, "正在上传的附件较多，请稍后重试。");
        this.entries.set(meta.upload_id, {
          meta,
          chunks: [],
          received: 0,
          touched: this.ports.now(),
        });
        return { received: 0 };
      }
      const meta = decodeReference(value);
      const entry = this.reference(meta);
      if (operation === "abort") {
        if (!entry.result) this.entries.delete(meta.upload_id);
        return { received: entry.received };
      }
      if (operation === "chunk") {
        const chunk = decodeChunk(value);
        if (entry.result)
          throw new UploadError(409, "附件正在送达，请稍后查看结果。");
        if (
          !Number.isInteger(chunk.offset) ||
          chunk.offset < 0 ||
          chunk.data.length > Math.ceil(attachmentChunkBytes / 3) * 4 ||
          chunk.data.length % 4 !== 0
        )
          throw new UploadError(400, "附件分块不正确。");
        const bytes = Buffer.from(chunk.data, "base64");
        if (
          !bytes.length ||
          bytes.toString("base64") !== chunk.data ||
          chunk.offset + bytes.length > entry.meta.size
        )
          throw new UploadError(400, "附件大小不正确。");
        if (chunk.offset < entry.received) {
          const previous = Buffer.concat(entry.chunks).subarray(
            chunk.offset,
            chunk.offset + bytes.length,
          );
          if (!previous.equals(bytes))
            throw new UploadError(409, "附件内容已变化，请重新上传。");
        } else {
          if (chunk.offset !== entry.received)
            throw new UploadError(409, "附件分块顺序不正确。");
          entry.chunks.push(bytes);
          entry.received += bytes.length;
        }
        return { received: entry.received };
      }
      if (operation !== "finish")
        throw new UploadError(404, "附件操作不存在。");
      if (entry.received !== entry.meta.size)
        throw new UploadError(409, "附件尚未上传完整。");
      if (!entry.result) {
        entry.result = (async () => {
          await this.ports.validate(meta);
          const result = decodePut(
            await this.ports.call("terminal.put", {
              terminal: entry.meta.pane_id,
              name: entry.meta.name,
              data: Buffer.concat(entry.chunks).toString("base64"),
            }),
          );
          if (
            !result.path ||
            result.path.length > 4096 ||
            result.bytes !== entry.meta.size
          )
            throw new UploadError(502, "Herdr 返回的附件结果不兼容。");
          const receipt = { ...entry.meta, path: result.path };
          entry.receipt = receipt;
          entry.chunks = [];
          return receipt;
        })().finally(() => {
          entry.settled = true;
          entry.chunks = [];
        });
      }
      return await entry.result;
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "_tag" in error &&
        error._tag === "SchemaError"
      )
        throw new UploadError(400, "附件请求格式不正确。");
      throw error;
    }
  }
  attachments(
    ids: readonly string[],
    target: { pane_id: string; terminal_id: string },
  ): UploadReceipt[] {
    this.prune();
    if (ids.length > maxAttachments || new Set(ids).size !== ids.length)
      throw new UploadError(400, "每条消息最多添加 4 个附件。");
    return ids.map((upload_id) => {
      const entry = this.reference({
        ...target,
        upload_id,
        gateway_id: this.ports.gatewayID,
      });
      if (!entry.receipt)
        throw new UploadError(409, "附件尚未送达，请等待上传完成。");
      return entry.receipt;
    });
  }
}
