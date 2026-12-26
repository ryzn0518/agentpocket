import { expect, it } from "vitest";
import { nextHistorySize, olderRows } from "./scrollback.ts";

it("prepends only whole lines, retaining ANSI, indentation and duplicate repeated output", () => {
  expect(olderRows("a\na\na\n", "a\na")).toBe("a\n");
  expect(olderRows("abc\n", "bc")).toBeNull();
  expect(olderRows("\x1b[32m✓\x1b[0m\n  x\n   ", "  x")).toBe(
    "\x1b[32m✓\x1b[0m\n",
  );
  expect(olderRows("same", "same")).toBe("");
  expect(olderRows("older", " ")).toBeNull();
});

it("aligns live edits only on a unique unchanged heading", () => {
  const heading = "first\nsecond\nthird\n";
  expect(olderRows("previous\n" + heading + "new", heading + "old")).toBe(
    "previous\n",
  );
  expect(olderRows(heading + heading + "new", heading + "old")).toBeNull();
  expect(olderRows("1\n2\n3\nnew", "1\n2\n3\nold")).toBeNull();
});
it("loads progressively up to the gateway limit", () => {
  expect([0, 200, 500, 1000].map(nextHistorySize)).toEqual([
    200,
    500,
    1000,
    null,
  ]);
});
