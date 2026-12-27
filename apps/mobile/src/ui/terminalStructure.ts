import type { AnsiSegment } from "../vendor/collie/ansi.ts";
import {
  lineText,
  splitLines,
  type StyledLine,
} from "../vendor/collie/blocks.ts";
import { PURE_HORIZONTAL_RULE_GLYPH_CLASS } from "../vendor/collie/rule-glyphs.ts";
import { displayWidth } from "../vendor/collie/text-width.ts";

// Offsets come from the uncoloured string, so slice in UTF-16 units even
// though the layout below measures the resulting cells in terminal columns.
function slice(line: StyledLine, start: number, end: number) {
  const result: AnsiSegment[] = [];
  let offset = 0;
  for (const segment of line.segments) {
    if (offset >= end) break;
    const next = offset + segment.text.length;
    if (next > start && end > start)
      result.push({
        ...segment,
        text: segment.text.slice(Math.max(0, start - offset), end - offset),
      });
    offset = next;
  }
  return result;
}

// Only for a row already identified by the terminal parser. Let the phone
// wrap the text beside its original cursor and number. Keep existing breaks
// (even those in paths) and the ANSI paint on both sides of the split.
export function optionColumns(segments: AnsiSegment[]) {
  const lines = splitLines(segments);
  const first = lines[0];
  if (!first) return;
  const prefix = /^ *[›❯]? *\d\. +/u.exec(lineText(first))?.[0];
  if (!prefix) return;
  const body: AnsiSegment[] = [];
  for (const [i, line] of lines.entries()) {
    if (i) body.push({ text: "\n", style: {}, muted: false });
    const text = lineText(line);
    const inset =
      !i || text.startsWith(" ".repeat(prefix.length)) ? prefix.length : 0;
    // Keep a trailing key hint with the preceding word in reading mode.
    // The key itself may be coloured separately by the terminal.
    const gap =
      i === lines.length - 1
        ? / \((?:[a-z]|esc)\)$/i.exec(text)?.index
        : undefined;
    if (gap !== undefined && gap > inset) {
      body.push(
        ...slice(line, inset, gap),
        { text: "\u00a0", style: {}, muted: false },
        ...slice(line, gap + 1, text.length),
      );
    } else {
      body.push(...slice(line, inset, text.length));
    }
  }
  return { prefix: slice(first, 0, prefix.length), body };
}

const stroke = `[${PURE_HORIZONTAL_RULE_GLYPH_CLASS}-]`;
const rule = new RegExp(`^\\s*(${stroke}+)(?: +(.+?) +(${stroke}+))?$`, "u");

export function readRule(line: StyledLine, value: string) {
  const match = rule.exec(value);
  if (!match) return;
  const left = match[1]!;
  const label = match[2];
  const right = match[3] ?? "";
  // Leave short punctuation, list items and diff headers alone.
  if (Math.max(left.length, right.length) < 8 || /^-{1,3}$/u.test(left)) return;
  const start = label
    ? value.indexOf(label, value.indexOf(left) + left.length)
    : 0;
  return {
    kind: "rule" as const,
    label: label ? slice(line, start, start + label.length) : [],
    left: left.length,
    right: right.length,
  };
}

const lid = /^[┌╭┏╔][─━═]+(?:[┬┳╦╤╥][─━═]+)+[┐╮┓╗]$/u;
const separator = /^[├┣╠╞╟][─━═]+(?:[┼╋╬╪╫][─━═]+)+[┤┫╣╡╢]$/u;
const floor = /^[└╰┗╚][─━═]+(?:[┴┻╩╧╨][─━═]+)+[┘╯┛╝]$/u;
const markdown = /^\|(?: *:?-{3,}:? *\|){2,}$/u;

function cells(line: StyledLine, value: string, pipe: string) {
  const result: AnsiSegment[][] = [];
  let start = value.indexOf(pipe) + 1;
  for (
    let end = value.indexOf(pipe, start);
    end >= 0;
    end = value.indexOf(pipe, start)
  ) {
    const part = value.slice(start, end);
    result.push(
      slice(line, end - part.trimStart().length, start + part.trimEnd().length),
    );
    start = end + 1;
  }
  return result;
}

// Only consume whole tables. A partially captured box, prompt menu or shell
// pipeline must remain readable as ordinary terminal output.
export function readTable(
  lines: StyledLine[],
  values: string[],
  start: number,
) {
  const first = values[start]!.trimStart();
  const raw =
    first.startsWith("|") &&
    markdown.test(values[start + 1]?.trimStart() ?? "");
  if (!raw && !lid.test(first)) return;
  const columns = (border: string) => border.split(/[─━═]+/u).length - 1;
  const count = raw ? values[start + 1]!.split("|").length - 2 : columns(first);
  const rows: AnsiSegment[][][] = [];
  let header = raw;
  let end = start + (raw ? 0 : 1);
  for (; end < lines.length; end++) {
    const value = values[end]!;
    const trimmed = value.trimStart();
    if (raw && end === start + 1) continue;
    if (!raw && separator.test(trimmed)) {
      if (columns(trimmed) !== count) return;
      if (rows.length === 1) header = true;
      continue;
    }
    const pipe = trimmed[0];
    if (
      !pipe ||
      !(raw ? pipe === "|" : "│┃║".includes(pipe)) ||
      !trimmed.endsWith(pipe)
    )
      break;
    const row = cells(lines[end]!, value, pipe);
    if (row.length !== count) return;
    rows.push(row);
  }
  if (rows.length < 2) return;
  if (!raw) {
    const last = values[end]?.trimStart() ?? "";
    if (!floor.test(last) || columns(last) !== count) return;
    end++;
  }
  const widths = Array<number>(count).fill(0);
  for (const row of rows)
    row.forEach((segments, i) => {
      widths[i] = Math.max(widths[i]!, displayWidth(lineText({ segments })));
    });
  return { kind: "table" as const, rows, widths, header, end };
}

// Give short columns their natural width first, then share the spare room
// between the longer ones. Very wide tables can pan independently.
export function tableColumnWidths(
  widths: number[],
  available: number,
  unit: number,
) {
  const minimum = widths.map((n) => Math.max(4, Math.min(10, n)) * unit + 18);
  const spare = Math.max(0, available - minimum.reduce((a, b) => a + b, 0));
  const weights = widths.map((n) => Math.max(0, Math.min(40, n) - 10));
  const total = weights.reduce((a, b) => a + b, 0);
  return minimum.map(
    (min, i) => min + spare * (total ? weights[i]! / total : 1 / widths.length),
  );
}
