import type { HerdrDialog } from "../herdr/contracts.ts";
import { readDialog } from "../herdr/dialog.ts";
import { agentForApp } from "../herdr/presentation.ts";
import { plainScreen } from "../herdr/screen.ts";
import { codexApproval } from "./codexApproval.ts";

// Claude keeps persistent grants and mode changes in the terminal. The Hub
// exposes only Yes and No. Preserve their actual display numbers even if an
// option wraps over several rows. Never send a number inferred by the UI.
export function quickApproval(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  if (!agent || dialog?.family !== "permission") return null;
  if (agentForApp(agent) !== "claude") {
    const approval = codexApproval(agent, dialog, text);
    return approval && { ...approval, provider: "Codex" };
  }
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
    review: null,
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

export type QuickApproval = NonNullable<ReturnType<typeof quickApproval>>;
