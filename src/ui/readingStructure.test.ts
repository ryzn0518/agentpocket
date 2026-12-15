import { expect, it } from "vitest";
import { cardSegments } from "./readingStructure.ts";
import { terminalBlocks } from "./terminalText.ts";

it("separates complete fenced code, preserving literal text, ANSI, and adjacent prose", () => {
  const text =
    'Before\n```ts\nconst a = "中文";\n\x1b[32m// retain colour\x1b[0m\n```\nAfter';
  const blocks = terminalBlocks(text, 28);
  expect(blocks.map((b) => b.kind)).toEqual(["text", "card", "text"]);
  expect(blocks[1]).toMatchObject({
    category: "code",
    title: "ts",
    copy: 'const a = "中文";\n// retain colour',
    lines: 2,
  });
  if (blocks[1]?.kind !== "card") throw new Error("missing card");
  expect(blocks[1].segments.some((s) => s.fg)).toBe(true);
  expect(terminalBlocks("~~~~diff\n-old\n+new\n~~~~", 25)[0]).toMatchObject({
    category: "diff",
    copy: "-old\n+new",
  });
});

it("keeps incomplete, empty and mismatched fences as readable terminal text", () => {
  for (const sample of [
    "```ts\nconst a = 1",
    "```\n```",
    "````ts\na\n```",
    "before ```ts\na\n```",
    "```ts\na\n~~~",
  ]) {
    expect(terminalBlocks(sample, 30).every((b) => b.kind === "text")).toBe(
      true,
    );
  }
});

it("groups recognised tool headers only with a real tree continuation and keeps command text for copying", () => {
  const command = "• Ran pnpm test";
  const tool = `${command}\n  │ first line\n  └ all passed`;
  const blocks = terminalBlocks(
    `› run checks\n${tool}\n\n• Here is my answer`,
    30,
  );
  expect(blocks.map((b) => b.kind)).toEqual(["text", "card", "text"]);
  expect(blocks[1]).toMatchObject({ category: "tool", copy: tool, lines: 3 });
  expect(
    terminalBlocks("⏺ Bash(git status)\n  ⎿ branch main", 30)[0],
  ).toMatchObject({ category: "tool" });
  expect(
    terminalBlocks("• Ran example\nordinary prose", 30).every(
      (b) => b.kind === "text",
    ),
  ).toBe(true);
  expect(
    terminalBlocks("• My answer\n  └ detail", 30).every(
      (b) => b.kind === "text",
    ),
  ).toBe(true);
});

it("isolates unified file changes from each other and surrounding output", () => {
  const diff =
    "diff --git a/test.ts b/test.ts\nindex 123..456 100644\n--- a/test.ts\n+++ b/test.ts\n@@ -1 +1 @@\n-old\n+new\n\\ No newline at end of file";
  const blocks = terminalBlocks(`Before\n${diff}\n${diff}\nAfter`, 28);
  expect(blocks.map((b) => b.kind)).toEqual(["text", "card", "card", "text"]);
  expect(blocks[1]).toMatchObject({ category: "diff", copy: diff });
  expect(terminalBlocks("diff --git a/a b/a\nindex 12..34", 28)[0]?.kind).toBe(
    "text",
  );
});

it("always retains original layout as plain terminal blocks with all fences and tool markers", () => {
  const sample = "```sh\necho hello\n```\n• Ran echo hello\n  └ hello";
  const blocks = terminalBlocks(sample, null);
  expect(blocks.every((b) => b.kind === "text")).toBe(true);
  expect(
    blocks
      .map((b) =>
        b.kind === "text" ? b.segments.map((s) => s.text).join("") : "",
      )
      .join("\n"),
  ).toBe(sample);
});

it("bounds collapsed native text without dropping the copy buffer or expanded lines", () => {
  const lines = Array.from({ length: 1000 }, (_, i) =>
    i === 1 ? "" : "line " + i,
  );
  const [card] = terminalBlocks("~~~ts\n" + lines.join("\n") + "\n~~~", 32);
  if (card?.kind !== "card") throw new Error("missing card");
  const preview = cardSegments(card, false);
  expect(preview.map((s) => s.text).join("")).toBe(
    lines.slice(0, 8).join("\n"),
  );
  expect(card.copy).toBe(lines.join("\n"));
  expect(cardSegments(card, true)).toBe(card.segments);
});
