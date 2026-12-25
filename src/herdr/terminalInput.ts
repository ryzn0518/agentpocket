import { inputQuestion } from "../vendor/collie/harness/codex/approval.ts";

// Only the terminal's quoted Input is decoded. Soft wraps are not reliable
// script boundaries, so preserve them within the same numbered input line.
export function terminalInput(question: string, subject: string) {
  if (question !== inputQuestion) return null;
  const fields = subject.split(/^[ \t]*Input:[ \t]*/m);
  if (fields.length !== 2) return null;
  const [prefix, raw] = fields;
  const reason = prefix!.split(/^[ \t]*Reason:[ \t]*/m);
  if (
    reason.length !== 2 ||
    !reason[1]?.trim() ||
    !raw?.startsWith('"') ||
    !raw.endsWith('"')
  )
    return null;
  const info = reason[0]!.trim();
  const warning = reason[1].trim().replace(/\s+/g, " ");
  const standardWarning =
    warning ===
    "Send input to an existing terminal. This terminal was launched outside the sandbox, bypassing any managed network proxy. The cwd is its launch directory; the terminal's current directory and state may have changed.";
  const lines: string[] = [""];
  const rows = raw.slice(1, -1).split("\n");
  try {
    for (const [i, row] of rows.entries()) {
      const value: string = JSON.parse('"' + row + '"');
      if (
        typeof value !== "string" ||
        /[\p{Cc}\p{Cf}]/u.test(value.replace(/[\n\t]/g, ""))
      )
        return null;
      const [head, ...tail] = value.split("\n");
      lines[lines.length - 1] += (i ? "\n" : "") + head;
      for (const line of tail) lines.push(line);
    }
  } catch {
    return null;
  }
  const enter = lines.length > 1 && lines.at(-1) === "";
  if (enter) lines.pop();
  return {
    info,
    warning,
    standardWarning,
    lines,
    enter,
    wrapped: rows.length > 1,
  };
}
export type TerminalInput = NonNullable<ReturnType<typeof terminalInput>>;
