import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { plainScreen } from "../herdr/screen.ts";
import { quickApproval } from "./approval.ts";
import { terminalBlocks } from "./terminalText.ts";

function fixture(name: string) {
  const text = readFileSync(
    new URL(
      `../../../../protocol/fixtures/claude--${name}.txt`,
      import.meta.url,
    ),
    "utf8",
  );
  const lines = plainScreen(text)
    .split("\n")
    .map((row) => row.trimEnd());
  const question = "Do you want to proceed?";
  return {
    text,
    dialog: {
      id: "current",
      question,
      subject: lines
        .slice(
          0,
          lines.findLastIndex((s) => s.trim() === question),
        )
        .join("\n"),
      family: "permission" as const,
      options: [
        { id: "once", label: "Yes" },
        { id: "cancel", label: "No" },
      ],
    },
  };
}

it.each([
  ["claude", "permission-bash", ["2"]],
  ["claude-code", "v21314-core-permission--w60", ["2", "3"]],
] as const)(
  "keeps the original %s choice numbers and the Hub's one-shot IDs",
  (agent, name, ids) => {
    const { text, dialog } = fixture(name);
    const quick = quickApproval(agent, dialog, text)!;
    expect(quick.provider).toBe("Claude Code");
    expect(quick.allow.id).toBe("once");
    expect(quick.deny.id).toBe("cancel");
    expect(quick.rules.map((r) => r.id)).toEqual(ids);
    expect(quick.rules.every((r) => !r.supported)).toBe(true);
    const withHistory = "older output\n".repeat(120) + text;
    const blocks = terminalBlocks(
      withHistory,
      28,
      false,
      true,
      false,
      quick.promptRows,
    );
    const focus = blocks.filter((b) => b.kind === "text" && b.promptStart);
    expect(focus).toHaveLength(1);
    const command = blocks
      .slice(blocks.indexOf(focus[0]!))
      .map((b) => (b.kind === "text" ? plainScreen(b.segments) : ""))
      .join("\n");
    expect(command).toContain("Bash command");
    expect(command.trimStart().startsWith("Bash command")).toBe(true);
    expect(command).toContain("Esc to cancel");
    expect(command).not.toContain("older output");
  },
);

it("only fits plain horizontal decorations in wrapped approvals, never a command, diff or raw screen", () => {
  const text = [
    "─".repeat(120),
    "╌".repeat(120),
    "  $ echo ─────────────",
    "--- a/sample.txt",
    "+++ b/sample.txt",
    "-".repeat(80),
  ].join("\n");
  const blocks = terminalBlocks(text, 30, false, true);
  expect(blocks.filter((b) => b.kind === "text" && b.separator)).toHaveLength(
    2,
  );
  const content = blocks
    .flatMap((b) => (b.kind === "text" ? [plainScreen(b.segments)] : []))
    .join("\n");
  expect(content).toBe(text);
  expect(
    terminalBlocks(text, null, false, true).some(
      (b) => b.kind === "text" && b.separator,
    ),
  ).toBe(false);
});

it("does not compact a stale, ambiguous or unmatched Claude prompt", () => {
  const { text, dialog } = fixture("v21314-core-permission--w60");
  for (const modified of [
    text.replace("touch probe.txt", "touch another.txt"),
    text + "\nThe terminal moved on.",
    text.replace("4. No", "5. No"),
  ])
    expect(quickApproval("claude", dialog, modified)).toBeNull();
  expect(quickApproval("claude", null, text)).toBeNull();
  expect(quickApproval("codex", dialog, text)).toBeNull();
  expect(
    quickApproval(
      "claude",
      { ...dialog, options: dialog.options.toReversed() },
      text,
    ),
  ).toBeNull();
  expect(
    quickApproval(
      "claude",
      { ...dialog, rules: [{ id: "2", label: "auto" }] },
      text,
    ),
  ).toBeNull();
});
