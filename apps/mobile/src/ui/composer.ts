import type { HerdrAgent } from "../herdr/contracts.ts";

export const slashCommands = [
  {
    command: "/status",
    label: "会话状态",
    detail: "查看当前 Agent 的状态信息",
  },
  { command: "/help", label: "帮助", detail: "查看当前 Agent 支持的命令" },
] as const;
export function supportsSlashCommands(agent: HerdrAgent) {
  return ["codex", "claude", "claude-code"].includes(agent.agent ?? "");
}
export function suggestedCommands(agent: HerdrAgent, draft: string) {
  return supportsSlashCommands(agent) && /^\/[a-z]*$/i.test(draft)
    ? slashCommands.filter((item) =>
        item.command.startsWith(draft.toLowerCase()),
      )
    : [];
}

export function composerAction(
  agent: HerdrAgent,
  manual: boolean,
  draft: string,
  supportsInput: boolean,
  ready: boolean,
  attachmentCount = 0,
) {
  const canSwitch = Boolean(
    agent.agent && !["blocked", "unknown"].includes(agent.agent_status),
  );
  const terminal = manual || !canSwitch;
  const command =
    supportsSlashCommands(agent) &&
    /^\/[a-z][\w-]*(?:\s[^\n]*)?$/i.test(draft.trim());
  const working = !terminal && agent.agent_status === "working";
  // An empty return is a deliberate terminal key. Whitespace-only drafts
  // must never turn a failed text submission into a remote confirmation.
  const enter =
    terminal && draft === "" && supportsInput && attachmentCount === 0;
  return {
    terminal,
    canSwitch: supportsInput && canSwitch,
    working,
    enter,
    command,
    label: enter ? "回车" : command ? "执行" : terminal ? "提交" : "发送",
    enabled:
      ready &&
      (!attachmentCount || (!terminal && !command && Boolean(agent.agent))) &&
      (enter ||
        ((Boolean(draft.trim()) || attachmentCount > 0) &&
          !working &&
          (!terminal || supportsInput))),
  };
}

export function insertLineBreak(
  text: string,
  selection: { start: number; end: number },
) {
  const start = Math.min(text.length, selection.start);
  return {
    text: text.slice(0, start) + "\n" + text.slice(selection.end),
    cursor: start + 1,
  };
}
