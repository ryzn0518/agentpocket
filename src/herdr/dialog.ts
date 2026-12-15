import { parseAnsi } from "../vendor/collie/ansi.ts";
import { splitLines } from "../vendor/collie/blocks.ts";
import { detectPromptSelectRegion } from "../vendor/collie/harness/claude/prompt-select.ts";
import { detectApprovalRegion } from "../vendor/collie/harness/codex/approval.ts";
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
  const region =
    agent === "codex"
      ? (detectApprovalRegion(lines) ?? detectAskRegion(lines))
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
  return {
    family: model.family,
    question: model.question,
    subject: subject || approvalSubject,
    signature: model.signature,
    options: options.map((o) => ({ ...o, keys: o.keys as HerdrKey[] })),
  };
}
