import type { TerminalBand } from "../appearance.ts";
import type { AnsiSegment } from "../vendor/collie/ansi.ts";

type Run = { text: string; color?: number; bold?: boolean; dim?: boolean };
type Highlight = { band?: TerminalBand; runs: Run[] };

const red = 1,
  green = 2,
  yellow = 3,
  blue = 4,
  pink = 5,
  teal = 6;
const prompt = /^(\s*[❯›>]\s+)(\S.*)$/u;
const reply = /^(\s*[●⏺•]\uFE0F?\s+)(.*)$/u;
const tool =
  /^(\s*(?:Read|Write|Edit|Update|Bash|Glob|Grep|Task|Agent|Run|Running|Ran|Explored|Searching|Searched|Edited|Added|Deleted|WebFetch|WebSearch))(?=\s|\(|$)/u;
const command = /^(\s*(?:\$|➜)\s+)(\S+)(.*)$/u;
const diff = /^\s*(?:\d+\s+)?([+-])(?=\s|$)/u;
const numberedDiff = /^\s*\d+\s+([+-])/u;
const tree = /^(\s*[⎿│└]\s*)(.*)$/u;
const inline =
  /\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|https?:\/\/[^\s<>"，。]+|(?:^|(?<=[\s("'=：]))(?:[~.\w@-]*\/)+[\w.@+-]+(?::\d+)*|\b[\w-]+\.(?:tsx?|jsx?|py|go|rs|swift|md|json|toml|yaml|yml|css|html|sh|sql|lock)(?::\d+)*\b|(?:^|(?<=\s))--[a-z][\w-]*/gu;

function tokens(text: string, base?: number): Run[] {
  const runs: Run[] = [];
  let cursor = 0;
  for (const match of text.matchAll(inline)) {
    if (match.index > cursor)
      runs.push({ text: text.slice(cursor, match.index), color: base });
    const part = match[0];
    const emphasis = part.startsWith("**");
    const color = emphasis
      ? yellow
      : part.startsWith("--")
        ? pink
        : part.startsWith("https:") || part.startsWith("http:")
          ? blue
          : teal;
    runs.push({ text: part, color, bold: emphasis });
    cursor = match.index + part.length;
  }
  if (cursor < text.length)
    runs.push({ text: text.slice(cursor), color: base });
  return runs;
}

// These rules decorate plain screen cells only. They never participate in
// prompt recognition, copying the underlying snapshot, or input handling.
function classify(text: string, sign?: string): Highlight {
  const user = prompt.exec(text);
  if (user)
    return {
      band: "prompt",
      runs: [
        { text: user[1]!, color: teal, bold: true },
        { text: user[2]!, bold: true },
      ],
    };
  if (/^\s*[❯›>]\s*$/u.test(text))
    return { runs: [{ text, color: teal, bold: true }] };
  if (
    /^\s*(?:@@ |diff --git |\+\+\+ |--- [ab]\/|#{1,5} |\*\*[^*]+\*\*\s*$)/u.test(
      text,
    )
  )
    return { runs: [{ text, color: pink, bold: true }] };
  if (sign) {
    const add = sign === "+";
    return {
      band: add ? "added" : "removed",
      runs: [{ text, color: add ? green : red }],
    };
  }
  if (
    /^\s*(?:✓|✔|✅|PASS\b|success\b|passed\b|成功[：:]|测试通过)/iu.test(text)
  )
    return { runs: [{ text, color: green }] };
  if (
    /^\s*(?:✘|✗|× |❌|error\b|fail(?:ed)?\b|fatal:|panic:|失败[：:]|错误[：:])/iu.test(
      text,
    )
  )
    return { runs: [{ text, color: red, bold: true }] };
  if (
    /^\s*(?:⚠|warn(?:ing)?\b|警告[：:]|[✳✻✶✢✽✼✷✴✸] |Working[.…])/iu.test(text)
  )
    return { runs: [{ text, color: yellow, bold: true }] };
  if (
    /^\s*(?:\? for shortcuts|esc to interrupt|[\d.]+% context left)/iu.test(
      text,
    )
  )
    return { runs: [{ text, dim: true }] };
  const branch = tree.exec(text);
  const content = branch?.[2] ?? text;
  const prefix: Run[] = branch ? [{ text: branch[1]!, dim: true }] : [];
  const shell = command.exec(content);
  if (shell)
    return {
      runs: [
        ...prefix,
        { text: shell[1]!, color: green, bold: true },
        { text: shell[2]!, color: yellow, bold: true },
        ...tokens(shell[3]!, blue),
      ],
    };
  const bullet = reply.exec(content);
  const body = bullet?.[2] ?? content;
  const name = tool.exec(body)?.[1];
  const runs = prefix;
  if (bullet) runs.push({ text: bullet[1]!, color: green, bold: true });
  if (name) runs.push({ text: name, color: blue, bold: true });
  const rest = tokens(body.slice(name?.length ?? 0));
  if (branch) for (const run of rest) if (!run.color) run.dim = true;
  runs.push(...rest);
  return { runs };
}

// A list of hyphen bullets should not turn red. Outside a hunk, colour
// only numbered changes or an adjacent group containing both signs.
function changes(lines: string[]) {
  const signs: (string | undefined)[] = [];
  let hunk = false;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!;
    if (/^\s*@@ .*@@/u.test(text)) {
      hunk = true;
      continue;
    }
    if (!/^[ +\-]/u.test(text)) hunk = false;
    const direct =
      numberedDiff.exec(text)?.[1] ??
      (hunk ? /^([+-])/u.exec(text)?.[1] : undefined);
    if (direct) {
      signs[i] = direct;
      continue;
    }
    const sign = diff.exec(text)?.[1];
    if (!sign) continue;
    let end = i + 1;
    let paired = false;
    while (end < lines.length) {
      const next = diff.exec(lines[end]!)?.[1];
      if (!next || numberedDiff.test(lines[end]!)) break;
      if (next !== sign) paired = true;
      end++;
    }
    if (paired)
      for (let j = i; j < end; j++) signs[j] = diff.exec(lines[j]!)?.[1];
    i = end - 1;
  }
  return signs;
}

export function highlightRows(
  lines: { segments: AnsiSegment[] }[],
  values: string[],
) {
  const signs = changes(values);
  return lines.map(
    ({ segments }, i): { segments: AnsiSegment[]; band?: TerminalBand } => {
      const value = values[i]!;
      if (
        !value ||
        segments.some(
          (s) =>
            s.fg ||
            s.bg ||
            s.inverse ||
            s.dim ||
            s.muted ||
            s.bold ||
            s.italic ||
            s.underline ||
            s.strike,
        )
      )
        return { segments };
      const { runs, band } = classify(value, signs[i]);
      return {
        band,
        segments: runs.map((run) => ({
          text: run.text,
          style: {},
          muted: false,
          fg: run.color === undefined ? undefined : `var(--ansi-${run.color})`,
          bold: run.bold,
          dim: run.dim,
        })),
      };
    },
  );
}
