import { expect, it } from "vitest";
import { parseAnsi } from "../vendor/collie/ansi.ts";
import { fileReferences } from "../herdr/files.ts";
import { readSessionStatus } from "./sessionStatus.ts";
import { readInteractionMenu } from "../herdr/interactionMenu.ts";
import {
  messageText,
  terminalLines,
  terminalBlocks,
  scaledFont,
} from "./terminalText.ts";
import { optionColumns, tableColumnWidths } from "./terminalStructure.ts";

it("indents wrapped options after their own cursor without trimming the printed scope", () => {
  const raw =
    "\x1b[1m ❯ 2. Yes, and always allow \x1b[0m~/assets\n      /sample/from this project\n    keep this indent";
  const parts = optionColumns(parseAnsi(raw))!;
  expect(parts.prefix.map((s) => s.text).join("")).toBe(" ❯ 2. ");
  expect(parts.body.map((s) => s.text).join("")).toBe(
    "Yes, and always allow ~/assets\n/sample/from this project\n    keep this indent",
  );
  expect(parts.prefix[0]?.bold).toBe(true);
  expect(parts.body[0]?.bold).toBe(true);
  expect(optionColumns(parseAnsi("  $ git status"))).toBeUndefined();
});

it("keeps the final key hint beside its word without changing raw text or inline colours", () => {
  const raw = parseAnsi("  3. No, do it differently (\x1b[1mesc\x1b[0m)");
  const before = raw.map((s) => s.text).join("");
  const parts = optionColumns(raw)!;
  expect(parts.body.map((s) => s.text).join("")).toBe(
    "No, do it differently\u00a0(esc)",
  );
  expect(parts.body.find((s) => s.text === "esc")?.bold).toBe(true);
  expect(raw.map((s) => s.text).join("")).toBe(before);
  const path = optionColumns(parseAnsi("  2. Allow /project (a)/sources"))!;
  expect(path.body.map((s) => s.text).join("")).toBe(
    "Allow /project (a)/sources",
  );
});

const terminalParagraphs = (text: string, columns: number | null) =>
  terminalBlocks(text, columns).map((block) => {
    if (block.kind !== "text") throw new Error("Expected plain paragraphs");
    return block;
  });

const plain = (text: string, columns: number | null) =>
  terminalLines(text, columns)
    .map((l) => l.segments.map((s) => s.text).join(""))
    .join("\n");
it("removes screen padding while retaining indentation, text and ANSI paint", () => {
  const text = "  \x1b[32m中文 output\x1b[0m   \n\n   \n";
  expect(plain(text, 30)).toBe("  中文 output");
  expect(
    terminalLines(text, 30)[0]?.segments.some((s) => s.fg !== undefined),
  ).toBe(true);
  expect(plain(text, null)).toBe("  中文 output   ");
});
it("shortens only decorative borders and preserves long commands for native wrapping", () => {
  expect(plain("╭" + "─".repeat(130) + "╮", 32)).toHaveLength(32);
  const command = "    echo " + "long_argument_".repeat(20);
  expect(plain(command, 32)).toBe(command);
  expect(plain("hello\n\nworld", 32)).toBe("hello\n\nworld");
});

it("batches native paragraphs while preserving line breaks, prompt colours and long content", () => {
  const text = [
    "❯ 检查部署",
    "\x1b[31m❯ red\x1b[0m",
    ...Array.from({ length: 1000 }, (_, i) => String(i)),
  ].join("\n");
  const paragraphs = terminalParagraphs(text, 42);
  expect(
    paragraphs.map((r) => r.segments.map((s) => s.text).join("")).join("\n"),
  ).toEqual(text.replaceAll(/\x1b\[[0-9]+m/g, ""));
  expect(paragraphs[0]?.segments[0]?.fg).toBe("var(--ansi-6)");
  expect(paragraphs[1]?.segments.find((s) => s.text.includes("red"))?.fg).toBe(
    "var(--ansi-1)",
  );
  expect(paragraphs[2]?.segments).toHaveLength(1);
  expect(paragraphs.length).toBe(22);
});
it("bounds pinch sizes to the same range as the menu", () => {
  expect([0.2, 1, 1.25, 4].map((scale) => scaledFont(13, scale))).toEqual([
    10, 13, 16, 22,
  ]);
});

it("highlights unstyled Herdr text without losing content or spacing in either layout", () => {
  const sample = [
    "› 检查这个仓库",
    "• Explored",
    "  └ Read src/ui/TerminalOutput.tsx:45",
    "  $ pnpm test --watch",
    "✓ 测试通过",
    "Warning: slower than usual",
    "Error: no match",
    "⏺ 执行 `git status` 检查 **结果**",
  ].join("\n");
  for (const columns of [35, null]) {
    const paragraphs = terminalBlocks(sample, columns).map((block) => {
      if (block.kind !== "text" && block.kind !== "card")
        throw new Error("Unexpected block");
      return { ...block, band: block.kind === "text" ? block.band : undefined };
    });
    expect(
      paragraphs.map((p) => p.segments.map((s) => s.text).join("")).join("\n"),
    ).toBe(sample);
    expect(paragraphs[0]?.band).toBe("prompt");
    const runs = paragraphs.flatMap((p) => p.segments);
    const color = (token: string) =>
      runs.find((s) => s.text.includes(token))?.fg;
    expect(runs.find((s) => s.text.includes("检查这个仓库"))?.bold).toBe(true);
    expect(color("Explored")).toBe("var(--ansi-4)");
    expect(color("Read")).toBe("var(--ansi-4)");
    expect(color("src/ui/TerminalOutput.tsx:45")).toBe("var(--ansi-6)");
    expect(color("pnpm")).toBe("var(--ansi-3)");
    expect(color("--watch")).toBe("var(--ansi-5)");
    expect(color("✓")).toBe("var(--ansi-2)");
    expect(color("Warning:")).toBe("var(--ansi-3)");
    expect(color("Error:")).toBe("var(--ansi-1)");
    expect(color("`git status`")).toBe("var(--ansi-6)");
    expect(color("**结果**")).toBe("var(--ansi-3)");
  }
});

it("does not paint list bullets as deleted lines and handles unified and numbered diffs", () => {
  const bands = (s: string) => terminalParagraphs(s, 40).map((p) => p.band);
  expect(bands("- item A\n- item B")).toEqual([undefined]);
  expect(bands("  - a\n  - b\n  + c")).toEqual(["removed", "added"]);
  expect(bands("@@ -2 +2 @@\n-old\n+new")).toEqual([
    undefined,
    "removed",
    "added",
  ]);
  expect(bands("   12 +const a = 42")).toEqual(["added"]);
});

it("leaves explicit ANSI foreground, background, emphasis and inverse untouched", () => {
  const rows = terminalParagraphs(
    "\x1b[34;43;1mError: detail\x1b[0m\n\x1b[7m❯ selected\x1b[0m",
    40,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]?.band).toBeUndefined();
  expect(rows[0]?.segments[0]).toMatchObject({
    fg: "var(--ansi-4)",
    bg: "var(--ansi-3)",
    bold: true,
  });
  expect(rows[0]?.segments.at(-1)?.inverse).toBe(true);
});

const table = [
  "  ┌─────────┬────────────────────────────────┐",
  "  │ 项目    │              状态              │",
  "  ├─────────┼────────────────────────────────┤",
  "  │ service │ \x1b[32m发布成功\x1b[0m，已完成 12 项检查     │",
  "  ├─────────┼────────────────────────────────┤",
  "  │ 组件    │                                │",
  "  └─────────┴────────────────────────────────┘",
].join("\r\n");

it("keeps a wide box table intact before wrapping and isolates surrounding prose", () => {
  const blocks = terminalBlocks("before\n" + table + "\nafter", 24);
  expect(blocks.map((b) => b.kind)).toEqual(["text", "table", "text"]);
  const block = blocks[1]!;
  if (block.kind !== "table") throw new Error("missing table");
  expect(block.header).toBe(true);
  expect(
    block.rows.map((row) =>
      row.map((cell) => cell.map((s) => s.text).join("")),
    ),
  ).toEqual([
    ["项目", "状态"],
    ["service", "发布成功，已完成 12 项检查"],
    ["组件", ""],
  ]);
  expect(block.rows[1]![1]![0]).toMatchObject({
    fg: "var(--ansi-2)",
    text: "发布成功",
  });
  expect(block.widths).toEqual([7, 26]);
});

it("recognises a Markdown pipe table only with a divider and consistent columns", () => {
  const pipe = "| OS | 结果 |\n| :--- | ---: |\n| Linux | 通过 |";
  expect(terminalBlocks(pipe, 30)).toMatchObject([
    { kind: "table", header: true, widths: [5, 4] },
  ]);
  for (const sample of [
    pipe.replace(":---", "test"),
    pipe + "\n| extra |",
    table.split("\r\n").slice(0, -1).join("\n"),
    "│ one │ two │\n│ a │ b │",
  ]) {
    expect(terminalBlocks(sample, 30).map((b) => b.kind)).toEqual(["text"]);
  }
});

it("renders one divider for each long rule and retains ANSI labels at either end", () => {
  const rule = "─".repeat(144);
  const blocks = terminalBlocks(
    [
      rule + " \x1b[36mtop\x1b[0m ─   ",
      "❯",
      rule,
      "── 当前会话 " + rule,
      "-".repeat(120),
      "git diff --stat",
      "--- a/test.ts",
    ].join("\n"),
    28,
  );
  expect(blocks).toMatchObject([
    {
      kind: "rule",
      left: 144,
      right: 1,
      label: [{ text: "top", fg: "var(--ansi-6)" }],
    },
    { kind: "text", segments: [{ text: "❯" }] },
    { kind: "rule", label: [] },
    { kind: "rule", left: 2, right: 144, label: [{ text: "当前会话" }] },
    { kind: "rule", label: [] },
    { kind: "text" },
  ]);
});

it("does not reformat rules or tables when reading the original terminal layout", () => {
  const text = table + "\r\n" + "─".repeat(144) + " top ─";
  const blocks = terminalBlocks(text, null);
  expect(blocks).toHaveLength(1);
  expect(blocks[0]?.kind).toBe("text");
  expect(
    terminalParagraphs(text, null)[0]!
      .segments.map((s) => s.text)
      .join(""),
  ).toBe(plain(text, null));
});

it("gives long descriptions the spare width and keeps wide tables readable", () => {
  const [name, description] = tableColumnWidths([8, 72], 350, 8);
  expect(name).toBeGreaterThanOrEqual(8 * 8);
  expect(description).toBeGreaterThan(250);
  expect(name! + description!).toBeCloseTo(350);
  const wide = tableColumnWidths([12, 12, 12, 12], 350, 12);
  expect(wide.every((width) => width >= 120)).toBe(true);
  expect(wide.reduce((a, b) => a + b, 0)).toBeGreaterThan(350);
});

it("shares ANSI runs across rendering, file detection, status and menu recognition", () => {
  const text =
    "\x1b[32m./result.png\x1b[0m\r\nold\rChoose mode\n› 1. Read\n  2. Edit\n↑/↓ to navigate · Enter to confirm · Esc to cancel";
  const runs = parseAnsi(text);
  expect(terminalBlocks(runs, 32)).toEqual(terminalBlocks(text, 32));
  expect(fileReferences(runs)).toEqual(["result.png"]);
  expect(readInteractionMenu("codex", runs)?.kind).toBe("select");
  expect(
    readSessionStatus("codex", parseAnsi("\x1b[32mModel: o3 (high)\x1b[0m")),
  ).toEqual({ model: "o3", effort: "high" });
  expect(runs).toEqual(parseAnsi(text));
});

it("places each image after its last mention, above later output and the live prompt", () => {
  const text = [
    "first ./before.png",
    "replaced it",
    "see ./before.png",
    "then `/work/新 图片.jpg`",
    "summary",
    "❯ next",
  ].join("\n");
  const blocks = terminalBlocks(text, 32, true);
  expect(
    blocks.map((b) =>
      b.kind === "image"
        ? [b.path, b.preview]
        : b.kind === "text"
          ? b.segments.map((s) => s.text).join("")
          : b.kind,
    ),
  ).toEqual([
    "first ./before.png\nreplaced it\nsee ./before.png",
    ["before.png", false],
    "then `/work/新 图片.jpg`",
    ["/work/新 图片.jpg", true],
    "summary",
    "❯ next",
  ]);
  expect(terminalBlocks(text, null, true).some((b) => b.kind === "image")).toBe(
    false,
  );
  expect(terminalBlocks(text, 32).some((b) => b.kind === "image")).toBe(false);
});

it("keeps images out of code blocks and does not fetch web URLs or reattach old images", () => {
  const text = [
    "old.png",
    "one.png",
    "two.webp",
    "three.gif",
    "```sh",
    "open four.png",
    "```",
    "https://example.com/remote.png",
    "done",
  ].join("\n");
  const blocks = terminalBlocks(text, 30, true);
  expect(blocks.filter((b) => b.kind === "image").map((b) => b.path)).toEqual([
    "one.png",
    "two.webp",
    "three.gif",
    "four.png",
  ]);
  expect(blocks.slice(-3)).toMatchObject([
    { kind: "card", copy: "open four.png" },
    { kind: "image", path: "four.png", preview: true },
    { kind: "text" },
  ]);
});

it("only bubbles clear individual conversation turns", () => {
  for (const prefix of ["› ", "❯ "])
    expect(messageText(parseAnsi(prefix + "看看最近的改动"))).toBe(
      "看看最近的改动",
    );
  for (const line of [
    "> quoted",
    "› 1. Yes",
    "❯ 2) test",
    "› pick\n› pick",
    "$ echo hi",
  ])
    expect(messageText(parseAnsi(line))).toBeNull();
});

it("keeps the wrapped clause of a Claude turn inside the same bubble without changing raw or approval rows", () => {
  const text = "❯ Run this command in the project,\n  nothing else.";
  const blocks = terminalBlocks(text, 32, false, false, true);
  expect(blocks).toHaveLength(1);
  const first = blocks[0]!;
  expect(first).toMatchObject({ kind: "text", band: "prompt" });
  if (first.kind === "text")
    expect(messageText(first.segments)).toBe(
      "Run this command in the project, nothing else.",
    );
  expect(terminalBlocks(text, null, false, false, true)).toHaveLength(2);
  expect(terminalBlocks(text, 32, false, true, true)).toHaveLength(2);
  expect(
    terminalBlocks("❯ 1. Yes,\n  and remember", 32, false, false, true),
  ).toHaveLength(2);
  expect(
    terminalBlocks("❯ Look,\n  ⎿ output", 32, false, false, true),
  ).toHaveLength(2);
  const painted = "\x1b[48;2;55;55;55m❯ 继续检查\x1b[0m";
  expect(terminalBlocks(painted, 32, false, false, true)[0]).toMatchObject({
    band: "prompt",
  });
  expect(terminalBlocks(painted, null)[0]).not.toHaveProperty("band", "prompt");
});

it("keeps every row of a permission request even when it contains a long diff", () => {
  const text = [
    "Would you like to make the following edits?",
    "Reason: keep every line visible",
    "```diff",
    ...Array.from({ length: 75 }, (_, i) => "+ add value " + i),
    "```",
    "Destination: /project/test.ts",
    "› 1. Yes, proceed (y)",
    "  2. Yes, and don't ask again for these files (a)",
    "  3. No, and tell Codex what to do differently (esc)",
  ].join("\n");
  const blocks = terminalBlocks(text, 24, false, true);
  const output = blocks
    .map((block) => {
      if (block.kind !== "text") throw new Error("Expected complete text");
      return block.segments.map((s) => s.text).join("");
    })
    .join("\n");
  expect(output).toBe(text);
});

it("compacts only redundant blank lines in conversations, never permissions or the terminal mirror", () => {
  const raw = "Working…\n\n\n\nStill working";
  const content = (width: number | null, permission: boolean, chat: boolean) =>
    terminalBlocks(raw, width, false, permission, chat)
      .map((b) =>
        b.kind === "text" ? b.segments.map((r) => r.text).join("") : "",
      )
      .join("\n");
  expect(content(36, false, true)).toBe("Working…\n\nStill working");
  expect(content(36, true, true)).toBe(raw);
  expect(content(36, false, false)).toBe(raw);
  expect(content(null, false, true)).toBe(raw);
  expect(
    terminalBlocks("~~~sh\na\n\n\nb\n~~~", 36, false, false, true)[0],
  ).toMatchObject({ copy: "a\n\n\nb" });
});

it("uses native margins around tools without merging separate prompts", () => {
  const blocks = terminalBlocks(
    "› first\n\n› second\n\nBefore\n\n• Ran ls\n  └ files\n\nAfter",
    34,
    false,
    false,
    true,
  );
  expect(
    blocks.map((b) =>
      b.kind === "text" ? b.segments.map((s) => s.text).join("") : b.kind,
    ),
  ).toEqual(["› first", "› second", "Before", "card", "After"]);
});
