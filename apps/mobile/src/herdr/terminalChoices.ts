import type { HerdrDialog } from "./contracts.ts";
import { readDialog } from "./dialog.ts";
import { agentForApp } from "./presentation.ts";
import { plainScreen } from "./screen.ts";

// Display numbers belong to the terminal. Hub option IDs are opaque and
// must never be used as numbers (the wire ID "1" normally means No).
const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
export type TerminalDigit = (typeof digits)[number];

export function matchTerminalDialog(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  if (
    !agent ||
    !dialog?.id ||
    dialog.family !== "permission" ||
    dialog.options.length !== 2 ||
    !dialog.subject.trim()
  )
    return null;
  const [allow, deny] = dialog.options;
  if (
    !allow?.id ||
    !deny?.id ||
    allow.id === deny.id ||
    allow.description ||
    deny.description
  )
    return null;
  const app = agentForApp(agent);
  const parsed = readDialog(app, text);
  if (
    parsed?.family !== "permission" ||
    parsed.question !== dialog.question ||
    parsed.options[0]?.label !== allow.label ||
    parsed.options.at(-1)?.label !== deny.label
  )
    return null;
  const rows = plainScreen(text)
    .trimEnd()
    .split("\n")
    .map((row) => row.trimEnd());
  const question = rows.findLastIndex((row) => row.trim() === dialog.question);
  if (question < 0) return null;
  if (app === "codex") {
    if (
      parsed.subject !== dialog.subject ||
      parsed.options.length !== 2 ||
      (dialog.rules?.length && !parsed.middleRows.length) ||
      question !== rows.length - parsed.signature.split("\n").length
    )
      return null;
    return { app, parsed, rows, start: question, question, allow, deny };
  }
  if (
    app !== "claude" ||
    dialog.question !== "Do you want to proceed?" ||
    dialog.rules?.length ||
    allow.label !== "Yes" ||
    deny.label !== "No" ||
    rows.slice(0, question).join("\n") !== dialog.subject ||
    parsed.options.length < 2 ||
    parsed.options.length > digits.length ||
    parsed.options.some(
      (o, i) => o.keys.length !== 1 || o.keys[0] !== digits[i],
    )
  )
    return null;
  // Claude includes preceding conversation in its change signature.
  const heading = parsed.subject?.split("\n", 1)[0]?.trim();
  const start = heading
    ? rows.findLastIndex((row, i) => i < question && row.trim() === heading)
    : -1;
  return { app, parsed, rows, start, question, allow, deny };
}

// The phone mirrors the numbered rows, without summarizing the command,
// inferring the scope of any choice, or choosing the highlighted row.
export function terminalChoices(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  const matched = matchTerminalDialog(agent, dialog, text);
  if (!matched) return null;
  const { app, parsed, rows, start, question, allow, deny } = matched;
  const middle =
    app === "codex" ? parsed.middleRows : parsed.options.slice(1, -1);
  const options = [allow, ...middle, deny];
  const lines = parsed.optionLines;
  if (
    !lines ||
    options.length > digits.length ||
    lines.length !== options.length ||
    lines[0]! <= question
  )
    return null;
  return {
    allow,
    deny,
    numbers: options.map(({ label }, i) => {
      // Anchor to the bottom of the live frame. Loading earlier history adds
      // lines above it and must not move a tap onto an older copy of the menu.
      const line = lines[i]!;
      let end = lines[i + 1] ?? rows.length - 1;
      while (end > line + 1 && !rows[end - 1]!.trim()) end--;
      return {
        digit: digits[i]!,
        label,
        fromEnd: rows.length - line,
        source: rows.slice(line, end),
      };
    }),
    promptRows: rows.length - (start < 0 ? question : start),
  };
}
export type TerminalChoices = NonNullable<ReturnType<typeof terminalChoices>>;
export type TerminalOption = TerminalChoices["numbers"][number];
export type TerminalChoice = TerminalOption | HerdrDialog["options"][number];
