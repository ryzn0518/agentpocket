import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { readDialog, legacyInputPreview } from "../herdr/dialog.ts";
import { terminalChoices } from "../herdr/terminalChoices.ts";
import { terminalBlocks } from "./terminalText.ts";
import { plainScreen } from "../herdr/screen.ts";
import { codexApproval, inputReview, reviewSummary } from "./codexApproval.ts";

it("shows a short non-actionable preview without removing the full script or its risk", () => {
  const { text, dialog } = sample("terminal-input");
  const current = codexApproval("codex", dialog, text)!;
  const summary = reviewSummary(current.review);
  expect(summary).toEqual({
    title: "向终端发送 10 行",
    location: "",
    snippet: "set -eu ↵ git status -sb …",
    caution: "沙箱外 · 可能直接执行",
  });
  expect(current.review.input?.lines).toContain('  echo "DONE"');
  const tail = text.slice(text.indexOf("  Reason:"));
  expect(
    reviewSummary(inputReview(legacyInputPreview("codex", tail)!)),
  ).toEqual(summary);
  expect(codexApproval("codex", dialog, tail)).toBeNull();
  expect(codexApproval("codex", { ...dialog, id: "" }, text)).toBeNull();
  const input = current.input!;
  expect(
    reviewSummary(
      inputReview({
        ...input,
        standardWarning: false,
        warning: "Custom warning",
        lines: ["line", "two"],
        enter: false,
      }),
    ).caution,
  ).toBe("Custom warning · 可能直接执行");
  expect(
    reviewSummary(inputReview({ ...input, lines: [""], enter: true })).snippet,
  ).toBe("回车");
  expect(
    reviewSummary(inputReview({ ...input, lines: ["pwd"], enter: false }))
      .caution,
  ).toBe("沙箱外");
});

it("retains the full input header requirement beyond 40 wrapped rows", () => {
  const { text } = sample("terminal-input");
  const long = text.replace(
    "git status",
    "segment\n".repeat(48) + "git status",
  );
  const parsed = readDialog("codex", long)!;
  expect(parsed.question).toContain("send input");
  const result = codexApproval("codex", { ...parsed, id: "tall" }, long);
  expect(result?.review.input?.lines).toHaveLength(10);
  expect(result?.review.input?.wrapped).toBe(true);
  expect(result?.review.before.trim()).toBe("上一条消息");
  expect(readDialog("codex", long.slice(long.indexOf("  Reason:")))).toBeNull();
  expect(readDialog("codex", long.replace("(y)", "(p)"))).toBeNull();
  expect(
    readDialog("codex", long.replace("git status", "word\n".repeat(128))),
  ).toBeNull();
});

it("keeps the command, file and truncation notice visible without granting a rule", () => {
  for (const fixture of ["approval-exec", "v0156-approval-patch"]) {
    const { text, dialog } = sample(fixture);
    const { review } = codexApproval("codex", dialog, text)!;
    expect(reviewSummary(review).snippet).toBe(review.code);
    expect(
      reviewSummary({
        ...review,
        environment: "Environment: lab",
        clipped: true,
      }),
    ).toMatchObject({ caution: "Codex 已折叠部分命令", location: "lab" });
  }
});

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
  expect(approval.review.input).toBe(approval.input);
  expect(approval.review.before.trim()).toBe("上一条消息");
  expect(approval.review.reason).toContain("沙箱外");
  expect(approval.review.code).toBe("");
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
  const [rule] = dialog.middleRows;
  const old = codexApproval("codex", dialog, text)!;
  expect(old.rules).toMatchObject([{ id: "2", supported: false }]);
  const rules = [{ id: rule!.digit, label: rule!.label }];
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
  const once = codexApproval("codex", pair.dialog, pair.text)!;
  expect(once.rules).toEqual([]);
  expect(once.review.code).toMatch(/^cat [\s\S]*line one\n  line two\n  EOF$/);
  expect(once.review.reason).toMatch(/^May I write/);
  expect(once.review.tools?.count).toBe(1);
  const patch = sample("v0156-approval-patch");
  const { dialog, text } = patch;
  const file = codexApproval("codex", dialog, text)!.review;
  expect(file.title).toBe("修改文件");
  expect(file.code).toMatch(/hello\.py$/);
  expect(file.before).toContain("print");
  expect(file.tools).toBeUndefined();
  expect(
    codexApproval(
      "codex",
      {
        ...dialog,
        rules: dialog.middleRows.map(({ digit: id, label }) => ({ id, label })),
      },
      text,
    )?.rules[0],
  ).toMatchObject({
    supported: true,
    id: "2",
    scope: expect.stringContaining("文件"),
  });
  const unknown = text.replace("for these files", "for every project");
  const parsed = readDialog("codex", unknown)!;
  expect(parsed.middleRows[0]?.label).toContain("for every project");
  const changed = {
    ...dialog,
    subject: parsed.subject,
    rules: parsed.middleRows.map(({ digit: id, label }) => ({ id, label })),
  };
  expect(codexApproval("codex", changed, unknown)?.rules[0]?.supported).toBe(
    false,
  );
});

function command(text: string, remember = false) {
  const previous = [
    "› 统计文件大小",
    "• 我会先检查资源目录。",
    "",
    "• Ran ls assets",
    "  │ cover.png",
    "  └ icon.png",
    "",
    "• Running python3 tools/report.py",
  ].join("\n");
  const screen = [
    previous,
    "",
    "  Would you like to run the following command?",
    "",
    "  Environment: local",
    "",
    "  Reason: 比较两个版本的",
    "  资源大小，输出报告。",
    "",
    "  $ " + text,
    "",
    "› 1. Yes, proceed (y)",
    ...(remember
      ? [
          "  2. Yes, and don't ask again for commands that start with \x60python3 tools/report.py\x60 (p)",
        ]
      : []),
    (remember ? "  3." : "  2.") +
      " No, and tell Codex what to do differently (esc)",
    "",
    "  Press enter to confirm or esc to cancel",
    "   ",
  ].join("\n");
  const parsed = readDialog("codex", screen)!;
  const dialog = {
    ...parsed,
    id: "prompt",
    options: parsed.options.map(({ label }, i) => ({
      label,
      id: i === 0 ? "permit" : "decline",
    })),
    rules: parsed.middleRows.map(({ digit: id, label }) => ({ id, label })),
  };
  return { dialog, screen, previous };
}

it.each([
  "approval-exec",
  "v0156-approval-exec-2opt",
  "v0156-approval-patch",
  "terminal-input",
])(
  "makes only the actual printed options tappable in %s without changing their text",
  (name) => {
    const { text, dialog } = sample(name);
    const choices = terminalChoices("codex", dialog, text)!;
    expect(choices.allow).toBe(dialog.options[0]);
    expect(choices.deny).toBe(dialog.options[1]);
    expect(choices).not.toHaveProperty("review");
    expect(terminalChoices("codex", null, text)).toBeNull();
    expect(terminalChoices("codex", dialog, text + "\nDone")).toBeNull();
    expect(
      terminalChoices("codex", { ...dialog, subject: "changed" }, text),
    ).toBeNull();
    const blocks = terminalBlocks(
      text,
      28,
      true,
      true,
      true,
      choices.promptRows,
      choices.numbers,
    );
    const targets = blocks.flatMap((b) =>
      b.kind === "text" && b.option ? [b] : [],
    );
    expect(targets.map((b) => plainScreen(b.segments))).toEqual(
      choices.numbers.map((o) => o.source.join("\n")),
    );
    expect(targets[0]?.band).toBe("prompt");
    expect(targets.slice(1).every((b) => !b.band)).toBe(true);
    expect(targets.map((b) => b.option?.digit)).toEqual(
      Array.from({ length: dialog.middleRows.length + 2 }, (_, i) =>
        String(i + 1),
      ),
    );
    const start = blocks.findIndex((b) => b.kind === "text" && b.promptStart);
    expect(start).toBeGreaterThan(0);
    const actual = blocks
      .slice(start)
      .map((b) => {
        if (b.kind !== "text" || !b.literal)
          throw new Error("Unexpected prompt transformation");
        return plainScreen(b.segments);
      })
      .join("\n");
    const original = plainScreen(text)
      .trimEnd()
      .split("\n")
      .slice(-choices.promptRows!)
      .map((s) => s.trimEnd())
      .join("\n");
    expect(actual).toBe(original);
    expect(actual.trimStart().startsWith(dialog.question)).toBe(true);
    if (name.endsWith("patch")) {
      const raw = terminalBlocks(
        text,
        null,
        false,
        true,
        true,
        choices.promptRows,
        choices.numbers,
      );
      expect(raw.filter((b) => b.kind === "text" && b.option)).toHaveLength(
        choices.numbers.length,
      );
      for (const [list, hasBg] of [
        [blocks, false],
        [raw, true],
      ] as const) {
        const first = list.find((b) => b.kind === "text" && b.promptStart);
        expect(
          first?.kind === "text" && first.segments.some((s) => !!s.bg),
        ).toBe(hasBg);
      }
    }
  },
);

it("keeps literal commands, duplicate old prompts and changed frames inert", () => {
  const { screen, dialog } = command("printf '1. Yes, proceed (y)'", true);
  const original = terminalChoices("codex", dialog, screen)!;
  const hits = (text: string, active = true) =>
    terminalBlocks(
      text,
      24,
      true,
      true,
      true,
      active ? original.promptRows : undefined,
      active ? original.numbers : undefined,
    ).flatMap((b) => (b.kind === "text" && b.option ? [b.option.digit] : []));
  expect(hits(screen + "\n" + screen)).toEqual(["1", "2", "3"]);
  expect(hits(screen, false)).toEqual([]);
  expect(hits(screen.replace("2. Yes, and", "2. No, and"))).toEqual([]);
  expect(hits(screen + "\nnew output")).toEqual([]);
});

it("keeps earlier messages readable without folding or auto-loading content inside a command", () => {
  const { screen, dialog } = command(
    "cat <<'END'\n  › keep this text\n  /tmp/example.png\n  END",
    true,
  );
  const choices = terminalChoices("codex", dialog, screen)!;
  expect([choices.allow.id, choices.deny.id]).toEqual(["permit", "decline"]);
  expect(choices.numbers.map((o) => o.digit)).toEqual(["1", "2", "3"]);
  const blocks = terminalBlocks(
    screen,
    32,
    true,
    true,
    true,
    choices.promptRows,
  );
  expect(blocks[0]).toMatchObject({ kind: "text", band: "prompt" });
  expect(blocks[0]).not.toHaveProperty("literal");
  const start = blocks.findIndex((b) => b.kind === "text" && b.promptStart);
  expect(start).toBeGreaterThan(0);
  expect(blocks.slice(start).every((b) => b.kind === "text" && b.literal)).toBe(
    true,
  );
  expect(
    blocks.some(
      (b) =>
        b.kind === "text" &&
        b.literal &&
        plainScreen(b.segments).includes("› keep this text"),
    ),
  ).toBe(true);
});

it("presents the same command and one-shot answers with two or three choices", () => {
  const code = "python3 tools/report.py";
  const choices = [false, true].map((remember) => {
    const { dialog, screen, previous } = command(code, remember);
    const result = codexApproval("codex", dialog, screen)!;
    const { review } = result;
    expect(review).toMatchObject({
      title: "执行命令",
      environment: "Environment: local",
      reason: "比较两个版本的资源大小，输出报告。",
      code,
      clipped: false,
      input: null,
    });
    expect(review.tools?.count).toBe(2);
    expect(review.before + "\n" + review.tools?.text).toBe(previous);
    expect(review.before).not.toContain("Running");
    expect(review.code).not.toContain("Yes, proceed");
    expect(result.rules).toHaveLength(Number(remember));
    if (remember)
      expect(result.rules[0]).toMatchObject({ supported: true, id: "2" });
    return [result.allow.id, result.deny.id, review];
  });
  expect(choices[0]).toEqual(choices[1]);
  expect(choices[0]?.slice(0, 2)).toEqual(["permit", "decline"]);
});

it("preserves shell escapes, inner labels and the upstream clipping marker", () => {
  const code = [
    "cat <<'END'",
    "  Reason: keep this line",
    "    $ printf '%s\\n' 'line one'",
    "  Environment: elsewhere",
    "  END",
  ].join("\n");
  for (const suffix of ["", "\n  [… 94 lines] ^a view all"]) {
    const { dialog, screen } = command(code + suffix);
    const result = codexApproval("codex", dialog, screen)!;
    expect(result.review.clipped).toBe(Boolean(suffix));
    expect(result.review.code).toBe(code + suffix);
    expect(result.review.environment).toBe("Environment: local");
    expect(
      codexApproval("codex", dialog, screen.replace("line one", "other")),
    ).toBeNull();
  }
});

it("does not fold an intervening explanation or discard unfamiliar metadata", () => {
  const { screen } = command("ls assets");
  const changed = screen
    .replace("  Would you", "• 这次会覆盖以前的报告。\n  Would you")
    .replace("  Reason:", "  Target: staging\n  Reason:");
  const parsed = readDialog("codex", changed)!;
  const { review } = codexApproval(
    "codex",
    { ...parsed, id: "prompt" },
    changed,
  )!;
  expect(review.tools).toBeUndefined();
  expect(review.before).toContain("• 这次会覆盖以前的报告。");
  expect(review.reason).toContain("Target: staging");
  expect(review.reason).toContain("Reason:");
});
