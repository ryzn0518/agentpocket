import type { HerdrAgent, HerdrSnapshot } from "./contracts.ts";

// agentForApp and agentStatus adapted from Collie d7d7ca2, MIT (licenses/collie-MIT.txt).
const AGENT_BY_APP = new Map([
  ["claude-code", "claude"],
  ["cursor-agent", "cursor"],
  ["kiro-cli", "kiro"],
]);
export function agentForApp(app: string) {
  const key = app.trim().toLowerCase();
  return AGENT_BY_APP.get(key) ?? key;
}

export function agentStatus(state: string): HerdrAgent["agent_status"] {
  switch (state) {
    case "idle":
      return "idle";
    case "working":
      return "working";
    case "blocked":
    case "error":
      return "blocked";
    case "done":
      return "done";
    default:
      return "unknown";
  }
}

export const boardOrder = [
  "blocked",
  "working",
  "done",
  "idle",
  "unknown",
] as const;
export function backendName(agent: HerdrAgent) {
  return agent.backend === "rex"
    ? "Rex"
    : agent.backend === "herdr"
      ? "Herdr"
      : null;
}

export function sessionCapabilities(state: {
  selected: HerdrAgent | null;
  snapshot: HerdrSnapshot | null;
}) {
  return state.selected?.capabilities ?? state.snapshot?.capabilities ?? [];
}

export function machineOf(agent: HerdrAgent) {
  const cut = agent.pane_id.lastIndexOf("/");
  return cut < 0 ? "本机" : agent.pane_id.slice(0, cut);
}

export function titleOf(agent: HerdrAgent) {
  return (
    agent.name ||
    agent.title ||
    (agent.agent ? agentForApp(agent.agent) : agent.pane_id)
  );
}

export function boardSections(
  agents: readonly HerdrAgent[],
  machine: string,
  query: string,
  pinned: ReadonlySet<string> = new Set(),
) {
  const needle = query.trim().toLocaleLowerCase();
  return boardOrder
    .map((status) => ({
      status,
      data: agents
        .filter(
          (agent) =>
            agent.agent_status === status &&
            (machine === "全部" || machineOf(agent) === machine) &&
            (!needle ||
              [
                agent.name,
                agent.title,
                agent.agent,
                agent.pane_id,
                backendName(agent),
              ]
                .join(" ")
                .toLocaleLowerCase()
                .includes(needle)),
        )
        .sort(
          (a, b) =>
            Number(pinned.has(b.terminal_id)) -
            Number(pinned.has(a.terminal_id)),
        ),
    }))
    .filter((section) => section.data.length > 0);
}

export function machinesOf(snapshot: HerdrSnapshot | null) {
  const machines = new Map(
    (snapshot?.machines ?? []).map((machine) => [machine.name, machine]),
  );
  for (const agent of snapshot?.agents ?? []) {
    const name = machineOf(agent);
    if (!machines.has(name))
      machines.set(name, { name, state: "connected", why: null });
  }
  return [...machines.values()];
}
