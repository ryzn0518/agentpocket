// @effect-diagnostics nodeBuiltinImport:off - Bounded binary reads for the existing gateway.
import * as FS from "node:fs/promises";
import * as Constants from "node:constants";
import * as Schema from "effect/Schema";
import { maxImageBytes, validImageSize } from "../../src/herdr/images.ts";
import { FileError } from "./herdrFileError.ts";

// argv is sent without a shell. The program is fixed; the path is a separate
// argument. It reads one regular file and never touches the user's terminals.
export const remoteImageReader = `import os,stat,sys
fd=os.open(sys.argv[1],os.O_RDONLY|getattr(os,'O_NONBLOCK',0))
try:
 s=os.fstat(fd)
 if not stat.S_ISREG(s.st_mode): sys.exit(4)
 if s.st_size>8388608: sys.exit(3)
 with os.fdopen(fd,'rb',closefd=False) as f: data=f.read(8388609)
 if len(data)>8388608: sys.exit(3)
 sys.stdout.buffer.write(data)
finally: os.close(fd)`;
const decodeExec = Schema.decodeUnknownSync(
  Schema.Struct({
    stdout: Schema.String,
    code: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    truncated: Schema.Boolean,
    timed_out: Schema.Boolean,
  }),
);

export async function readImageBytes(
  path: string,
  machine: string | undefined,
  call: (method: string, params: object) => Promise<unknown>,
) {
  if (machine) {
    const result = decodeExec(
      await call("machine.exec", {
        on: machine,
        argv: ["python3", "-I", "-c", remoteImageReader, path],
        timeout: 15,
      }),
    );
    if (result.code === 3 || result.truncated)
      throw new FileError(413, "图片超过 8 MB，无法预览。");
    if (result.code !== 0 || result.timed_out)
      throw new FileError(
        409,
        "无法读取远程图片，请确认文件存在且该机器可运行 Python 3。",
      );
    if (result.stdout.length > Math.ceil(maxImageBytes / 3) * 4)
      throw new FileError(413, "图片过大。");
    const data = Buffer.from(result.stdout, "base64");
    if (
      data.length > maxImageBytes ||
      data.toString("base64") !== result.stdout
    )
      throw new FileError(502, "图片内容不完整。");
    return data;
  }
  const file = await FS.open(
    path,
    Constants.O_RDONLY | Constants.O_NONBLOCK,
  ).catch((error: NodeJS.ErrnoException) => {
    throw new FileError(
      error.code === "ENOENT" ? 404 : 403,
      error.code === "ENOENT"
        ? "图片已不存在，请刷新列表。"
        : "图片不可读，请检查电脑端服务的文件权限。",
    );
  });
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new FileError(400, "只能读取图片文件。");
    if (info.size > maxImageBytes)
      throw new FileError(413, "图片超过 8 MB，无法预览。");
    const buffer = Buffer.alloc(Math.min(maxImageBytes + 1, info.size + 1));
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(
        buffer,
        length,
        buffer.length - length,
        null,
      );
      if (!bytesRead) break;
      length += bytesRead;
    }
    // A growing file must not be silently exported as a truncated image.
    if (length !== info.size)
      throw new FileError(409, "图片正在变化，请稍后重试。");
    return buffer.subarray(0, length);
  } finally {
    await file.close();
  }
}

export function imageMetadata(data: Buffer) {
  let mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  let width = 0,
    height = 0;
  if (
    data.length >= 24 &&
    data
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    data.toString("ascii", 12, 16) === "IHDR"
  ) {
    mime = "image/png";
    width = data.readUInt32BE(16);
    height = data.readUInt32BE(20);
  } else if (
    data.length >= 10 &&
    /GIF8[79]a/.test(data.toString("ascii", 0, 6))
  ) {
    mime = "image/gif";
    width = data.readUInt16LE(6);
    height = data.readUInt16LE(8);
  } else if (data.length >= 12 && data[0] === 0xff && data[1] === 0xd8) {
    mime = "image/jpeg";
    for (let i = 2; i + 4 < data.length; ) {
      if (data[i] !== 0xff) break;
      while (data[i] === 0xff) i++;
      const marker = data[i++]!;
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > data.length) break;
      const size = data.readUInt16BE(i);
      if (size < 2 || i + size > data.length) break;
      if (
        [
          0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd,
          0xce, 0xcf,
        ].includes(marker) &&
        size >= 7
      ) {
        height = data.readUInt16BE(i + 3);
        width = data.readUInt16BE(i + 5);
        break;
      }
      i += size;
    }
  } else if (
    data.length >= 25 &&
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP"
  ) {
    mime = "image/webp";
    const type = data.toString("ascii", 12, 16);
    if (type === "VP8X" && data.length >= 30) {
      width = data.readUIntLE(24, 3) + 1;
      height = data.readUIntLE(27, 3) + 1;
    } else if (
      type === "VP8 " &&
      data.length >= 30 &&
      data[23] === 0x9d &&
      data[24] === 1 &&
      data[25] === 0x2a
    ) {
      width = data.readUInt16LE(26) & 0x3fff;
      height = data.readUInt16LE(28) & 0x3fff;
    } else if (type === "VP8L" && data[20] === 0x2f) {
      const bits = data.readUInt32LE(21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    }
  } else throw new FileError(415, "仅支持 PNG、JPEG、GIF 和 WebP 图片。");
  if (!validImageSize(width, height))
    throw new FileError(415, "图片尺寸过大或格式不完整。");
  return { mime, width, height };
}
