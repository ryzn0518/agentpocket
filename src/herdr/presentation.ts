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

// Use the full snapshot so filtering to a single match doesn't hide its address.
export function sameNameTerminals(agents: readonly HerdrAgent[]) {
  const first = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const agent of agents) {
    const key = JSON.stringify([machineOf(agent), titleOf(agent)]);
    const id = first.get(key);
    if (id === undefined) first.set(key, agent.terminal_id);
    else {
      duplicates.add(id);
      duplicates.add(agent.terminal_id);
    }
  }
  return duplicates;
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
                machineOf(agent),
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

// The first encounter determines group order, so machines needing attention
// come first and the existing status/pin ordering survives within each group.
export function machineSections(
  sections: ReturnType<typeof boardSections>,
  collapsed: ReadonlySet<string>,
) {
  const groups = new Map<string, HerdrAgent[]>();
  for (const { data } of sections) {
    for (const agent of data) {
      const name = machineOf(agent);
      const group = groups.get(name);
      if (group) group.push(agent);
      else groups.set(name, [agent]);
    }
  }
  return Array.from(groups, ([key, agents]) => ({
    key,
    count: agents.length,
    pending: agents.filter((agent) => agent.agent_status === "blocked").length,
    data: collapsed.has(key) ? [] : agents,
  }));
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
