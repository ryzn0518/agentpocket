import { expect, it } from "vitest";
import { fileReferences, utf8ByteLength } from "./files.ts";

it("extracts file candidates with line numbers, quoted spaces and Unicode, without fetching links or listing folders", () => {
  const text = [
    "Read src/main.ts:12:3",
    "`/work/输出 report.md`",
    "[report](reports/out.json#L3-L8)",
    "\x1b[32m./src/main.ts\x1b[0m",
    "+++ b/src/main.ts",
    "--- a/old.ts",
    "See https://example.com/private.txt and `https://example.com/other.md`",
    "`echo report.txt`",
    "~/private/key.pem",
    "`/work/bad\u0000.txt`",
  ].join("\n");
  expect(fileReferences(text)).toEqual([
    "/work/输出 report.md",
    "reports/out.json",
    "src/main.ts",
    "old.ts",
  ]);
});

it("bounds candidates, retains parent paths and Windows paths as literal references", () => {
  expect(fileReferences("`../result.md` `C:\\work\\result.txt`")).toEqual([
    "../result.md",
    "C:\\work\\result.txt",
  ]);
  expect(
    fileReferences(
      Array.from({ length: 100 }, (_, i) => `out/${i}.json`).join("\n"),
    ),
  ).toHaveLength(64);
});
it("checks UTF-8 sizes consistently across native engines, including emoji and malformed UTF-16", () => {
  for (const text of [
    "",
    "ASCII\r\n",
    "中文",
    "é€",
    "📱🧑‍💻",
    "\ud800X\udc00",
    "\ud800\udc00",
    "\ud800\ud800\udc00",
  ]) {
    expect(utf8ByteLength(text)).toBe(Buffer.byteLength(text));
  }
});
