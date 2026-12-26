// Use the same wire types, labels and approval recognition as the phone.
// These modules are pure TypeScript and have no React Native runtime imports.
import type {
  HerdrAgent,
  HerdrDialog,
  HerdrMenu,
  HerdrMenuInput,
  HerdrSnapshot,
} from "../../../mobile/src/herdr/contracts.ts";
import {
  boardOrder,
  machineOf,
  titleOf,
} from "../../../mobile/src/herdr/presentation.ts";
import { quickApproval } from "../../../mobile/src/ui/approval.ts";
export { machineOf, titleOf };
export { reviewSummary } from "../../../mobile/src/ui/codexApproval.ts";
export { parseAnsi } from "../../../mobile/src/vendor/collie/ansi.ts";
export type Agent = HerdrAgent;
export type Snapshot = HerdrSnapshot;
export type Menu = HerdrMenu;
export type Frame = { text: string; dialog?: HerdrDialog; menu?: Menu };
export type Filter = "all" | "blocked" | "working";
export type Edit =
  | { op: "reply"; text: string }
  | { op: "answer"; dialog_id: string; option_id: string }
  | { op: "menu"; menu_id: string; choice: HerdrMenuInput["choice"] };
export type Target = ReturnType<typeof targetOf>;
export type Operation =
  | { op: "list" }
  | { op: "screen"; target: Target; history: boolean }
  | (Edit & { target: Target; request_id: string });
export const stateLabel = {
  blocked: "待处理",
  working: "工作中",
  idle: "等待输入",
  done: "已完成",
  unknown: "其他终端",
};
export function targetOf(gateway_id: string, agent: Agent) {
  const { pane_id, terminal_id } = agent;
  return { gateway_id, pane_id, terminal_id };
}
export function sessionKey(a: Agent) {
  return JSON.stringify([a.backend ?? "herdr", a.pane_id, a.terminal_id]);
}
export function editKey(profile: string, a: Agent) {
  return JSON.stringify([profile, sessionKey(a)]);
}
export function toolName(a: Agent) {
  switch (a.agent?.trim().toLowerCase()) {
    case "claude":
    case "claude-code":
      return "Claude Code";
    case "codex":
      return "Codex";
    default:
      return a.agent || (a.backend === "rex" ? "Rex" : "终端");
  }
}
export function matchList(
  agents: readonly Agent[],
  filter: Filter,
  query: string,
) {
  const search = query.toLocaleLowerCase().trim().split(/\s+/);
  return agents
    .filter((a) => {
      if (filter !== "all" && a.agent_status !== filter) return false;
      const label = [
        a.title,
        a.name,
        a.agent,
        a.pane_id,
        machineOf(a),
        toolName(a),
        a.backend,
      ]
        .join(" ")
        .toLocaleLowerCase();
      return search.every((word) => label.includes(word));
    })
    .sort(
      (a, b) =>
        boardOrder.indexOf(a.agent_status) - boardOrder.indexOf(b.agent_status),
    );
}
export function nextPending(agents: readonly Agent[], current: string) {
  const list = agents.filter((a) => a.agent_status === "blocked");
  if (!list.length) return undefined;
  const index = list.findIndex((a) => sessionKey(a) === current);
  return list[(index + 1) % list.length];
}
export function verifiedApproval(agent: Agent, frame: Frame) {
  const dialog = frame.dialog;
  if (!dialog || agent.agent_status !== "blocked" || agent.backend === "rex")
    return null;
  const action = quickApproval(agent.agent, dialog, frame.text);
  if (!action || action.allow.id !== "0" || action.deny.id !== "1") return null;
  return action;
}
export function canReply(a: Agent, frame: Frame | undefined, text: string) {
  return !!(
    frame &&
    !frame.dialog &&
    !frame.menu &&
    a.agent?.trim() &&
    ["idle", "done"].includes(a.agent_status) &&
    text.trim() &&
    text.length <= 8000 &&
    !/\p{Cc}/u.test(a.backend === "rex" ? text : text.replace(/[\n\t]/g, ""))
  );
}
export function requestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
