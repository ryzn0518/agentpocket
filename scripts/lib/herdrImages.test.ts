// @effect-diagnostics nodeBuiltinImport:off - Synthetic images and temporary files only.
import * as FS from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import {
  imageMetadata,
  readImageBytes,
  remoteImageReader,
} from "./herdrImages.ts";
import { maxImageBytes } from "../../src/herdr/images.ts";

const png = () => {
  const bytes = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.write("IHDR", 12);
  bytes.writeUInt32BE(2, 16);
  bytes.writeUInt32BE(3, 20);
  return bytes;
};
it("recognises supported image headers and refuses oversized dimensions, SVG and mismatched data", () => {
  expect(imageMetadata(png())).toEqual({
    mime: "image/png",
    width: 2,
    height: 3,
  });
  const big = png();
  big.writeUInt32BE(20000, 16);
  expect(() => imageMetadata(big)).toThrow("尺寸");
  expect(() => imageMetadata(Buffer.from('<svg onload="alert()"/>'))).toThrow(
    "仅支持",
  );
  const jpeg = Buffer.from([255, 216, 255, 192, 0, 8, 8, 0, 3, 0, 2, 0]);
  expect(imageMetadata(jpeg)).toMatchObject({
    mime: "image/jpeg",
    width: 2,
    height: 3,
  });
  const gif = Buffer.alloc(10);
  gif.write("GIF89a");
  gif.writeUInt16LE(4, 6);
  gif.writeUInt16LE(5, 8);
  expect(imageMetadata(gif)).toMatchObject({
    mime: "image/gif",
    width: 4,
    height: 5,
  });
  const webp = Buffer.alloc(30);
  webp.write("RIFF");
  webp.write("WEBP", 8);
  webp.write("VP8X", 12);
  webp.writeUIntLE(9, 24, 3);
  webp.writeUIntLE(19, 27, 3);
  expect(imageMetadata(webp)).toMatchObject({
    mime: "image/webp",
    width: 10,
    height: 20,
  });
  const lossless = Buffer.alloc(26);
  lossless.write("RIFF");
  lossless.write("WEBP", 8);
  lossless.write("VP8L", 12);
  lossless[20] = 0x2f;
  expect(imageMetadata(lossless)).toMatchObject({
    mime: "image/webp",
    width: 1,
    height: 1,
  });
});

it("reads a single bounded local regular file and never runs a command for local images", async () => {
  const directory = await FS.mkdtemp("/tmp/ccdriver-images-");
  try {
    const path = `${directory}/test.png`;
    await FS.writeFile(path, png());
    expect(
      await readImageBytes(path, undefined, async () => {
        throw new Error("must not execute");
      }),
    ).toEqual(png());
    await expect(
      readImageBytes(directory, undefined, async () => ({})),
    ).rejects.toThrow("文件");
    await FS.truncate(path, maxImageBytes + 1);
    await expect(
      readImageBytes(path, undefined, async () => ({})),
    ).rejects.toThrow("8 MB");
  } finally {
    await FS.rm(directory, { recursive: true, force: true });
  }
});

it("uses a fixed argv program on the correct remote machine, never shell interpolation, and rejects truncated output", async () => {
  const path = "/work/a $(touch should-not-exist) ' image.png";
  const result = await readImageBytes(
    path,
    "remote/child",
    async (method, params) => {
      expect(method).toBe("machine.exec");
      expect(params).toEqual({
        on: "remote/child",
        argv: ["python3", "-I", "-c", remoteImageReader, path],
        timeout: 15,
      });
      return {
        code: 0,
        stdout: png().toString("base64"),
        truncated: false,
        timed_out: false,
      };
    },
  );
  expect(result).toEqual(png());
  for (const output of [
    { code: 0, stdout: "YQ==", truncated: true, timed_out: false },
    { code: 1, stdout: "", truncated: false, timed_out: false },
    { code: 0, stdout: "bad base64", truncated: false, timed_out: false },
  ])
    await expect(
      readImageBytes(path, "remote", async () => output),
    ).rejects.toThrow();
});

it("executes the exact remote reader against a quoted filename without modifying it", async () => {
  const directory = await FS.mkdtemp("/tmp/ccdriver-reader-");
  try {
    const path = `${directory}/a ' $(bad).png`;
    await FS.writeFile(path, png());
    const { stdout } = await promisify(execFile)(
      "python3",
      ["-I", "-c", remoteImageReader, path],
      { encoding: "buffer" },
    );
    expect(stdout).toEqual(png());
    expect(await FS.readdir(directory)).toEqual(["a ' $(bad).png"]);
  } finally {
    await FS.rm(directory, { recursive: true, force: true });
  }
});
