import { expect, it } from "vitest";
import { HerdrUploads } from "./herdrUploads.ts";
import {
  attachmentMessage,
  maxAttachmentBytes,
  attachmentChunkBytes,
} from "../../src/herdr/uploads.ts";

function fixture() {
  let now = 1;
  const puts: object[] = [];
  let fail = false;
  let changed = false;
  const uploads = new HerdrUploads({
    gatewayID: "g",
    now: () => now,
    validate: async () => {
      if (changed) throw new Error("terminal changed");
    },
    call: async (method, params) => {
      if (method === "rpc.discover")
        return { methods: [{ name: "terminal.put" }] };
      puts.push(params);
      if (fail) throw new Error("lost core reply");
      const { data, name } = params as { data: string; name: string };
      return {
        bytes: Buffer.from(data, "base64").length,
        path: `/remote/attachments/${name}`,
      };
    },
  });
  const target = {
    gateway_id: "g",
    pane_id: "box/t7",
    terminal_id: "terminal",
    upload_id: "upload-1",
  };
  const begin = { ...target, name: "截图.png", size: 3 };
  const chunk = {
    ...target,
    offset: 0,
    data: Buffer.from("abc").toString("base64"),
  };
  return {
    uploads,
    target,
    begin,
    chunk,
    puts,
    fail: () => {
      fail = true;
    },
    change: () => {
      changed = true;
    },
    expire: () => {
      now += 31 * 60_000;
    },
  };
}

it("stages exact chunks, retries acknowledged pieces and delivers to the full remote address once", async () => {
  const test = fixture();
  expect(await test.uploads.supported()).toBe(true);
  await test.uploads.handle("begin", test.begin);
  await test.uploads.handle("chunk", test.chunk);
  expect(await test.uploads.handle("chunk", test.chunk)).toEqual({
    received: 3,
  });
  const [a, b] = await Promise.all([
    test.uploads.handle("finish", test.target),
    test.uploads.handle("finish", test.target),
  ]);
  expect(a).toEqual(b);
  expect(test.puts).toEqual([
    { terminal: "box/t7", name: "截图.png", data: "YWJj" },
  ]);
  const files = test.uploads.attachments(["upload-1"], test.target);
  expect(attachmentMessage("请看截图", files)).toContain(
    '"/remote/attachments/截图.png"',
  );
  expect(() =>
    test.uploads.attachments(["upload-1"], {
      ...test.target,
      pane_id: "other/t7",
    }),
  ).toThrow(/其他会话/);
  expect(() =>
    test.uploads.attachments(["upload-1", "upload-1"], test.target),
  ).toThrow();
});

it("rejects oversized, unsafe, corrupt, out-of-order and incomplete uploads", async () => {
  const test = fixture();
  for (const name of ["../secret", "a/b", "a\\b", "a\nfile", "..", ""])
    await expect(
      test.uploads.handle("begin", { ...test.begin, name }),
    ).rejects.toMatchObject({ status: 400 });
  await expect(
    test.uploads.handle("begin", {
      ...test.begin,
      size: maxAttachmentBytes + 1,
    }),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    test.uploads.handle("begin", { ...test.begin, gateway_id: "old" }),
  ).rejects.toMatchObject({ status: 409 });
  await test.uploads.handle("begin", test.begin);
  await expect(
    test.uploads.handle("chunk", { ...test.chunk, offset: 1, data: "YQ==" }),
  ).rejects.toMatchObject({ status: 409 });
  for (const data of [
    "???",
    "YR==",
    Buffer.alloc(attachmentChunkBytes + 1).toString("base64"),
  ])
    await expect(
      test.uploads.handle("chunk", { ...test.chunk, data }),
    ).rejects.toMatchObject({ status: 400 });
  await expect(
    test.uploads.handle("finish", test.target),
  ).rejects.toMatchObject({ status: 409 });
  await test.uploads.handle("chunk", test.chunk);
  await expect(
    test.uploads.handle("chunk", { ...test.chunk, data: "eHl6" }),
  ).rejects.toMatchObject({ status: 409 });
  expect(test.puts).toEqual([]);
});

it("cancels staging, expires old receipts and rejects replaced terminals", async () => {
  const test = fixture();
  await test.uploads.handle("begin", test.begin);
  await test.uploads.handle("abort", test.target);
  await expect(
    test.uploads.handle("finish", test.target),
  ).rejects.toMatchObject({ status: 409 });
  await test.uploads.handle("begin", test.begin);
  await test.uploads.handle("chunk", test.chunk);
  test.change();
  await expect(test.uploads.handle("finish", test.target)).rejects.toThrow(
    "terminal changed",
  );
  expect(test.puts).toEqual([]);
  test.expire();
  expect(() => test.uploads.attachments(["upload-1"], test.target)).toThrow(
    /过期/,
  );
});

it("retains an uncertain put without replay and bounds simultaneous staging", async () => {
  const test = fixture();
  await test.uploads.handle("begin", test.begin);
  await test.uploads.handle("chunk", test.chunk);
  test.fail();
  for (let i = 0; i < 2; i++)
    await expect(test.uploads.handle("finish", test.target)).rejects.toThrow(
      "lost core reply",
    );
  expect(test.puts).toHaveLength(1);
  await Promise.all(
    [2, 3, 4, 5].map((i) =>
      test.uploads.handle("begin", { ...test.begin, upload_id: `upload-${i}` }),
    ),
  );
  await expect(
    test.uploads.handle("begin", { ...test.begin, upload_id: "upload-6" }),
  ).rejects.toMatchObject({ status: 429 });
});

it("preserves binary bytes across full-size chunks and the final partial piece", async () => {
  const test = fixture();
  const bytes = Buffer.alloc(attachmentChunkBytes + 2, 0xff);
  await test.uploads.handle("begin", { ...test.begin, size: bytes.length });
  expect(
    await test.uploads.handle("chunk", {
      ...test.chunk,
      data: bytes.subarray(0, attachmentChunkBytes).toString("base64"),
    }),
  ).toEqual({ received: attachmentChunkBytes });
  await test.uploads.handle("chunk", {
    ...test.chunk,
    offset: attachmentChunkBytes,
    data: bytes.subarray(attachmentChunkBytes).toString("base64"),
  });
  await test.uploads.handle("finish", test.target);
  expect(
    Buffer.from((test.puts[0] as { data: string }).data, "base64"),
  ).toEqual(bytes);
});
