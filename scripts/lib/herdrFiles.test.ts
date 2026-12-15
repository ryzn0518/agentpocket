import { expect, it } from "vitest";
import { HerdrFiles } from "./herdrFiles.ts";
import { maxTextFileBytes } from "../../src/herdr/files.ts";

function fixture() {
  const target = { pane_id: "remote/t9", terminal_id: "terminal" };
  const state = {
    cwd: "/work/project",
    output: "Created `report.md`\nRead src/index.ts:2",
    text: "中文\r\n",
    first: 1,
    last: 1,
    lines: 1,
    replaced: false,
    partial: false,
  };
  const calls: { method: string; params: object }[] = [];
  const files = new HerdrFiles({
    gatewayID: "gateway",
    validate: async () => {
      if (state.replaced) throw new Error("terminal changed");
    },
    call: async (method, params) => {
      calls.push({ method, params });
      if (method === "terminal.get")
        return { cwd: "/old", foreground: { cwd: state.cwd } };
      if (method === "terminal.read") return { text: state.output };
      if (method === "file.read")
        return {
          text: state.text,
          first: state.first,
          last: state.last,
          lines: state.lines,
        };
      throw new Error("unexpected method");
    },
  });
  return { target, state, files, calls };
}

it("reads a referenced remote text file through Core with its current working directory and preserves bytes", async () => {
  const { target, state, files, calls } = fixture();
  const listing = await files.list(target);
  expect(listing.cwd).toBe(state.cwd);
  expect(listing.files.map((f) => f.path)).toEqual([
    "/work/project/report.md",
    "/work/project/src/index.ts",
  ]);
  const file = listing.files[0]!;
  const result = await files.read({
    ...target,
    gateway_id: "gateway",
    file_id: file.id,
  });
  expect(result).toMatchObject({ text: state.text, bytes: 8, file });
  expect(calls.find((c) => c.method === "file.read")?.params).toEqual({
    path: "/work/project/report.md",
    on: "remote",
  });
  expect(
    calls.every((c) =>
      ["terminal.get", "terminal.read", "file.read"].includes(c.method),
    ),
  ).toBe(true);
});

it("refuses stale references, other gateways, arbitrary paths and replaced terminals before exposing contents", async () => {
  const { files, state, target, calls } = fixture();
  const listing = await files.list(target);
  const request = {
    ...target,
    gateway_id: "gateway",
    file_id: listing.files[0]!.id,
  };
  await expect(files.read({ ...request, gateway_id: "old" })).rejects.toThrow(
    "网关",
  );
  await expect(
    files.read({ ...request, file_id: "/private/key.pem" }),
  ).rejects.toThrow("编号");
  await expect(
    files.read({ ...request, file_id: "0".repeat(64) }),
  ).rejects.toThrow("引用");
  state.cwd = "/different";
  await expect(files.read(request)).rejects.toThrow("目录");
  state.cwd = "/work/project";
  state.output = "Nothing here";
  await expect(files.read(request)).rejects.toThrow("引用");
  state.replaced = true;
  await expect(files.read(request)).rejects.toThrow("terminal changed");
  expect(calls.some((c) => c.method === "file.read")).toBe(false);
});

it("never labels partial or oversized content as a complete download and allows empty files", async () => {
  const { files, state, target } = fixture();
  const request = {
    ...target,
    gateway_id: "gateway",
    file_id: (await files.list(target)).files[0]!.id,
  };
  state.lines = 2;
  await expect(files.read(request)).rejects.toThrow("部分");
  state.lines = 1;
  state.text = "a".repeat(maxTextFileBytes + 1);
  await expect(files.read(request)).rejects.toThrow("8 MB");
  state.text = "";
  state.lines = 0;
  state.last = 0;
  expect(await files.read(request)).toMatchObject({
    text: "",
    bytes: 0,
    lines: 0,
  });
});

it("rejects content if a terminal is replaced during file.read", async () => {
  const target = { pane_id: "t1", terminal_id: "original" };
  let replaced = false;
  const files = new HerdrFiles({
    gatewayID: "g",
    validate: async () => {
      if (replaced) throw new Error("replaced");
    },
    call: async (method) => {
      if (method === "terminal.get") return { cwd: "/work" };
      if (method === "terminal.read") return { text: "`report.txt`" };
      replaced = true;
      return { text: "private", first: 1, last: 1, lines: 1 };
    },
  });
  const id = (await files.list(target)).files[0]!.id;
  await expect(
    files.read({ ...target, gateway_id: "g", file_id: id }),
  ).rejects.toThrow("replaced");
});

it("bounds concurrent full file reads and releases the slot after failure", async () => {
  const target = { pane_id: "t1", terminal_id: "terminal" };
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let reads = 0;
  const files = new HerdrFiles({
    gatewayID: "g",
    validate: async () => {},
    call: async (method) => {
      if (method === "terminal.get") return { cwd: "/work" };
      if (method === "terminal.read") return { text: "`report.txt`" };
      reads++;
      if (reads === 2) started.resolve();
      await release.promise;
      throw new Error("not_text");
    },
  });
  const file_id = (await files.list(target)).files[0]!.id;
  const request = { ...target, gateway_id: "g", file_id };
  const first = files.read(request).catch((e: Error) => e.message);
  const second = files.read(request).catch((e: Error) => e.message);
  await started.promise;
  await expect(files.read(request)).rejects.toThrow("稍后");
  release.resolve();
  expect(await first).toBe("not_text");
  expect(await second).toBe("not_text");
  await expect(files.read(request)).rejects.toThrow("not_text");
});
