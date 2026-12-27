import { plainScreen } from "./screen.ts";
import { parseAnsi } from "../vendor/collie/ansi.ts";
import { splitLines } from "../vendor/collie/blocks.ts";
import { detectPromptSelectRegion } from "../vendor/collie/harness/claude/prompt-select.ts";
import {
  detectApprovalRegion,
  inputQuestion,
} from "../vendor/collie/harness/codex/approval.ts";
import { terminalInput } from "./terminalInput.ts";
import { detectAskRegion } from "../vendor/collie/harness/codex/ask.ts";
import type { HerdrKey } from "./contracts.ts";
const keyNames: Record<string, HerdrKey> = {
  Enter: "enter",
  Escape: "esc",
  Up: "up",
  Down: "down",
  Left: "left",
  Right: "right",
  "1": "1",
  "2": "2",
  "3": "3",
  "4": "4",
  "5": "5",
  "6": "6",
  "7": "7",
  "8": "8",
  "9": "9",
  y: "y",
  n: "n",
};
export function readDialog(agent: string | null, text: string) {
  const lines = splitLines(parseAnsi(text));
  const approval = agent === "codex" ? detectApprovalRegion(lines) : null;
  const region =
    agent === "codex"
      ? (approval ?? detectAskRegion(lines))
      : agent === "claude-code" || agent === "claude"
        ? detectPromptSelectRegion(lines)
        : null;
  if (!region || region.model.feedback?.focused) return null;
  const model = region.model;
  const options = model.options.map((option, index) => ({
    id: String(index),
    label: option.label,
    description: option.description,
    keys: option.keys.map((k) => keyNames[k]),
  }));
  if (
    options.some(
      (o) => o.keys.length === 0 || o.keys.some((k) => k === undefined),
    )
  )
    return null;
  const subject = model.subject
    ?.map((l) => l.segments.map((s) => s.text).join(""))
    .join("\n");
  // Codex's approval adapter binds the command/diff in its signature but
  // doesn't expose a subject. Lift only its recognised header-to-option body.
  const signatureLines = model.signature.split("\n");
  const header = signatureLines.findIndex(
    (line) => line.trim() === model.question,
  );
  const optionStart = signatureLines.findIndex(
    (line, i) => i > header && /^\s*[›❯]?\s*1\.\s/.test(line),
  );
  const approvalSubject =
    agent === "codex" &&
    model.family === "permission" &&
    header >= 0 &&
    optionStart > header
      ? signatureLines
          .slice(header + 1, optionStart)
          .map((line) => line.trimEnd())
          .join("\n")
          .trim()
      : "";
  if (
    approval &&
    model.question === inputQuestion &&
    !terminalInput(model.question, approvalSubject)
  )
    return null;
  return {
    middleRows: approval?.middleRows ?? [],
    optionLines: model.optionLines,
    family: model.family,
    question: model.question,
    subject: subject || approvalSubject,
    signature: model.signature,
    options: options.map((o) => ({ ...o, keys: o.keys as HerdrKey[] })),
  };
}

// A legacy gateway has no dialog ID for terminal input. A local parse can
// reveal the manual keyboard but must never create actionable answers.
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
