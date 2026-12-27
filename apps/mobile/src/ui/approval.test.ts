import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { plainScreen } from "../herdr/screen.ts";
import { quickApproval } from "./approval.ts";
import { terminalChoices } from "../herdr/terminalChoices.ts";
import { reviewSummary } from "./codexApproval.ts";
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
    const phone = terminalChoices(agent, dialog, text)!;
    expect([phone.allow, phone.deny]).toEqual(dialog.options);
    expect(phone.numbers.slice(1, -1).map((o) => o.digit)).toEqual(ids);
    expect(phone).not.toHaveProperty("rules");
    expect(phone).not.toHaveProperty("review");
    expect(terminalChoices(agent, dialog, text + "\nDone")).toBeNull();
    const quick = quickApproval(agent, dialog, text)!;
    expect(quick.provider).toBe("Claude Code");
    expect(quick.allow.id).toBe("once");
    expect(quick.deny.id).toBe("cancel");
    expect(quick.rules.map((r) => r.id)).toEqual(ids);
    expect(quick.rules.every((r) => !r.supported)).toBe(true);
    const review = quick.review!;
    expect(review.title).toBe("执行命令");
    expect(review.before).not.toContain("Do you want to proceed?");
    const sample =
      name === "permission-bash" ? "mkfifo fixture-fifo" : "touch probe.txt";
    expect(review.code).toContain(sample);
    expect(reviewSummary(review).snippet).toMatch(new RegExp("^" + sample));
    expect(review.code).not.toContain("Esc to cancel");
    expect(review.tools?.text).toContain(sample);
    expect(review.before).not.toContain("Running 1 shell command");
    expect(review.before).not.toContain("● Bash(" + sample + ")");
    if (name !== "permission-bash") {
      expect(review.code).toContain("Create empty probe.txt");
      expect(review.code).toContain("Tip: auto mode");
      expect(review.before).toContain("folder has one item");
    }
    const withHistory = "older output\n".repeat(120) + text;
    const blocks = terminalBlocks(
      withHistory,
      28,
      false,
      true,
      false,
      phone.promptRows,
      phone.numbers,
    );
    const targets = blocks.flatMap((b) =>
      b.kind === "text" && b.option ? [plainScreen(b.segments)] : [],
    );
    expect(targets).toEqual(phone.numbers.map((o) => o.source.join("\n")));
    expect(targets).toHaveLength(ids.length + 2);
    if (name === "v21314-core-permission--w60") {
      expect(targets[1]).toContain("\n");
      expect(targets[1]).toContain("from this project");
      expect(targets[2]).toContain("prompts for you");
    }
    expect(targets.at(-1)?.trim()).toMatch(/^\d\. No$/);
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

it("does not collapse Claude prompts without complete command boundaries", () => {
  const { text, dialog } = fixture("v21314-core-permission--w60");
  expect(quickApproval("claude", { ...dialog, id: "" }, text)).toBeNull();
  const broken = (s: string) => s.replace(/╌{5,}/u, "");
  expect(
    quickApproval(
      "claude",
      { ...dialog, subject: broken(dialog.subject) },
      broken(text),
    )?.review,
  ).toBeFalsy();
  const other = (s: string) =>
    s.replace("● Bash(touch probe.txt)", "● Bash(pwd)");
  const changed = quickApproval(
    "claude",
    { ...dialog, subject: other(dialog.subject) },
    other(text),
  );
  expect(changed?.review?.before).toContain("● Bash(pwd)");
  expect(changed?.review?.tools).toBeUndefined();
});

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
