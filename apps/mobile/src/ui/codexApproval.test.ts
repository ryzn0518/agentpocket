import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { readDialog } from "../herdr/dialog.ts";
import { terminalBlocks } from "./terminalText.ts";
import { plainScreen } from "../herdr/screen.ts";
import { codexApproval, legacyInputPreview } from "./codexApproval.ts";

it("renders quoted terminal input once without promoting a legacy preview into an action", () => {
  const { text, dialog } = sample("terminal-input");
  const approval = codexApproval("codex", dialog, text)!;
  expect(approval.input).toMatchObject({
    info: "Environment: local",
    standardWarning: true,
    enter: true,
    wrapped: false,
  });
  expect(approval.input?.lines).toHaveLength(10);
  expect(approval.input?.lines[4]).toBe('  printf "%s\\n" "$BUILD_ID"');
  expect(approval.input?.lines.at(-1)).toBe("}");
  expect(approval.allow.id).toBe("7");
  expect(approval.deny.id).toBe("6");
  expect(legacyInputPreview("codex", text)).toEqual(approval.input);
  const clipped = text.slice(text.indexOf("  Environment:"));
  expect(legacyInputPreview("codex", clipped)?.lines).toEqual(
    approval.input?.lines,
  );
  expect(readDialog("codex", clipped)).toBeNull();
  expect(legacyInputPreview("codex", clipped + "\nfinished")).toBeNull();
  expect(legacyInputPreview("claude", text)).toBeNull();
  expect(codexApproval("codex", null, text)).toBeNull();
  expect(
    codexApproval("codex", dialog, text.replace("git status", "git log")),
  ).toBeNull();
  expect(
    codexApproval(
      "codex",
      { ...dialog, rules: [{ id: "2", label: "unknown" }] },
      text,
    ),
  ).toBeNull();
});

it("distinguishes screen wraps from script line breaks and refuses ambiguous terminal permissions", () => {
  const { text } = sample("terminal-input");
  const wrapped = legacyInputPreview(
    "codex",
    text.replace("git status", "git\n  status"),
  );
  expect(wrapped?.wrapped).toBe(true);
  expect(wrapped?.lines[2]).toBe("  git\n  status -sb");
  expect(wrapped?.lines).toHaveLength(10);
  for (const bad of [
    text.replace("Input:", "Value:"),
    text.replace("Input:", 'Input: "extra"\n  Input:'),
    text.replace("git status", "git\\u0000status"),
    text.replace("git status", "git\\u202estatus"),
    text.replace("Reason:", "Other:"),
    text.replace("(y)", "(p)"),
    text.replace("(esc)", "(n)"),
    text.replace(
      "  2. No",
      "  2. Yes, and don't ask again for these files (a)\n  3. No",
    ),
    text.replace('}\\n"', "}"),
    text + "\nFinished",
  ])
    expect(readDialog("codex", bad)).toBeNull();
});

function sample(name: string) {
  const text =
    "上一条消息\n" +
    readFileSync(
      new URL(
        "../../../../protocol/fixtures/codex--" + name + ".txt",
        import.meta.url,
      ),
      "utf8",
    );
  const parsed = readDialog("codex", text)!;
  const dialog = {
    ...parsed,
    id: "current",
    options: parsed.options.map(({ label }, i) => ({
      label,
      id: String(7 - i),
    })),
  };
  return { text, dialog };
}
it.each(["approval-exec", "v0156-approval-exec-2opt", "v0156-approval-patch"])(
  "keeps the one-shot wire choices and the output before %s",
  (name) => {
    const { dialog, text } = sample(name);
    const result = codexApproval("codex", dialog, text)!;
    expect(result.allow.id).toBe("7");
    expect(result.deny.id).toBe("6");
    const blocks = terminalBlocks(
      text,
      32,
      false,
      true,
      false,
      result.promptRows,
    );
    const focus = blocks.find(
      (block) => block.kind === "text" && block.promptStart,
    );
    expect(
      focus?.kind === "text" &&
        plainScreen(focus.segments).trimStart().startsWith(dialog.question),
    ).toBe(true);
    const shown = blocks
      .map((block) => {
        if (block.kind !== "text")
          throw new Error("Approval text must not be folded");
        return plainScreen(block.segments);
      })
      .join("\n");
    expect(shown).toContain("上一条消息");
    expect(shown).toContain(dialog.question);
    expect(shown).toContain(dialog.subject);
    expect(shown).toContain("Press enter to confirm or esc to cancel");
    expect(shown).toContain("Yes, proceed");
    expect(shown).toContain("No, and tell Codex what to do differently");
    if (name.endsWith("2opt")) expect(shown).toContain("EOF");
    else expect(shown).toContain("don't ask again");
  },
);
it("leaves other agents, ambiguous options and stale approvals intact", () => {
  const { dialog, text } = sample("approval-exec");
  expect(codexApproval("claude", dialog, text)).toBeNull();
  expect(codexApproval("codex", dialog, text + "\nfinished")).toBeNull();
  for (const patch of [
    { subject: "other" },
    { family: "plan" as const },
    { options: dialog.options.toReversed() },
    { options: [...dialog.options, { id: "9", label: "Always" }] },
    { options: dialog.options.map((o) => ({ ...o, id: "1" })) },
    {
      options: dialog.options.map((o) => ({
        ...o,
        label: o.label + " and remember",
      })),
    },
  ])
    expect(codexApproval("codex", { ...dialog, ...patch }, text)).toBeNull();
});

it("shows the original second choice but requires gateway support for confirmation", () => {
  const { text, dialog } = sample("approval-exec");
  const [rule] = dialog.ruleRows;
  const old = codexApproval("codex", dialog, text)!;
  expect(old.rules).toMatchObject([{ id: "2", supported: false }]);
  const rules = [{ id: rule!.id, label: rule!.label }];
  const next = codexApproval("codex", { ...dialog, rules }, text)!;
  expect(next.rules[0]).toMatchObject({ id: "2", supported: true });
  expect(next.rules[0]?.scope).toContain("touch /tmp/");
  expect(
    codexApproval(
      "codex",
      { ...dialog, rules: [{ id: "2", label: "other" }] },
      text,
    )?.rules[0]?.supported,
  ).toBe(false);
  expect(
    codexApproval("codex", { ...dialog, rules: rules.concat(rules) }, text)
      ?.rules[0]?.supported,
  ).toBe(false);
});
it("keeps separate two-choice, file and unrecognized rule cases", () => {
  const pair = sample("v0156-approval-exec-2opt");
  expect(codexApproval("codex", pair.dialog, pair.text)?.rules).toEqual([]);
  const patch = sample("v0156-approval-patch");
  const { dialog, text } = patch;
  expect(
    codexApproval("codex", { ...dialog, rules: dialog.ruleRows }, text)
      ?.rules[0],
  ).toMatchObject({
    supported: true,
    id: "2",
    scope: expect.stringContaining("文件"),
  });
  const unknown = text.replace("for these files", "for every project");
  const parsed = readDialog("codex", unknown)!;
  expect(parsed.ruleRows[0]?.keys).toBeNull();
  expect(
    codexApproval("codex", { ...dialog, rules: parsed.ruleRows }, unknown)
      ?.rules[0]?.supported,
  ).toBe(false);
});
