import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readDialog } from "./dialog.ts";
const fixture = (name: string) =>
  readFileSync(
    new URL(`../../../../protocol/fixtures/${name}.txt`, import.meta.url),
    "utf8",
  );
describe("touch dialog adapter, using Collie captures", () => {
  it("uses the provider-specific submit recipe and original reject number", () => {
    const exec = readDialog("codex", fixture("codex--approval-exec"))!;
    expect(exec.options.map((o) => o.keys)).toEqual([["1"], ["3"]]);
    expect(
      readDialog(
        "codex",
        fixture("codex--v0156-approval-exec-2opt"),
      )!.options.map((o) => o.keys),
    ).toEqual([["1"], ["2"]]);
    expect(
      readDialog("codex", fixture("codex--v0156-approval-patch"))!.options.map(
        (o) => o.keys,
      ),
    ).toEqual([["y"], ["esc"]]);
    expect(
      readDialog("codex", fixture("codex--v0156-approval-exec-2opt"))?.subject,
    ).toContain("cat");
    expect(
      readDialog("codex", fixture("codex--v0156-approval-exec-2opt"))?.subject,
    ).not.toContain("Yes, proceed");
    const codexAsk = readDialog("codex", fixture("codex--ask-fruit"))!;
    expect(codexAsk.family).toBe("select");
    expect(codexAsk.options[0]?.keys).toEqual(["1"]);
    expect(readDialog("codex", fixture("codex--ask-notes-focused"))).toBeNull();
    const plan = readDialog("claude-code", fixture("claude--plan-approval"))!;
    expect(plan.family).toBe("plan");
    expect(plan.options.map((o) => o.keys)).toEqual([["1"], ["2"], ["3"]]);
    expect(
      readDialog(
        "claude-code",
        fixture("claude--plan-approval--feedback-focused"),
      ),
    ).toBeNull();
    const ask = readDialog("claude-code", fixture("claude--select-menu"))!;
    expect(ask.options.map((o) => o.keys)).toEqual([
      ["1", "enter"],
      ["2", "enter"],
      ["3", "enter"],
      ["5", "enter"],
    ]);
  });
  it("reads narrow and plain Herdr Core screens without inventing ANSI", () => {
    for (const name of [
      "claude--permission-bash",
      "claude--v21314-core-permission--w60",
      "claude--v2-1-339-core-select-one--w200",
    ]) {
      const d = readDialog("claude-code", fixture(name));
      expect(d?.options.length).toBeGreaterThan(1);
    }
  });
  it("does not turn old transcript menus, unknown agents, or focused notes into approval buttons", () => {
    expect(
      readDialog("codex", fixture("codex--approval-exec") + "\nnew output"),
    ).toBeNull();
    expect(readDialog(null, fixture("codex--approval-exec"))).toBeNull();
    expect(
      readDialog("claude-code", fixture("claude-lab--draft-adversarial--w120")),
    ).toBeNull();
    const focused = fixture("claude--select-menu")
      .replace(/\x1b\[[0-9;]*m/g, "")
      .replace("❯ 1. Red", "  1. Red")
      .replace("  4. Type something.", "❯ 4. Type something.");
    expect(readDialog("claude-code", focused)).toBeNull();
  });
});

it("preserves the printed numbers and shortcuts without interpreting wrapped rows", () => {
  const capture = fixture("codex--approval-exec")
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n");
  const text = capture
    .replace("commands that start", "commands that\n     start")
    .replace(
      "3. No,",
      "3. Yes, and don't ask again across all machines (p)\n  4. No,",
    );
  const parsed = readDialog("codex", text)!;
  expect(parsed.options.map((o) => o.keys)).toEqual([["1"], ["4"]]);
  expect(parsed.middleRows).toMatchObject([
    {
      digit: "2",
      shortcut: "p",
      label: expect.stringContaining("commands that start"),
    },
    {
      digit: "3",
      shortcut: "p",
      label: expect.stringContaining("across all machines"),
    },
  ]);
  expect(parsed.middleRows[0]).not.toHaveProperty("keys");
  expect(readDialog("codex", text.replace("4. No", "5. No"))).toBeNull();
  expect(
    readDialog("codex", text.replaceAll("(p)", "(z)"))?.middleRows[0]?.shortcut,
  ).toBe("z");
});
