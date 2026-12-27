import { highlightRows } from "./terminalHighlight.ts";
import type { TerminalBand } from "../appearance.ts";
import { screenRuns, type Screen } from "../herdr/screen.ts";
import type { TerminalOption } from "../herdr/terminalChoices.ts";
import type { AnsiSegment } from "../vendor/collie/ansi.ts";
import { splitLines, lineText } from "../vendor/collie/blocks.ts";
import { readRule, readTable } from "./terminalStructure.ts";
import { fileReferences } from "../herdr/files.ts";
import { isImagePath } from "../herdr/images.ts";
import { readCard } from "./readingStructure.ts";

const frame = /^\s*([╭┌└╰├┏┗┣╔╚╠])([─━═])\2+([╮┐┘╯┤┓┛┫╗╝╣])$/u;
export function terminalLines(text: Screen, columns: number | null) {
  const lines = splitLines(screenRuns(text));
  while (lines.length && !lineText(lines.at(-1)!).trim()) lines.pop();
  if (columns === null) return lines;
  return lines.map((line) => {
    const segments: AnsiSegment[] = [...line.segments];
    while (segments.length && !segments.at(-1)!.text.trimEnd()) segments.pop();
    if (segments.length) {
      const last = segments.at(-1)!;
      segments[segments.length - 1] = { ...last, text: last.text.trimEnd() };
    }
    const value = segments.map((s) => s.text).join("");
    const match = value.length > columns && frame.exec(value);
    if (match) {
      return {
        segments: [
          {
            ...segments.find((s) => s.text.trim())!,
            text:
              match[1]! +
              match[2]!.repeat(Math.max(1, columns - 2)) +
              match[3]!,
          },
        ],
      };
    }
    return { segments };
  });
}

type TerminalBlock =
  | { kind: "image"; path: string; preview: boolean }
  | {
      kind: "text";
      segments: AnsiSegment[];
      band?: TerminalBand;
      literal?: boolean;
      promptStart?: boolean;
      option?: TerminalOption;
      separator?: boolean;
    }
  | NonNullable<ReturnType<typeof readRule>>
  | NonNullable<ReturnType<typeof readTable>>
  | NonNullable<ReturnType<typeof readCard>>;

// Keep selectable native paragraphs bounded even for very wide 1,000-line
// captures. Plain text needs no individual React view per row or newline.
export function terminalBlocks(
  text: Screen,
  columns: number | null,
  showImages = false,
  literal = false,
  compact = false,
  promptRows?: number,
  options?: readonly TerminalOption[],
) {
  const lines = terminalLines(text, columns);
  const start = lines.length - (promptRows ?? 0);
  // Preserve the layout of earlier turns while a request is waiting.
  // End every card, table and image scan before the verified prompt.
  if (
    literal &&
    compact &&
    columns !== null &&
    start > 0 &&
    start < lines.length
  )
    return [
      ...groupRows(lines.slice(0, start), columns, showImages, false, true),
      ...groupRows(
        lines.slice(start),
        columns,
        false,
        true,
        false,
        promptRows,
        options,
      ),
    ];
  return groupRows(
    lines,
    columns,
    showImages && !literal,
    literal,
    compact,
    promptRows,
    options,
  );
}

function groupRows(
  lines: ReturnType<typeof terminalLines>,
  columns: number | null,
  showImages: boolean,
  literal: boolean,
  compact: boolean,
  promptRows?: number,
  options?: readonly TerminalOption[],
) {
  const blocks: TerminalBlock[] = [];
  let paragraph: AnsiSegment[] = [];
  const append = (segment: AnsiSegment) => {
    const last = paragraph.at(-1);
    if (
      last &&
      last.fg === segment.fg &&
      last.bg === segment.bg &&
      Boolean(last.bold) === Boolean(segment.bold) &&
      Boolean(last.italic) === Boolean(segment.italic) &&
      Boolean(last.dim) === Boolean(segment.dim) &&
      Boolean(last.underline) === Boolean(segment.underline) &&
      Boolean(last.strike) === Boolean(segment.strike) &&
      Boolean(last.inverse) === Boolean(segment.inverse) &&
      last.muted === segment.muted
    ) {
      last.text += segment.text;
    } else paragraph.push({ ...segment });
  };
  const values = lines.map(lineText);
  const rows = highlightRows(lines, values);
  if (compact && !literal && columns !== null) {
    // Claude can paint the entire user turn or wrap its final clause
    // under the prompt marker. This affects conversation layout only.
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (!/^[❯›] (?!\d+[.)]\s)\S/u.test(values[i]!)) continue;
      const bg = row.segments[0]?.bg;
      if (bg && row.segments.every((s) => !s.text.trim() || s.bg === bg))
        row.band = "prompt";
      if (
        row.band === "prompt" &&
        /[,，]$/u.test(values[i]!) &&
        /^  [\p{Ll}\p{Script=Han}]/u.test(values[i + 1] ?? "") &&
        !values[i + 2]?.trim() &&
        !rows[i + 1]?.band
      ) {
        rows[i + 1]!.band = "prompt";
      }
    }
  }
  const promptStart = literal && promptRows ? lines.length - promptRows : -1;
  // Never search the transcript for strings resembling choices. Only the
  // exact ranges from the verified live prompt can receive a touch.
  const liveOptions = new Map<number, TerminalOption>();
  if (promptStart >= 0 && options) {
    for (const option of options) {
      const at = rows.length - option.fromEnd;
      if (
        at <= promptStart ||
        !option.source.length ||
        option.source.some((s, j) => values[at + j]?.trimEnd() !== s)
      ) {
        liveOptions.clear();
        break;
      }
      liveOptions.set(at, option);
    }
  }
  if (columns !== null && promptStart >= 0) {
    // Emphasize the original heading and leave the terminal's own key
    // help readable below the options. Never restyle a historical prompt.
    if (liveOptions.size) {
      const heading = rows[promptStart]!;
      const footer = rows.at(-1)!;
      heading.segments = heading.segments.map((s) => ({ ...s, bold: true }));
      footer.segments = footer.segments.map((s) => ({ ...s, dim: true }));
    }
    // A terminal-wide ANSI fill behind a prompt becomes a ragged stripe
    // behind each word on iOS. In reading mode only, let the phone paint
    // uniform rows and the selected choice. Keep inline colours and diffs.
    const panel = rows[promptStart]?.segments[0]?.bg;
    if (panel) {
      for (let i = promptStart; i < rows.length; i++) {
        const row = rows[i]!;
        const bg = row.segments[0]?.bg;
        if (!bg || row.segments.some((s) => s.inverse || s.bg !== bg)) continue;
        const selected = /^\s*[›❯]\s+\d+\.\s/u.test(values[i]!);
        if (bg !== panel && !selected) continue;
        row.segments = row.segments.map((s) => ({ ...s, bg: undefined }));
        if (selected) row.band = "prompt";
      }
    }
  }
  // Anchor each picture to its last mention, never to the live prompt.
  // Scan backwards so prepending history cannot displace a newer preview.
  const pictures: { row: number; path: string }[] = [];
  if (showImages && columns !== null) {
    for (let i = lines.length - 1; i >= 0 && pictures.length < 4; i--) {
      if (!/\.(png|jpe?g|webp|gif)\b/i.test(values[i]!)) continue;
      for (const path of fileReferences(lines[i]!.segments).reverse()) {
        if (!isImagePath(path) || pictures.some((p) => p.path === path))
          continue;
        pictures.push({ row: i, path });
        if (pictures.length === 4) break;
      }
    }
  }
  function insertPictures(through: number) {
    while (pictures.length && pictures.at(-1)!.row <= through) {
      const { path } = pictures.pop()!;
      blocks.push({ kind: "image", path, preview: pictures.length === 0 });
    }
  }
  let count = 0;
  let blank = false;
  for (let i = 0; i < rows.length; i++) {
    const option = liveOptions.get(i);
    if (option) {
      // Keep the source text and ANSI runs, including the TUI's own cursor,
      // key hints and wrapped lines. One logical row is one touch target.
      paragraph = [];
      const selected = /^\s*[›❯]\s/u.test(values[i]!);
      blocks.push({
        kind: "text",
        segments: paragraph,
        literal: true,
        option,
        band: selected ? "prompt" : undefined,
      });
      for (let j = 0; j < option.source.length; j++) {
        if (j) append({ text: "\n", style: {}, muted: false });
        for (const segment of rows[i + j]!.segments) append(segment);
      }
      i += option.source.length - 1;
      count = 0;
      continue;
    }
    // Claude draws screen-wide Unicode separators around the command.
    // In reading mode render each as one line. Keep ASCII, diffs and
    // labelled lines verbatim, and leave the raw terminal untouched.
    const separator =
      literal && columns !== null && /^\s*([─╌┄])\1{11,}\s*$/u.test(values[i]!);
    // A permission prompt may itself contain code fences, diffs, or tables.
    // Do not collapse any of its rows into a preview card.
    if (!literal && columns !== null) {
      const block =
        readCard(rows, values, i) ??
        readTable(lines, values, i) ??
        readRule(lines[i]!, values[i]!);
      if (block) {
        blocks.push(block);
        if (block.kind === "table" || block.kind === "card") i = block.end - 1;
        insertPictures(i);
        count = 0;
        blank = false;
        continue;
      }
    }
    const line = rows[i]!;
    // Delay a conversation gap until the next row. Native cards and
    // bubbles already provide margins. Preserve terminal and approval rows.
    if (
      compact &&
      !literal &&
      columns !== null &&
      !line.band &&
      !values[i]!.trim()
    ) {
      blank = true;
      continue;
    }
    const previous = blocks.at(-1);
    if (blank) {
      if (previous?.kind === "text" && !previous.band && !line.band)
        append({ text: "\n", style: {}, muted: false });
      else count = 0;
      blank = false;
    }
    if (
      !count ||
      i === promptStart ||
      separator ||
      count >= 48 ||
      previous?.kind !== "text" ||
      previous.separator ||
      previous.band !== line.band
    ) {
      paragraph = [];
      blocks.push({
        kind: "text",
        segments: paragraph,
        band: line.band,
        ...(literal ? { literal: true } : {}),
        ...(i === promptStart ? { promptStart: true } : {}),
        ...(separator ? { separator: true } : {}),
      });
      count = 0;
    } else append({ text: "\n", style: {}, muted: false });
    count++;
    for (const segment of line.segments) append(segment);
    insertPictures(i);
  }
  return blocks;
}

// Only a single, unambiguous Codex/Claude turn gets a chat bubble.
// Leave numbered choices, shell quotes and multi-row picks in the mirror.
export function messageText(segments: AnsiSegment[]) {
  const value = segments.map((s) => s.text).join("");
  const [first, continuation, ...other] = value.split("\n");
  const message = /^[ \t]*[›❯][ \t]+(?!\d+[.)]\s)(\S[^\n]*)$/u.exec(
    first!,
  )?.[1];
  if (!message || other.length) return null;
  if (continuation === undefined) return message;
  if (
    !/[,，]$/u.test(message) ||
    !/^  [\p{Ll}\p{Script=Han}]/u.test(continuation)
  )
    return null;
  return message + (message.endsWith("，") ? "" : " ") + continuation.slice(2);
}

export function scaledFont(size: number, scale: number) {
  return Math.min(22, Math.max(10, Math.round(size * scale)));
}
