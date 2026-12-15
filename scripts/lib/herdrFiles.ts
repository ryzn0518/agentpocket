// @effect-diagnostics nodeBuiltinImport:off - Read-only file bridge on the existing Core API.
import * as Crypto from "node:crypto";
import * as Path from "node:path";
import * as Schema from "effect/Schema";
import { isImagePath, type SessionImage } from "../../src/herdr/images.ts";
import { imageMetadata, readImageBytes } from "./herdrImages.ts";
import {
  FileRequest,
  fileReferences,
  maxTextFileBytes,
  type SessionFiles,
  type TextFile,
} from "../../src/herdr/files.ts";

import { FileError } from "./herdrFileError.ts";
export { FileError } from "./herdrFileError.ts";
type Target = { pane_id: string; terminal_id: string };
const decodeRequest = Schema.decodeUnknownSync(FileRequest);
const decodeTerminal = Schema.decodeUnknownSync(
  Schema.Struct({
    cwd: Schema.String,
    foreground: Schema.optionalKey(
      Schema.NullOr(Schema.Struct({ cwd: Schema.optionalKey(Schema.String) })),
    ),
  }),
);
const decodeOutput = Schema.decodeUnknownSync(
  Schema.Struct({ text: Schema.String }),
);
const decodeFile = Schema.decodeUnknownSync(
  Schema.Struct({
    text: Schema.String,
    first: Schema.Number,
    last: Schema.Number,
    lines: Schema.Number,
  }),
);
export class HerdrFiles {
  private reading = 0;
  constructor(
    private readonly ports: {
      gatewayID: string;
      call(method: string, params: object): Promise<unknown>;
      validate(target: Target): Promise<unknown>;
    },
  ) {}
  async list(target: Target): Promise<SessionFiles> {
    await this.ports.validate(target);
    const terminal = decodeTerminal(
      await this.ports.call("terminal.get", { terminal: target.pane_id }),
    );
    const output = decodeOutput(
      await this.ports.call("terminal.read", {
        terminal: target.pane_id,
        lines: 1000,
      }),
    );
    await this.ports.validate(target);
    const cwd = terminal.foreground?.cwd || terminal.cwd;
    const paths = /^[a-z]:[\\/]/i.test(cwd) ? Path.win32 : Path.posix;
    if (!paths.isAbsolute(cwd))
      throw new FileError(409, "无法确定当前会话的工作目录。");
    const files = new Map<string, SessionFiles["files"][number]>();
    for (const reference of fileReferences(output.text)) {
      const path = paths.resolve(cwd, reference);
      const id = Crypto.createHash("sha256")
        .update(
          JSON.stringify([this.ports.gatewayID, target.terminal_id, cwd, path]),
        )
        .digest("hex");
      files.set(id, { id, name: paths.basename(path), path });
    }
    return {
      gateway_id: this.ports.gatewayID,
      ...target,
      cwd,
      files: [...files.values()],
    };
  }
  async read(value: unknown): Promise<TextFile> {
    if (this.reading >= 2)
      throw new FileError(429, "同时读取的文件较多，请稍后重试。");
    this.reading++;
    try {
      let request: FileRequest;
      try {
        request = decodeRequest(value);
      } catch {
        throw new FileError(400, "文件请求不正确。");
      }
      if (request.gateway_id !== this.ports.gatewayID)
        throw new FileError(409, "网关已重启，请刷新文件列表。");
      if (!/^[a-f0-9]{64}$/.test(request.file_id))
        throw new FileError(400, "文件编号不正确。");
      const listing = await this.list(request);
      const file = listing.files.find((f) => f.id === request.file_id);
      if (!file)
        throw new FileError(409, "文件引用或工作目录已变化，请刷新列表。");
      const parts = request.pane_id.split("/");
      const result = decodeFile(
        await this.ports.call("file.read", {
          path: file.path,
          ...(parts.length > 1 ? { on: parts.slice(0, -1).join("/") } : {}),
        }),
      );
      await this.ports.validate(request);
      const bytes = Buffer.byteLength(result.text);
      if (
        bytes > maxTextFileBytes ||
        result.first !== 1 ||
        result.last !== result.lines ||
        !Number.isSafeInteger(result.lines) ||
        result.lines < 0
      )
        throw new FileError(
          413,
          "文件超过 8 MB 或只返回了部分内容，未下载。请在电脑上查看完整文件。",
        );
      return {
        gateway_id: this.ports.gatewayID,
        pane_id: request.pane_id,
        terminal_id: request.terminal_id,
        file,
        text: result.text,
        bytes,
        lines: result.lines,
      };
    } finally {
      this.reading--;
    }
  }
  async image(value: unknown): Promise<SessionImage> {
    if (this.reading >= 2)
      throw new FileError(429, "正在读取其他图片，请稍后重试。");
    this.reading++;
    try {
      let request: FileRequest;
      try {
        request = decodeRequest(value);
      } catch {
        throw new FileError(400, "图片请求不正确。");
      }
      if (request.gateway_id !== this.ports.gatewayID)
        throw new FileError(409, "网关已重启，请重新打开图片。");
      const listing = await this.list(request);
      const file = listing.files.find((f) => f.id === request.file_id);
      if (!file || !isImagePath(file.path))
        throw new FileError(409, "图片引用已变化，请刷新列表。");
      const parts = request.pane_id.split("/");
      const bytes = await readImageBytes(
        file.path,
        parts.length > 1 ? parts.slice(0, -1).join("/") : undefined,
        this.ports.call,
      );
      await this.ports.validate(request);
      return {
        gateway_id: this.ports.gatewayID,
        pane_id: request.pane_id,
        terminal_id: request.terminal_id,
        file,
        data: bytes.toString("base64"),
        bytes: bytes.length,
        ...imageMetadata(bytes),
      };
    } finally {
      this.reading--;
    }
  }
}
