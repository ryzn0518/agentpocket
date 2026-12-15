import { plainScreen, type Screen } from "../herdr/screen.ts";

export interface SessionStatus {
  model?: string;
  effort?: string;
  context?: string;
}

// Read only the live screen's tail, never scrollback or menu candidates.
// Keep unknown formats visible in the terminal rather than inventing metadata.
export function readSessionStatus(
  agent: string | null,
  text: Screen,
): SessionStatus {
  if (!["codex", "claude", "claude-code"].includes(agent ?? "")) return {};
  const lines = plainScreen(text)
    .split("\n")
    .filter((line) => line.trim());
  const tail = lines.slice(-5);
  if (
    tail.some((line) => /^\s*[❯›>]\s*\d+\./u.test(line)) ||
    tail.some((line) =>
      /(?:Enter to (?:confirm|select)|Press enter to)/i.test(line),
    )
  )
    return {};
  const result: SessionStatus = {};
  for (const line of tail) {
    const value = line.trim();
    const context = /\b(\d{1,3}(?:\.\d+)?)% context (left|used)\b/i.exec(value);
    if (context && Number(context[1]) <= 100)
      result.context = `上下文${context[2]!.toLowerCase() === "left" ? "剩余" : "已用"} ${context[1]}%`;
    // A model is shown only on a status-shaped row, anchored at its start.
    const model =
      /^(?:[│┃]\s*)?(?:(?:model|模型)\s*[:：]\s*)?(gpt-[\w.:-]+|o[134](?:-[\w.:-]+)?|claude-[\w.:-]+|(?:Opus|Sonnet|Haiku)\s+\d+(?:\.\d+)*)(?:\s+(?:\(([^)]+)\)|(xhigh|high|medium|low|minimal|max)))?(?=\s*[·|│]|\s*$)/i.exec(
        value,
      );
    if (
      model &&
      (/^(?:model|模型)\s*[:：]/i.test(value) ||
        /[·|│]/.test(value) ||
        tail.some((row) => /^\s*[❯›>]\s*$/u.test(row)))
    ) {
      result.model = model[1];
      const effort =
        model[2] ??
        model[3] ??
        /[·|│]\s*(xhigh|high|medium|low|minimal|max)(?: effort)?(?=\s*[·|│]|\s*$)/i.exec(
          value,
        )?.[1];
      if (
        effort &&
        /^(?:xhigh|high|medium|low|minimal|max)(?: effort)?$/i.test(effort)
      )
        result.effort = effort.replace(/ effort$/i, "");
    }
  }
  return result;
}
