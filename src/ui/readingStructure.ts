import type { AnsiSegment } from "../vendor/collie/ansi.ts";
import type { StyledLine } from "../vendor/collie/blocks.ts";

export interface ReadingCard {
  kind: "card";
  category: "code" | "tool" | "diff";
  title: string;
  segments: AnsiSegment[];
  copy: string;
  lines: number;
  end: number;
}

export const previewLines = 8;

// Input already carries terminal colours and syntax highlighting. The card
// builder inserts a standalone newline segment between each pair of rows.
export function cardSegments(card: ReadingCard, expanded: boolean) {
  if (expanded || card.lines <= previewLines) return card.segments;
  let lines = 0;
  const end = card.segments.findIndex(
    (segment) => segment.text === "\n" && ++lines === previewLines,
  );
  return end < 0 ? card.segments : card.segments.slice(0, end);
}

function card(
  category: ReadingCard["category"],
  title: string,
  lines: StyledLine[],
  values: string[],
  start: number,
  end: number,
): ReadingCard {
  return {
    kind: "card",
    category,
    title,
    segments: lines
      .slice(start, end)
      .flatMap((line, i) => [
        ...(i ? [{ text: "\n", style: {}, muted: false }] : []),
        ...line.segments,
      ]),
    copy: values.slice(start, end).join("\n"),
    lines: end - start,
    end,
  };
}
const toolTitle =
  /^(?:[•●] (?:Ran\b.+|Explored|Running\b.+)|[⏺●] (?:Bash|Read|Write|Edit|Update|Search|Grep|Glob|Fetch|WebFetch|WebSearch)\(.+\))$/u;
const toolBody = /^\s{2,}[└│⎿]/u;
const diffLine = /^(?:diff --git |index |--- |\+\+\+ |@@ |[ +\\-])/;

// Recognition is deliberately local. Incomplete fences and isolated tool-like
// prose stay ordinary terminal text; the unmodified view is always available.
export function readCard(
  lines: StyledLine[],
  values: string[],
  start: number,
): ReadingCard | undefined {
  const first = values[start]!;
  const fence = /^ {0,3}(`{3,}|~{3,})([\w.+-]*)\s*$/.exec(first);
  if (fence) {
    const close = new RegExp(
      `^ {0,3}${fence[1]![0]}{${fence[1]!.length},}\\s*$`,
    );
    let end = start + 1;
    while (end < values.length && !close.test(values[end]!)) end++;
    if (end === values.length || end === start + 1) return;
    const block = card(
      fence[2] === "diff" || fence[2] === "patch" ? "diff" : "code",
      fence[2] || "代码",
      lines,
      values,
      start + 1,
      end,
    );
    return { ...block, end: end + 1 };
  }
  if (toolTitle.test(first.trim()) && toolBody.test(values[start + 1] ?? "")) {
    let end = start + 2;
    while (end < values.length && /^\s{2,}\S/.test(values[end]!)) end++;
    // Keep the full command/title inside the body too, including on Copy.
    return card("tool", "工具输出", lines, values, start, end);
  }
  if (/^diff --git a\/.+ b\/.+/.test(first)) {
    let end = start + 1;
    while (
      end < values.length &&
      !values[end]!.startsWith("diff --git ") &&
      diffLine.test(values[end]!)
    )
      end++;
    const body = values.slice(start + 1, end);
    if (
      !body.some((l) => /^@@ /.test(l)) ||
      !body.some((l) => /^\+\+\+ /.test(l))
    )
      return;
    return card("diff", "文件变更", lines, values, start, end);
  }
}
