import type { HerdrDialog } from "../herdr/contracts.ts";
import { readDialog } from "../herdr/dialog.ts";
import { agentForApp } from "../herdr/presentation.ts";
import { plainScreen } from "../herdr/screen.ts";
import {
  codexApproval,
  codexChoices,
  type CodexReview,
} from "./codexApproval.ts";

// Collapse only Claude's complete Bash panel. The dashed frame is optional
// on older clients. Leave unfamiliar or partially visible prompts intact.
function claudeReview(
  text: string,
  rows: string[],
  start: number,
  question: number,
): (CodexReview & { before: string }) | null {
  if (
    start < 1 ||
    rows[start]?.trim() !== "Bash command" ||
    !/^─{5,}$/u.test(rows[start - 1]!.trim())
  )
    return null;
  const body = rows.slice(start + 1, question);
  const dividers = body.flatMap((row, i) =>
    /^╌{5,}$/u.test(row.trim()) ? [i] : [],
  );
  let snippet: string;
  if (dividers.length === 2) {
    const [a, b] = dividers as [number, number];
    if (body.slice(b + 1).some((row) => row.trim())) return null;
    snippet = body
      .slice(a + 1, b)
      .join("\n")
      .trim();
  } else if (
    !dividers.length &&
    !body[0]?.trim() &&
    body.some((row) => row.trim() === "This command requires approval")
  ) {
    snippet = body.slice(1).join("\n").trim();
  } else return null;
  if (!snippet) return null;
  // Only move a duplicate invocation to Details when it names this exact
  // command. A failed tool, a changed command or other output stays visible.
  const cmd = snippet.split("\n")[0]!.trim();
  const before = text.split("\n").slice(0, start - 1);
  let end = before.length;
  while (end && !rows[end - 1]!.trim()) end--;
  const pair = rows.slice(Math.max(0, end - 2), end).map((r) => r.trim());
  const repeated =
    end >= 2 &&
    ((pair[0] === "● Bash(" + cmd + ")" && /^⎿\s+Waiting…$/u.test(pair[1]!)) ||
      (pair[0] === "Running 1 shell command…" &&
        pair[1]!.replace(/^⎿\s+\$\s+/u, "") === cmd &&
        pair[1]!.startsWith("⎿")));
  return {
    title: "执行命令",
    environment: "",
    reason: "",
    input: null,
    clipped: false,
    code: body
      .filter((_, i) => !dividers.includes(i))
      .join("\n")
      .trim(),
    snippet,
    ...(repeated ? { tools: { count: 1, text: pair.join("\n") } } : {}),
    before: (repeated ? before.slice(0, end - 2) : before).join("\n"),
  };
}

// Claude keeps persistent grants and mode changes in the terminal. The Hub
// exposes only Yes and No. Preserve their actual display numbers even if an
// option wraps over several rows. Never send a number inferred by the UI.
function claudeChoices(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  if (
    !agent ||
    agentForApp(agent) !== "claude" ||
    !dialog?.id ||
    dialog.family !== "permission"
  )
    return null;
  const [allow, deny] = dialog.options;
  if (
    dialog.question !== "Do you want to proceed?" ||
    !dialog.subject.trim() ||
    dialog.rules?.length ||
    dialog.options.length !== 2 ||
    !allow?.id ||
    !deny?.id ||
    allow.id === deny.id ||
    allow.label !== "Yes" ||
    deny.label !== "No" ||
    allow.description ||
    deny.description
  )
    return null;
  const parsed = readDialog("claude", text);
  if (
    parsed?.family !== "permission" ||
    parsed.question !== dialog.question ||
    parsed.options.length < 2 ||
    parsed.options.length > 9 ||
    parsed.options[0]?.label !== allow.label ||
    parsed.options.at(-1)?.label !== deny.label ||
    parsed.options.some(
      (o, i) => o.keys.length !== 1 || o.keys[0] !== String(i + 1),
    )
  )
    return null;
  const rows = plainScreen(text)
    .split("\n")
    .map((row) => row.trimEnd());
  while (rows.length && !rows.at(-1)) rows.pop();
  const question = rows.findLastIndex((row) => row.trim() === dialog.question);
  if (question < 1 || rows.slice(0, question).join("\n") !== dialog.subject)
    return null;
  // Claude's signature deliberately includes preceding conversation for
  // change detection. The displayed permission starts at its own subject.
  const heading = parsed.subject?.split("\n", 1)[0]?.trim();
  const start = heading
    ? rows.findLastIndex((row, i) => i < question && row.trim() === heading)
    : -1;
  return {
    provider: "Claude Code",
    promptRows: start < 0 ? undefined : rows.length - start,
    title: parsed.subject?.startsWith("Bash command") ? "执行命令" : "操作授权",
    input: null,
    rows,
    start,
    question,
    allow,
    deny,
    rules: parsed.options.slice(1, -1).map(({ label }, index) => ({
      id: String(index + 2),
      label,
      scope: label,
      supported: false,
    })),
  };
}

// Only bind live, verified option IDs to the phone's terminal shortcuts.
// Never turn a remembered rule into a one-time "Yes" or infer a key from
// the current cursor position.
export function terminalChoices(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  const match =
    codexChoices(agent, dialog, text) ?? claudeChoices(agent, dialog, text);
  if (!match) return null;
  const { allow, deny, rules, promptRows } = match;
  return { allow, deny, rules, promptRows };
}
export type TerminalChoices = NonNullable<ReturnType<typeof terminalChoices>>;

export function quickApproval(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  if (agent && agentForApp(agent) === "codex") {
    const approval = codexApproval(agent, dialog, text);
    return approval && { ...approval, provider: "Codex" };
  }
  const match = claudeChoices(agent, dialog, text);
  if (!match) return null;
  const { rows, start, question, ...choices } = match;
  return { ...choices, review: claudeReview(text, rows, start, question) };
}
