import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readDialog } from "./dialog.ts";
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), "utf8");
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
