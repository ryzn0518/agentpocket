import { expect, it } from "vitest";
import { readSessionStatus } from "./sessionStatus.ts";

it("reads model, effort and context from live status rows", () => {
  expect(
    readSessionStatus(
      "codex",
      "output\n›\ngpt-example high · ~/project\n92% context left",
    ),
  ).toEqual({
    model: "gpt-example",
    effort: "high",
    context: "上下文剩余 92%",
  });
  expect(
    readSessionStatus("claude-code", "❯\nOpus 4.6 · Max · ~/project"),
  ).toEqual({ model: "Opus 4.6", effort: "Max" });
  expect(readSessionStatus("codex", "Model: o3 (high)")).toEqual({
    model: "o3",
    effort: "high",
  });
});

it("does not turn old output, model candidates or unknown data into a current model", () => {
  expect(readSessionStatus("codex", "Use gpt-example for this task")).toEqual(
    {},
  );
  expect(readSessionStatus("codex", "gpt-example\n1\n2\n3\n4\n5")).toEqual({});
  expect(readSessionStatus(null, "gpt-example high")).toEqual({});
  expect(
    readSessionStatus(
      "codex",
      "› 1. gpt-example\n  2. gpt-other\nPress enter to select reasoning effort, or esc to exit.",
    ),
  ).toEqual({});
  expect(readSessionStatus("codex", "999% context left")).toEqual({});
});
