import type { HerdrDialog } from "../herdr/contracts.ts";
import { readDialog } from "../herdr/dialog.ts";
import { agentForApp } from "../herdr/presentation.ts";
import { plainScreen } from "../herdr/screen.ts";
import { terminalInput } from "../herdr/terminalInput.ts";
import { inputQuestion } from "../vendor/collie/harness/codex/approval.ts";

// Match shortcuts against the current screen without shortening its text.
// The gateway, never the UI, owns the keystrokes.
export function codexApproval(
  agent: string | null | undefined,
  dialog: HerdrDialog | null,
  text: string,
) {
  if (
    !agent ||
    agentForApp(agent) !== "codex" ||
    dialog?.family !== "permission" ||
    dialog.options.length !== 2
  )
    return null;
  const parsed = readDialog("codex", text);
  if (
    parsed?.family !== "permission" ||
    parsed.question !== dialog.question ||
    parsed.subject !== dialog.subject ||
    !parsed.subject
  )
    return null;
  const [allow, deny] = dialog.options;
  if (
    !allow ||
    !deny ||
    !allow.id ||
    !deny.id ||
    allow.id === deny.id ||
    allow.label !== "Yes, proceed" ||
    deny.label !== "No, and tell Codex what to do differently" ||
    dialog.options.some(
      (o, i) => o.description || o.label !== parsed.options[i]?.label,
    )
  )
    return null;
  const edit =
    dialog.question === "Would you like to make the following edits?";
  const input = terminalInput(dialog.question, dialog.subject);
  if (
    !input &&
    !edit &&
    dialog.question !== "Would you like to run the following command?"
  )
    return null;
  const target = (
    edit ? /^\s*Destination:\s*(\S.*)$/m : /^\s*\$[ \t]+(\S.*)$/m
  ).exec(dialog.subject);
  if (!target && !input) return null;
  if (input && (dialog.rules?.length || parsed.ruleRows.length)) return null;
  const rows = text.split("\n");
  while (rows.length && !plainScreen(rows.at(-1)!).trim()) rows.pop();
  const start = rows.length - parsed.signature.split("\n").length;
  if (start < 0 || plainScreen(rows[start]!).trim() !== dialog.question)
    return null;
  const rules = parsed.ruleRows.map(({ id, label, keys, prefix }) => {
    const matches = dialog.rules?.filter((rule) => rule.id === id);
    const supported =
      !!keys &&
      id !== allow.id &&
      id !== deny.id &&
      matches?.length === 1 &&
      matches[0]?.label === label;
    return {
      id,
      label,
      supported,
      scope: prefix
        ? `今后以以下内容开头的命令将不再询问：\n${prefix}`
        : edit && keys
          ? "今后对这些文件的修改将不再询问。"
          : label,
    };
  });
  return {
    rules,
    input,
    title: input ? "发送终端输入" : edit ? "修改文件" : "执行命令",
    allow,
    deny,
  };
}
export type CodexApproval = NonNullable<ReturnType<typeof codexApproval>>;

// A legacy gateway has no dialog ID for terminal input. A local parse can
// improve readability but must never create actionable answers.
export function legacyInputPreview(
  agent: string | null | undefined,
  text: string,
) {
  if (agent !== "codex" || !text.includes("Input:")) return null;
  if (text.includes(inputQuestion)) {
    const parsed = readDialog(agent, text);
    if (parsed) return terminalInput(parsed.question, parsed.subject);
  }
  // A tall prompt may push its heading above the captured viewport.
  // Keep the exact warning and footer as anchors for a read-only preview.
  const plain = plainScreen(text).trimEnd();
  const footer =
    /\n[ \t]*(?:›[ \t]*)?1\. Yes, proceed \(y\)[ \t]*\n[ \t]*(?:›[ \t]*)?2\. No, and tell Codex what to do differently \(esc\)[ \t]*\n(?:[ \t]*\n){0,2}[ \t]*Press enter to confirm or esc to cancel$/u.exec(
      plain,
    );
  if (!footer) return null;
  const body = plain.slice(0, footer.index);
  const start = body.lastIndexOf("Reason: Send input to an existing terminal.");
  if (start < 0) return null;
  const preview = terminalInput(inputQuestion, body.slice(start).trimEnd());
  return preview?.standardWarning ? preview : null;
}
